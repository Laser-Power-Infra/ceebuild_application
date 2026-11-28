'use client';

import { useState, type FormEvent } from 'react';
import { signIn, signOut } from 'next-auth/react';
import { KeyRound } from 'lucide-react';
import { changeOwnPasswordAction } from '@/app/actions/account';

const inputCls =
  'w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-bold text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20';

export function ChangePasswordForm({ name, forced }: { name: string; forced: boolean }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (next !== again) return setError('The two new passwords do not match.');
    setBusy(true);
    const r = await changeOwnPasswordAction(current, next);
    if (!r.success) {
      setBusy(false);
      return setError(r.error);
    }
    // The change ended the old session (session_version); sign in again with the new password.
    const s = await signIn('credentials', { email: r.data.loginId, password: next, redirect: false });
    if (s?.ok && !s.error) window.location.href = '/';
    else await signOut({ callbackUrl: '/login' });
  };

  return (
    <form onSubmit={submit} className="w-full max-w-md space-y-4 rounded-xl border border-slate-100 bg-white p-8 text-xs shadow-2xl">
      <div className="space-y-1 text-center">
        <h1 className="text-xl font-semibold text-slate-900">Change password</h1>
        <p className="text-slate-500">
          {forced ? `Welcome ${name}. You signed in with a temporary password: choose your own to continue.` : `Signed in as ${name}.`}
        </p>
      </div>
      {error && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-center font-bold text-rose-700">
          {error}
        </p>
      )}
      <label className="block font-semibold text-slate-700" htmlFor="cp-current">
        {forced ? 'Temporary password' : 'Current password'}
      </label>
      <input id="cp-current" type="password" required autoComplete="current-password" autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} className={inputCls} />
      <label className="block font-semibold text-slate-700" htmlFor="cp-new">New password</label>
      <input id="cp-new" type="password" required autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={inputCls} />
      <label className="block font-semibold text-slate-700" htmlFor="cp-again">New password again</label>
      <input id="cp-again" type="password" required autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className={inputCls} />
      <button
        type="submit"
        disabled={busy}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3.5 font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
      >
        <KeyRound className="h-4 w-4" /> {busy ? 'Saving...' : 'Save new password'}
      </button>
      <button type="button" onClick={() => void signOut({ callbackUrl: '/login' })} className="w-full text-center text-[11px] font-bold text-slate-500 hover:underline">
        Sign out
      </button>
    </form>
  );
}
