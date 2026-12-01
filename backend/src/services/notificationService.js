// Notification Service: records alerts for the user. The dashboard polls them
// (bell icon + list) and the browser can show them as desktop notifications.
// Other channels (email, SMS, push) can be added here later.
const repo = require('../data/repositories');

function notify({ buildingId, type = 'info', message }) {
  const alert = repo.alerts.create({ buildingId, type, message });
  console.log(`[notification] building ${buildingId}: ${message}`);
  return alert;
}

module.exports = { notify };
