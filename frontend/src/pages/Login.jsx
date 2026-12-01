// Log in and register (Sprint 3)
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, auth } from '../api';
import { Alert, Button, Input } from '../components/ui';

export default function Login({ mode = 'login' }) {
  const navigate = useNavigate();
  const register = mode === 'register';
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const session = register ? await api.register(form) : await api.login({ email: form.email, password: form.password });
      auth.save(session);
      navigate('/');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-sm mx-auto mt-12">
      <form onSubmit={submit} className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
        <h1 className="font-semibold text-gray-800">{register ? 'Create an account' : 'Log in'}</h1>
        {register && <Input label="Name" value={form.name} onChange={set('name')} autoComplete="name" />}
        <Input label="Email" type="email" value={form.email} onChange={set('email')} autoComplete="email" />
        <Input label="Password" type="password" value={form.password} onChange={set('password')} autoComplete={register ? 'new-password' : 'current-password'} />
        <Alert>{error}</Alert>
        <Button type="submit" className="w-full" disabled={busy || !form.email || !form.password || (register && !form.name)}>
          {register ? 'Register' : 'Log in'}
        </Button>
        <p className="text-sm text-center text-gray-600">
          {register ? (
            <>Already have an account? <Link to="/login" className="text-blue-600 hover:underline">Log in</Link></>
          ) : (
            <>No account? <Link to="/register" className="text-blue-600 hover:underline">Register</Link></>
          )}
        </p>
      </form>
    </div>
  );
}
