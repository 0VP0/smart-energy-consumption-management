// S7, S8, S9 – daily, monthly and yearly consumption reports
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api';
import { Alert, Button, Card, Input, Tabs, formatKwh } from '../components/ui';

const TYPES = [
  ['daily', 'Daily'],
  ['monthly', 'Monthly'],
  ['yearly', 'Yearly'],
];
const pad = (n) => String(n).padStart(2, '0');
const now = new Date();
const TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const sar = (n) => (n === null || n === undefined ? '—' : `${n.toFixed(2)} SAR`);

function Stat({ label, value, hint }) {
  return (
    <Card>
      <div className="text-sm text-gray-500">{label}</div>
      <div className="text-xl font-semibold mt-1">{value}</div>
      {hint && <div className="text-xs text-gray-500 mt-1">{hint}</div>}
    </Card>
  );
}

function change(pct, what, unit = '') {
  if (pct === null || pct === undefined) return `No ${what} to compare with`;
  return `${Math.abs(pct)}% ${pct >= 0 ? 'more' : 'less'} ${unit}than ${what}`;
}

function downloadCsv(r) {
  const lines = [
    [r.title],
    [],
    ['Period', 'kWh'],
    ...r.series.map((p) => [p.label, p.kwh ?? '']),
    [],
    ['Device', 'Room', 'kWh', 'Cost (SAR)', 'Share %'],
    ...r.devices.map((d) => [d.name, d.roomName, d.kwh, d.cost, d.share]),
    [],
    ['Total kWh', r.totalKwh],
    ['Cost (SAR)', r.cost],
  ];
  const csv = lines.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `${r.type}-report-${r.period}.csv`;
  a.click();
}

export default function Reports() {
  const { id } = useParams();
  const [type, setType] = useState('daily');
  const [period, setPeriod] = useState({ daily: TODAY, monthly: TODAY.slice(0, 7), yearly: TODAY.slice(0, 4) });
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const value = period[type];
    const load = type === 'daily' ? api.dailyReport(id, value) : type === 'monthly' ? api.monthlyReport(id, value) : api.yearlyReport(id, value);
    load
      .then((r) => {
        if (active) {
          setReport(r);
          setError('');
        }
      })
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [id, type, period]);

  const r = report && report.type === type ? report : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Tabs options={TYPES} value={type} onChange={setType} />
        {type === 'daily' && (
          <Input type="date" value={period.daily} max={TODAY} onChange={(e) => e.target.value && setPeriod({ ...period, daily: e.target.value })} />
        )}
        {type === 'monthly' && (
          <Input type="month" value={period.monthly} max={TODAY.slice(0, 7)} onChange={(e) => e.target.value && setPeriod({ ...period, monthly: e.target.value })} />
        )}
        {type === 'yearly' && (
          <Input type="number" className="w-28" value={period.yearly} min="2000" max={TODAY.slice(0, 4)} onChange={(e) => /^\d{4}$/.test(e.target.value) && setPeriod({ ...period, yearly: e.target.value })} />
        )}
        {r && (
          <Button variant="secondary" onClick={() => downloadCsv(r)} className="ml-auto">
            Download CSV
          </Button>
        )}
      </div>
      <Alert>{error}</Alert>

      {!r ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : (
        <>
          <h2 className="font-semibold text-gray-800">{r.title}</h2>
          <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
            <Stat label="Total energy" value={formatKwh(r.totalKwh)} />
            <Stat label="Estimated cost" value={sar(r.cost)} hint={`Tariff ${r.tariff} SAR per kWh`} />
            {r.type === 'daily' && (
              <>
                <Stat label="Average day (previous 7 days)" value={formatKwh(r.averageKwh)} hint={change(r.changePct, 'the average day')} />
                <Stat label="Peak hour" value={r.peakHour ? r.peakHour.hour : '—'} hint={r.peakHour ? formatKwh(r.peakHour.kwh) : 'Hourly data is kept 30 days'} />
              </>
            )}
            {r.type === 'monthly' && (
              <>
                <Stat label="Average per day" value={formatKwh(r.averageDailyKwh)} hint={`${r.daysWithData} day(s) with data`} />
                <Stat label="Previous month" value={formatKwh(r.previousKwh)} hint={change(r.changePct, 'the previous month', 'per day ')} />
              </>
            )}
            {r.type === 'yearly' && (
              <>
                <Stat label="Average per month" value={formatKwh(r.averageMonthlyKwh)} hint={`${r.monthsWithData} month(s) with data`} />
                <Stat label="Previous year" value={formatKwh(r.previousKwh)} hint={change(r.changePct, 'the previous year', 'per day ')} />
              </>
            )}
          </div>

          <Card title={r.type === 'daily' ? 'Energy per hour' : r.type === 'monthly' ? 'Energy per day' : 'Energy per month'}>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={r.series} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eee" vertical={false} />
                  <XAxis dataKey="label" fontSize={12} minTickGap={8} />
                  <YAxis fontSize={12} width={50} />
                  <Tooltip formatter={(v) => [formatKwh(v), 'Energy']} />
                  <Bar dataKey="kwh" fill="#2563eb" isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            {r.type === 'monthly' && r.highestDay && (
              <p className="text-xs text-gray-500 mt-2">Highest day: {r.highestDay.date} ({formatKwh(r.highestDay.kwh)})</p>
            )}
            {r.type === 'yearly' && r.highestMonth && (
              <p className="text-xs text-gray-500 mt-2">Highest month: {r.highestMonth.month} ({formatKwh(r.highestMonth.kwh)})</p>
            )}
          </Card>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Rooms">
              {r.rooms.length === 0 ? (
                <p className="text-sm text-gray-500">No rooms yet.</p>
              ) : (
                <table className="w-full text-sm">
                  <tbody>
                    {r.rooms.map((x) => (
                      <tr key={x.name} className="border-t border-gray-100 first:border-0">
                        <td className="py-1.5">{x.name}</td>
                        <td className="py-1.5 text-right">{formatKwh(x.kwh)}</td>
                        <td className="py-1.5 text-right text-gray-500">{sar(x.cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card title="Devices" className="lg:col-span-2">
              {r.devices.length === 0 ? (
                <p className="text-sm text-gray-500">No devices yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-gray-500 text-left">
                      <tr>
                        <th className="font-normal pb-2">Device</th>
                        <th className="font-normal pb-2 hidden sm:table-cell">Room</th>
                        <th className="font-normal pb-2 text-right">Energy</th>
                        <th className="font-normal pb-2 text-right">Cost</th>
                        <th className="font-normal pb-2 text-right">Share</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.devices.map((d) => (
                        <tr key={d.id} className="border-t border-gray-100">
                          <td className="py-1.5">{d.name}</td>
                          <td className="py-1.5 text-gray-500 hidden sm:table-cell">{d.roomName}</td>
                          <td className="py-1.5 text-right">{formatKwh(d.kwh)}</td>
                          <td className="py-1.5 text-right text-gray-500">{sar(d.cost)}</td>
                          <td className="py-1.5 text-right text-gray-500">{d.share}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
