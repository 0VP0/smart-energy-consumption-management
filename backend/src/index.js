const express = require('express');
const cors = require('cors');
const db = require('./db');
const energy = require('./services/energyService');
const buildingsRouter = require('./routes/buildings');
const { rooms, devices } = require('./routes/rooms');
const repo = require('./data/repositories');
const { runAs } = require('./context');

const PORT = process.env.PORT || 5000;

async function main() {
  await db.init();

  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.get('/api/appliance-types', (req, res) => res.json(require('./applianceTypes')));
  app.use('/api/auth', require('./routes/auth'));

  // Every other API call needs a logged-in user (Authorization: Bearer <token>)
  app.use('/api', (req, res, next) => {
    const token = (req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const userId = token ? repo.sessions.userId(token) : null;
    if (!userId) return res.status(401).json({ error: 'Please log in' });
    req.token = token;
    runAs(userId, next);
  });
  app.get('/api/me', (req, res) => res.json(repo.users.get(require('./context').currentUserId())));
  app.post('/api/logout', (req, res) => {
    repo.sessions.remove(req.token);
    res.status(204).end();
  });
  app.use('/api/buildings', buildingsRouter);
  app.use('/api/rooms', rooms);
  app.use('/api/devices', devices);
  app.use('/api/alerts', require('./routes/alerts'));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Internal server error' : err.message });
  });

  app.listen(PORT, () => console.log(`Backend API running on http://localhost:${PORT}`));
  energy.start();

  const shutdown = () => {
    energy.stop();
    db.persistNow();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
