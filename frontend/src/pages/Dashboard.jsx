// S2 – Real-time energy consumption dashboard
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api';
import { Alert, Card, StatusDot, formatKwh, formatPower } from '../components/ui';

const REFRESH_MS = 3000;

const timeLabel = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dateLabel = (d) => new Date(`${d}T00:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric' });

function Stat({ label, value, hint, warn }) {
  return (
    <Card>
      <div className="text-sm text-gray-500">{label}</div>
      <div className={`text-2xl font-semibold mt-1 ${warn ? 'text-red-600' : ''}`}>{value}</div>
      {hint && <div className="text-xs text-gray-500 mt-1">{hint}</div>}
    </Card>
  );
}

// S14 – daily usage of the last 14 days with the average of the previous days
function DailyUsage({ id, refreshKey }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    api.dailyUsage(id, 14).then(setData).catch(() => {});
  }, [id, refreshKey]);
  if (!data) return null;
  const hasHistory = data.days.some((d) => d.kwh !== null && d.date !== data.today);
  return (
    <Card title="Daily usage – last 14 days">
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data.days} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#eee" vertical={false} />
            <XAxis dataKey="date" tickFormatter={dateLabel} fontSize={12} minTickGap={10} />
            <YAxis fontSize={12} width={45} />
            <Tooltip labelFormatter={dateLabel} formatter={(v) => [formatKwh(v), 'Usage']} />
            <Bar dataKey="kwh" fill="#2563eb" isAnimationActive={false} />
            {data.averageKwh !== null && (
              <ReferenceLine y={data.averageKwh} stroke="#6b7280" strokeDasharray="4 4" label={{ value: 'avg', position: 'insideTopRight', fontSize: 11, fill: '#6b7280' }} />
            )}
            {data.thresholdKwh !== null && (
              <ReferenceLine y={data.thresholdKwh} stroke="#dc2626" strokeDasharray="4 4" label={{ value: 'alert', position: 'insideTopRight', fontSize: 11, fill: '#dc2626' }} />
            )}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="text-xs text-gray-500 mt-2">
        {data.averageKwh === null
          ? `The average needs at least 3 previous days of data${hasHistory ? '' : ' – for a quick demo, generate sample history in Settings'}.`
          : `Average of the previous ${data.previousDays} days: ${formatKwh(data.averageKwh)}. You are notified when a day's usage goes above ${Math.round(data.factor * 100)}% of the average (${formatKwh(data.thresholdKwh)}).`}
      </p>
    </Card>
  );
}

export default function Dashboard() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [alerts, setAlerts] = useState([]);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    const load = () =>
      api
        .liveConsumption(id)
        .then((d) => {
          if (!active) return;
          setData(d);
          setError('');
        })
        .catch((e) => active && setError(`Cannot load consumption: ${e.message}`));
    const loadAlerts = () =>
      api
        .listAlerts(`?unread=1&buildingId=${id}`)
        .then((a) => active && setAlerts(a))
        .catch(() => {});
    load();
    loadAlerts();
    const t = setInterval(load, REFRESH_MS);
    const t2 = setInterval(() => {
      loadAlerts();
      setTick((n) => n + 1); // refresh daily usage chart
    }, 30000);
    window.addEventListener('alerts-changed', loadAlerts);
    return () => {
      active = false;
      clearInterval(t);
      clearInterval(t2);
      window.removeEventListener('alerts-changed', loadAlerts);
    };
  }, [id]);

  async function dismiss(alertId) {
    await api.markAlertRead(alertId);
    setAlerts((a) => a.filter((x) => x.id !== alertId));
    window.dispatchEvent(new Event('alerts-changed'));
  }

  if (!data) return error ? <Alert>{error}</Alert> : <p className="text-gray-500">Loading…</p>;

  if (!data.paired) {
    return (
      <Alert type="info">
        No power reading device is connected to this building.{' '}
        <Link to="../meter" className="underline">
          Connect one
        </Link>{' '}
        to see real-time consumption.
      </Alert>
    );
  }

  const maxRoom = Math.max(1, ...data.rooms.map((r) => r.power));
  const u = data.usage;
  const aboveThreshold = u.thresholdKwh !== null && u.todayKwh > u.thresholdKwh;

  return (
    <div className="space-y-4">
      <Alert>{error}</Alert>
      {alerts.map((a) => (
        <div key={a.id} className="border border-amber-300 bg-amber-50 text-amber-900 rounded px-3 py-2 text-sm flex justify-between gap-3">
          <span>⚠️ {a.message}</span>
          <button className="text-amber-900 underline shrink-0 cursor-pointer" onClick={() => dismiss(a.id)}>
            Dismiss
          </button>
        </div>
      ))}
      {!data.online && (
        <Alert>
          Connection to power reading device failed: {data.error || 'no data'}. Showing last known values
          {data.lastSeen ? ` from ${timeLabel(data.lastSeen)}` : ''}.
        </Alert>
      )}

      <div className="flex items-center justify-between text-sm text-gray-500">
        <StatusDot ok={data.online} label={`${data.serialNumber} · ${data.online ? 'live' : 'offline'}`} />
        {data.timestamp && <span>Updated {timeLabel(data.timestamp)}</span>}
      </div>

      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        <Stat label="Total power" value={formatPower(data.totalPower)} />
        <Stat label="Current" value={data.totalCurrent != null ? `${data.totalCurrent.toFixed(2)} A` : '—'} />
        <Stat label="Voltage" value={data.voltage != null ? `${data.voltage} V` : '—'} />
        <Stat
          label="Today's usage"
          value={formatKwh(u.todayKwh)}
          warn={aboveThreshold}
          hint={u.averageKwh !== null ? `Daily average ${formatKwh(u.averageKwh)}` : 'No daily average yet'}
        />
      </div>

      <Card title="Total power – last 10 minutes">
        <div className="h-64">
          {data.history.length < 2 ? (
            <p className="text-sm text-gray-500">Collecting data…</p>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.history} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                <XAxis dataKey="t" tickFormatter={timeLabel} minTickGap={40} fontSize={12} />
                <YAxis fontSize={12} tickFormatter={(v) => `${(v / 1000).toFixed(1)}kW`} width={50} />
                <Tooltip labelFormatter={timeLabel} formatter={(v) => [formatPower(v), 'Power']} />
                <Line type="monotone" dataKey="power" stroke="#2563eb" dot={false} isAnimationActive={false} strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </Card>

      <DailyUsage id={id} refreshKey={tick} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Consumption by room">
          {data.rooms.length === 0 ? (
            <p className="text-sm text-gray-500">
              No rooms yet. <Link to="../rooms" className="text-blue-600 underline">Add rooms and devices</Link>.
            </p>
          ) : (
            <ul className="space-y-2">
              {data.rooms.map((r) => (
                <li key={r.id} className="text-sm">
                  <div className="flex justify-between">
                    <span>{r.name}</span>
                    <span className="font-medium">{formatPower(r.power)}</span>
                  </div>
                  <div className="h-2 bg-gray-100 rounded mt-1">
                    <div className="h-2 bg-blue-500 rounded" style={{ width: `${(r.power / maxRoom) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Devices (highest first)"
          actions={<Link to="../devices" className="text-sm text-blue-600 hover:underline">Device consumption →</Link>}
        >
          {data.devices.length === 0 ? (
            <p className="text-sm text-gray-500">No devices registered.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-gray-500 text-left">
                <tr>
                  <th className="font-normal pb-1">Device</th>
                  <th className="font-normal pb-1">Room</th>
                  <th className="font-normal pb-1">Status</th>
                  <th className="font-normal pb-1 text-right">Power</th>
                </tr>
              </thead>
              <tbody>
                {data.devices.map((d) => (
                  <tr key={d.id} className="border-t border-gray-100">
                    <td className="py-1">
                      <Link to={`../devices/${d.id}`} className="text-blue-600 hover:underline">{d.name}</Link>
                    </td>
                    <td className="py-1 text-gray-500">{d.roomName}</td>
                    <td className="py-1">{d.metered ? d.status : <span className="text-gray-400">not metered</span>}</td>
                    <td className="py-1 text-right font-medium">{formatPower(d.power)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      {data.unassigned.length > 0 && (
        <Card title="Meter channels not linked to a device">
          <p className="text-sm text-gray-500 mb-2">
            These are counted in the total. Link them to a device in{' '}
            <Link to="../rooms" className="text-blue-600 underline">Rooms &amp; Devices</Link>.
          </p>
          <div className="flex flex-wrap gap-2">
            {data.unassigned.map((c) => (
              <span key={c.channel} className="text-sm bg-gray-100 rounded px-2 py-1">
                {c.channel} · {c.label} · {formatPower(c.power)}
              </span>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
