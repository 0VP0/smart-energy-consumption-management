// Notifications shown to the user (S14)
const express = require('express');
const repo = require('../data/repositories');
const { HttpError, idParam } = require('../http');

const router = express.Router();

function toJson(a) {
  return {
    id: a.id,
    buildingId: a.building_id,
    buildingName: a.building_name,
    type: a.type,
    message: a.message,
    date: a.date,
    isRead: Boolean(a.is_read),
  };
}

router.get('/', (req, res) => {
  const buildingId = req.query.buildingId ? Number(req.query.buildingId) : null;
  res.json(repo.alerts.list({ unreadOnly: req.query.unread === '1', buildingId }).map(toJson));
});

router.get('/unread-count', (req, res) => res.json({ count: repo.alerts.unreadCount() }));

router.post('/read-all', (req, res) => res.json({ updated: repo.alerts.markAllAsRead() }));

// markAsRead()
router.post('/:id/read', (req, res) => {
  if (!repo.alerts.markAsRead(idParam(req))) throw new HttpError(404, 'Notification not found');
  res.json({ ok: true });
});

module.exports = router;
