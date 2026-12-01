// S5 – select a specific device (component) and check its consumption and history
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api';
import { Alert, Button, Card, Select, StatusDot, Tabs, formatKwh, formatPower } from '../components/ui';

const RANGES = [
  ['hour', 'Last hour'],
  ['day', 'Last 24 hours'],
  ['month', 'Last 30 days'],
];

const timeLabel = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dateLabel = (d) => new Date(`${d}T00:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric' });

function Stat({ label, value, hint }) {
  return (
    <Card>
      <div className="text-sm text-gray-500">{label}</div>
      <div className="text-xl font-semibold mt-1">{value}</div>
      {hint && <div className="text-xs text-gray-500 mt-1">{hint}</div>}
    </Card>
  );
}

function HistoryChart({ history }) {
  if (!history) return <p className="text-sm text-gray-500">Loading…</p>;
  if (history.unit === 'kWh') {
    if (!history.points.some((p) => p.kwh !== null)) return <p className="text-sm text-gray-500">No daily data yet.</p>;
    return (
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={history.points} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#eee" vertical={false} />
          <XAxis dataKey="date" tickFormatter={dateLabel} fontSize={12} minTickGap={20} />
          <YAxis fontSize={12} width={50} />
          <Tooltip labelFormatter={dateLabel} formatter={(v) => [formatKwh(v), 'Energy']} />
          <Bar dataKey="kwh" fill="#2563eb" isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    );
  }
  if (history.points.length < 1) return <p className="text-sm text-gray-500">No readings in this period yet (points are saved every minute).</p>;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={history.points} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
        <XAxis dataKey="t" tickFormatter={timeLabel} fontSize={12} minTickGap={40} />
        <YAxis fontSize={12} width={50} tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}kW` : `${v}W`)} />
        <Tooltip labelFormatter={(t) => new Date(t).toLocaleString()} formatter={(v) => [formatPower(v), 'Average power']} />
        <Line type="monotone" dataKey="power" stroke="#2563eb" dot={history.points.length < 3} isAnimationActive={false} strokeWidth={2} />
      </LineChart>
    </ResponsiveContainer>
  );
}

export default function DeviceDetail() {
  const { id, deviceId } = useParams();
  const navigate = useNavigate();
  const [rooms, setRooms] = useState([]);
  const [device, setDevice] = useState(null);
  const [range, setRange] = useState('hour');
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // S13 – turn the device off or on again through the meter
  async function togglePower() {
    setBusy(true);
    try {
      await api.setDevicePower(device.id, device.live?.state !== 'on');
      setDevice(await api.getDevice(device.id));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    api.listRooms(id).then(setRooms).catch(() => {});
  }, [id]);

  useEffect(() => {
    let active = true;
    const load = () =>
      api
        .getDevice(deviceId)
        .then((d) => {
          if (active) {
            setDevice(d);
            setError('');
          }
        })
        .catch((e) => active && setError(e.message));
    setDevice(null);
    load();
    const t = setInterval(load, 3000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [deviceId]);

  useEffect(() => {
    let active = true;
    const load = () =>
      api
        .deviceHistory(deviceId, range)
        .then((h) => active && setHistory(h))
        .catch(() => {});
    setHistory(null);
    load();
    const t = setInterval(load, 20000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [deviceId, range]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Link to=".." relative="path" className="text-sm text-blue-600 hover:underline mb-2">
          ← All devices
        </Link>
        <Select label="Select a device" className="w-72" value={deviceId} onChange={(e) => navigate(`../${e.target.value}`, { relative: 'path' })}>
          {rooms.map((r) => (
            <optgroup key={r.id} label={r.name}>
              {r.devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </div>

      <Alert>{error}</Alert>

      {device && (
        <>
          <div className="flex items-center gap-3 text-sm text-gray-500">
            <span className="text-lg font-semibold text-gray-900">{device.name}</span>
            <span>{device.roomName}</span>
            {device.channel && <span>· channel {device.channel}</span>}
            {device.live ? (
              <StatusDot ok={device.live.state === 'on'} label={device.live.state === 'on' ? 'On' : 'Off'} />
            ) : (
              <span className="text-gray-400">{device.metered ? '· no live data' : '· not metered'}</span>
            )}
            {device.live && (
              <Button variant={device.live.state === 'on' ? 'danger' : 'primary'} onClick={togglePower} disabled={busy} className="ml-auto">
                {device.live.state === 'on' ? 'Turn off' : 'Turn on'}
              </Button>
            )}
          </div>

          {!device.metered && (
            <Alert type="info">This device is not linked to a meter channel, so its consumption is not measured. Link it in Rooms &amp; Devices.</Alert>
          )}

          <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
            <Stat
              label="Power now"
              value={formatPower(device.live?.power)}
              hint={device.live ? `${device.live.current.toFixed(2)} A` : null}
            />
            <Stat label="Today" value={formatKwh(device.todayKwh)} />
            <Stat label="Daily average (previous 7 days)" value={formatKwh(device.averageDailyKwh)} />
            <Stat label="Last 30 days" value={formatKwh(device.last30DaysKwh)} hint={device.ratedPower ? `Rated ${device.ratedPower} W` : null} />
          </div>

          <Card title="Consumption history" actions={<Tabs options={RANGES} value={range} onChange={setRange} />}>
            <div className="h-64">
              <HistoryChart history={history} />
            </div>
            <p className="text-xs text-gray-500 mt-2">
              {range === 'month' ? 'Energy used per day.' : range === 'day' ? 'Average power per 15 minutes.' : 'Average power per minute.'}
            </p>
          </Card>
        </>
      )}
    </div>
  );
}
