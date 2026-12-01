// Minimal shared UI pieces
export function Card({ title, children, actions, className = '' }) {
  return (
    <div className={`bg-white border border-gray-200 rounded-lg p-4 ${className}`}>
      {(title || actions) && (
        <div className="flex items-center justify-between mb-3">
          {title && <h2 className="font-semibold text-gray-800">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </div>
  );
}

const variants = {
  primary: 'bg-blue-600 text-white hover:bg-blue-700',
  secondary: 'bg-white border border-gray-300 text-gray-700 hover:bg-gray-50',
  danger: 'bg-white border border-red-300 text-red-600 hover:bg-red-50',
};

export function Button({ variant = 'primary', className = '', ...props }) {
  return (
    <button
      className={`px-3 py-1.5 rounded text-sm disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed ${variants[variant]} ${className}`}
      {...props}
    />
  );
}

export function Input({ label, className = '', ...props }) {
  return (
    <label className={`block text-sm ${className}`}>
      {label && <span className="block text-gray-600 mb-1">{label}</span>}
      <input className="w-full border border-gray-300 rounded px-2 py-1.5 focus:outline-none focus:border-blue-500" {...props} />
    </label>
  );
}

export function Select({ label, children, className = '', ...props }) {
  return (
    <label className={`block text-sm ${className}`}>
      {label && <span className="block text-gray-600 mb-1">{label}</span>}
      <select className="w-full border border-gray-300 rounded px-2 py-1.5 bg-white" {...props}>
        {children}
      </select>
    </label>
  );
}

export function Alert({ type = 'error', children }) {
  if (!children) return null;
  const styles = {
    error: 'bg-red-50 text-red-700 border-red-200',
    success: 'bg-green-50 text-green-700 border-green-200',
    info: 'bg-blue-50 text-blue-700 border-blue-200',
  };
  return <div className={`border rounded px-3 py-2 text-sm ${styles[type]}`}>{children}</div>;
}

export function StatusDot({ ok, label }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <span className={`w-2 h-2 rounded-full ${ok ? 'bg-green-500' : 'bg-red-500'}`} />
      {label}
    </span>
  );
}

export function formatKwh(kwh) {
  if (kwh === null || kwh === undefined) return '—';
  return `${kwh < 10 ? kwh.toFixed(3) : kwh.toFixed(1)} kWh`;
}

export function Tabs({ options, value, onChange }) {
  return (
    <div className="inline-flex border border-gray-300 rounded overflow-hidden text-sm">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          className={`px-3 py-1 cursor-pointer ${value === v ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function formatPower(w) {
  if (w === null || w === undefined) return '—';
  return w >= 1000 ? `${(w / 1000).toFixed(2)} kW` : `${Math.round(w)} W`;
}
