// S7, S8, S9 – daily, monthly and yearly energy consumption reports
const repo = require('../data/repositories');
const db = require('../db');
const { localDate, addDays } = require('../time');

const TARIFF = Number(process.env.TARIFF_SAR_PER_KWH) || 0.18; // SAR per kWh (residential tariff)
const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
const cost = (kwh) => round(kwh * TARIFF, 2);
const pad = (n) => String(n).padStart(2, '0');
const daysInMonth = (y, m) => new Date(y, m, 0).getDate();
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// energy of every device and room of a building between two dates
function breakdown(buildingId, from, to) {
  const totals = new Map(repo.usage.devicesTotal(buildingId, from, to).map((r) => [r.device_id, r.kwh]));
  const devices = repo.devices.listByBuilding(buildingId).map((d) => ({
    id: d.id,
    name: d.name,
    type: d.type,
    roomName: d.room_name,
    kwh: round(totals.get(d.id) || 0),
  }));
  devices.sort((a, b) => b.kwh - a.kwh);
  const devicesKwh = devices.reduce((s, d) => s + d.kwh, 0);
  const rooms = new Map();
  for (const d of devices) rooms.set(d.roomName, round((rooms.get(d.roomName) || 0) + d.kwh));
  return {
    devices: devices.map((d) => ({ ...d, cost: cost(d.kwh), share: devicesKwh > 0 ? round((d.kwh / devicesKwh) * 100, 1) : 0 })),
    rooms: [...rooms].map(([name, kwh]) => ({ name, kwh, cost: cost(kwh) })).sort((a, b) => b.kwh - a.kwh),
  };
}

function sumDays(buildingId, from, to) {
  return repo.usage.buildingDays(buildingId, from, to).reduce((s, d) => s + d.kwh, 0);
}

// Average energy per day in a period (only days that have data), so a month
// that is still running can be compared fairly with a full month
function dayAverage(buildingId, from, to) {
  const days = repo.usage.buildingDays(buildingId, from, to);
  return days.length ? days.reduce((s, d) => s + d.kwh, 0) / days.length : null;
}

function changeOf(current, previous) {
  return current !== null && previous ? round((current / previous - 1) * 100, 1) : null;
}

// Energy per hour of one day, from the stored minute readings (kept 30 days)
function hourly(buildingId, date) {
  const start = new Date(`${date}T00:00:00`);
  const end = new Date(start.getTime() + 86400_000);
  const rows = db.all(
    `SELECT timestamp, consumption FROM energy_readings
      WHERE building_id = ? AND channel IS NULL AND timestamp >= ? AND timestamp < ?`,
    [buildingId, start.toISOString(), end.toISOString()]
  );
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: `${pad(h)}:00`, kwh: 0 }));
  for (const r of rows) hours[new Date(r.timestamp).getHours()].kwh += r.consumption / 60 / 1000; // 1-minute average W -> kWh
  return hours.map((h) => ({ ...h, kwh: round(h.kwh) }));
}

// S7 – one day
function daily(buildingId, date = localDate()) {
  const kwh = repo.usage.buildingDay(buildingId, date);
  const previous = repo.usage.buildingDays(buildingId, addDays(date, -7), addDays(date, -1));
  const average = previous.length ? previous.reduce((s, d) => s + d.kwh, 0) / previous.length : null;
  const hours = hourly(buildingId, date);
  const peak = hours.reduce((best, h) => (h.kwh > best.kwh ? h : best), { hour: null, kwh: 0 });
  return {
    type: 'daily',
    period: date,
    title: `Daily report for ${date}`,
    totalKwh: round(kwh),
    cost: cost(kwh),
    tariff: TARIFF,
    averageKwh: average === null ? null : round(average),
    changePct: average ? round((kwh / average - 1) * 100, 1) : null,
    peakHour: peak.kwh > 0 ? peak : null,
    series: hours.map((h) => ({ label: h.hour, kwh: h.kwh })),
    ...breakdown(buildingId, date, date),
  };
}

// S8 – one month ('YYYY-MM')
function monthly(buildingId, month = localDate().slice(0, 7)) {
  const [y, m] = month.split('-').map(Number);
  const from = `${month}-01`;
  const to = `${month}-${pad(daysInMonth(y, m))}`;
  const rows = new Map(repo.usage.buildingDays(buildingId, from, to).map((r) => [r.date, r.kwh]));
  const series = Array.from({ length: daysInMonth(y, m) }, (_, i) => {
    const date = `${month}-${pad(i + 1)}`;
    return { label: String(i + 1), date, kwh: rows.has(date) ? round(rows.get(date)) : null };
  });
  const withData = series.filter((d) => d.kwh !== null);
  const total = withData.reduce((s, d) => s + d.kwh, 0);
  const highest = withData.reduce((best, d) => (!best || d.kwh > best.kwh ? d : best), null);
  const prevMonth = m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
  const [py, pm] = prevMonth.split('-').map(Number);
  const prevTotal = sumDays(buildingId, `${prevMonth}-01`, `${prevMonth}-${pad(daysInMonth(py, pm))}`);
  const prevAverage = dayAverage(buildingId, `${prevMonth}-01`, `${prevMonth}-${pad(daysInMonth(py, pm))}`);
  return {
    type: 'monthly',
    period: month,
    title: `Monthly report for ${MONTHS[m - 1]} ${y}`,
    totalKwh: round(total),
    cost: cost(total),
    tariff: TARIFF,
    daysWithData: withData.length,
    averageDailyKwh: withData.length ? round(total / withData.length) : null,
    highestDay: highest ? { date: highest.date, kwh: highest.kwh } : null,
    previousKwh: round(prevTotal),
    // compared per day, because the current month may not be finished yet
    changePct: changeOf(withData.length ? total / withData.length : null, prevAverage),
    series,
    ...breakdown(buildingId, from, to),
  };
}

// S9 – one year ('YYYY')
function yearly(buildingId, year = localDate().slice(0, 4)) {
  const y = Number(year);
  const series = MONTHS.map((label, i) => {
    const mm = `${y}-${pad(i + 1)}`;
    const days = repo.usage.buildingDays(buildingId, `${mm}-01`, `${mm}-${pad(daysInMonth(y, i + 1))}`);
    return { label, month: mm, kwh: days.length ? round(days.reduce((s, d) => s + d.kwh, 0)) : null };
  });
  const withData = series.filter((d) => d.kwh !== null);
  const total = withData.reduce((s, d) => s + d.kwh, 0);
  const highest = withData.reduce((best, d) => (!best || d.kwh > best.kwh ? d : best), null);
  const prevTotal = sumDays(buildingId, `${y - 1}-01-01`, `${y - 1}-12-31`);
  const average = dayAverage(buildingId, `${y}-01-01`, `${y}-12-31`);
  const prevAverage = dayAverage(buildingId, `${y - 1}-01-01`, `${y - 1}-12-31`);
  return {
    type: 'yearly',
    period: String(y),
    title: `Yearly report for ${y}`,
    totalKwh: round(total),
    cost: cost(total),
    tariff: TARIFF,
    monthsWithData: withData.length,
    averageMonthlyKwh: withData.length ? round(total / withData.length) : null,
    highestMonth: highest ? { month: highest.month, kwh: highest.kwh } : null,
    previousKwh: round(prevTotal),
    changePct: changeOf(average, prevAverage),
    series,
    ...breakdown(buildingId, `${y}-01-01`, `${y}-12-31`),
  };
}

module.exports = { daily, monthly, yearly, TARIFF, cost };
