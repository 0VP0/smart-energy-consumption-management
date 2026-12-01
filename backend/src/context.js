// Request context: the user who sent the current API request.
// Background work (polling the meters) runs without a user.
const { AsyncLocalStorage } = require('node:async_hooks');

const storage = new AsyncLocalStorage();

function runAs(userId, fn) {
  return storage.run({ userId }, fn);
}

function currentUserId() {
  return storage.getStore()?.userId ?? null;
}

module.exports = { runAs, currentUserId };
