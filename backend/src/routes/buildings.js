// S3 Register buildings, S1 Connect power reading device, S2 Real-time consumption
const express = require('express');
const repo = require('../data/repositories');
const energy = require('../services/energyService');
const client = require('../services/deviceClient');
const channels = require('../services/channelService');
const usage = require('../services/usageService');
const reports = require('../services/reportService');
const prediction = require('../services/predictionService');
const recommendations = require('../services/recommendationService');
const { HttpError, wrap, requireText, optionalNumber, idParam } = require('../http');

const router = express.Router();

function loadBuilding(req) {
  const b = repo.buildings.get(idParam(req));
  if (!b) throw new HttpError(404, 'Building not found');
  return b;
}

function publicMeter(m) {
  if (!m) return null;
  return {
    serialNumber: m.serial_number,
    apiUrl: m.api_url,
    model: m.model,
    isConnected: Boolean(m.is_connected),
    lastSeen: m.last_seen,
    lastError: m.last_error,
    connectedSince: m.created_at,
  };
}

function meterInput(body) {
  return {
    apiUrl: requireText(body.apiUrl, 'Device API URL', 300),
    serialNumber: requireText(body.serialNumber, 'Serial number', 64),
    apiKey: requireText(body.apiKey, 'API key', 200),
  };
}

// ---- Buildings ----
router.get('/', (req, res) => {
  res.json(
    repo.buildings.list().map((b) => ({
      id: b.id,
      name: b.name,
      address: b.address,
      createdAt: b.created_at,
      roomCount: b.room_count,
      deviceCount: b.device_count,
      meter: b.serial_number ? { serialNumber: b.serial_number, isConnected: Boolean(b.is_connected), lastError: b.last_error } : null,
    }))
  );
});

router.post('/', (req, res) => {
  const name = requireText(req.body.name, 'Name');
  const address = typeof req.body.address === 'string' ? req.body.address.trim().slice(0, 200) : '';
  res.status(201).json(repo.buildings.create({ name, address }));
});

router.get('/:id', (req, res) => {
  const b = loadBuilding(req);
  res.json({ ...b, meter: publicMeter(repo.meters.byBuilding(b.id)) });
});

router.put('/:id', (req, res) => {
  const b = loadBuilding(req);
  const name = requireText(req.body.name, 'Name');
  const address = typeof req.body.address === 'string' ? req.body.address.trim().slice(0, 200) : '';
  res.json(repo.buildings.update(b.id, { name, address }));
});

router.delete(
  '/:id',
  wrap(async (req, res) => {
    const b = loadBuilding(req);
    await channels.release(b.id, repo.devices.listByBuilding(b.id));
    repo.buildings.remove(b.id);
    energy.forget(b.id);
    res.status(204).end();
  })
);

// ---- Power reading device connection ----
router.get('/:id/meter', (req, res) => {
  const b = loadBuilding(req);
  res.json(publicMeter(repo.meters.byBuilding(b.id)));
});

// Test connection without saving
router.post(
  '/:id/meter/test',
  wrap(async (req, res) => {
    loadBuilding(req);
    const input = meterInput(req.body);
    try {
      const status = await client.connect(input);
      const channels = await client.detectDevices(input);
      res.json({ ok: true, status, channels });
    } catch (e) {
      if (e instanceof client.DeviceError) return res.status(502).json({ ok: false, code: e.code, error: e.message });
      throw e;
    }
  })
);

// Connect (test, then save)
router.post(
  '/:id/meter',
  wrap(async (req, res) => {
    const b = loadBuilding(req);
    const input = meterInput(req.body);

    const existing = repo.meters.bySerial(input.serialNumber);
    if (existing && existing.building_id !== b.id) {
      throw new HttpError(409, 'This device is already connected to another building');
    }

    let status;
    try {
      status = await client.connect(input);
    } catch (e) {
      if (e instanceof client.DeviceError) return res.status(502).json({ ok: false, code: e.code, error: e.message });
      throw e;
    }

    energy.forget(b.id);
    const saved = repo.meters.upsert(b.id, { ...input, model: status.model });
    await energy.pollMeter(saved); // first reading right away
    res.status(201).json(publicMeter(repo.meters.byBuilding(b.id)));
  })
);

router.delete('/:id/meter', (req, res) => {
  const b = loadBuilding(req);
  repo.meters.removeByBuilding(b.id);
  energy.forget(b.id);
  res.status(204).end();
});

// Channels the device reports (used to link registered devices to a channel)
router.get(
  '/:id/meter/channels',
  wrap(async (req, res) => {
    const b = loadBuilding(req);
    const m = repo.meters.byBuilding(b.id);
    if (!m) return res.json({ paired: false, channels: [] });
    const devices = repo.devices.listByBuilding(b.id);
    try {
      const channels = await client.detectDevices(energy.toClientMeter(m));
      res.json({
        paired: true,
        channels: channels.map((c) => {
          const d = devices.find((x) => x.channel === c.channel);
          return { ...c, linkedDevice: d ? { id: d.id, name: d.name, roomName: d.room_name } : null };
        }),
      });
    } catch (e) {
      if (e instanceof client.DeviceError) return res.status(502).json({ paired: true, channels: [], code: e.code, error: e.message });
      throw e;
    }
  })
);

// ---- Real-time consumption (dashboard) ----
router.get('/:id/consumption/live', (req, res) => {
  const b = loadBuilding(req);
  res.json(energy.getCurrentConsumption(b.id));
});

// ---- Daily usage (S14) ----
router.get('/:id/usage/daily', (req, res) => {
  const b = loadBuilding(req);
  const days = Math.min(Math.max(Number(req.query.days) || 14, 1), 90);
  res.json({ ...usage.dailyStats(b.id), days: usage.dailySeries(b.id, days) });
});

// Demo helper: fill the previous days with sample usage so the average and
// the sudden-increase notification can be tried without waiting for days.
router.post('/:id/usage/generate-history', (req, res) => {
  const b = loadBuilding(req);
  const days = Math.min(Math.max(Number(req.body.days) || 14, 1), 400);
  const dailyKwh = req.body.dailyKwh === undefined || req.body.dailyKwh === '' ? null : optionalNumber(req.body.dailyKwh, 'Daily kWh');
  res.json(usage.generateHistory(b.id, { days, dailyKwh }));
});

router.delete('/:id/usage/history', (req, res) => {
  const b = loadBuilding(req);
  usage.clearHistory(b.id);
  res.status(204).end();
});

// ---- Device consumption sorted from highest to lowest (S11) ----
router.get('/:id/devices/consumption', (req, res) => {
  const b = loadBuilding(req);
  const period = ['today', '7d', '30d'].includes(req.query.period) ? req.query.period : 'today';
  res.json(energy.deviceConsumption(b.id, period));
});

// ---- Reports (S7 daily, S8 monthly, S9 yearly) ----
const YEAR = /^\d{4}$/;
// real calendar values only (no month 13 or 31 February)
const MONTH = { test: (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v) };
const DATE = {
  test: (v) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  },
};

router.get('/:id/reports/daily', (req, res) => {
  const b = loadBuilding(req);
  if (req.query.date && !DATE.test(req.query.date)) throw new HttpError(400, 'Date must be YYYY-MM-DD');
  res.json(reports.daily(b.id, req.query.date || undefined));
});

router.get('/:id/reports/monthly', (req, res) => {
  const b = loadBuilding(req);
  if (req.query.month && !MONTH.test(req.query.month)) throw new HttpError(400, 'Month must be YYYY-MM');
  res.json(reports.monthly(b.id, req.query.month || undefined));
});

router.get('/:id/reports/yearly', (req, res) => {
  const b = loadBuilding(req);
  if (req.query.year && !YEAR.test(req.query.year)) throw new HttpError(400, 'Year must be YYYY');
  res.json(reports.yearly(b.id, req.query.year || undefined));
});

// ---- Prediction of the monthly consumption (S12) ----
router.get('/:id/prediction', (req, res) => {
  const b = loadBuilding(req);
  res.json(prediction.predictMonth(b.id));
});

// ---- Recommendations (S6) ----
router.get('/:id/recommendations', (req, res) => {
  const b = loadBuilding(req);
  res.json(recommendations.generate(b.id));
});

// ---- Rooms & devices listing for a building ----
router.get('/:id/rooms', (req, res) => {
  const b = loadBuilding(req);
  const devices = repo.devices.listByBuilding(b.id);
  res.json(
    repo.rooms.listByBuilding(b.id).map((r) => ({
      ...r,
      devices: devices.filter((d) => d.room_id === r.id),
    }))
  );
});

router.post('/:id/rooms', (req, res) => {
  const b = loadBuilding(req);
  const name = requireText(req.body.name, 'Room name');
  if (repo.rooms.listByBuilding(b.id).some((r) => r.name.toLowerCase() === name.toLowerCase())) {
    throw new HttpError(409, 'A room with this name already exists in the building');
  }
  res.status(201).json(repo.rooms.create(b.id, { name }));
});

module.exports = router;
