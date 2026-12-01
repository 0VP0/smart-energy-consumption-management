// S6 – recommendations to use energy more efficiently.
// Rules look at the last 7 days of usage, the live readings and the monthly prediction,
// and each recommendation says what to do and how much it could save per month.
const repo = require('../data/repositories');
const usageService = require('./usageService');
const prediction = require('./predictionService');
const { cost } = require('./reportService');
const applianceTypes = require('../applianceTypes');
const { localDate, addDays } = require('../time');

const DEFAULT_POWER = new Map(applianceTypes.map((t) => [t.type, t.defaultPower]));
const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

// tips per appliance type: share of the device's energy that the tip usually saves
const TYPE_TIPS = {
  ac: { share: 0.12, title: 'Raise the air conditioner setting', text: 'Set it to 24°C and clean the filter every month. Each degree higher saves about 6% of its cooling energy.' },
  water_heater: { share: 0.1, title: 'Lower the water heater temperature', text: 'Set it to about 50°C and use a timer so it only heats water before the times you need it.' },
  lighting: { share: 0.15, title: 'Switch off unused lights', text: 'Turn off the lights in empty rooms and use LED bulbs, which use much less energy than old bulbs.' },
  fridge: { share: 0.08, title: 'Check the refrigerator settings', text: 'Keep it at 3 to 5°C, keep the door closed, and leave space behind it so it does not overwork.' },
  washer: { share: 0.2, title: 'Wash full loads with cold water', text: 'Run the washing machine with full loads and use cold or warm water instead of hot water.' },
  heater: { share: 0.12, title: 'Use the heater for less time', text: 'Close the doors of the heated room and turn the heater off when nobody is in the room.' },
  computer: { share: 0.1, title: 'Use power saving on computers', text: 'Turn on sleep mode and switch the computer off at night.' },
  tv: { share: 0.1, title: 'Turn the TV off completely', text: 'Switch the TV off at the plug when nobody is watching instead of leaving it on standby.' },
  server: { share: 0.1, title: 'Reduce the load of the servers', text: 'Turn off servers that are not used, combine small services on fewer machines, and keep the server room cool but not colder than needed.' },
  kitchen: { share: 0.1, title: 'Use kitchen appliances efficiently', text: 'Use the right size appliance for the job and switch kettles and ovens off as soon as they finish.' },
  ev_charger: { share: 0.05, title: 'Charge the car at night', text: 'Charge the car late at night when the demand on the grid is low, and stop charging when the battery reaches about 80%.' },
  other: { share: 0.1, title: 'Switch off devices that are not needed', text: 'Turn off or unplug devices when they are not in use, especially at night and on weekends.' },
};
const ALWAYS_ON = new Set(['fridge', 'server']);

function generate(buildingId) {
  const today = localDate();
  const from = addDays(today, -6);
  const totals = new Map(repo.usage.devicesTotal(buildingId, from, today).map((r) => [r.device_id, r.kwh]));
  const devices = repo.devices.listByBuilding(buildingId).map((d) => ({ ...d, weekKwh: totals.get(d.id) || 0 }));
  const devicesWeek = devices.reduce((s, d) => s + d.weekKwh, 0);
  const recs = [];
  const add = (r) => recs.push({ ...r, savingKwh: round(r.savingKwh || 0), savingCost: cost(r.savingKwh || 0) });

  // 1. the device that uses most of the energy
  const top = [...devices].sort((a, b) => b.weekKwh - a.weekKwh)[0];
  if (top && devicesWeek > 0 && top.weekKwh / devicesWeek >= 0.3) {
    const share = Math.round((top.weekKwh / devicesWeek) * 100);
    const base = { id: `top-${top.id}`, category: 'Biggest consumer', priority: 'high', deviceId: top.id, title: `${top.name} uses most of your energy` };
    if (ALWAYS_ON.has(top.type)) {
      // devices that must stay on: save by making them work less hard
      const monthKwh = (top.weekKwh / 7) * 30;
      add({
        ...base,
        message: `${top.name} (${top.room_name}) used ${share}% of the energy of your devices in the last 7 days. It has to stay on, so check its settings and condition. A 5% lower load would save about ${round(monthKwh * 0.05)} kWh per month.`,
        savingKwh: monthKwh * 0.05,
      });
    } else {
      const kw = (top.rated_power || DEFAULT_POWER.get(top.type) || 300) / 1000;
      add({
        ...base,
        message: `${top.name} (${top.room_name}) used ${share}% of the energy of your devices in the last 7 days. Using it one hour less every day would save about ${round(kw * 30)} kWh per month.`,
        savingKwh: kw * 30,
      });
    }
  }

  // 2. tips for the types of devices the user has, ordered by their usage
  const seen = new Set();
  for (const d of [...devices].sort((a, b) => b.weekKwh - a.weekKwh)) {
    const tip = TYPE_TIPS[d.type];
    if (!tip || seen.has(d.type) || d.weekKwh <= 0) continue;
    seen.add(d.type);
    const monthKwh = (devices.filter((x) => x.type === d.type).reduce((s, x) => s + x.weekKwh, 0) / 7) * 30;
    add({ id: `tip-${d.type}`, category: 'Device tip', priority: monthKwh * tip.share >= 10 ? 'medium' : 'low', title: tip.title, message: tip.text, savingKwh: monthKwh * tip.share });
  }

  // 3. devices that are on but only drawing standby power
  const live = require('./energyService').getCurrentConsumption(buildingId);
  for (const d of live.devices || []) {
    const rated = devices.find((x) => x.id === d.id)?.rated_power || DEFAULT_POWER.get(d.type) || 300;
    if (d.status === 'on' && d.power > 0 && d.power < rated * 0.1 && d.type !== 'fridge' && d.type !== 'server') {
      add({
        id: `standby-${d.id}`,
        category: 'Standby power',
        priority: 'low',
        deviceId: d.id,
        title: `${d.name} is on standby`,
        message: `${d.name} (${d.roomName}) is drawing ${Math.round(d.power)} W while it is not in use. Unplug it or use a smart plug to cut this power.`,
        savingKwh: (d.power * 24 * 30) / 1000,
      });
    }
  }

  // 4. today is much higher than usual
  const stats = usageService.dailyStats(buildingId);
  if (stats.ratio && stats.ratio >= 1.2) {
    add({
      id: 'today-high',
      category: 'Usage today',
      priority: 'high',
      title: 'Your usage today is higher than usual',
      message: `Today you used ${stats.todayKwh} kWh, which is ${Math.round((stats.ratio - 1) * 100)}% above your daily average. Check the devices list to find what is running more than usual.`,
      savingKwh: Math.max(0, stats.todayKwh - stats.averageKwh),
    });
  }

  // 5. this month is heading above last month
  const p = prediction.predictMonth(buildingId);
  if (p.available && p.changePct !== null && p.changePct >= 10) {
    add({
      id: 'month-high',
      category: 'Monthly forecast',
      priority: 'medium',
      title: 'This month is heading above last month',
      message: `We expect about ${p.predictedKwh} kWh this month, ${p.changePct}% more than last month. Following the tips above can bring it back down.`,
      savingKwh: Math.max(0, p.predictedKwh - p.lastMonthKwh),
    });
  }

  if (!recs.length) {
    add({
      id: 'general',
      category: 'General',
      priority: 'low',
      title: 'Not enough data yet',
      message: 'Connect a power reading device and add your devices. Recommendations appear after the system collects some usage.',
      savingKwh: 0,
    });
  }

  const order = { high: 0, medium: 1, low: 2 };
  recs.sort((a, b) => order[a.priority] - order[b.priority] || b.savingKwh - a.savingKwh);
  return {
    generatedAt: new Date().toISOString(),
    totalSavingKwh: round(recs.reduce((s, r) => s + r.savingKwh, 0)),
    totalSavingCost: cost(recs.reduce((s, r) => s + r.savingKwh, 0)),
    recommendations: recs,
  };
}

module.exports = { generate };
