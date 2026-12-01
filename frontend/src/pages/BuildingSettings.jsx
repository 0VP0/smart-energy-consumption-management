// S3 – manage (edit / delete) a building
import { useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { api } from '../api';
import { Alert, Button, Card, Input } from '../components/ui';

export default function BuildingSettings() {
  const { building, reload } = useOutletContext();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: building.name, address: building.address });
  const [msg, setMsg] = useState(null);
  const [demo, setDemo] = useState({ days: 14, dailyKwh: '' });
  const [demoMsg, setDemoMsg] = useState(null);

  async function generate(e) {
    e.preventDefault();
    try {
      const r = await api.generateHistory(building.id, demo);
      setDemoMsg({ type: 'success', text: `Generated ${r.days} previous days (about ${r.averageKwh} kWh per day).` });
    } catch (err) {
      setDemoMsg({ type: 'error', text: err.message });
    }
  }

  async function clearHistory() {
    await api.clearHistory(building.id);
    setDemoMsg({ type: 'success', text: 'Usage history of previous days removed.' });
  }

  async function save(e) {
    e.preventDefault();
    try {
      await api.updateBuilding(building.id, form);
      setMsg({ type: 'success', text: 'Saved.' });
      reload();
    } catch (err) {
      setMsg({ type: 'error', text: err.message });
    }
  }

  async function remove() {
    if (!confirm(`Delete "${building.name}" with all its rooms, devices and readings?`)) return;
    await api.deleteBuilding(building.id);
    navigate('/');
  }

  return (
    <div className="space-y-4 max-w-xl">
      <Card title="Building details">
        <form onSubmit={save} className="space-y-3">
          <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input label="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <Button type="submit" disabled={!form.name.trim()}>Save</Button>
          {msg && <Alert type={msg.type}>{msg.text}</Alert>}
        </form>
      </Card>
      <Card title="Demo data">
        <p className="text-sm text-gray-600 mb-3">
          The daily average and the sudden-increase notification need usage from previous days. Generate sample history to
          try them now. Set a low daily kWh (e.g. 1) to trigger the notification within a few minutes.
        </p>
        <form onSubmit={generate} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
          <Input label="Previous days" type="number" min="1" max="400" value={demo.days} onChange={(e) => setDemo({ ...demo, days: e.target.value })} />
          <Input
            label="Average kWh per day"
            type="number"
            min="0"
            step="any"
            placeholder="auto from devices"
            value={demo.dailyKwh}
            onChange={(e) => setDemo({ ...demo, dailyKwh: e.target.value })}
          />
          <Button type="submit">Generate</Button>
        </form>
        <div className="mt-3 flex items-center gap-3">
          <Button variant="secondary" onClick={clearHistory}>Clear history</Button>
          {demoMsg && <Alert type={demoMsg.type}>{demoMsg.text}</Alert>}
        </div>
      </Card>
      <Card title="Danger zone">
        <Button variant="danger" onClick={remove}>Delete building</Button>
      </Card>
    </div>
  );
}
