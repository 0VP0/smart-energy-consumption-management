// S3 – Register more than one building
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Alert, Button, Card, Input, StatusDot } from '../components/ui';

export default function Buildings() {
  const [buildings, setBuildings] = useState([]);
  const [form, setForm] = useState({ name: '', address: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = () =>
    api
      .listBuildings()
      .then(setBuildings)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));

  useEffect(() => {
    load();
  }, []);

  async function add(e) {
    e.preventDefault();
    setError('');
    try {
      await api.createBuilding(form);
      setForm({ name: '', address: '' });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">My Buildings</h1>

      <Card title="Register a building">
        <form onSubmit={add} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
          <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. My Home" />
          <Input label="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="optional" />
          <Button type="submit" disabled={!form.name.trim()}>
            Add building
          </Button>
        </form>
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      </Card>

      {loading ? (
        <p className="text-gray-500">Loading…</p>
      ) : buildings.length === 0 ? (
        <p className="text-gray-500">No buildings yet. Register your first one above.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {buildings.map((b) => (
            <Link key={b.id} to={`/buildings/${b.id}/dashboard`} className="block">
              <Card className="hover:border-blue-400">
                <div className="font-medium">{b.name}</div>
                <div className="text-sm text-gray-500 mb-2">{b.address || 'No address'}</div>
                <div className="text-sm text-gray-600">
                  {b.roomCount} rooms · {b.deviceCount} devices
                </div>
                <div className="mt-2">
                  {b.meter ? (
                    <StatusDot ok={b.meter.isConnected} label={`${b.meter.serialNumber} ${b.meter.isConnected ? 'online' : 'offline'}`} />
                  ) : (
                    <span className="text-sm text-gray-400">No power reading device</span>
                  )}
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
