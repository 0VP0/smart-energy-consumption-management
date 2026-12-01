// Starts the simulator and the backend on test ports with temporary data files.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SIM_PORT = Number(process.env.TEST_SIM_PORT) || 4610;
const API_PORT = Number(process.env.TEST_API_PORT) || 5610;
const SIM = `http://localhost:${SIM_PORT}`;
const API = `http://localhost:${API_PORT}/api`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, { timeout = 15000, interval = 250, message = 'condition' } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${message} (last: ${last instanceof Error ? last.message : JSON.stringify(last)})`);
}

function startProcess(dir, env) {
  const child = spawn(process.execPath, ['src/' + (dir === 'simulator' ? 'server.js' : 'index.js')], {
    cwd: path.join(ROOT, dir),
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  child.getLog = () => log;
  return child;
}

async function startServices() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-energy-test-'));
  const sim = startProcess('simulator', { PORT: String(SIM_PORT), STATE_FILE: path.join(tmp, 'state.json') });
  const api = startProcess('backend', {
    PORT: String(API_PORT),
    DB_FILE: path.join(tmp, 'test.db'),
    POLL_INTERVAL_MS: '300',
  });
  try {
    await waitFor(() => fetch(`${SIM}/sim/devices`).then((r) => r.ok), { message: 'simulator' });
    await waitFor(() => fetch(`${API}/health`).then((r) => r.ok), { message: 'backend' });
  } catch (e) {
    sim.kill();
    api.kill();
    throw new Error(`${e.message}\n--- simulator log ---\n${sim.getLog()}\n--- backend log ---\n${api.getLog()}`);
  }
  // log in as a new test user; every call() then sends the token
  const reg = await call('POST', '/auth/register', { name: 'Test User', email: `test${Date.now()}@example.com`, password: 'secret123' });
  session.token = reg.body.token;
  return {
    async stop() {
      sim.kill();
      api.kill();
      // give the processes time to exit and release their files (needed on Windows)
      await new Promise((r) => setTimeout(r, 500));
      try {
        fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // the temporary folder is only test data, so a failed clean up is not a test failure
      }
    },
  };
}

const session = { token: null };

async function call(method, url, body, { token = session.token } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token && !url.startsWith('http')) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url.startsWith('http') ? url : API + url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const api = {
  get: (u) => call('GET', u),
  post: (u, b) => call('POST', u, b || {}),
  put: (u, b) => call('PUT', u, b),
  del: (u) => call('DELETE', u),
  as: (token) => ({
    get: (u) => call('GET', u, undefined, { token }),
    post: (u, b) => call('POST', u, b || {}, { token }),
  }),
};

const METERS = {
  home: { apiUrl: SIM, serialNumber: 'PRD-1001', apiKey: 'demo-key-1001' },
  office: { apiUrl: SIM, serialNumber: 'PRD-2001', apiKey: 'demo-key-2001' },
  flat: { apiUrl: SIM, serialNumber: 'PRD-3001', apiKey: 'demo-key-3001' },
};

module.exports = { startServices, api, waitFor, sleep, SIM, METERS, session };
