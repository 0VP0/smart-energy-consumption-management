// S12 – prediction of the consumption by the end of the month
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api';
import { Alert, Card, formatKwh } from '../components/ui';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function Stat({ label, value, hint, warn }) {
  return (
    <Card>
      <div className="text-sm text-gray-500">{label}</div>
      <div className={`text-xl font-semibold mt-1 ${warn ? 'text-red-600' : ''}`}>{value}</div>
      {hint && <div className="text-xs text-gray-500 mt-1">{hint}</div>}
    </Card>
  );
}

export default function Prediction() {
  const { id } = useParams();
  const [p, setP] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = () =>
      api
        .prediction(id)
        .then((d) => active && (setP(d), setError('')))
        .catch((e) => active && setError(e.message));
    load();
    const t = setInterval(load, 30000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [id]);

  if (error) return <Alert>{error}</Alert>;
  if (!p) return <p className="text-sm text-gray-500">Loading…</p>;
  const [y, m] = p.month.split('-').map(Number);
  const monthName = `${MONTHS[m - 1]} ${y}`;
  if (!p.available) return <Alert type="info">{p.reason}</Alert>;

  return (
    <div className="space-y-4">
      <h2 className="font-semibold text-gray-800">Predicted consumption for {monthName}</h2>
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        <Stat label="Used so far this month" value={formatKwh(p.usedSoFarKwh)} hint={`${p.daysLeft} day(s) left`} />
        <Stat label="Predicted by the end of the month" value={formatKwh(p.predictedKwh)} hint={`About ${formatKwh(p.dailyRateKwh)} per day`} />
        <Stat label="Predicted cost" value={`${p.predictedCost.toFixed(2)} SAR`} />
        <Stat
          label="Last month"
          value={formatKwh(p.lastMonthKwh)}
          warn={p.changePct !== null && p.changePct >= 10}
          hint={p.changePct === null ? 'No data for last month' : `This month is expected to be ${Math.abs(p.changePct)}% ${p.changePct >= 0 ? 'higher' : 'lower'}`}
        />
      </div>
      <Card title="Energy used this month (cumulative)">
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={p.series} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
              <XAxis dataKey="day" fontSize={12} />
              <YAxis fontSize={12} width={55} />
              <Tooltip formatter={(v, n) => [formatKwh(v), n]} labelFormatter={(d) => `Day ${d}`} />
              <Legend />
              <Line type="monotone" dataKey="actual" name="Actual" stroke="#2563eb" strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="forecast" name="Predicted" stroke="#f59e0b" strokeWidth={2} strokeDasharray="5 5" dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <p className="text-xs text-gray-500 mt-2">
          The prediction uses the current usage of this month and the usage of the previous months ({p.basis}).
        </p>
      </Card>
    </div>
  );
}
