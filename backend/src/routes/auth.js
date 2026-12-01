// Log in, register and log out (Sprint 3)
const express = require('express');
const crypto = require('node:crypto');
const repo = require('../data/repositories');
const { hashPassword, checkPassword } = require('../password');
const { HttpError, requireText } = require('../http');

const router = express.Router();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function startSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  repo.sessions.create(token, user.id);
  return { token, user: { id: user.id, name: user.name, email: user.email } };
}

router.post('/register', (req, res) => {
  const name = requireText(req.body.name, 'Name');
  const email = requireText(req.body.email, 'Email', 200).toLowerCase();
  if (!EMAIL.test(email)) throw new HttpError(400, 'Enter a valid email');
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters');
  if (repo.users.byEmail(email)) throw new HttpError(409, 'An account with this email already exists');
  const user = repo.users.create({ name, email, passwordHash: hashPassword(password) });
  res.status(201).json(startSession(user));
});

router.post('/login', (req, res) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const user = email && repo.users.byEmail(email);
  if (!user || !checkPassword(password, user.password_hash)) throw new HttpError(401, 'Wrong email or password');
  res.json(startSession(user));
});

module.exports = router;
