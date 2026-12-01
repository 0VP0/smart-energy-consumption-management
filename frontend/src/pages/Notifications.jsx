// S14 – notifications (sudden increase alerts)
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Alert, Button, Card } from '../components/ui';

const changed = () => window.dispatchEvent(new Event('alerts-changed'));

export default function Notifications() {
  const [alerts, setAlerts] = useState(null);
  const [error, setError] = useState('');
  const [permission, setPermission] = useState('Notification' in window ? Notification.permission : 'unsupported');

  const load = useCallback(
    () =>
      api
        .listAlerts()
        .then(setAlerts)
        .catch((e) => setError(e.message)),
    []
  );

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  async function markRead(id) {
    await api.markAlertRead(id);
    changed();
    load();
  }

  async function markAll() {
    await api.markAllAlertsRead();
    changed();
    load();
  }

  async function enableBrowser() {
    setPermission(await Notification.requestPermission());
  }

  const unread = alerts?.filter((a) => !a.isRead).length || 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-xl font-semibold">Notifications</h1>
        <div className="flex gap-2">
          {permission === 'default' && (
            <Button variant="secondary" onClick={enableBrowser}>Enable browser notifications</Button>
          )}
          <Button variant="secondary" disabled={!unread} onClick={markAll}>Mark all as read</Button>
        </div>
      </div>
      {permission === 'granted' && <p className="text-sm text-gray-500">Browser notifications are on.</p>}
      <Alert>{error}</Alert>

      <Card>
        {!alerts ? (
          <p className="text-gray-500 text-sm">Loading…</p>
        ) : alerts.length === 0 ? (
          <p className="text-gray-500 text-sm">No notifications yet.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {alerts.map((a) => (
              <li key={a.id} className={`py-3 flex gap-3 items-start ${a.isRead ? 'text-gray-500' : ''}`}>
                <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${a.isRead ? 'bg-gray-300' : 'bg-red-500'}`} />
                <div className="flex-1 text-sm">
                  <div className={a.isRead ? '' : 'font-medium'}>{a.message}</div>
                  <div className="text-xs text-gray-500 mt-0.5">
                    <Link to={`/buildings/${a.buildingId}/dashboard`} className="text-blue-600 hover:underline">
                      {a.buildingName}
                    </Link>{' '}
                    · {new Date(a.date).toLocaleString()}
                  </div>
                </div>
                {!a.isRead && (
                  <button className="text-sm text-blue-600 hover:underline cursor-pointer" onClick={() => markRead(a.id)}>
                    Mark as read
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
