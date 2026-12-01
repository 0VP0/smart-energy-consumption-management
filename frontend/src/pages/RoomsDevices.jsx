// S4 – Define rooms, S10 – Define devices manually
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { Alert, Button, Card, Input, Select } from '../components/ui';

function ChannelSelect({ meta, value, onChange, currentDeviceId, currentChannel }) {
  const { channels, canProvision } = meta;
  // existing channels that are free (or already belong to this device)
  const free = channels.filter((c) => !c.linkedDevice || c.linkedDevice.id === currentDeviceId);
  const hasCurrent = currentChannel && !channels.some((c) => c.channel === currentChannel);
  return (
    <Select label="Meter channel" value={value || ''} onChange={(e) => onChange(e.target.value, channels.find((c) => c.channel === e.target.value))}>
      {canProvision && <option value="new">+ New channel on meter</option>}
      <option value="">— not metered —</option>
      {hasCurrent && <option value={currentChannel}>{currentChannel} (not reported by meter)</option>}
      {free.length > 0 && (
        <optgroup label="Free channels on meter">
          {free.map((c) => (
            <option key={c.channel} value={c.channel}>
              {c.channel} · {c.label}
            </option>
          ))}
        </optgroup>
      )}
    </Select>
  );
}

function DeviceForm({ initial, rooms, meta, onSave, onCancel, submitLabel }) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const typeOf = (t) => meta.types.find((x) => x.type === t);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await onSave(form);
      if (!initial.id) setForm({ ...initial });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function changeType(type) {
    setForm((f) => {
      const prevLabel = typeOf(f.type)?.label;
      // keep a custom name, but follow the type while the name is empty or still the default
      const name = !f.name || f.name === prevLabel ? typeOf(type)?.label || '' : f.name;
      return { ...f, type, name };
    });
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className={`grid gap-2 items-end ${rooms ? 'sm:grid-cols-5' : 'sm:grid-cols-4'}`}>
        <Select label="Type" value={form.type} onChange={(e) => changeType(e.target.value)}>
          {meta.types.map((t) => (
            <option key={t.type} value={t.type}>
              {t.label}
            </option>
          ))}
        </Select>
        <Input label="Device name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Bedroom AC" />
        <Input
          label="Rated power (W)"
          type="number"
          min="0"
          value={form.ratedPower ?? ''}
          placeholder={String(typeOf(form.type)?.defaultPower ?? '')}
          onChange={(e) => setForm({ ...form, ratedPower: e.target.value })}
        />
        <ChannelSelect
          meta={meta}
          value={form.channel}
          currentDeviceId={initial.id}
          currentChannel={initial.channel && initial.channel !== 'new' ? initial.channel : null}
          onChange={(channel, ch) =>
            setForm((f) => ({
              ...f,
              channel,
              type: ch?.type && !f.name ? ch.type : f.type,
              name: f.name || ch?.label || '',
              ratedPower: f.ratedPower || ch?.ratedPower || '',
            }))
          }
        />
        {rooms && (
          <Select label="Room" value={form.roomId} onChange={(e) => setForm({ ...form, roomId: Number(e.target.value) })}>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        )}
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={!form.name?.trim() || busy}>
          {busy ? 'Saving…' : submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      <Alert>{error}</Alert>
    </form>
  );
}

function RoomCard({ room, rooms, meta, onChanged }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(room.name);
  const [editingId, setEditingId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');

  async function rename(e) {
    e.preventDefault();
    try {
      await api.updateRoom(room.id, { name });
      setRenaming(false);
      setError('');
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  async function removeRoom() {
    if (!confirm(`Delete room "${room.name}" and its ${room.devices.length} device(s)?`)) return;
    await api.deleteRoom(room.id);
    onChanged();
  }

  async function removeDevice(d) {
    if (!confirm(`Delete device "${d.name}"?`)) return;
    await api.deleteDevice(d.id);
    onChanged();
  }

  const channelLabel = (ch) => meta.channels.find((c) => c.channel === ch)?.label;
  const typeLabel = (t) => meta.types.find((x) => x.type === t)?.label || t;

  return (
    <Card
      title={
        renaming ? (
          <form onSubmit={rename} className="flex gap-2">
            <input className="border border-gray-300 rounded px-2 py-1 text-sm" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            <Button type="submit" disabled={!name.trim()}>Save</Button>
            <Button type="button" variant="secondary" onClick={() => { setRenaming(false); setName(room.name); }}>Cancel</Button>
          </form>
        ) : (
          room.name
        )
      }
      actions={
        !renaming && (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setRenaming(true)}>Rename</Button>
            <Button variant="danger" onClick={removeRoom}>Delete</Button>
          </div>
        )
      }
    >
      <Alert>{error}</Alert>
      {room.devices.length === 0 ? (
        <p className="text-sm text-gray-500 mb-3">No devices in this room.</p>
      ) : (
        <table className="w-full text-sm mb-3">
          <thead className="text-gray-500 text-left">
            <tr>
              <th className="font-normal pb-1">Device</th>
              <th className="font-normal pb-1">Type</th>
              <th className="font-normal pb-1">Meter channel</th>
              <th className="font-normal pb-1">Rated power</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {room.devices.map((d) =>
              editingId === d.id ? (
                <tr key={d.id} className="border-t border-gray-100">
                  <td colSpan={5} className="py-2">
                    <DeviceForm
                      initial={{ id: d.id, name: d.name, type: d.type, channel: d.channel || '', ratedPower: d.rated_power ?? '', roomId: d.room_id }}
                      rooms={rooms}
                      meta={meta}
                      submitLabel="Save"
                      onCancel={() => setEditingId(null)}
                      onSave={async (f) => {
                        await api.updateDevice(d.id, f);
                        setEditingId(null);
                        onChanged();
                      }}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={d.id} className="border-t border-gray-100">
                  <td className="py-1.5">
                    <Link to={`../devices/${d.id}`} className="text-blue-600 hover:underline">{d.name}</Link>
                  </td>
                  <td className="py-1.5 text-gray-600">{typeLabel(d.type)}</td>
                  <td className="py-1.5 text-gray-600">
                    {d.channel ? `${d.channel}${channelLabel(d.channel) ? ` · ${channelLabel(d.channel)}` : ''}` : <span className="text-gray-400">not metered</span>}
                  </td>
                  <td className="py-1.5 text-gray-600">{d.rated_power != null ? `${d.rated_power} W` : '—'}</td>
                  <td className="py-1.5 text-right space-x-2 whitespace-nowrap">
                    <button className="text-blue-600 hover:underline cursor-pointer" onClick={() => setEditingId(d.id)}>Edit</button>
                    <button className="text-red-600 hover:underline cursor-pointer" onClick={() => removeDevice(d)}>Delete</button>
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
      )}

      {adding ? (
        <div className="border-t border-gray-100 pt-3">
          <DeviceForm
            initial={{ name: '', type: meta.types[0]?.type || 'other', channel: meta.canProvision ? 'new' : '', ratedPower: '' }}
            meta={meta}
            submitLabel="Add device"
            onCancel={() => setAdding(false)}
            onSave={async (f) => {
              await api.createDevice(room.id, f);
              setAdding(false);
              onChanged();
            }}
          />
        </div>
      ) : (
        <Button variant="secondary" onClick={() => setAdding(true)}>+ Add device</Button>
      )}
    </Card>
  );
}

export default function RoomsDevices() {
  const { id } = useParams();
  const [rooms, setRooms] = useState(null);
  const [channels, setChannels] = useState([]);
  const [channelError, setChannelError] = useState('');
  const [types, setTypes] = useState([]);
  const [paired, setPaired] = useState(false);
  const [newRoom, setNewRoom] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setRooms(await api.listRooms(id));
    } catch (e) {
      setError(e.message);
    }
    try {
      const res = await api.meterChannels(id);
      setChannels(res.channels);
      setPaired(res.paired);
      setChannelError(res.paired ? '' : 'No power reading device connected – devices can be added but will not be metered.');
    } catch (e) {
      setChannels([]);
      setPaired(true);
      setChannelError(`Could not load meter channels: ${e.message}`);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    api.applianceTypes().then(setTypes).catch(() => setTypes([{ type: 'other', label: 'Other' }]));
  }, []);

  // a new channel can be paired only when the meter is connected and answering
  const meta = { types, channels, canProvision: paired && !channelError };

  async function addRoom(e) {
    e.preventDefault();
    setError('');
    try {
      await api.createRoom(id, { name: newRoom });
      setNewRoom('');
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  if (!rooms) return error ? <Alert>{error}</Alert> : <p className="text-gray-500">Loading…</p>;

  return (
    <div className="space-y-4">
      <Card title="Add a room">
        <form onSubmit={addRoom} className="flex gap-2 items-end">
          <Input className="flex-1" value={newRoom} onChange={(e) => setNewRoom(e.target.value)} placeholder="e.g. Living Room" />
          <Button type="submit" disabled={!newRoom.trim()}>Add room</Button>
        </form>
        <div className="mt-2">
          <Alert>{error}</Alert>
        </div>
      </Card>

      {channelError && <Alert type="info">{channelError}</Alert>}

      {rooms.length === 0 ? (
        <p className="text-gray-500 text-sm">No rooms yet.</p>
      ) : (
        rooms.map((r) => <RoomCard key={r.id} room={r} rooms={rooms} meta={meta} onChanged={load} />)
      )}
    </div>
  );
}
