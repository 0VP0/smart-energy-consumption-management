// In-memory model of simulated power reading devices (smart meters / gateways).
// Each meter has measurement channels (sub-meters / smart plugs), one per appliance.
// New channels can be paired at any time, so the same appliance type can exist
// many times (e.g. one air conditioner per room).

const fs = require('fs');
const path = require('path');

const NOMINAL_VOLTAGE = 230;
// Channels survive simulator restarts (like a real device's pairing table).
const STATE_FILE = process.env.STATE_FILE || path.join(__dirname, '..', 'data', 'state.json');
const MAX_CHANNELS = 64;

// Behaviour profile per appliance type:
//  basePower  - typical draw in watts while running
//  variance   - random +/- fraction around basePower
//  standby    - watts drawn while idle / in the "off" part of a duty cycle
//  cycleSec   - optional duty cycle length (fridge compressor, AC thermostat ...)
//  onFraction - share of the cycle the appliance is running
const PROFILES = {
  ac: { label: 'Air Conditioner', basePower: 1500, variance: 0.08, standby: 12, cycleSec: 240, onFraction: 0.65 },
  fridge: { label: 'Refrigerator', basePower: 150, variance: 0.1, standby: 5, cycleSec: 120, onFraction: 0.45 },
  tv: { label: 'Television', basePower: 110, variance: 0.15, standby: 1 },
  washer: { label: 'Washing Machine', basePower: 500, variance: 0.4, standby: 2, cycleSec: 90, onFraction: 0.5 },
  water_heater: { label: 'Water Heater', basePower: 2000, variance: 0.03, standby: 0, cycleSec: 300, onFraction: 0.3 },
  lighting: { label: 'Lighting', basePower: 120, variance: 0.05, standby: 0 },
  computer: { label: 'Computer', basePower: 250, variance: 0.3, standby: 4 },
  kitchen: { label: 'Kitchen Appliance', basePower: 1200, variance: 0.1, standby: 3, cycleSec: 180, onFraction: 0.2 },
  heater: { label: 'Space Heater', basePower: 1800, variance: 0.05, standby: 0, cycleSec: 200, onFraction: 0.5 },
  server: { label: 'Server / IT Equipment', basePower: 3000, variance: 0.05, standby: 2800 },
  ev_charger: { label: 'EV Charger', basePower: 7200, variance: 0.02, standby: 0, cycleSec: 600, onFraction: 0.4 },
  other: { label: 'Other', basePower: 300, variance: 0.2, standby: 5 },
};

// Appliances already wired to each meter when the simulator starts.
const SEED = [
  {
    serialNumber: 'PRD-1001',
    apiKey: 'demo-key-1001',
    model: 'SimMeter Home 6',
    firmware: '1.4.2',
    channels: [
      { label: 'Air Conditioner', type: 'ac', basePower: 1800 },
      { label: 'Refrigerator', type: 'fridge' },
      { label: 'Television', type: 'tv' },
      { label: 'Washing Machine', type: 'washer' },
      { label: 'Water Heater', type: 'water_heater' },
      { label: 'Lighting Circuit', type: 'lighting', basePower: 240 },
    ],
  },
  {
    serialNumber: 'PRD-2001',
    apiKey: 'demo-key-2001',
    model: 'SimMeter Pro 8',
    firmware: '2.0.1',
    channels: [
      { label: 'Server Rack', type: 'server', basePower: 3200 },
      { label: 'Central AC', type: 'ac', basePower: 5500 },
      { label: 'Office Lighting', type: 'lighting', basePower: 900 },
      { label: 'Printers', type: 'other', basePower: 350 },
      { label: 'Coffee Machine', type: 'kitchen' },
      { label: 'Workstations', type: 'computer', basePower: 1500 },
      { label: 'Elevator', type: 'other', basePower: 4000 },
      { label: 'EV Charger', type: 'ev_charger' },
    ],
  },
  {
    serialNumber: 'PRD-3001',
    apiKey: 'demo-key-3001',
    model: 'SimMeter Home 4',
    firmware: '1.4.2',
    channels: [
      { label: 'Split AC', type: 'ac', basePower: 1200 },
      { label: 'Kitchen Sockets', type: 'kitchen', basePower: 600 },
      { label: 'Lighting', type: 'lighting', basePower: 150 },
      { label: 'Desktop PC', type: 'computer' },
    ],
  },
];

const startedAt = Date.now();
const meters = new Map();

function makeChannel(meter, { label, type, basePower }) {
  const t = PROFILES[type] ? type : 'other';
  const profile = PROFILES[t];
  meter.nextChannel += 1;
  return {
    ...profile,
    channel: `ch${meter.nextChannel}`,
    label: label || profile.label,
    type: t,
    basePower: Number(basePower) > 0 ? Number(basePower) : profile.basePower,
    state: 'on', // relay state: 'on' | 'off'
    phase: Math.random(), // de-synchronise duty cycles
    power: 0,
    energyKwh: 0,
    spikeUntil: 0,
  };
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveState() {
  const state = {};
  for (const m of meters.values()) {
    state[m.serialNumber] = {
      nextChannel: m.nextChannel,
      channels: m.channels.map((c) => ({
        channel: c.channel,
        label: c.label,
        type: c.type,
        basePower: c.basePower,
        state: c.state,
        energyKwh: c.energyKwh,
      })),
    };
  }
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

const saved = loadState();
for (const m of SEED) {
  const meter = { ...m, online: true, nextChannel: 0, channels: [] };
  const s = saved[m.serialNumber];
  if (s) {
    meter.channels = s.channels.map((c) => ({ ...makeChannel(meter, c), ...c }));
    meter.nextChannel = s.nextChannel;
  } else {
    meter.channels = m.channels.map((c) => {
      const ch = makeChannel(meter, c);
      ch.energyKwh = Math.round(Math.random() * 500 * 1000) / 1000; // lifetime counter
      return ch;
    });
  }
  meters.set(m.serialNumber, meter);
}
saveState();
// energy counters keep growing, so save them every minute too
setInterval(saveState, 60_000).unref();

function rand(variance) {
  return 1 + (Math.random() * 2 - 1) * variance;
}

function computePower(ch, nowMs) {
  if (ch.state === 'off') return 0;
  let running = true;
  if (ch.cycleSec) {
    const pos = ((nowMs / 1000) / ch.cycleSec + ch.phase) % 1;
    running = pos < ch.onFraction;
  }
  let p = running ? ch.basePower * rand(ch.variance) : ch.standby * rand(0.1);
  if (ch.spikeUntil > nowMs) p *= 3; // abnormal surge, used to test S13
  return Math.max(0, p);
}

// Advance the simulation once per second so energy counters accumulate.
const TICK_MS = 1000;
setInterval(() => {
  const now = Date.now();
  for (const meter of meters.values()) {
    for (const ch of meter.channels) {
      ch.power = computePower(ch, now);
      ch.energyKwh += (ch.power * TICK_MS) / 3_600_000 / 1000;
    }
  }
}, TICK_MS);

function round(n, d = 2) {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

function getMeter(serial) {
  return meters.get(serial);
}

function listMeters() {
  return [...meters.values()];
}

function voltageNow() {
  return round(NOMINAL_VOLTAGE * rand(0.01), 1);
}

function statusOf(meter) {
  return {
    serialNumber: meter.serialNumber,
    model: meter.model,
    firmware: meter.firmware,
    online: meter.online,
    channelCount: meter.channels.length,
    maxChannels: MAX_CHANNELS,
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    nominalVoltage: NOMINAL_VOLTAGE,
  };
}

function channelInfo(c) {
  return { channel: c.channel, label: c.label, type: c.type, ratedPower: c.basePower, state: c.state };
}

function channelsOf(meter) {
  return meter.channels.map(channelInfo);
}

// Pair a new sub-meter / smart plug. Returns null when the meter is full.
function addChannel(meter, { label, type, ratedPower }) {
  if (meter.channels.length >= MAX_CHANNELS) return null;
  const ch = makeChannel(meter, { label, type, basePower: ratedPower });
  ch.power = computePower(ch, Date.now());
  meter.channels.push(ch);
  saveState();
  return channelInfo(ch);
}

function removeChannel(meter, channel) {
  const i = meter.channels.findIndex((c) => c.channel === channel);
  if (i === -1) return false;
  meter.channels.splice(i, 1);
  saveState();
  return true;
}

function readingsOf(meter) {
  const voltage = voltageNow();
  const channels = meter.channels.map((c) => ({
    channel: c.channel,
    label: c.label,
    type: c.type,
    state: c.state,
    power: round(c.power, 1), // W
    current: round(c.power / voltage, 3), // A
    energyKwh: round(c.energyKwh, 3), // lifetime kWh
  }));
  const totalPower = channels.reduce((s, c) => s + c.power, 0);
  return {
    serialNumber: meter.serialNumber,
    timestamp: new Date().toISOString(),
    voltage,
    totalPower: round(totalPower, 1),
    totalCurrent: round(totalPower / voltage, 3),
    channels,
  };
}

module.exports = {
  PROFILES,
  saveState,
  getMeter,
  listMeters,
  statusOf,
  channelsOf,
  readingsOf,
  addChannel,
  removeChannel,
};
