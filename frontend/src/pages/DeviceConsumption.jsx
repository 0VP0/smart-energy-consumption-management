// S11 – consumption of every device, sorted from highest to lowest
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { Alert, Card, Tabs, formatKwh, formatPower } from '../components/ui';

const PERIODS = [
  ['today', 'Today'],
  ['7d', 'Last 7 days'],
  ['30d', 'Last 30 days'],
];

export default function DeviceConsumption() {
  const { id } = useParams();
  const [period, setPeriod] = useState('today');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = () =>
      api
        .deviceConsumption(id, period)
        .then((d) => {
          if (active) {
            setData(d);
            setError('');
          }
        })
        .catch((e) => active && setError(e.message));
    load();
    const t = setInterval(load, 5000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [id, period]);

  const max = Math.max(0.000001, ...(data?.devices || []).map((d) => d.kwh));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <Tabs options={PERIODS} value={period} onChange={setPeriod} />
        {data && <span className="text-sm text-gray-500">Total of all devices: {formatKwh(data.totalKwh)}</span>}
      </div>
      <Alert>{error}</Alert>

      <Card title="Devices sorted from highest to lowest consumption">
        {!data ? (
          <p className="text-sm text-gray-500">Loading…</p>
        ) : data.devices.length === 0 ? (
          <p className="text-sm text-gray-500">
            No devices yet. <Link to="../rooms" className="text-blue-600 underline">Add devices</Link>.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-gray-500 text-left">
                <tr>
                  <th className="font-normal pb-2 w-8">#</th>
                  <th className="font-normal pb-2">Device</th>
                  <th className="font-normal pb-2 hidden sm:table-cell">Room</th>
                  <th className="font-normal pb-2 text-right">Now</th>
                  <th className="font-normal pb-2 text-right">Energy</th>
                  <th className="font-normal pb-2 w-1/4 pl-4 hidden sm:table-cell">Share</th>
                </tr>
              </thead>
              <tbody>
                {data.devices.map((d, i) => (
                  <tr key={d.id} className="border-t border-gray-100">
                    <td className="py-2 text-gray-400">{i + 1}</td>
                    <td className="py-2">
                      <Link to={`${d.id}`} className="text-blue-600 hover:underline">{d.name}</Link>
                      {!d.metered && <span className="text-gray-400 text-xs ml-1">(not metered)</span>}
                    </td>
                    <td className="py-2 text-gray-500 hidden sm:table-cell">{d.roomName}</td>
                    <td className="py-2 text-right whitespace-nowrap">{formatPower(d.power)}</td>
                    <td className="py-2 text-right font-medium whitespace-nowrap">{formatKwh(d.kwh)}</td>
                    <td className="py-2 pl-4 hidden sm:table-cell">
                      <div className="flex items-center gap-2">
                        <div className="h-2 bg-gray-100 rounded flex-1">
                          <div className="h-2 bg-blue-500 rounded" style={{ width: `${(d.kwh / max) * 100}%` }} />
                        </div>
                        <span className="text-xs text-gray-500 w-10 text-right">{d.share}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
