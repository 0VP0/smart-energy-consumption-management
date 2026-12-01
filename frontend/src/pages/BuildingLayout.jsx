import { useCallback, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useParams } from 'react-router-dom';
import { api } from '../api';
import { Alert } from '../components/ui';

const tabs = [
  { to: 'dashboard', label: 'Dashboard' },
  { to: 'devices', label: 'Device Consumption' },
  { to: 'reports', label: 'Reports' },
  { to: 'prediction', label: 'Prediction' },
  { to: 'recommendations', label: 'Recommendations' },
  { to: 'rooms', label: 'Rooms & Devices' },
  { to: 'meter', label: 'Power Reading Device' },
  { to: 'settings', label: 'Settings' },
];

export default function BuildingLayout() {
  const { id } = useParams();
  const [building, setBuilding] = useState(null);
  const [error, setError] = useState('');

  const reload = useCallback(() => {
    api
      .getBuilding(id)
      .then(setBuilding)
      .catch((e) => setError(e.message));
  }, [id]);

  useEffect(() => {
    reload();
  }, [reload]);

  if (error) return <Alert>{error}</Alert>;
  if (!building) return <p className="text-gray-500">Loading…</p>;

  return (
    <div className="space-y-4">
      <div>
        <Link to="/" className="text-sm text-blue-600 hover:underline">
          ← All buildings
        </Link>
        <h1 className="text-xl font-semibold mt-1">{building.name}</h1>
        {building.address && <p className="text-sm text-gray-500">{building.address}</p>}
      </div>
      <nav className="flex gap-1 border-b border-gray-200 overflow-x-auto">
        {tabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            className={({ isActive }) =>
              `px-3 py-2 text-sm whitespace-nowrap border-b-2 -mb-px ${
                isActive ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-600 hover:text-gray-900'
              }`
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Outlet context={{ building, reload }} />
    </div>
  );
}
