// Gateway to an external Power Reading Device's HTTP API.
// Maps the class-diagram operations connect() / getReadings() / detectDevices() / turnOff().

const TIMEOUT_MS = Number(process.env.DEVICE_TIMEOUT_MS) || 4000;

class DeviceError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function baseUrl(apiUrl) {
  return String(apiUrl || '').replace(/\/+$/, '');
}

async function call(meter, path, { method = 'GET', body: payload } = {}) {
  const url = `${baseUrl(meter.apiUrl)}/api/v1/devices/${encodeURIComponent(meter.serialNumber)}${path}`;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        'X-API-Key': meter.apiKey,
        Accept: 'application/json',
        ...(payload ? { 'Content-Type': 'application/json' } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') {
      throw new DeviceError('TIMEOUT', `Device did not respond within ${TIMEOUT_MS / 1000}s`);
    }
    throw new DeviceError('UNREACHABLE', `Cannot reach device API at ${baseUrl(meter.apiUrl)}`);
  }

  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON response */
  }
  if (res.ok) return body;
  if (res.status === 404 && body?.error === 'CHANNEL_NOT_FOUND') {
    throw new DeviceError('CHANNEL_NOT_FOUND', body.message);
  }

  switch (res.status) {
    case 401:
      throw new DeviceError('UNAUTHORIZED', 'Invalid API key for this device');
    case 404:
      throw new DeviceError('NOT_FOUND', body?.message || `Device ${meter.serialNumber} not found`);
    case 503:
      throw new DeviceError('OFFLINE', 'Device is offline');
    default:
      throw new DeviceError('DEVICE_ERROR', body?.message || `Device responded with HTTP ${res.status}`);
  }
}

// meter = { apiUrl, serialNumber, apiKey }
module.exports = {
  DeviceError,
  connect: (meter) => call(meter, '/status'),
  getReadings: (meter) => call(meter, '/readings'),
  detectDevices: (meter) => call(meter, '/channels'),
  // pair a new measurement channel for an appliance: { label, type, ratedPower }
  addChannel: (meter, info) => call(meter, '/channels', { method: 'POST', body: info }),
  removeChannel: (meter, channel) => call(meter, `/channels/${encodeURIComponent(channel)}`, { method: 'DELETE' }),
  turnOff: (meter, channel) => call(meter, `/channels/${encodeURIComponent(channel)}/off`, { method: 'POST' }),
  turnOn: (meter, channel) => call(meter, `/channels/${encodeURIComponent(channel)}/on`, { method: 'POST' }),
};
