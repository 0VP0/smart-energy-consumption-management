// S1 – Connect to a building's power reading device
import { useCallback, useEffect, useState } from 'react';
import { useOutletContext, useParams } from 'react-router-dom';
import { api } from '../api';
import { Alert, Button, Card, Input, StatusDot } from '../components/ui';

const emptyForm = { apiUrl: 'http://localhost:4000', serialNumber: '', apiKey: '' };

function ChannelList({ channels }) {
  return (
    <table className="w-full text-sm">
      <thead className="text-gray-500 text-left">
        <tr>
          <th className="font-normal pb-1">Channel</th>
          <th className="font-normal pb-1">Detected appliance</th>
          <th className="font-normal pb-1">Rated</th>
          <th className="font-normal pb-1">Linked device</th>
        </tr>
      </thead>
      <tbody>
        {channels.map((c) => (
          <tr key={c.channel} className="border-t border-gray-100">
            <td className="py-1">{c.channel}</td>
            <td className="py-1">{c.label}</td>
            <td className="py-1 text-gray-600">{c.ratedPower} W</td>
            <td className="py-1 text-gray-600">
              {c.linkedDevice ? `${c.linkedDevice.name} (${c.linkedDevice.roomName})` : <span className="text-gray-400">—</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function MeterConnection() {
  const { id } = useParams();
  const { reload } = useOutletContext();
  const [meter, setMeter] = useState(undefined);
  const [channels, setChannels] = useState([]);
  const [channelError, setChannelError] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { type, message, channels? }

  const load = useCallback(async () => {
    const m = await api.getMeter(id);
    setMeter(m);
    if (m) {
      try {
        const res = await api.meterChannels(id);
        setChannels(res.channels);
        setChannelError('');
      } catch (e) {
        setChannels([]);
        setChannelError(e.message);
      }
    }
  }, [id]);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const valid = form.apiUrl.trim() && form.serialNumber.trim() && form.apiKey.trim();

  async function test() {
    setBusy(true);
    setResult(null);
    try {
      const res = await api.testMeter(id, form);
      setResult({
        type: 'success',
        message: `Connection OK – ${res.status.model} (firmware ${res.status.firmware}), ${res.channels.length} channels detected.`,
        channels: res.channels,
      });
    } catch (e) {
      setResult({ type: 'error', message: `Connection failed: ${e.message}` });
    } finally {
      setBusy(false);
    }
  }

  async function connect() {
    setBusy(true);
    setResult(null);
    try {
      await api.connectMeter(id, form);
      setEditing(false);
      setForm(emptyForm);
      setResult({ type: 'success', message: 'Power reading device connected.' });
      await load();
      reload();
    } catch (e) {
      setResult({ type: 'error', message: `Connection failed: ${e.message}` });
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!confirm('Disconnect the power reading device from this building?')) return;
    await api.disconnectMeter(id);
    setResult(null);
    await load();
    reload();
  }

  if (meter === undefined) return <p className="text-gray-500">Loading…</p>;

  const showForm = !meter || editing;

  return (
    <div className="space-y-4">
      {meter && (
        <Card
          title="Connected device"
          actions={
            <div className="flex gap-2">
              {!editing && <Button variant="secondary" onClick={() => { setEditing(true); setForm({ ...emptyForm, apiUrl: meter.apiUrl }); }}>Replace</Button>}
              <Button variant="danger" onClick={disconnect}>Disconnect</Button>
            </div>
          }
        >
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-sm">
            <dt className="text-gray-500">Status</dt>
            <dd><StatusDot ok={meter.isConnected} label={meter.isConnected ? 'Online' : 'Offline'} /></dd>
            <dt className="text-gray-500">Serial number</dt>
            <dd>{meter.serialNumber}</dd>
            <dt className="text-gray-500">Model</dt>
            <dd>{meter.model || '—'}</dd>
            <dt className="text-gray-500">API URL</dt>
            <dd>{meter.apiUrl}</dd>
            <dt className="text-gray-500">Last reading</dt>
            <dd>{meter.lastSeen ? new Date(meter.lastSeen).toLocaleString() : '—'}</dd>
          </dl>
          {meter.lastError && (
            <div className="mt-3">
              <Alert>Last error: {meter.lastError}</Alert>
            </div>
          )}
        </Card>
      )}

      {meter && !editing && (
        <Card title="Detected channels">
          {channelError ? <Alert>{channelError}</Alert> : <ChannelList channels={channels} />}
        </Card>
      )}

      {showForm && (
        <Card title={meter ? 'Replace power reading device' : 'Connect a power reading device'}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Input label="Device API URL" value={form.apiUrl} onChange={set('apiUrl')} />
            <Input label="Serial number" value={form.serialNumber} onChange={set('serialNumber')} placeholder="e.g. PRD-1001" />
            <Input label="API key" value={form.apiKey} onChange={set('apiKey')} type="password" />
          </div>
          <div className="flex gap-2 mt-3">
            <Button variant="secondary" disabled={!valid || busy} onClick={test}>Test connection</Button>
            <Button disabled={!valid || busy} onClick={connect}>{busy ? 'Working…' : 'Connect'}</Button>
            {editing && <Button variant="secondary" onClick={() => { setEditing(false); setResult(null); }}>Cancel</Button>}
          </div>
          <p className="text-xs text-gray-500 mt-3">
            Simulator demo devices: PRD-1001 / demo-key-1001 (home), PRD-2001 / demo-key-2001 (office), PRD-3001 / demo-key-3001 (apartment).
          </p>
        </Card>
      )}

      {result && (
        <div className="space-y-2">
          <Alert type={result.type}>{result.message}</Alert>
          {result.channels && (
            <Card title="Channels reported by device">
              <ChannelList channels={result.channels} />
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
