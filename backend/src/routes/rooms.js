// S4 Define rooms, S10 Define devices manually
const express = require('express');
const repo = require('../data/repositories');
const channels = require('../services/channelService');
const energy = require('../services/energyService');
const applianceTypes = require('../applianceTypes');
const { HttpError, wrap, requireText, optionalNumber, idParam } = require('../http');

const rooms = express.Router();
const devices = express.Router();

const NEW_CHANNEL = 'new';
const typeMap = new Map(applianceTypes.map((t) => [t.type, t]));

function loadRoom(id) {
  const r = repo.rooms.get(id);
  if (!r || !repo.buildings.get(r.building_id)) throw new HttpError(404, 'Room not found');
  return r;
}

function loadDevice(id) {
  const d = repo.devices.get(id);
  if (!d || !repo.buildings.get(d.building_id)) throw new HttpError(404, 'Device not found');
  return d;
}

// body.channel: ''/null = not metered, 'new' = pair a new channel on the meter,
// otherwise the id of an existing channel (e.g. 'ch3').
function deviceInput(body, buildingId, exceptId = null) {
  const name = requireText(body.name, 'Device name');
  const type = body.type || 'other';
  if (!typeMap.has(type)) throw new HttpError(400, 'Unknown device type');
  const channel = typeof body.channel === 'string' && body.channel.trim() ? body.channel.trim() : null;
  const ratedPower = optionalNumber(body.ratedPower, 'Rated power');
  if (channel && channel !== NEW_CHANNEL && repo.devices.byChannel(buildingId, channel, exceptId)) {
    throw new HttpError(409, `Meter channel ${channel} is already linked to another device`);
  }
  return { name, type, channel, ratedPower };
}

const channelLabel = (name, roomName) => `${name} (${roomName})`;

// ---- Rooms ----
rooms.put('/:id', (req, res) => {
  const r = loadRoom(idParam(req));
  const name = requireText(req.body.name, 'Room name');
  const clash = repo.rooms
    .listByBuilding(r.building_id)
    .some((x) => x.id !== r.id && x.name.toLowerCase() === name.toLowerCase());
  if (clash) throw new HttpError(409, 'A room with this name already exists in the building');
  res.json(repo.rooms.update(r.id, { name }));
});

rooms.delete(
  '/:id',
  wrap(async (req, res) => {
    const r = loadRoom(idParam(req));
    const inRoom = repo.devices.listByBuilding(r.building_id).filter((d) => d.room_id === r.id);
    await channels.release(r.building_id, inRoom);
    repo.rooms.remove(r.id);
    res.status(204).end();
  })
);

rooms.post(
  '/:id/devices',
  wrap(async (req, res) => {
    const r = loadRoom(idParam(req));
    const input = deviceInput(req.body, r.building_id);
    let provisioned = false;
    if (input.channel === NEW_CHANNEL) {
      input.channel = await channels.provision(r.building_id, {
        label: channelLabel(input.name, r.name),
        type: input.type,
        ratedPower: input.ratedPower,
      });
      provisioned = true;
    }
    try {
      res.status(201).json(repo.devices.create(r.id, { ...input, provisioned }));
    } catch (e) {
      if (provisioned) await channels.release(r.building_id, [{ provisioned: 1, channel: input.channel }]);
      throw e;
    }
  })
);

// ---- Devices ----
// S5 – check a specific component
devices.get('/:id', (req, res) => {
  const d = loadDevice(idParam(req));
  res.json(energy.deviceDetail(d));
});

devices.get('/:id/consumption', (req, res) => {
  const d = loadDevice(idParam(req));
  const range = ['hour', 'day', 'month'].includes(req.query.range) ? req.query.range : 'hour';
  res.json(energy.deviceHistory(d, range));
});

// S13 – turn a device on or off from the system
devices.post(
  '/:id/power',
  wrap(async (req, res) => {
    const d = loadDevice(idParam(req));
    try {
      await energy.setDevicePower(d, Boolean(req.body.on));
    } catch (e) {
      if (e.code) return res.status(502).json({ error: e.message, code: e.code });
      throw e;
    }
    res.json({ id: d.id, status: req.body.on ? 'on' : 'off' });
  })
);

devices.put(
  '/:id',
  wrap(async (req, res) => {
    const d = loadDevice(idParam(req));
    let room = loadRoom(d.room_id);
    if (req.body.roomId !== undefined && Number(req.body.roomId) !== d.room_id) {
      room = loadRoom(Number(req.body.roomId));
      if (room.building_id !== d.building_id) throw new HttpError(400, 'Room belongs to a different building');
    }
    const input = deviceInput(req.body, d.building_id, d.id);

    let provisioned = Boolean(d.provisioned);
    const channelChanged = input.channel !== d.channel;
    if (input.channel === NEW_CHANNEL) {
      input.channel = await channels.provision(d.building_id, {
        label: channelLabel(input.name, room.name),
        type: input.type,
        ratedPower: input.ratedPower,
      });
      provisioned = true;
    } else if (channelChanged) {
      provisioned = false;
    }

    const updated = repo.devices.update(d.id, { ...input, provisioned, roomId: room.id });
    // the old channel was created for this device and is no longer used -> unpair it
    if (channelChanged && d.provisioned) await channels.release(d.building_id, [d]);
    res.json(updated);
  })
);

devices.delete(
  '/:id',
  wrap(async (req, res) => {
    const d = loadDevice(idParam(req));
    await channels.release(d.building_id, [d]);
    repo.devices.remove(d.id);
    res.status(204).end();
  })
);

module.exports = { rooms, devices };
