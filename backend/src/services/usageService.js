// Daily usage analysis – S14 Sudden increase notification.
// The average daily usage of the previous days is compared with today's usage;
// when today is significantly higher the user is notified (once per day).
const repo = require('../data/repositories');
const notifications = require('./notificationService');
const { localDate, addDays, startOfLocalDay } = require('../time');

const PREVIOUS_DAYS = Number(process.env.AVERAGE_DAYS) || 7; // days used for the average
const MIN_DAYS = Number(process.env.MIN_HISTORY_DAYS) || 3; // need this many days before alerting
const FACTOR = Number(process.env.SUDDEN_INCREASE_FACTOR) || 1.5; // 1.5 = 50 % above average
const CHECK_EVERY_MS = 10_000;

const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
const fmtKwh = (n) => (n >= 1 ? n.toFixed(2) : n >= 0.001 ? n.toFixed(3) : n.toPrecision(2));

// Raw numbers (unrounded) used for the decision; rounded copies for display.
function computeStats(buildingId) {
  const today = localDate();
  const previous = repo.usage.buildingDays(buildingId, addDays(today, -PREVIOUS_DAYS), addDays(today, -1));
  const average = previous.length >= MIN_DAYS ? previous.reduce((s, d) => s + d.kwh, 0) / previous.length : null;
  const todayKwh = repo.usage.buildingDay(buildingId, today);
  return { today, todayKwh, average, previousDays: previous.length };
}

function dailyStats(buildingId) {
  const { today, todayKwh, average, previousDays } = computeStats(buildingId);
  return {
    today,
    todayKwh: round(todayKwh),
    averageKwh: average === null ? null : round(average, 4),
    previousDays,
    factor: FACTOR,
    thresholdKwh: average === null ? null : round(average * FACTOR, 4),
    ratio: average ? round(todayKwh / average, 2) : null,
  };
}

const lastCheck = new Map();

function checkSuddenIncrease(buildingId, { force = false } = {}) {
  const now = Date.now();
  if (!force && now - (lastCheck.get(buildingId) || 0) < CHECK_EVERY_MS) return null;
  lastCheck.set(buildingId, now);

  const { todayKwh, average, previousDays } = computeStats(buildingId);
  if (average === null || todayKwh <= average * FACTOR) return null;
  if (repo.alerts.existsSince(buildingId, 'sudden_increase', startOfLocalDay().toISOString())) return null;

  const building = repo.buildings.get(buildingId);
  if (!building) return null;
  const above =
    average > 0 ? `${Math.round((todayKwh / average - 1) * 100)}% above` : 'far above';
  return notifications.notify({
    buildingId,
    type: 'sudden_increase',
    message:
      `Sudden increase in "${building.name}": today's usage is ${fmtKwh(todayKwh)} kWh, ` +
      `${above} the daily average of ${fmtKwh(average)} kWh over the previous ${previousDays} days.`,
  });
}

// Daily series for charts: one entry per day (kwh = null when no data)
function dailySeries(buildingId, days) {
  const today = localDate();
  const from = addDays(today, -(days - 1));
  const rows = new Map(repo.usage.buildingDays(buildingId, from, today).map((r) => [r.date, r.kwh]));
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(from, i);
    return { date, kwh: rows.has(date) ? round(rows.get(date)) : null };
  });
}

function deviceDailySeries(deviceId, days) {
  const today = localDate();
  const from = addDays(today, -(days - 1));
  const rows = new Map(repo.usage.deviceDays(deviceId, from, today).map((r) => [r.date, r.kwh]));
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(from, i);
    return { date, kwh: rows.has(date) ? round(rows.get(date)) : null };
  });
}

// ---- Demo data: fill previous days so averages and alerts can be tried at once ----
const TYPICAL_HOURS = {
  ac: 10, fridge: 10, tv: 5, washer: 1, water_heater: 3, lighting: 6, computer: 6,
  kitchen: 1, heater: 5, server: 24, ev_charger: 3, other: 4,
};
const DEFAULT_POWER = { ac: 1500, fridge: 150, tv: 110, washer: 500, water_heater: 2000, lighting: 120, computer: 250, kitchen: 1200, heater: 1800, server: 3000, ev_charger: 7200, other: 300 };

function generateHistory(buildingId, { days = 14, dailyKwh = null } = {}) {
  const devices = repo.devices.listByBuilding(buildingId).filter((d) => d.channel); // metered devices only
  const typical = devices.map((d) => ({
    id: d.id,
    kwh: ((d.rated_power || DEFAULT_POWER[d.type] || 300) * (TYPICAL_HOURS[d.type] ?? 4)) / 1000,
  }));
  const deviceSum = typical.reduce((s, d) => s + d.kwh, 0);
  // devices make ~85 % of the building's usage; the rest is unmetered loads
  const buildingBase = dailyKwh ?? (deviceSum > 0 ? deviceSum / 0.85 : 20);
  const scale = deviceSum > 0 ? (buildingBase * 0.85) / deviceSum : 0;

  const today = localDate();
  repo.usage.clearBefore(buildingId, today);
  repo.readings.removeTotalsBefore(buildingId, startOfLocalDay().toISOString());
  for (let i = days; i >= 1; i--) {
    const date = addDays(today, -i);
    const dayFactor = 0.85 + Math.random() * 0.3; // ±15 % day-to-day variation
    const dayKwh = round(buildingBase * dayFactor);
    repo.usage.setBuilding(buildingId, date, dayKwh);
    for (const d of typical) repo.usage.setDevice(d.id, date, round(d.kwh * scale * dayFactor * (0.9 + Math.random() * 0.2)));
    if (i <= 7) addMinuteReadings(buildingId, date, dayKwh); // hourly detail for the daily report
  }
  lastCheck.delete(buildingId);
  return { days, averageKwh: round(buildingBase) };
}

// Building total per minute for one demo day, following a typical daily profile
// (low at night, higher in the afternoon and evening). The minutes add up to dayKwh.
const HOUR_WEIGHT = [2, 1.8, 1.7, 1.6, 1.6, 1.8, 2.4, 3, 3.4, 3.6, 3.9, 4.3, 4.8, 5.2, 5.4, 5.3, 5, 5, 5.2, 5.4, 5.1, 4.4, 3.4, 2.6];
function addMinuteReadings(buildingId, date, dayKwh) {
  const total = HOUR_WEIGHT.reduce((a, b) => a + b, 0);
  const [y, m, d] = date.split('-').map(Number);
  const rows = [];
  for (let h = 0; h < 24; h++) {
    const avgW = ((dayKwh * HOUR_WEIGHT[h]) / total) * 1000; // kWh in this hour -> average W
    for (let min = 0; min < 60; min++) {
      const w = round(avgW * (0.9 + Math.random() * 0.2), 1);
      rows.push({ buildingId, channel: null, deviceId: null, timestamp: new Date(y, m - 1, d, h, min).toISOString(), consumption: w, current: round(w / 230, 3) });
    }
  }
  repo.readings.insertMany(rows);
}

function clearHistory(buildingId) {
  repo.readings.removeTotalsBefore(buildingId, startOfLocalDay().toISOString());
  repo.usage.clearBefore(buildingId, localDate());
  lastCheck.delete(buildingId);
}

module.exports = { dailyStats, checkSuddenIncrease, dailySeries, deviceDailySeries, generateHistory, clearHistory, PREVIOUS_DAYS };
