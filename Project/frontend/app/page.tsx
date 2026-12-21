'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BrandMark } from '../components/BrandMark';
import { GlassChrome } from '../components/GlassChrome';
import { GlassToggle } from '../components/GlassToggle';
import { ThemeToggle } from '../components/ThemeToggle';
import { api, ApiError } from '../lib/api';

export default function LoginPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    api('/api/auth/me')
      .then(() => router.replace('/dashboard'))
      .catch(() => undefined);
  }, [router]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError(null);
    try {
      await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ phone, password }),
      });
      queryClient.clear();
      router.replace('/dashboard');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'ההתחברות נכשלה');
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <main className="login-frame">
      <GlassChrome />
      <div className="login-tools">
        <GlassToggle />
        <ThemeToggle className="login-theme" />
      </div>
      <section className="card login-card login-hero rise">
        <div className="login-brand">
          <BrandMark />
        </div>
        <h1>כניסה</h1>
        <p className="muted">טלפון וסיסמה. ההתחברות נשמרת במכשיר.</p>
        <form onSubmit={onSubmit}>
          <label htmlFor="phone">מספר טלפון</label>
          <input
            id="phone"
            name="username"
            type="tel"
            inputMode="tel"
            autoComplete="username"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            required
          />
          <label htmlFor="password">סיסמה</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
          {error ? <p className="error">{error}</p> : null}
          <button className="btn btn-primary" type="submit" disabled={pending} aria-busy={pending || undefined}>
            {pending ? <><span className="spinner" aria-hidden="true" />מתחבר...</> : 'כניסה'}
          </button>
        </form>
      </section>
    </main>
  );
}
