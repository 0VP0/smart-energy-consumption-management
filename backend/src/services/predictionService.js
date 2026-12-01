// S12 – prediction of the building's consumption by the end of the current month.
// The daily rate combines the usage of this month with the usage of the previous months:
//   rate = 0.7 x (average day this month) + 0.3 x (average day in the previous 2 months)
//   prediction = energy used so far this month + rate x days left (today counts as left
//   until it has used more than the rate).
const repo = require('../data/repositories');
const { localDate, addDays } = require('../time');
const { cost } = require('./reportService');

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const pad = (n) => String(n).padStart(2, '0');
const daysInMonth = (y, m) => new Date(y, m, 0).getDate();
const avg = (rows) => (rows.length ? rows.reduce((s, r) => s + r.kwh, 0) / rows.length : null);

function predictMonth(buildingId, today = localDate()) {
  const [y, m, d] = today.split('-').map(Number);
  const month = `${y}-${pad(m)}`;
  const total = daysInMonth(y, m);
  const completed = repo.usage.buildingDays(buildingId, `${month}-01`, addDays(today, -1)); // finished days of this month
  const todayKwh = repo.usage.buildingDay(buildingId, today);
  const earlier = repo.usage.buildingDays(buildingId, addDays(`${month}-01`, -61), addDays(`${month}-01`, -1)); // previous 2 months

  const thisAvg = avg(completed);
  const prevAvg = avg(earlier);
  let rate = null;
  let basis;
  if (thisAvg !== null && prevAvg !== null) {
    rate = 0.7 * thisAvg + 0.3 * prevAvg;
    basis = `${completed.length} day(s) of this month and ${earlier.length} day(s) of the previous months`;
  } else if (thisAvg !== null) {
    rate = thisAvg;
    basis = `${completed.length} day(s) of this month`;
  } else if (prevAvg !== null) {
    rate = prevAvg;
    basis = `${earlier.length} day(s) of the previous months`;
  }

  const usedSoFar = completed.reduce((s, r) => s + r.kwh, 0) + todayKwh;
  const lastMonthFrom = addDays(`${month}-01`, -1).slice(0, 7);
  const [ly, lm] = lastMonthFrom.split('-').map(Number);
  const lastMonthKwh = repo.usage
    .buildingDays(buildingId, `${lastMonthFrom}-01`, `${lastMonthFrom}-${pad(daysInMonth(ly, lm))}`)
    .reduce((s, r) => s + r.kwh, 0);

  if (rate === null) {
    return { month, available: false, reason: 'Not enough data yet. The prediction needs at least one full day of readings.', usedSoFarKwh: round(usedSoFar, 3) };
  }

  const daysLeftAfterToday = total - d;
  const predicted = usedSoFar - todayKwh + Math.max(todayKwh, rate) + rate * daysLeftAfterToday;

  // cumulative actual usage per day, then the forecast line to the end of the month
  const byDate = new Map(completed.map((r) => [r.date, r.kwh]));
  let cum = 0;
  const series = [];
  for (let i = 1; i <= total; i++) {
    const date = `${month}-${pad(i)}`;
    if (i < d) {
      cum += byDate.get(date) || 0;
      series.push({ day: i, actual: round(cum), forecast: null });
    } else {
      if (i === d) {
        series.push({ day: i, actual: round(cum + todayKwh), forecast: round(cum + Math.max(todayKwh, rate)) });
        cum += Math.max(todayKwh, rate);
      } else {
        cum += rate;
        series.push({ day: i, actual: null, forecast: round(cum) });
      }
    }
  }

  return {
    month,
    available: true,
    basis,
    dailyRateKwh: round(rate, 3),
    usedSoFarKwh: round(usedSoFar, 3),
    predictedKwh: round(predicted),
    predictedCost: cost(predicted),
    lastMonthKwh: round(lastMonthKwh),
    changePct: lastMonthKwh > 0 ? round((predicted / lastMonthKwh - 1) * 100, 1) : null,
    daysLeft: total - d + 1,
    series,
  };
}

module.exports = { predictMonth };
