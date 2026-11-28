'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, request } from '@/lib/api';
import { realApiBase } from '@/lib/real-api';
import type { Locale } from '@/lib/types';
import { Button } from './ui';

type Account = { user: { email: string }; csrf_token: string };

export function AccountEntry({ locale, onSuccess }: { locale: Locale; onSuccess: () => Promise<void> }) {
  const [register, setRegister] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [account, setAccount] = useState<Account | null>(null);
  const t = (en: string, hi: string) => locale === 'hi' ? hi : en;

  useEffect(() => {
    let active = true;
    request<Account>('auth/me', { baseUrl: realApiBase }).then(data => {
      if (active) setAccount(data);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  async function run(action: () => Promise<void>) {
    setWorking(true);
    setError('');
    try { await action(); }
    catch (cause) {
      setError(cause instanceof ApiError ? [cause.message, ...cause.details].join(' ') :
        cause instanceof Error ? cause.message : t('Account request failed.', 'खाते का अनुरोध विफल हुआ।'));
    } finally { setWorking(false); }
  }

  function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const body = { email: fields.get('email'), password: fields.get('password'),
      ...(register ? { name: fields.get('name'), locale } : {}) };
    void run(async () => {
      setAccount(await request<Account>(register ? 'auth/register' : 'auth/login',
        { baseUrl: realApiBase, method: 'POST', body }));
      await onSuccess();
    });
  }

  const feedback = error && <p className="error" role="alert">{error}</p>;
  if (account) return <div className="account-entry">
    <p className="account-email">{t('Signed in as', 'इस खाते से साइन इन है')} <strong>{account.user.email}</strong></p>
    {feedback}
    <Button disabled={working} onClick={() => void run(onSuccess)}>{t('Continue to dashboard', 'डैशबोर्ड खोलें')}</Button>
    <Button variant="secondary" disabled={working} onClick={() => void run(async () => {
      await request('auth/logout', { baseUrl: realApiBase, method: 'POST', csrf: account.csrf_token });
      setAccount(null);
    })}>{t('Sign out', 'साइन आउट')}</Button>
  </div>;

  return <form className="account-entry" onSubmit={authenticate}>
    {register && <label className="field">{t('Full name', 'पूरा नाम')}<input name="name" autoComplete="name" minLength={2} maxLength={100} required /></label>}
    <label className="field">{t('Email address', 'ईमेल पता')}<input name="email" type="email" autoComplete="username" required /></label>
    <label className="field">{t('Password', 'पासवर्ड')}<input key={String(register)} name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} minLength={register ? 12 : 1} maxLength={128} required /></label>
    {register && <small>{t('Use at least 12 characters.', 'कम से कम 12 अक्षर रखें।')}</small>}
    {feedback}
    <Button type="submit" disabled={working}>{working ? t('Opening workspace…', 'कार्यस्थल खुल रहा है…') : register ? t('Create account', 'खाता बनाएँ') : t('Sign in', 'साइन इन करें')}</Button>
    <Button variant="ghost" disabled={working} onClick={() => { setRegister(!register); setError(''); }}>{register ? t('Use an existing account', 'मौजूदा खाते से साइन इन करें') : t('Create an account', 'नया खाता बनाएँ')}</Button>
  </form>;
}
