const path = require('path');
const express = require('express');
const cors = require('cors');
const { PROFILES, saveState, getMeter, listMeters, statusOf, channelsOf, readingsOf, addChannel, removeChannel } = require('./devices');

const PORT = process.env.PORT || 4000;
const app = express();
app.use(cors());
app.use(express.json());

// ---------------------------------------------------------------------------
// Device API  (what a real power reading device would expose)
// Auth: every request must send the device API key in the "X-API-Key" header.
// ---------------------------------------------------------------------------
const device = express.Router();

device.use('/:serial', (req, res, next) => {
  const meter = getMeter(req.params.serial);
  if (!meter) return res.status(404).json({ error: 'DEVICE_NOT_FOUND', message: `No device with serial ${req.params.serial}` });
  if (req.get('X-API-Key') !== meter.apiKey) {
    return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid or missing API key' });
  }
  if (!meter.online) {
    return res.status(503).json({ error: 'DEVICE_OFFLINE', message: 'Device is offline' });
  }
  req.meter = meter;
  next();
});

// Device identity + health
device.get('/:serial/status', (req, res) => res.json(statusOf(req.meter)));

// Detect connected appliances (one per measurement channel)
device.get('/:serial/channels', (req, res) => res.json(channelsOf(req.meter)));

// Pair a new channel (sub-meter / smart plug) for an appliance.
// body: { label, type, ratedPower }   type is one of GET /api/v1/appliance-types
device.post('/:serial/channels', (req, res) => {
  const { label, type, ratedPower } = req.body || {};
  if (type && !PROFILES[type]) {
    return res.status(400).json({ error: 'INVALID_TYPE', message: `Unknown appliance type ${type}` });
  }
  const ch = addChannel(req.meter, { label: typeof label === 'string' ? label.slice(0, 100) : '', type, ratedPower });
  if (!ch) return res.status(409).json({ error: 'METER_FULL', message: 'All channels of this device are in use' });
  res.status(201).json(ch);
});

// Unpair a channel
device.delete('/:serial/channels/:channel', (req, res) => {
  if (!removeChannel(req.meter, req.params.channel)) {
    return res.status(404).json({ error: 'CHANNEL_NOT_FOUND', message: `No channel ${req.params.channel}` });
  }
  res.status(204).end();
});

// Live readings for every channel
device.get('/:serial/readings', (req, res) => res.json(readingsOf(req.meter)));

// Relay control: turn a channel on/off
device.post('/:serial/channels/:channel/:action(on|off)', (req, res) => {
  const ch = req.meter.channels.find((c) => c.channel === req.params.channel);
  if (!ch) return res.status(404).json({ error: 'CHANNEL_NOT_FOUND', message: `No channel ${req.params.channel}` });
  ch.state = req.params.action;
  saveState();
  res.json({ channel: ch.channel, state: ch.state });
});

// Appliance types the device can profile (no auth needed)
app.get('/api/v1/appliance-types', (req, res) => {
  res.json(Object.entries(PROFILES).map(([type, p]) => ({ type, label: p.label, defaultPower: p.basePower })));
});

app.use('/api/v1/devices', device);

// ---------------------------------------------------------------------------
// Simulator control API (not part of the device API) – used to test scenarios
// such as a device going offline or an abnormal surge.
// ---------------------------------------------------------------------------
app.get('/sim/devices', (req, res) => {
  res.json(
    listMeters().map((m) => ({
      ...statusOf(m),
      apiKey: m.apiKey,
      totalPower: readingsOf(m).totalPower,
      channels: channelsOf(m),
    }))
  );
});

app.post('/sim/devices/:serial/online', (req, res) => {
  const m = getMeter(req.params.serial);
  if (!m) return res.status(404).json({ error: 'DEVICE_NOT_FOUND' });
  m.online = req.body && typeof req.body.online === 'boolean' ? req.body.online : !m.online;
  res.json({ serialNumber: m.serialNumber, online: m.online });
});

app.post('/sim/devices/:serial/channels/:channel/spike', (req, res) => {
  const m = getMeter(req.params.serial);
  const ch = m && m.channels.find((c) => c.channel === req.params.channel);
  if (!ch) return res.status(404).json({ error: 'NOT_FOUND' });
  const seconds = Number(req.body?.seconds) || 30;
  ch.spikeUntil = Date.now() + seconds * 1000;
  res.json({ serialNumber: m.serialNumber, channel: ch.channel, spikeSeconds: seconds });
});

app.post('/sim/devices/:serial/channels/:channel/toggle', (req, res) => {
  const m = getMeter(req.params.serial);
  const ch = m && m.channels.find((c) => c.channel === req.params.channel);
  if (!ch) return res.status(404).json({ error: 'NOT_FOUND' });
  ch.state = ch.state === 'on' ? 'off' : 'on';
  saveState();
  res.json({ channel: ch.channel, state: ch.state });
});

// Tiny control panel
app.use(express.static(path.join(__dirname, '..', 'public')));

app.listen(PORT, () => {
  console.log(`Power reading device simulator running on http://localhost:${PORT}`);
  for (const m of listMeters()) console.log(`  ${m.serialNumber}  key=${m.apiKey}  (${m.model})`);
});
