// End-to-end API tests for Sprint 1 and Sprint 2 (run with: npm test)
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServices, api, waitFor, sleep, SIM, METERS } = require('./helpers');

let services;
before(async () => {
  services = await startServices();
});
after(() => services?.stop());

async function newBuilding(name) {
  const r = await api.post('/buildings', { name, address: 'Test street' });
  assert.equal(r.status, 201);
  return r.body;
}

async function connectedBuilding(name, meter) {
  const b = await newBuilding(name);
  const r = await api.post(`/buildings/${b.id}/meter`, meter);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return b;
}

const meterChannels = async (meter) =>
  (await fetch(`${SIM}/api/v1/devices/${meter.serialNumber}/channels`, { headers: { 'X-API-Key': meter.apiKey } }).then((r) => r.json())).map(
    (c) => c.channel
  );

// ===================================================================== Sprint 1

describe('Sprint 1 – S3 Test building registration', () => {
  it('adds, lists, edits and deletes buildings', async () => {
    const b = await newBuilding('Villa');
    assert.equal(b.name, 'Villa');

    const list = await api.get('/buildings');
    assert.ok(list.body.some((x) => x.id === b.id && x.roomCount === 0 && x.meter === null));

    const upd = await api.put(`/buildings/${b.id}`, { name: 'Villa 2', address: 'New address' });
    assert.equal(upd.status, 200);
    assert.equal(upd.body.name, 'Villa 2');

    assert.equal((await api.del(`/buildings/${b.id}`)).status, 204);
    assert.equal((await api.get(`/buildings/${b.id}`)).status, 404);
  });

  it('rejects a building without a name', async () => {
    const r = await api.post('/buildings', { name: '  ' });
    assert.equal(r.status, 400);
  });
});

describe('Sprint 1 – S4 Test room management', () => {
  it('adds, renames and deletes rooms', async () => {
    const b = await newBuilding('Room test');
    const room = (await api.post(`/buildings/${b.id}/rooms`, { name: 'Kitchen' })).body;
    assert.equal(room.name, 'Kitchen');

    assert.equal((await api.post(`/buildings/${b.id}/rooms`, { name: 'kitchen' })).status, 409, 'duplicate names are rejected');

    const renamed = await api.put(`/rooms/${room.id}`, { name: 'Big Kitchen' });
    assert.equal(renamed.body.name, 'Big Kitchen');

    assert.equal((await api.del(`/rooms/${room.id}`)).status, 204);
    assert.equal((await api.get(`/buildings/${b.id}/rooms`)).body.length, 0);
  });
});

describe('Sprint 1 – S1 Test the connection end to end', () => {
  let b;
  before(async () => {
    b = await newBuilding('Connection test');
  });

  it('reports a wrong API key', async () => {
    const r = await api.post(`/buildings/${b.id}/meter/test`, { ...METERS.home, apiKey: 'wrong' });
    assert.equal(r.status, 502);
    assert.equal(r.body.code, 'UNAUTHORIZED');
  });

  it('reports an unknown serial number and an unreachable device', async () => {
    const r1 = await api.post(`/buildings/${b.id}/meter/test`, { ...METERS.home, serialNumber: 'NOPE' });
    assert.equal(r1.body.code, 'NOT_FOUND');
    const r2 = await api.post(`/buildings/${b.id}/meter/test`, { ...METERS.home, apiUrl: 'http://localhost:1' });
    assert.equal(r2.body.code, 'UNREACHABLE');
  });

  it('connects, then receives and stores readings', async () => {
    const test = await api.post(`/buildings/${b.id}/meter/test`, METERS.home);
    assert.equal(test.body.ok, true);
    assert.ok(test.body.channels.length > 0);

    const r = await api.post(`/buildings/${b.id}/meter`, METERS.home);
    assert.equal(r.status, 201);
    assert.equal(r.body.isConnected, true);

    const live = await waitFor(async () => {
      const d = (await api.get(`/buildings/${b.id}/consumption/live`)).body;
      return d.online && d.totalPower > 0 && d.history.length >= 2 && d;
    }, { message: 'live readings' });
    assert.equal(live.serialNumber, 'PRD-1001');
  });

  it('shows an error when the device goes offline and recovers', async () => {
    await api.post(`${SIM}/sim/devices/PRD-1001/online`, { online: false });
    const off = await waitFor(async () => {
      const d = (await api.get(`/buildings/${b.id}/consumption/live`)).body;
      return !d.online && d.error && d;
    }, { message: 'offline state' });
    assert.match(off.error, /offline/i);

    await api.post(`${SIM}/sim/devices/PRD-1001/online`, { online: true });
    await waitFor(async () => (await api.get(`/buildings/${b.id}/consumption/live`)).body.online, { message: 'recovery' });
  });

  it('does not allow one device in two buildings', async () => {
    const other = await newBuilding('Other');
    const r = await api.post(`/buildings/${other.id}/meter`, METERS.home);
    assert.equal(r.status, 409);
  });

  after(async () => {
    // keep PRD-1001 attached to this building for the S10 tests
    process.env.CONNECTED_BUILDING = String(b.id);
  });
});

describe('Sprint 1 – S10 Test device management', () => {
  let b, room1, room2;
  before(async () => {
    b = { id: Number(process.env.CONNECTED_BUILDING) };
    room1 = (await api.post(`/buildings/${b.id}/rooms`, { name: 'Living' })).body;
    room2 = (await api.post(`/buildings/${b.id}/rooms`, { name: 'Bedroom' })).body;
  });

  it('adds a device linked to an existing channel and links readings to it', async () => {
    const d = await api.post(`/rooms/${room1.id}/devices`, { name: 'AC', type: 'ac', channel: 'ch1' });
    assert.equal(d.status, 201);
    assert.equal(d.body.channel, 'ch1');
    const dup = await api.post(`/rooms/${room2.id}/devices`, { name: 'AC 2', type: 'ac', channel: 'ch1' });
    assert.equal(dup.status, 409, 'a channel can be linked once');

    await waitFor(async () => {
      const live = (await api.get(`/buildings/${b.id}/consumption/live`)).body;
      const dev = live.devices.find((x) => x.id === d.body.id);
      return dev && dev.metered && dev.power !== null;
    }, { message: 'device power' });
  });

  it('pairs a new channel so the same appliance type can be in every room', async () => {
    const a = await api.post(`/rooms/${room2.id}/devices`, { name: 'Bedroom AC', type: 'ac', channel: 'new' });
    assert.equal(a.status, 201);
    assert.ok(a.body.provisioned);
    assert.ok((await meterChannels(METERS.home)).includes(a.body.channel));

    // edit: rename and move to another room
    const moved = await api.put(`/devices/${a.body.id}`, { name: 'Guest AC', type: 'ac', channel: a.body.channel, roomId: room1.id });
    assert.equal(moved.body.name, 'Guest AC');
    assert.equal(moved.body.room_id, room1.id);

    // delete: the channel is removed from the meter again
    assert.equal((await api.del(`/devices/${a.body.id}`)).status, 204);
    assert.ok(!(await meterChannels(METERS.home)).includes(a.body.channel));
  });

  it('adds an unmetered device and validates input', async () => {
    const lamp = await api.post(`/rooms/${room2.id}/devices`, { name: 'Lamp', type: 'lighting' });
    assert.equal(lamp.status, 201);
    assert.equal(lamp.body.channel, null);
    assert.equal((await api.post(`/rooms/${room2.id}/devices`, { name: '' })).status, 400);
    assert.equal((await api.post(`/rooms/${room2.id}/devices`, { name: 'X', type: 'spaceship' })).status, 400);
  });
});

// ===================================================================== Sprint 2

describe('Sprint 2 – S2 Test the real-time dashboard', () => {
  let id;
  before(async () => {
    // reuse the Sprint 1 building, or set one up when Sprint 2 runs on its own
    id = Number(process.env.CONNECTED_BUILDING);
    if (!id) {
      id = (await connectedBuilding('Dashboard test', METERS.home)).id;
      for (const name of ['Living', 'Bedroom']) await api.post(`/buildings/${id}/rooms`, { name });
    }
  });

  it('updates the readings automatically', async () => {
    await waitFor(async () => (await api.get(`/buildings/${id}/consumption/live`)).body.online, { message: 'first reading' });
    const first = (await api.get(`/buildings/${id}/consumption/live`)).body;
    await sleep(1000);
    const second = (await api.get(`/buildings/${id}/consumption/live`)).body;
    assert.notEqual(first.timestamp, second.timestamp, 'timestamp moves forward');
    assert.ok(second.history.length > first.history.length, 'history grows');
    assert.ok(Array.isArray(second.rooms) && second.rooms.length === 2);
    await waitFor(async () => (await api.get(`/buildings/${id}/consumption/live`)).body.usage.todayKwh > 0, {
      message: "today's energy to accumulate",
    });
  });
});

describe('Sprint 2 – S5 Test checking a specific component', () => {
  let b, ac;
  before(async () => {
    b = await connectedBuilding('Office', METERS.office);
    const room = (await api.post(`/buildings/${b.id}/rooms`, { name: 'Server room' })).body;
    ac = (await api.post(`/rooms/${room.id}/devices`, { name: 'Server Rack', type: 'server', channel: 'ch1' })).body;
    process.env.OFFICE_BUILDING = String(b.id);
  });

  it('shows the live consumption of the selected device', async () => {
    const d = await waitFor(async () => {
      const r = (await api.get(`/devices/${ac.id}`)).body;
      return r.live && r.todayKwh > 0 && r;
    }, { message: 'device live data' });
    assert.equal(d.name, 'Server Rack');
    assert.ok(d.live.power > 0);
  });

  it('shows the consumption history of the selected device', async () => {
    const hour = (await api.get(`/devices/${ac.id}/consumption?range=hour`)).body;
    assert.equal(hour.unit, 'W');
    assert.ok(hour.points.length >= 1 && hour.points[0].power > 0);

    await api.post(`/buildings/${b.id}/usage/generate-history`, { days: 10 });
    const month = (await api.get(`/devices/${ac.id}/consumption?range=month`)).body;
    assert.equal(month.unit, 'kWh');
    assert.equal(month.points.length, 30);
    assert.equal(month.points.filter((p) => p.kwh !== null).length, 11, '10 previous days + today');
  });

  it('returns 404 for an unknown device', async () => {
    assert.equal((await api.get('/devices/999999')).status, 404);
  });
});

describe('Sprint 2 – S11 Test the device consumption view', () => {
  it('lists every device sorted from highest to lowest consumption', async () => {
    const id = Number(process.env.OFFICE_BUILDING);
    const room = (await api.get(`/buildings/${id}/rooms`)).body[0];
    for (const [name, channel] of [['Lights', 'ch3'], ['Printers', 'ch4'], ['Workstations', 'ch6']]) {
      await api.post(`/rooms/${room.id}/devices`, { name, type: 'other', channel });
    }
    await api.post(`/buildings/${id}/usage/generate-history`, { days: 7 });

    for (const period of ['today', '7d', '30d']) {
      const r = (await api.get(`/buildings/${id}/devices/consumption?period=${period}`)).body;
      assert.equal(r.devices.length, 4);
      const kwh = r.devices.map((d) => d.kwh);
      assert.deepEqual(kwh, [...kwh].sort((a, b) => b - a), `${period} sorted descending`);
      if (period !== 'today') {
        const share = r.devices.reduce((s, d) => s + d.share, 0);
        assert.ok(Math.abs(share - 100) < 1, 'shares add up to 100%');
      }
    }
  });
});

describe('Sprint 2 – S14 Test the sudden increase notification', () => {
  let b;
  before(async () => {
    b = await connectedBuilding('Apartment', METERS.flat);
    await waitFor(async () => (await api.get(`/buildings/${b.id}/consumption/live`)).body.usage.todayKwh > 0, {
      message: 'usage today',
    });
  });

  const alertsFor = async () => (await api.get(`/alerts?buildingId=${b.id}`)).body.filter((a) => a.type === 'sudden_increase');

  it('calculates the average daily usage of the previous days', async () => {
    const none = (await api.get(`/buildings/${b.id}/usage/daily`)).body;
    assert.equal(none.averageKwh, null, 'no average without history');

    await api.post(`/buildings/${b.id}/usage/generate-history`, { days: 7, dailyKwh: 20 });
    const stats = (await api.get(`/buildings/${b.id}/usage/daily?days=14`)).body;
    assert.equal(stats.previousDays, 7);
    assert.ok(stats.averageKwh > 20 * 0.85 && stats.averageKwh < 20 * 1.15, `average ${stats.averageKwh}`);
    assert.equal(stats.days.length, 14);
    assert.equal(stats.days.at(-1).date, stats.today);
  });

  it('does not notify while usage is normal', async () => {
    await sleep(1500);
    assert.equal((await alertsFor()).length, 0);
  });

  it('notifies once when the daily usage is significantly higher', async () => {
    // previous days were tiny, so today's usage is far above the average
    await api.post(`/buildings/${b.id}/usage/generate-history`, { days: 5, dailyKwh: 0.00001 });
    const [alert] = await waitFor(async () => {
      const a = await alertsFor();
      return a.length && a;
    }, { timeout: 20000, message: 'sudden increase alert' });
    assert.match(alert.message, /Sudden increase in "Apartment"/);
    assert.equal(alert.isRead, false);

    await sleep(1500);
    assert.equal((await alertsFor()).length, 1, 'only one notification per day');

    const before = (await api.get('/alerts/unread-count')).body.count;
    assert.equal((await api.post(`/alerts/${alert.id}/read`)).status, 200);
    assert.equal((await api.get('/alerts/unread-count')).body.count, before - 1);
  });
});

// ===================================================================== Sprint 3

// Sprint 3 uses the office building of Sprint 2, or sets one up when it runs on its own
async function officeBuilding() {
  if (process.env.OFFICE_BUILDING) return Number(process.env.OFFICE_BUILDING);
  const b = await connectedBuilding('Office', METERS.office);
  const room = (await api.post(`/buildings/${b.id}/rooms`, { name: 'Server room' })).body;
  for (const [name, type, channel] of [['Server Rack', 'server', 'ch1'], ['Lights', 'other', 'ch3'], ['Printers', 'other', 'ch4'], ['Workstations', 'other', 'ch6']]) {
    await api.post(`/rooms/${room.id}/devices`, { name, type, channel });
  }
  await waitFor(async () => (await api.get(`/buildings/${b.id}/consumption/live`)).body.online, { message: 'office online' });
  process.env.OFFICE_BUILDING = String(b.id);
  return b.id;
}

describe('Sprint 3 – Test log in and register', () => {
  const email = `user${Date.now()}@example.com`;

  it('registers a new user and logs in with the same email and password', async () => {
    const reg = await api.post('/auth/register', { name: 'Ahmed', email, password: 'pass1234' });
    assert.equal(reg.status, 201);
    assert.ok(reg.body.token);
    const login = await api.post('/auth/login', { email, password: 'pass1234' });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.email, email);
  });

  it('rejects a wrong password, a duplicate email and requests without login', async () => {
    assert.equal((await api.post('/auth/login', { email, password: 'wrong' })).status, 401);
    assert.equal((await api.post('/auth/register', { name: 'X', email, password: 'pass1234' })).status, 409);
    assert.equal((await api.as(null).get('/buildings')).status, 401);
  });

  it('shows each user only their own buildings', async () => {
    await officeBuilding();
    const other = (await api.post('/auth/register', { name: 'Other', email: `o${Date.now()}@example.com`, password: 'pass1234' })).body.token;
    const mine = (await api.get('/buildings')).body;
    assert.ok(mine.length > 0);
    assert.equal((await api.as(other).get('/buildings')).body.length, 0);
    assert.equal((await api.as(other).get(`/buildings/${mine[0].id}`)).status, 404);
  });
});

describe('Sprint 3 – S7, S8, S9 Test the daily, monthly and yearly reports', () => {
  let id;
  before(async () => {
    id = await officeBuilding();
    await api.post(`/buildings/${id}/usage/generate-history`, { days: 60, dailyKwh: 100 });
  });

  it('creates the daily report with hourly usage, devices and cost', async () => {
    const y = new Date(Date.now() - 86400000);
    const yesterday = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
    const r = (await api.get(`/buildings/${id}/reports/daily?date=${yesterday}`)).body;
    assert.equal(r.type, 'daily');
    assert.equal(r.series.length, 24);
    assert.ok(r.totalKwh > 0);
    assert.equal(r.cost, Math.round(r.totalKwh * r.tariff * 100) / 100);
    assert.ok(r.averageKwh > 85 && r.averageKwh < 115);
    assert.ok(r.devices.length === 4 && r.rooms.length === 1);
  });

  it('creates the monthly report with one value per day', async () => {
    // last month is fully covered by the 60 days of generated history,
    // so the test gives the same result on any day of the month
    const today = new Date();
    const first = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const month = `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}`;
    const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const r = (await api.get(`/buildings/${id}/reports/monthly?month=${month}`)).body;
    assert.equal(r.series.length, days);
    assert.equal(r.daysWithData, days);
    const sum = r.series.reduce((s, d) => s + (d.kwh || 0), 0);
    assert.ok(Math.abs(sum - r.totalKwh) < 0.05);
    assert.ok(r.highestDay && r.previousKwh > 0);
  });

  it('creates the yearly report with one value per month and rejects bad dates', async () => {
    const r = (await api.get(`/buildings/${id}/reports/yearly`)).body;
    assert.equal(r.series.length, 12);
    assert.ok(r.monthsWithData >= 1 && r.totalKwh > 0);
    assert.equal((await api.get(`/buildings/${id}/reports/monthly?month=2026-1`)).status, 400);
    assert.equal((await api.get(`/buildings/${id}/reports/monthly?month=2026-13`)).status, 400);
    assert.equal((await api.get(`/buildings/${id}/reports/daily?date=2026-02-31`)).status, 400);
    assert.equal((await api.get(`/buildings/${id}/reports/yearly?year=26`)).status, 400);
  });
});

describe('Sprint 3 – S12 Test the monthly consumption prediction', () => {
  it('predicts the consumption by the end of the month', async () => {
    const id = await officeBuilding();
    const p = (await api.get(`/buildings/${id}/prediction`)).body;
    assert.equal(p.available, true);
    const today = new Date();
    const days = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
    assert.equal(p.series.length, days);
    assert.ok(p.predictedKwh >= p.usedSoFarKwh);
    // about 100 kWh a day was generated, so the month should be close to 100 x days
    assert.ok(p.predictedKwh > days * 100 * 0.8 && p.predictedKwh < days * 100 * 1.2, `predicted ${p.predictedKwh}`);
  });

  it('says when there is not enough data', async () => {
    const b = (await api.post('/buildings', { name: 'Empty' })).body;
    const p = (await api.get(`/buildings/${b.id}/prediction`)).body;
    assert.equal(p.available, false);
  });
});

describe('Sprint 3 – S6 Test the recommendations', () => {
  it('gives recommendations with an estimated saving', async () => {
    const id = await officeBuilding();
    const r = (await api.get(`/buildings/${id}/recommendations`)).body;
    assert.ok(r.recommendations.length >= 2, JSON.stringify(r, null, 1));
    for (const rec of r.recommendations) {
      assert.ok(rec.title && rec.message && ['high', 'medium', 'low'].includes(rec.priority));
      assert.ok(rec.savingKwh >= 0);
    }
    assert.ok(r.recommendations.some((x) => x.category === 'Biggest consumer'));
  });
});

describe('Sprint 3 – S13 Test turning off a device with abnormal current', () => {
  it('turns the device off automatically and notifies the user', async () => {
    const id = await officeBuilding();
    const dev = (await api.get(`/buildings/${id}/consumption/live`)).body.devices.find((d) => d.channel === 'ch3');
    await fetch(`${SIM}/sim/devices/${METERS.office.serialNumber}/channels/ch3/spike`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seconds: 3 }),
    });
    const alert = await waitFor(async () => (await api.get(`/alerts?buildingId=${id}`)).body.find((a) => a.type === 'device_turned_off'), {
      timeout: 20000,
      message: 'turned off alert',
    });
    assert.match(alert.message, /turned off automatically/);
    await waitFor(async () => (await api.get(`/buildings/${id}/consumption/live`)).body.devices.find((d) => d.id === dev.id).status === 'off', {
      message: 'device off',
    });
    // the user can turn it on again after the surge is over
    await sleep(3000);
    assert.equal((await api.post(`/devices/${dev.id}/power`, { on: true })).status, 200);
  });

  it('does not turn off devices that work normally', async () => {
    const id = Number(process.env.OFFICE_BUILDING);
    await sleep(1500);
    const off = (await api.get(`/alerts?buildingId=${id}`)).body.filter((a) => a.type === 'device_turned_off');
    assert.equal(off.length, 1, JSON.stringify((await api.get(`/alerts?buildingId=${id}`)).body.map((a) => a.message)));
  });
});
