import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { api, auth } from './api';
import Login from './pages/Login.jsx';
import Reports from './pages/Reports.jsx';
import Prediction from './pages/Prediction.jsx';
import Recommendations from './pages/Recommendations.jsx';
import Buildings from './pages/Buildings.jsx';
import BuildingLayout from './pages/BuildingLayout.jsx';
import Dashboard from './pages/Dashboard.jsx';
import DeviceConsumption from './pages/DeviceConsumption.jsx';
import DeviceDetail from './pages/DeviceDetail.jsx';
import RoomsDevices from './pages/RoomsDevices.jsx';
import MeterConnection from './pages/MeterConnection.jsx';
import BuildingSettings from './pages/BuildingSettings.jsx';
import Notifications from './pages/Notifications.jsx';

// Polls unread notifications; shows a browser notification for new ones (if allowed).
function useUnreadAlerts(enabled) {
  const [count, setCount] = useState(0);
  const seen = useRef(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    const load = async () => {
      try {
        const alerts = await api.unreadAlerts();
        if (!active) return;
        setCount(alerts.length);
        if (seen.current) {
          const fresh = alerts.filter((a) => !seen.current.has(a.id));
          if (fresh.length && 'Notification' in window && Notification.permission === 'granted') {
            fresh.forEach((a) => new Notification('Smart Energy alert', { body: a.message, tag: `alert-${a.id}` }));
          }
        }
        seen.current = new Set(alerts.map((a) => a.id));
      } catch {
        /* backend unreachable – try again next time */
      }
    };
    load();
    const t = setInterval(load, 5000);
    window.addEventListener('alerts-changed', load);
    return () => {
      active = false;
      clearInterval(t);
      window.removeEventListener('alerts-changed', load);
    };
  }, [enabled]);

  return count;
}

function useAuthUser() {
  const [user, setUser] = useState(auth.user());
  useEffect(() => {
    const update = () => setUser(auth.token() ? auth.user() : null);
    window.addEventListener('auth-changed', update);
    return () => window.removeEventListener('auth-changed', update);
  }, []);
  return auth.token() ? user : null;
}

export default function App() {
  const user = useAuthUser();
  const unread = useUnreadAlerts(Boolean(user));
  const navigate = useNavigate();

  async function logout() {
    try {
      await api.logout();
    } catch {
      /* already logged out */
    }
    auth.clear();
    navigate('/login');
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-gray-50 text-gray-900">
        <header className="bg-white border-b border-gray-200">
          <div className="max-w-6xl mx-auto px-4 py-3 font-semibold text-sm sm:text-base">⚡ Smart Energy Consumption Management</div>
        </header>
        <main className="max-w-6xl mx-auto px-4 py-6">
          <Routes>
            <Route path="/register" element={<Login mode="register" />} />
            <Route path="*" element={<Login />} />
          </Routes>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between">
          <Link to="/" className="font-semibold text-sm sm:text-base">
            ⚡ Smart Energy Consumption Management
          </Link>
          <div className="flex items-center gap-4">
            <Link to="/notifications" className="relative text-sm text-gray-700 hover:text-gray-900" title="Notifications">
              🔔<span className="hidden sm:inline"> Notifications</span>
              {unread > 0 && (
                <span className="ml-1 inline-block min-w-5 px-1.5 rounded-full bg-red-600 text-white text-xs text-center">{unread}</span>
              )}
            </Link>
            <span className="hidden sm:inline text-sm text-gray-500">{user.name}</span>
            <button type="button" onClick={logout} className="text-sm text-gray-700 hover:text-gray-900 cursor-pointer">
              Log out
            </button>
          </div>
        </div>
      </header>
      <main className="max-w-6xl mx-auto px-4 py-6">
        <Routes>
          <Route path="/" element={<Buildings />} />
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route path="/register" element={<Navigate to="/" replace />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/buildings/:id" element={<BuildingLayout />}>
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<Dashboard />} />
            <Route path="devices" element={<DeviceConsumption />} />
            <Route path="devices/:deviceId" element={<DeviceDetail />} />
            <Route path="reports" element={<Reports />} />
            <Route path="prediction" element={<Prediction />} />
            <Route path="recommendations" element={<Recommendations />} />
            <Route path="rooms" element={<RoomsDevices />} />
            <Route path="meter" element={<MeterConnection />} />
            <Route path="settings" element={<BuildingSettings />} />
          </Route>
          <Route path="*" element={<p>Page not found.</p>} />
        </Routes>
      </main>
    </div>
  );
}
