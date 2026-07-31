'use client';
import { useState } from 'react';

export default function LoginPage() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (res.ok) window.location.href = '/';
    else if (res.status === 401) setError('Incorrect password');
    else setError(`Login failed (server error ${res.status}) — check the dev server logs`);
  }
  return (
    <main className="flex min-h-screen items-center justify-center">
      <form onSubmit={submit} className="w-72 space-y-3 rounded border border-neutral-800 p-6">
        <h1 className="text-sm font-semibold text-neutral-300">Scanner</h1>
        <input
          type="password" value={password} onChange={(e) => setPassword(e.target.value)}
          placeholder="Password" autoFocus
          className="w-full rounded bg-neutral-900 border border-neutral-700 px-2 py-1 text-sm"
        />
        {error && <p className="text-xs text-red-400">{error}</p>}
        <button className="w-full rounded bg-neutral-200 text-neutral-900 text-sm py-1">Sign in</button>
      </form>
    </main>
  );
}
