// Application layer: Energy Service.
// - polls every connected power reading device and processes/stores readings
// - accumulates energy (kWh) per day for buildings and devices
// - answers consumption requests from the dashboard
const repo = require('../data/repositories');
const db = require('../db');
const client = require('./deviceClient');
const usageService = require('./usageService');
const { localDate, addDays } = require('../time');
const notifications = require('./notificationService');
const applianceTypes = require('../applianceTypes');

// S13 – a device is abnormal when its power is above ABNORMAL_FACTOR x its rated power
// for ABNORMAL_SAMPLES readings in a row; it is then turned off automatically.
const ABNORMAL_FACTOR = Number(process.env.ABNORMAL_FACTOR) || 2;
const ABNORMAL_SAMPLES = Number(process.env.ABNORMAL_SAMPLES) || 2;
const AUTO_TURN_OFF = process.env.AUTO_TURN_OFF !== 'false';
const DEFAULT_POWER = new Map(applianceTypes.map((t) => [t.type, t.defaultPower]));
const abnormalCount = new Map(); // `${buildingId}:${channel}` -> readings in a row above the limit
const turningOff = new Set();
const channelInfo = new Map(); // buildingId -> { at, rated: Map(channel -> rated power reported by the meter) }

// rated power of each channel as reported by the meter (refreshed every minute, in the background)
function meterRated(buildingId) {
  const info = channelInfo.get(buildingId);
  if (!info || Date.now() - info.at > 60_000) {
    if (!info?.loading) {
      const meter = repo.meters.byBuilding(buildingId);
      if (meter) {
        channelInfo.set(buildingId, { ...(info || { rated: null }), at: info?.at || 0, loading: true });
        client
          .detectDevices(toClientMeter(meter))
          .then((chs) => channelInfo.set(buildingId, { at: Date.now(), rated: new Map(chs.map((c) => [c.channel, c.ratedPower])) }))
          .catch(() => channelInfo.set(buildingId, { ...(channelInfo.get(buildingId) || {}), loading: false }));
      }
    }
  }
  return channelInfo.get(buildingId)?.rated || null;
}

const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS) || 3000;
const LIVE_HISTORY_MS = 10 * 60_000; // live chart window
const RETENTION_DAYS = 30; // minute readings kept this long (daily totals are kept forever)
const STALE_AFTER_MS = POLL_INTERVAL_MS * 4;
const MAX_GAP_MS = Math.max(30_000, POLL_INTERVAL_MS * 5); // longer gaps are not counted as energy

const latest = new Map(); // buildingId -> { reading, receivedAt }
const liveHistory = new Map(); // buildingId -> [{ t, power }] 3-second samples, last 10 minutes
const minuteBuffers = new Map(); // buildingId -> { minute, rows: Map }
const lastSampleAt = new Map(); // buildingId -> ms
const inFlight = new Set();

const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

function toClientMeter(row) {
  return { apiUrl: row.api_url, serialNumber: row.serial_number, apiKey: row.api_key };
}

// ---- storage of readings: one averaged row per channel per minute ----
function flushMinute(buildingId) {
  const buf = minuteBuffers.get(buildingId);
  if (!buf || buf.rows.size === 0) return;
  minuteBuffers.delete(buildingId);
  if (!repo.buildings.get(buildingId)) return;
  const timestamp = `${buf.minute}:00.000Z`;
  const existing = new Set(repo.devices.listByBuilding(buildingId).map((d) => d.id)); // devices may be deleted mid-minute
  repo.readings.insertMany(
    [...buf.rows.values()].map((r) => ({
      buildingId,
      deviceId: existing.has(r.deviceId) ? r.deviceId : null,
      channel: r.channel,
      timestamp,
      consumption: round(r.sumPower / r.n),
      current: round(r.sumCurrent / r.n, 3),
      energyKwh: r.energyKwh,
    }))
  );
}

function bufferReading(buildingId, reading, byChannel) {
  const minute = reading.timestamp.slice(0, 16); // YYYY-MM-DDTHH:MM (UTC)
  let buf = minuteBuffers.get(buildingId);
  if (buf && buf.minute !== minute) {
    flushMinute(buildingId);
    buf = null;
  }
  if (!buf) {
    buf = { minute, rows: new Map() };
    minuteBuffers.set(buildingId, buf);
  }
  const add = (key, channel, deviceId, power, current, energyKwh) => {
    const r = buf.rows.get(key) || { channel, deviceId, sumPower: 0, sumCurrent: 0, n: 0, energyKwh: null };
    r.deviceId = deviceId;
    r.sumPower += power;
    r.sumCurrent += current;
    r.n += 1;
    r.energyKwh = energyKwh ?? null;
    buf.rows.set(key, r);
  };
  add('', null, null, reading.totalPower, reading.totalCurrent, null); // building total
  for (const c of reading.channels) {
    add(c.channel, c.channel, byChannel.get(c.channel)?.id ?? null, c.power, c.current, c.energyKwh);
  }
}

// ---- energy accumulation: power x time since the previous sample ----
function accumulateEnergy(buildingId, reading, byChannel, now) {
  const prev = lastSampleAt.get(buildingId);
  lastSampleAt.set(buildingId, now);
  if (!prev || now - prev > MAX_GAP_MS) return;
  const hours = (now - prev) / 3_600_000;
  const date = localDate(new Date(now));
  db.transaction(() => {
    repo.usage.addBuilding(buildingId, date, (reading.totalPower / 1000) * hours);
    for (const c of reading.channels) {
      const d = byChannel.get(c.channel);
      if (d) repo.usage.addDevice(d.id, date, (c.power / 1000) * hours);
    }
  });
}

// processReading(): handle one reading received from a power reading device
function processReading(buildingId, reading, now = Date.now()) {
  const devices = repo.devices.listByBuilding(buildingId);
  const byChannel = new Map(devices.filter((d) => d.channel).map((d) => [d.channel, d]));
  reading.timestamp = reading.timestamp || new Date(now).toISOString();

  accumulateEnergy(buildingId, reading, byChannel, now);
  bufferReading(buildingId, reading, byChannel);

  const hist = liveHistory.get(buildingId) || [];
  hist.push({ t: reading.timestamp, power: reading.totalPower });
  while (hist.length && Date.parse(hist[0].t) < now - LIVE_HISTORY_MS) hist.shift();
  liveHistory.set(buildingId, hist);

  // keep device on/off status in sync with the meter's relay state
  for (const c of reading.channels) {
    const d = byChannel.get(c.channel);
    const on = c.state !== 'off';
    if (d && Boolean(d.status) !== on) repo.devices.setStatus(d.id, on);
  }

  latest.set(buildingId, { reading, receivedAt: now });
  usageService.checkSuddenIncrease(buildingId);
  if (AUTO_TURN_OFF) detectAbnormalCurrent(buildingId, reading, byChannel);
}

// S13 – detectAbnormalCurrent(): find devices drawing far more than their rated power
function detectAbnormalCurrent(buildingId, reading, byChannel) {
  const rated = meterRated(buildingId);
  if (!rated) return; // wait until the rated power of the channels is known
  for (const c of reading.channels) {
    const d = byChannel.get(c.channel);
    if (!d || c.state === 'off') continue;
    const key = `${buildingId}:${c.channel}`;
    const limit = Math.max(d.rated_power || 0, rated.get(c.channel) || 0) || DEFAULT_POWER.get(d.type) || 300;
    // (limit is the normal power; above ABNORMAL_FACTOR x limit counts as abnormal)
    const count = c.power > limit * ABNORMAL_FACTOR ? (abnormalCount.get(key) || 0) + 1 : 0;
    abnormalCount.set(key, count);
    if (count >= ABNORMAL_SAMPLES && !turningOff.has(key)) {
      turningOff.add(key);
      turnOffDevice(buildingId, d, c, limit * ABNORMAL_FACTOR).finally(() => {
        turningOff.delete(key);
        abnormalCount.delete(key);
      });
    }
  }
}

// turnOff() + recordShutdownResult(): send the command, store the result and notify the user
async function turnOffDevice(buildingId, device, channelReading, limit) {
  const meter = repo.meters.byBuilding(buildingId);
  if (!meter) return;
  const power = Math.round(channelReading.power);
  const where = `${device.name} (${device.room_name})`;
  try {
    await client.turnOff(toClientMeter(meter), device.channel);
    repo.devices.setStatus(device.id, false);
    notifications.notify({
      buildingId,
      type: 'device_turned_off',
      message: `${where} was turned off automatically because its power reached ${power} W, above its safe limit of ${Math.round(limit)} W.`,
    });
  } catch (e) {
    notifications.notify({
      buildingId,
      type: 'shutdown_failed',
      message: `${where} has abnormal power (${power} W) and the system could not turn it off: ${e.message}. Please turn it off manually.`,
    });
  }
}

// Turn a device back on (or off) from the dashboard
async function setDevicePower(device, on) {
  const meter = repo.meters.byBuilding(device.building_id);
  if (!meter || !device.channel) throw new client.DeviceError('NOT_METERED', 'This device is not linked to a meter channel');
  await (on ? client.turnOn : client.turnOff)(toClientMeter(meter), device.channel);
  repo.devices.setStatus(device.id, on);
  abnormalCount.delete(`${device.building_id}:${device.channel}`);
}

async function pollMeter(meterRow) {
  if (inFlight.has(meterRow.serial_number)) return;
  inFlight.add(meterRow.serial_number);
  try {
    const reading = await client.getReadings(toClientMeter(meterRow));
    // meter may have been disconnected while we were waiting
    if (!repo.meters.bySerial(meterRow.serial_number)) return;
    processReading(meterRow.building_id, reading);
    repo.meters.markOk(meterRow.serial_number);
  } catch (e) {
    if (e instanceof client.DeviceError) {
      if (repo.meters.bySerial(meterRow.serial_number)) repo.meters.markError(meterRow.serial_number, e.message);
      lastSampleAt.delete(meterRow.building_id);
    } else {
      console.error('Error while processing reading:', e);
    }
  } finally {
    inFlight.delete(meterRow.serial_number);
  }
}

function pollAll() {
  return Promise.all(repo.meters.listAll().map(pollMeter));
}

let timers = [];
function start() {
  pollAll();
  timers.push(setInterval(pollAll, POLL_INTERVAL_MS));
  // flush finished minutes even when a device stops answering
  timers.push(
    setInterval(() => {
      const nowMinute = new Date().toISOString().slice(0, 16);
      for (const [id, buf] of minuteBuffers) if (buf.minute !== nowMinute) flushMinute(id);
    }, 15_000)
  );
  timers.push(
    setInterval(() => {
      const cutoff = new Date(Date.now() - RETENTION_DAYS * 86400_000).toISOString();
      repo.readings.pruneOlderThan(cutoff);
    }, 3600_000)
  );
  console.log(`Energy service polling devices every ${POLL_INTERVAL_MS} ms`);
}

function stop() {
  timers.forEach(clearInterval);
  timers = [];
  for (const id of [...minuteBuffers.keys()]) flushMinute(id);
}

function forget(buildingId) {
  channelInfo.delete(buildingId);
  latest.delete(buildingId);
  liveHistory.delete(buildingId);
  minuteBuffers.delete(buildingId);
  lastSampleAt.delete(buildingId);
}

// Live values of one channel (or null)
function liveChannel(buildingId, channel) {
  const cached = latest.get(buildingId);
  if (!cached || !channel || Date.now() - cached.receivedAt > STALE_AFTER_MS) return null;
  return cached.reading.channels.find((c) => c.channel === channel) || null;
}

// Total power for the last 10 minutes: stored minute averages + live 3-second samples
function powerHistory(buildingId) {
  const live = liveHistory.get(buildingId) || [];
  const since = new Date(Date.now() - LIVE_HISTORY_MS).toISOString();
  const firstLive = live[0]?.t || new Date().toISOString();
  const stored = repo.readings
    .totalsSince(buildingId, since)
    .filter((r) => r.timestamp < firstLive)
    .map((r) => ({ t: r.timestamp, power: r.consumption }));
  return [...stored, ...live];
}

// getCurrentConsumption(): data for the real-time dashboard
function getCurrentConsumption(buildingId) {
  const meter = repo.meters.byBuilding(buildingId);
  const rooms = repo.rooms.listByBuilding(buildingId);
  const devices = repo.devices.listByBuilding(buildingId);
  const usage = usageService.dailyStats(buildingId);

  if (!meter) {
    return { paired: false, online: false, usage, rooms: [], devices: [], unassigned: [], history: [] };
  }

  const cached = latest.get(buildingId);
  const reading = cached?.reading;
  const channelMap = new Map((reading?.channels || []).map((c) => [c.channel, c]));
  const stale = !cached || Date.now() - cached.receivedAt > STALE_AFTER_MS;

  const today = localDate();
  const todayByDevice = new Map(repo.usage.devicesTotal(buildingId, today, today).map((r) => [r.device_id, r.kwh]));

  const deviceRows = devices
    .map((d) => {
      const c = d.channel ? channelMap.get(d.channel) : null;
      return {
        id: d.id,
        name: d.name,
        type: d.type,
        roomId: d.room_id,
        roomName: d.room_name,
        channel: d.channel,
        metered: Boolean(c),
        status: c ? c.state : d.status ? 'on' : 'off',
        power: c ? c.power : null,
        current: c ? c.current : null,
        todayKwh: Math.round((todayByDevice.get(d.id) || 0) * 1000) / 1000,
      };
    })
    .sort((a, b) => (b.power ?? -1) - (a.power ?? -1));

  const roomRows = rooms
    .map((r) => {
      const inRoom = deviceRows.filter((d) => d.roomId === r.id);
      return {
        id: r.id,
        name: r.name,
        deviceCount: inRoom.length,
        power: round(inRoom.reduce((s, d) => s + (d.power || 0), 0)),
      };
    })
    .sort((a, b) => b.power - a.power);

  const linked = new Set(devices.map((d) => d.channel).filter(Boolean));
  const unassigned = (reading?.channels || [])
    .filter((c) => !linked.has(c.channel))
    .map((c) => ({ channel: c.channel, label: c.label, power: c.power }));

  return {
    paired: true,
    online: Boolean(meter.is_connected) && !stale,
    serialNumber: meter.serial_number,
    lastSeen: meter.last_seen,
    error: meter.is_connected ? (stale ? 'Waiting for fresh readings…' : null) : meter.last_error,
    timestamp: reading?.timestamp || null,
    totalPower: reading?.totalPower ?? null,
    totalCurrent: reading?.totalCurrent ?? null,
    voltage: reading?.voltage ?? null,
    usage,
    rooms: roomRows,
    devices: deviceRows,
    unassigned,
    history: powerHistory(buildingId),
  };
}

// S11 – consumption of every device, sorted from highest to lowest
function deviceConsumption(buildingId, period = 'today') {
  const today = localDate();
  const from = period === '7d' ? addDays(today, -6) : period === '30d' ? addDays(today, -29) : today;
  const totals = new Map(repo.usage.devicesTotal(buildingId, from, today).map((r) => [r.device_id, r.kwh]));
  const rows = repo.devices.listByBuilding(buildingId).map((d) => {
    const c = liveChannel(buildingId, d.channel);
    return {
      id: d.id,
      name: d.name,
      type: d.type,
      roomName: d.room_name,
      metered: Boolean(d.channel),
      status: c ? c.state : null,
      power: c ? c.power : null,
      kwh: Math.round((totals.get(d.id) || 0) * 1000) / 1000,
    };
  });
  rows.sort((a, b) => b.kwh - a.kwh || (b.power ?? -1) - (a.power ?? -1));
  const totalKwh = rows.reduce((s, r) => s + r.kwh, 0);
  return {
    period,
    from,
    to: today,
    totalKwh: Math.round(totalKwh * 1000) / 1000,
    devices: rows.map((r) => ({ ...r, share: totalKwh > 0 ? Math.round((r.kwh / totalKwh) * 1000) / 10 : 0 })),
  };
}

// S5 – consumption of one selected device
function deviceDetail(device) {
  const c = liveChannel(device.building_id, device.channel);
  const today = localDate();
  const prev = repo.usage.deviceDays(device.id, addDays(today, -usageService.PREVIOUS_DAYS), addDays(today, -1));
  const last30 = repo.usage.deviceDays(device.id, addDays(today, -29), today);
  return {
    id: device.id,
    name: device.name,
    type: device.type,
    roomId: device.room_id,
    roomName: device.room_name,
    buildingId: device.building_id,
    channel: device.channel,
    ratedPower: device.rated_power,
    metered: Boolean(device.channel),
    live: c ? { power: c.power, current: c.current, state: c.state } : null,
    todayKwh: Math.round((last30.find((r) => r.date === today)?.kwh || 0) * 1000) / 1000,
    averageDailyKwh: prev.length ? Math.round((prev.reduce((s, r) => s + r.kwh, 0) / prev.length) * 1000) / 1000 : null,
    last30DaysKwh: Math.round(last30.reduce((s, r) => s + r.kwh, 0) * 1000) / 1000,
  };
}

// S5 – history of one device: 'hour' (1-min points), 'day' (15-min points), 'month' (daily kWh)
function deviceHistory(device, range) {
  if (range === 'month') return { range, unit: 'kWh', points: usageService.deviceDailySeries(device.id, 30) };
  const ms = range === 'day' ? 24 * 3600_000 : 3600_000;
  const since = new Date(Date.now() - ms).toISOString();
  const points = repo.readings.deviceSeries(device.id, since, range === 'day' ? 15 : 1);
  // include the minute currently being collected so the chart is up to date
  const buf = minuteBuffers.get(device.building_id);
  const row = buf && device.channel ? buf.rows.get(device.channel) : null;
  if (row && row.deviceId === device.id && range === 'hour') {
    points.push({ t: `${buf.minute}:00Z`, power: round(row.sumPower / row.n) });
  }
  return { range, unit: 'W', points };
}

module.exports = {
  start,
  stop,
  pollMeter,
  processReading,
  forget,
  getCurrentConsumption,
  deviceConsumption,
  deviceDetail,
  deviceHistory,
  toClientMeter,
  setDevicePower,
};
