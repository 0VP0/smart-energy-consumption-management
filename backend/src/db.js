// Data layer: SQLite (via sql.js – pure JavaScript, no native build needed).
// The database lives in memory and is persisted to data/energy.db shortly after each write.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'energy.db');
const DATA_DIR = path.dirname(DB_FILE);

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  language      TEXT NOT NULL DEFAULT 'en',
  email         TEXT,
  password_hash TEXT
);

-- Login sessions (one token per logged-in browser)
CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS buildings (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  address    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A building has at most one power reading device (1 : 0..1)
CREATE TABLE IF NOT EXISTS power_reading_devices (
  serial_number TEXT PRIMARY KEY,
  building_id   INTEGER NOT NULL UNIQUE REFERENCES buildings(id) ON DELETE CASCADE,
  api_url       TEXT NOT NULL,
  api_key       TEXT NOT NULL,
  model         TEXT,
  is_connected  INTEGER NOT NULL DEFAULT 0,  -- 1 = last poll succeeded
  last_seen     TEXT,
  last_error    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rooms (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  building_id INTEGER NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  name        TEXT NOT NULL
);

-- Appliances / components. "channel" links the device to a measurement channel
-- of the building's power reading device (NULL = not metered).
-- provisioned = 1 when the system paired that channel on the meter for this device
-- (it is unpaired again when the device is deleted).
CREATE TABLE IF NOT EXISTS devices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id     INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  type        TEXT NOT NULL DEFAULT 'other',
  channel     TEXT,
  provisioned INTEGER NOT NULL DEFAULT 0,
  rated_power REAL,
  status      INTEGER NOT NULL DEFAULT 1   -- 1 = on, 0 = off
);

-- One row per channel per minute (average power over that minute).
-- The 3-second live samples are kept in memory only.
CREATE TABLE IF NOT EXISTS energy_readings (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  building_id  INTEGER NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  device_id    INTEGER REFERENCES devices(id) ON DELETE SET NULL,
  channel      TEXT,                 -- NULL row = building total
  timestamp    TEXT NOT NULL,
  consumption  REAL NOT NULL,        -- instantaneous power (W)
  current      REAL NOT NULL,        -- A
  energy_kwh   REAL                  -- meter's cumulative counter
);
CREATE INDEX IF NOT EXISTS idx_readings_building_time ON energy_readings(building_id, timestamp);
CREATE INDEX IF NOT EXISTS idx_readings_device_time ON energy_readings(device_id, timestamp);

-- Energy used per day (local date), accumulated from the readings.
CREATE TABLE IF NOT EXISTS daily_usage (
  building_id INTEGER NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,     -- YYYY-MM-DD
  kwh         REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (building_id, date)
);

CREATE TABLE IF NOT EXISTS device_daily_usage (
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  date      TEXT NOT NULL,
  kwh       REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (device_id, date)
);

-- Notifications for the user (S14 sudden increase, ...)
CREATE TABLE IF NOT EXISTS alerts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  building_id INTEGER NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  type        TEXT NOT NULL DEFAULT 'info',
  message     TEXT NOT NULL,
  date        TEXT NOT NULL DEFAULT (datetime('now')),
  is_read     INTEGER NOT NULL DEFAULT 0
);
`;

let db;
let saveTimer = null;

async function init() {
  const SQL = await initSqlJs();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  db = fs.existsSync(DB_FILE) ? new SQL.Database(fs.readFileSync(DB_FILE)) : new SQL.Database();
  db.exec(SCHEMA);
  migrate();
  // Demo account. Buildings created before login existed belong to user 1, so user 1 becomes the demo account.
  const { hashPassword } = require('./password');
  if (!get('SELECT id FROM users LIMIT 1')) run("INSERT INTO users (name, language) VALUES ('Demo User', 'en')");
  const first = get('SELECT * FROM users ORDER BY id LIMIT 1');
  if (!first.email) {
    run('UPDATE users SET name = ?, email = ?, password_hash = ? WHERE id = ?', [
      first.name === 'Default User' ? 'Demo User' : first.name,
      'demo@smartenergy.com',
      hashPassword('demo1234'),
      first.id,
    ]);
  }
  persistNow();
}

// Add columns introduced after the first version to existing database files.
function migrate() {
  const cols = all('PRAGMA table_info(devices)').map((c) => c.name);
  if (!cols.includes('type')) db.exec("ALTER TABLE devices ADD COLUMN type TEXT NOT NULL DEFAULT 'other'");
  if (!cols.includes('provisioned')) db.exec('ALTER TABLE devices ADD COLUMN provisioned INTEGER NOT NULL DEFAULT 0');
  const userCols = all('PRAGMA table_info(users)').map((c) => c.name);
  if (!userCols.includes('email')) db.exec('ALTER TABLE users ADD COLUMN email TEXT');
  if (!userCols.includes('password_hash')) db.exec('ALTER TABLE users ADD COLUMN password_hash TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email)');
  const alertCols = all('PRAGMA table_info(alerts)').map((c) => c.name);
  if (!alertCols.includes('type')) db.exec("ALTER TABLE alerts ADD COLUMN type TEXT NOT NULL DEFAULT 'info'");
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persistNow();
  }, 5000);
}

function persistNow() {
  fs.writeFileSync(DB_FILE, Buffer.from(db.export()));
}

function all(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

function get(sql, params = []) {
  return all(sql, params)[0];
}

function run(sql, params = []) {
  db.run(sql, params);
  const changes = db.getRowsModified();
  const lastId = db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0];
  scheduleSave();
  return { lastId, changes };
}

function transaction(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    scheduleSave();
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

module.exports = { init, all, get, run, transaction, persistNow };
