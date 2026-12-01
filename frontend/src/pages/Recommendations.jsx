// S6 – recommendations for using energy more efficiently
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api';
import { Alert, Card, formatKwh } from '../components/ui';

const BADGE = {
  high: 'bg-red-50 text-red-700 border-red-200',
  medium: 'bg-amber-50 text-amber-700 border-amber-200',
  low: 'bg-gray-50 text-gray-600 border-gray-200',
};

export default function Recommendations() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = () =>
      api
        .recommendations(id)
        .then((d) => active && (setData(d), setError('')))
        .catch((e) => active && setError(e.message));
    load();
    const t = setInterval(load, 30000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [id]);

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <p className="text-sm text-gray-500">Loading…</p>;

  return (
    <div className="space-y-4">
      <Card>
        <div className="text-sm text-gray-500">Possible saving if you follow these recommendations</div>
        <div className="text-2xl font-semibold mt-1">
          {formatKwh(data.totalSavingKwh)} <span className="text-base font-normal text-gray-500">per month (about {data.totalSavingCost.toFixed(2)} SAR)</span>
        </div>
      </Card>
      {data.recommendations.map((r) => (
        <Card key={r.id}>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className={`text-xs border rounded px-1.5 py-0.5 ${BADGE[r.priority]}`}>{r.priority}</span>
            <span className="text-xs text-gray-500">{r.category}</span>
            {r.savingKwh > 0 && (
              <span className="ml-auto text-sm text-green-700">
                Save about {r.savingKwh.toFixed(1)} kWh / month ({r.savingCost.toFixed(2)} SAR)
              </span>
            )}
          </div>
          <h3 className="font-semibold text-gray-800">{r.title}</h3>
          <p className="text-sm text-gray-600 mt-1">{r.message}</p>
        </Card>
      ))}
    </div>
  );
}
