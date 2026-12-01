// Pairs / unpairs measurement channels on a building's power reading device
// so every registered appliance can have its own channel.
const repo = require('../data/repositories');
const client = require('./deviceClient');
const { HttpError } = require('../http');

function meterFor(buildingId) {
  const m = repo.meters.byBuilding(buildingId);
  return m ? { apiUrl: m.api_url, serialNumber: m.serial_number, apiKey: m.api_key } : null;
}

// Create a new channel on the meter; returns the channel id (e.g. "ch9").
async function provision(buildingId, { label, type, ratedPower }) {
  const meter = meterFor(buildingId);
  if (!meter) throw new HttpError(400, 'Connect a power reading device to this building first');
  try {
    const ch = await client.addChannel(meter, { label, type, ratedPower: ratedPower ?? undefined });
    return ch.channel;
  } catch (e) {
    if (e instanceof client.DeviceError) throw new HttpError(502, `Could not add a channel on the device: ${e.message}`);
    throw e;
  }
}

// Best effort: unpair channels that the system created for these devices.
async function release(buildingId, devices) {
  const meter = meterFor(buildingId);
  if (!meter) return;
  const channels = devices.filter((d) => d.provisioned && d.channel).map((d) => d.channel);
  await Promise.all(
    channels.map((c) =>
      client.removeChannel(meter, c).catch((e) => console.warn(`Could not remove channel ${c}: ${e.message}`))
    )
  );
}

module.exports = { provision, release };
