// Data access (repositories). Only this layer talks SQL.
const db = require('../db');
const { currentUserId } = require('../context');

// Requests only see the buildings of the logged-in user.
// Background work (no user) may read any building.
const ownerFilter = (alias = 'b') => {
  const uid = currentUserId();
  return uid === null ? { sql: '', params: [] } : { sql: ` AND ${alias}.user_id = ?`, params: [uid] };
};

const users = {
  get(id) {
    return db.get('SELECT id, name, email, language FROM users WHERE id = ?', [id]);
  },
  byEmail(email) {
    return db.get('SELECT * FROM users WHERE email = ?', [email]);
  },
  create({ name, email, passwordHash }) {
    const { lastId } = db.run('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)', [name, email, passwordHash]);
    return this.get(lastId);
  },
};

const sessions = {
  create(token, userId) {
    db.run('INSERT INTO sessions (token, user_id) VALUES (?, ?)', [token, userId]);
  },
  userId(token) {
    return db.get('SELECT user_id FROM sessions WHERE token = ?', [token])?.user_id ?? null;
  },
  remove(token) {
    db.run('DELETE FROM sessions WHERE token = ?', [token]);
  },
};

const buildings = {
  list() {
    return db.all(
      `SELECT b.*, p.serial_number, p.is_connected, p.last_seen, p.last_error,
              (SELECT COUNT(*) FROM rooms r WHERE r.building_id = b.id) AS room_count,
              (SELECT COUNT(*) FROM devices d JOIN rooms r ON r.id = d.room_id WHERE r.building_id = b.id) AS device_count
         FROM buildings b
         LEFT JOIN power_reading_devices p ON p.building_id = b.id
        WHERE b.user_id = ?
        ORDER BY b.id`,
      [currentUserId()]
    );
  },
  get(id) {
    const f = ownerFilter('b');
    return db.get(`SELECT * FROM buildings b WHERE b.id = ?${f.sql}`, [id, ...f.params]);
  },
  create({ name, address }) {
    const { lastId } = db.run('INSERT INTO buildings (user_id, name, address) VALUES (?, ?, ?)', [currentUserId(), name, address || '']);
    return this.get(lastId);
  },
  update(id, { name, address }) {
    db.run('UPDATE buildings SET name = ?, address = ? WHERE id = ?', [name, address || '', id]);
    return this.get(id);
  },
  remove(id) {
    return db.run('DELETE FROM buildings WHERE id = ?', [id]).changes;
  },
};

const meters = {
  byBuilding(buildingId) {
    return db.get('SELECT * FROM power_reading_devices WHERE building_id = ?', [buildingId]);
  },
  bySerial(serial) {
    return db.get('SELECT * FROM power_reading_devices WHERE serial_number = ?', [serial]);
  },
  listAll() {
    return db.all('SELECT * FROM power_reading_devices');
  },
  upsert(buildingId, { serialNumber, apiUrl, apiKey, model }) {
    db.transaction(() => {
      db.run('DELETE FROM power_reading_devices WHERE building_id = ?', [buildingId]);
      db.run(
        `INSERT INTO power_reading_devices (serial_number, building_id, api_url, api_key, model, is_connected, last_seen, last_error)
         VALUES (?, ?, ?, ?, ?, 1, ?, NULL)`,
        [serialNumber, buildingId, apiUrl, apiKey, model || null, new Date().toISOString()]
      );
    });
    return this.byBuilding(buildingId);
  },
  markOk(serial) {
    db.run('UPDATE power_reading_devices SET is_connected = 1, last_seen = ?, last_error = NULL WHERE serial_number = ?', [
      new Date().toISOString(),
      serial,
    ]);
  },
  markError(serial, message) {
    db.run('UPDATE power_reading_devices SET is_connected = 0, last_error = ? WHERE serial_number = ?', [message, serial]);
  },
  removeByBuilding(buildingId) {
    return db.run('DELETE FROM power_reading_devices WHERE building_id = ?', [buildingId]).changes;
  },
};

const rooms = {
  listByBuilding(buildingId) {
    return db.all('SELECT * FROM rooms WHERE building_id = ? ORDER BY id', [buildingId]);
  },
  get(id) {
    return db.get('SELECT * FROM rooms WHERE id = ?', [id]);
  },
  create(buildingId, { name }) {
    const { lastId } = db.run('INSERT INTO rooms (building_id, name) VALUES (?, ?)', [buildingId, name]);
    return this.get(lastId);
  },
  update(id, { name }) {
    db.run('UPDATE rooms SET name = ? WHERE id = ?', [name, id]);
    return this.get(id);
  },
  remove(id) {
    return db.run('DELETE FROM rooms WHERE id = ?', [id]).changes;
  },
};

const devices = {
  listByBuilding(buildingId) {
    return db.all(
      `SELECT d.*, r.name AS room_name, r.building_id
         FROM devices d JOIN rooms r ON r.id = d.room_id
        WHERE r.building_id = ?
        ORDER BY r.id, d.id`,
      [buildingId]
    );
  },
  get(id) {
    return db.get(
      `SELECT d.*, r.name AS room_name, r.building_id
         FROM devices d JOIN rooms r ON r.id = d.room_id WHERE d.id = ?`,
      [id]
    );
  },
  byChannel(buildingId, channel, exceptId = null) {
    return db.get(
      `SELECT d.* FROM devices d JOIN rooms r ON r.id = d.room_id
        WHERE r.building_id = ? AND d.channel = ? AND d.id IS NOT ?`,
      [buildingId, channel, exceptId]
    );
  },
  create(roomId, { name, type, channel, provisioned, ratedPower }) {
    const { lastId } = db.run(
      'INSERT INTO devices (room_id, name, type, channel, provisioned, rated_power) VALUES (?, ?, ?, ?, ?, ?)',
      [roomId, name, type, channel || null, provisioned ? 1 : 0, ratedPower ?? null]
    );
    return this.get(lastId);
  },
  update(id, { name, type, channel, provisioned, ratedPower, roomId }) {
    db.run(
      'UPDATE devices SET name = ?, type = ?, channel = ?, provisioned = ?, rated_power = ?, room_id = ? WHERE id = ?',
      [name, type, channel || null, provisioned ? 1 : 0, ratedPower ?? null, roomId, id]
    );
    return this.get(id);
  },
  setStatus(id, on) {
    db.run('UPDATE devices SET status = ? WHERE id = ?', [on ? 1 : 0, id]);
  },
  remove(id) {
    return db.run('DELETE FROM devices WHERE id = ?', [id]).changes;
  },
};

const readings = {
  insertMany(rows) {
    db.transaction(() => {
      for (const r of rows) {
        db.run(
          `INSERT INTO energy_readings (building_id, device_id, channel, timestamp, consumption, current, energy_kwh)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [r.buildingId, r.deviceId ?? null, r.channel ?? null, r.timestamp, r.consumption, r.current, r.energyKwh ?? null]
        );
      }
    });
  },
  // Building-total power over a time window (rows where channel IS NULL)
  totalsSince(buildingId, sinceIso) {
    return db.all(
      `SELECT timestamp, consumption FROM energy_readings
        WHERE building_id = ? AND channel IS NULL AND timestamp >= ?
        ORDER BY timestamp`,
      [buildingId, sinceIso]
    );
  },
  // Average power of one device grouped into time buckets.
  // bucketMinutes: 1 or 15
  deviceSeries(deviceId, sinceIso, bucketMinutes) {
    const bucket =
      bucketMinutes === 1
        ? "substr(timestamp, 1, 16) || ':00Z'"
        : "strftime('%Y-%m-%dT%H:', timestamp) || printf('%02d', (CAST(strftime('%M', timestamp) AS INTEGER) / 15) * 15) || ':00Z'";
    return db.all(
      `SELECT ${bucket} AS t, ROUND(AVG(consumption), 1) AS power
         FROM energy_readings
        WHERE device_id = ? AND timestamp >= ?
        GROUP BY t ORDER BY t`,
      [deviceId, sinceIso]
    );
  },
  removeTotalsBefore(buildingId, iso) {
    return db.run('DELETE FROM energy_readings WHERE building_id = ? AND channel IS NULL AND timestamp < ?', [buildingId, iso]).changes;
  },
  pruneOlderThan(iso) {
    return db.run('DELETE FROM energy_readings WHERE timestamp < ?', [iso]).changes;
  },
};

// Daily energy (kWh) per building and per device
const usage = {
  addBuilding(buildingId, date, kwh) {
    db.run(
      `INSERT INTO daily_usage (building_id, date, kwh) VALUES (?, ?, ?)
       ON CONFLICT(building_id, date) DO UPDATE SET kwh = kwh + excluded.kwh`,
      [buildingId, date, kwh]
    );
  },
  addDevice(deviceId, date, kwh) {
    db.run(
      `INSERT INTO device_daily_usage (device_id, date, kwh) VALUES (?, ?, ?)
       ON CONFLICT(device_id, date) DO UPDATE SET kwh = kwh + excluded.kwh`,
      [deviceId, date, kwh]
    );
  },
  setBuilding(buildingId, date, kwh) {
    db.run(
      `INSERT INTO daily_usage (building_id, date, kwh) VALUES (?, ?, ?)
       ON CONFLICT(building_id, date) DO UPDATE SET kwh = excluded.kwh`,
      [buildingId, date, kwh]
    );
  },
  setDevice(deviceId, date, kwh) {
    db.run(
      `INSERT INTO device_daily_usage (device_id, date, kwh) VALUES (?, ?, ?)
       ON CONFLICT(device_id, date) DO UPDATE SET kwh = excluded.kwh`,
      [deviceId, date, kwh]
    );
  },
  buildingDay(buildingId, date) {
    return db.get('SELECT kwh FROM daily_usage WHERE building_id = ? AND date = ?', [buildingId, date])?.kwh ?? 0;
  },
  // days in [fromDate, toDate] (inclusive), only days that have data
  buildingDays(buildingId, fromDate, toDate) {
    return db.all('SELECT date, kwh FROM daily_usage WHERE building_id = ? AND date BETWEEN ? AND ? ORDER BY date', [
      buildingId,
      fromDate,
      toDate,
    ]);
  },
  deviceDays(deviceId, fromDate, toDate) {
    return db.all('SELECT date, kwh FROM device_daily_usage WHERE device_id = ? AND date BETWEEN ? AND ? ORDER BY date', [
      deviceId,
      fromDate,
      toDate,
    ]);
  },
  // total kWh per device of a building in [fromDate, toDate]
  devicesTotal(buildingId, fromDate, toDate) {
    return db.all(
      `SELECT u.device_id, SUM(u.kwh) AS kwh
         FROM device_daily_usage u
         JOIN devices d ON d.id = u.device_id
         JOIN rooms r ON r.id = d.room_id
        WHERE r.building_id = ? AND u.date BETWEEN ? AND ?
        GROUP BY u.device_id`,
      [buildingId, fromDate, toDate]
    );
  },
  clearBefore(buildingId, date) {
    db.transaction(() => {
      db.run('DELETE FROM daily_usage WHERE building_id = ? AND date < ?', [buildingId, date]);
      db.run(
        `DELETE FROM device_daily_usage WHERE date < ? AND device_id IN
           (SELECT d.id FROM devices d JOIN rooms r ON r.id = d.room_id WHERE r.building_id = ?)`,
        [date, buildingId]
      );
    });
  },
};

const alerts = {
  create({ buildingId, type, message }) {
    const { lastId } = db.run('INSERT INTO alerts (building_id, type, message, date) VALUES (?, ?, ?, ?)', [
      buildingId,
      type,
      message,
      new Date().toISOString(),
    ]);
    return db.get('SELECT * FROM alerts WHERE id = ?', [lastId]);
  },
  existsSince(buildingId, type, sinceIso) {
    return Boolean(db.get('SELECT 1 FROM alerts WHERE building_id = ? AND type = ? AND date >= ?', [buildingId, type, sinceIso]));
  },
  list({ unreadOnly = false, buildingId = null, limit = 50 } = {}) {
    return db.all(
      `SELECT a.*, b.name AS building_name
         FROM alerts a JOIN buildings b ON b.id = a.building_id
        WHERE b.user_id = ? ${unreadOnly ? 'AND a.is_read = 0' : ''} ${buildingId ? 'AND a.building_id = ?' : ''}
        ORDER BY a.date DESC, a.id DESC LIMIT ?`,
      [currentUserId(), ...(buildingId ? [buildingId] : []), limit]
    );
  },
  unreadCount() {
    return db.get(
      'SELECT COUNT(*) AS n FROM alerts a JOIN buildings b ON b.id = a.building_id WHERE b.user_id = ? AND a.is_read = 0',
      [currentUserId()]
    ).n;
  },
  markAsRead(id) {
    return db.run('UPDATE alerts SET is_read = 1 WHERE id = ? AND building_id IN (SELECT id FROM buildings WHERE user_id = ?)', [
      id,
      currentUserId(),
    ]).changes;
  },
  markAllAsRead() {
    return db.run(
      'UPDATE alerts SET is_read = 1 WHERE is_read = 0 AND building_id IN (SELECT id FROM buildings WHERE user_id = ?)',
      [currentUserId()]
    ).changes;
  },
};

module.exports = { users, sessions, buildings, meters, rooms, devices, readings, usage, alerts };
