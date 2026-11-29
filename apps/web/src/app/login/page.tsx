'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { BRAND, type AuthResponse } from '@dineflow/shared';
import { Button, ErrorNote, Field, Input, cx } from '../../components/ui';
import { authApi, errorMessage, readAuth, saveLogin } from '../../lib/api';
import { homeFor } from '../../lib/routes';

type Mode = 'staff' | 'owner';

export default function LoginPage() {
  const [mode, setMode] = useState<Mode>('staff');
  const [restaurant, setRestaurant] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem('df.lastRestaurant');
    if (saved) setRestaurant(saved);
    const a = readAuth();
    if (a) window.location.replace(homeFor(a.user.role));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res =
        mode === 'staff'
          ? await authApi<AuthResponse>('staff-login', { restaurant, username, password })
          : await authApi<AuthResponse>('login', { email, password });
      saveLogin(res);
      if (mode === 'staff') window.localStorage.setItem('df.lastRestaurant', restaurant.trim().toLowerCase());
      const next = new URLSearchParams(window.location.search).get('next');
      window.location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : homeFor(res.user.role);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden bg-brand p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <p className="font-display text-2xl font-bold">{BRAND.name}</p>
        <div className="max-w-md">
          <h1 className="text-5xl font-bold leading-[1.05]">Orders go from the table to the kitchen in one tap.</h1>
          <p className="mt-5 text-lg text-white/80">
            Kitchen sees every ticket live, waiters see which table is ready, and the bill is settled without the wait.
          </p>
        </div>
        <div className="flex gap-3 text-sm text-white/70">
          <span className="rounded-full border border-white/30 px-3 py-1">Kitchen board</span>
          <span className="rounded-full border border-white/30 px-3 py-1">Waiter alerts</span>
          <span className="rounded-full border border-white/30 px-3 py-1">Bills & loyalty</span>
        </div>
      </section>

      <section className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-5">
          <div>
            <h2 className="text-3xl font-bold">Sign in</h2>
            <p className="mt-1 text-muted">Use the details your restaurant gave you.</p>
          </div>

          <div className="grid grid-cols-2 rounded-lg bg-black/5 p-1" role="tablist">
            {(['staff', 'owner'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={cx('rounded-md py-2 text-sm font-semibold', mode === m ? 'bg-white shadow-sm' : 'text-muted')}
              >
                {m === 'staff' ? 'Staff' : 'Owner or admin'}
              </button>
            ))}
          </div>

          {mode === 'staff' ? (
            <>
              <Field label="Restaurant code" hint="For example demo-bistro">
                <Input value={restaurant} onChange={(e) => setRestaurant(e.target.value)} autoCapitalize="none" autoComplete="organization" required />
              </Field>
              <Field label="Username">
                <Input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoComplete="username" required />
              </Field>
            </>
          ) : (
            <Field label="Email">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
            </Field>
          )}
          <Field label="Password">
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </Field>
          <ErrorNote message={error} />
          <Button type="submit" busy={busy} className="w-full" size="lg">
            Sign in
          </Button>
        </form>
      </section>
    </main>
  );
}
