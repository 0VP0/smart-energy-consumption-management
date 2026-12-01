// Thin wrapper around the backend REST API.
// The login token is kept in the browser and sent with every request.
const TOKEN_KEY = 'smart-energy-token';
const USER_KEY = 'smart-energy-user';

export const auth = {
  token: () => localStorage.getItem(TOKEN_KEY),
  user: () => {
    try {
      return JSON.parse(localStorage.getItem(USER_KEY));
    } catch {
      return null;
    }
  },
  save({ token, user }) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    window.dispatchEvent(new Event('auth-changed'));
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    window.dispatchEvent(new Event('auth-changed'));
  },
};

async function request(method, url, body) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (auth.token()) headers.Authorization = `Bearer ${auth.token()}`;
  const res = await fetch(`/api${url}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && !url.startsWith('/auth/')) {
    auth.clear(); // session ended -> back to the login page
  }
  if (res.status === 204) return null;
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  // log in / register (Sprint 3)
  login: (b) => request('POST', '/auth/login', b),
  register: (b) => request('POST', '/auth/register', b),
  logout: () => request('POST', '/logout'),

  // reports (S7, S8, S9), prediction (S12), recommendations (S6)
  dailyReport: (id, date) => request('GET', `/buildings/${id}/reports/daily${date ? `?date=${date}` : ''}`),
  monthlyReport: (id, month) => request('GET', `/buildings/${id}/reports/monthly${month ? `?month=${month}` : ''}`),
  yearlyReport: (id, year) => request('GET', `/buildings/${id}/reports/yearly${year ? `?year=${year}` : ''}`),
  prediction: (id) => request('GET', `/buildings/${id}/prediction`),
  recommendations: (id) => request('GET', `/buildings/${id}/recommendations`),
  setDevicePower: (deviceId, on) => request('POST', `/devices/${deviceId}/power`, { on }),

  // buildings
  listBuildings: () => request('GET', '/buildings'),
  getBuilding: (id) => request('GET', `/buildings/${id}`),
  createBuilding: (b) => request('POST', '/buildings', b),
  updateBuilding: (id, b) => request('PUT', `/buildings/${id}`, b),
  deleteBuilding: (id) => request('DELETE', `/buildings/${id}`),

  // power reading device
  getMeter: (id) => request('GET', `/buildings/${id}/meter`),
  testMeter: (id, m) => request('POST', `/buildings/${id}/meter/test`, m),
  connectMeter: (id, m) => request('POST', `/buildings/${id}/meter`, m),
  disconnectMeter: (id) => request('DELETE', `/buildings/${id}/meter`),
  meterChannels: (id) => request('GET', `/buildings/${id}/meter/channels`),

  // consumption
  liveConsumption: (id) => request('GET', `/buildings/${id}/consumption/live`),

  dailyUsage: (id, days = 14) => request('GET', `/buildings/${id}/usage/daily?days=${days}`),
  generateHistory: (id, body) => request('POST', `/buildings/${id}/usage/generate-history`, body),
  clearHistory: (id) => request('DELETE', `/buildings/${id}/usage/history`),
  deviceConsumption: (id, period) => request('GET', `/buildings/${id}/devices/consumption?period=${period}`),
  getDevice: (deviceId) => request('GET', `/devices/${deviceId}`),
  deviceHistory: (deviceId, range) => request('GET', `/devices/${deviceId}/consumption?range=${range}`),

  // notifications
  listAlerts: (params = '') => request('GET', `/alerts${params}`),
  unreadAlerts: () => request('GET', '/alerts?unread=1'),
  markAlertRead: (alertId) => request('POST', `/alerts/${alertId}/read`),
  markAllAlertsRead: () => request('POST', '/alerts/read-all'),

  // rooms & devices
  applianceTypes: () => request('GET', '/appliance-types'),
  listRooms: (id) => request('GET', `/buildings/${id}/rooms`),
  createRoom: (id, r) => request('POST', `/buildings/${id}/rooms`, r),
  updateRoom: (roomId, r) => request('PUT', `/rooms/${roomId}`, r),
  deleteRoom: (roomId) => request('DELETE', `/rooms/${roomId}`),
  createDevice: (roomId, d) => request('POST', `/rooms/${roomId}/devices`, d),
  updateDevice: (deviceId, d) => request('PUT', `/devices/${deviceId}`, d),
  deleteDevice: (deviceId) => request('DELETE', `/devices/${deviceId}`),
};
