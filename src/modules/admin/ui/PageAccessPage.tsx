'use client';

/**
 * Page access (Puja 24-12-2026, like the Armouring dashboard's /dev/access): every login with its role, how it signs in
 * (Google / password) and how many pages it can open; open a person to set each menu page Band (hidden) / Read / Write.
 * The role is the ceiling: a page the role cannot open stays closed (change the role first). Admin only.
 */
import { useMemo, useState } from 'react';
import { FormError } from '@/components/Modal';
import { Badge, Card } from '@/modules/rm/ui/parts';
import { ROLE_LABEL, roleParts } from '@/lib/auth/session';
import { accessSections, effectiveLevel, LEVEL_LABEL, roleLevel, type Level } from '@/lib/auth/pageAccess';
import { pageAccessDetailAction, pageAccessUsersAction, savePageAccessAction } from '@/app/actions/pageAccess';
import { Btn, PageHead, fmtDT, useAdminData } from './common';
import { RolePicker } from './UsersPage';

const RANK: Record<Level, number> = { none: 0, read: 1, write: 2 };
const roleText = (r: string) => roleParts(r).map((p) => ROLE_LABEL[p] ?? p).join(' + ');

export function PageAccessPage() {
  const { data, error, setError, run, busy } = useAdminData(pageAccessUsersAction);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<{ id: number; name: string; role: string; levels: Record<string, Level> } | null>(null);
  const [msg, setMsg] = useState('');

  const users = (data?.users ?? []).filter((u) => !q || `${u.name} ${u.email} ${u.role}`.toLowerCase().includes(q.toLowerCase()));
  const sections = useMemo(() => accessSections(), []);

  const openPerson = async (id: number) => {
    setMsg('');
    const r = await pageAccessDetailAction(id);
    if (!r.success) return setError(r.error);
    const levels: Record<string, Level> = {};
    for (const s of sections) for (const p of s.pages) levels[p.key] = effectiveLevel(r.data.role, p.key, r.data.own);
    setOpen({ id: r.data.id, name: r.data.name, role: r.data.role, levels });
  };

  // Role changed in the panel: each page keeps its level, never above what the new role gives.
  const setRole = (role: string) => setOpen((o) => {
    if (!o) return o;
    const levels: Record<string, Level> = {};
    for (const s of sections) for (const p of s.pages) {
      const max = roleLevel(role, p.key);
      const was = o.levels[p.key] ?? 'write';
      levels[p.key] = RANK[was] < RANK[max] && RANK[was] < RANK[roleLevel(o.role, p.key)] ? was : max;
    }
    return { ...o, role, levels };
  });
  const setLevel = (key: string, lv: Level) => setOpen((o) => (o ? { ...o, levels: { ...o.levels, [key]: lv } } : o));
  const setAll = (keys: string[], lv: Level) => setOpen((o) => {
    if (!o) return o;
    const levels = { ...o.levels };
    for (const k of keys) {
      const max = roleLevel(o.role, k);
      levels[k] = RANK[lv] < RANK[max] ? lv : max;
    }
    return { ...o, levels };
  });

  const save = async () => {
    if (!open) return;
    const r = await run(savePageAccessAction(open.id, open.role, open.levels), 'Saved');
    if (r) {
      setMsg(r.changed ? `Saved for ${open.name}. They sign in again once and then see only their pages.` : 'Nothing changed.');
      setOpen(null);
    }
  };

  return (
    <div className="space-y-4">
      <PageHead title="Page access (who sees which page)">
        Open a person to set their role and, for each of the {data?.total ?? '…'} menu pages, Band (hidden from their menu) / Read (open, cannot save) / Write.
        Everybody starts with exactly what their role gives today. A new account sees nothing until the Admin gives it a role.
      </PageHead>
      <FormError error={error} />
      {msg && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">{msg}</p>}

      {open ? (
        <Card title={`Access for ${open.name}`}>
          <div className="mb-3 flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold">Role:</span>
            <RolePicker name={open.name} value={open.role} disabled={busy} onChange={setRole} />
            <span className="text-slate-500">The role decides the most this person can get. Pages greyed out are not in this role: change the role to give them.</span>
          </div>
          <div className="mb-3 flex flex-wrap gap-2">
            <Btn small tone="slate" onClick={() => setAll(Object.keys(open.levels), 'write')}>All as role allows</Btn>
            <Btn small tone="slate" onClick={() => setAll(Object.keys(open.levels), 'read')}>All read only</Btn>
            <Btn small tone="slate" onClick={() => setAll(Object.keys(open.levels), 'none')}>Hide all</Btn>
          </div>
          <div className="space-y-4">
            {sections.map((s) => {
              const keys = s.pages.map((p) => p.key);
              const allowed = keys.filter((k) => roleLevel(open.role, k) !== 'none');
              const openCount = keys.filter((k) => open.levels[k] !== 'none').length;
              return (
                <section key={s.key} className="rounded-lg border border-slate-200">
                  <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2">
                    <h3 className="text-sm font-semibold text-slate-800">
                      {s.label} <span className="font-normal text-slate-500">· {openCount} of {keys.length} open</span>
                    </h3>
                    {allowed.length > 0 && (
                      <div className="flex gap-1">
                        {(['none', 'read', 'write'] as Level[]).map((lv) => (
                          <button key={lv} type="button" className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] hover:bg-slate-100" onClick={() => setAll(allowed, lv)}>
                            All {LEVEL_LABEL[lv].split(' ')[0]}
                          </button>
                        ))}
                      </div>
                    )}
                  </header>
                  <ul className="divide-y divide-slate-100">
                    {s.pages.map((p) => {
                      const max = roleLevel(open.role, p.key);
                      const cur = open.levels[p.key] ?? max;
                      return (
                        <li key={p.key} className={`flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-xs ${max === 'none' ? 'opacity-45' : ''}`}>
                          <span>
                            {p.label} <span className="text-[10px] text-slate-400">{p.key}</span>
                            {max === 'none' && <span className="ml-1 text-[10px] text-slate-500">(not in this role)</span>}
                          </span>
                          <span className="inline-flex overflow-hidden rounded border border-slate-300" role="radiogroup" aria-label={`${p.label} access`}>
                            {(['none', 'read', 'write'] as Level[]).map((lv) => {
                              const off = RANK[lv] > RANK[max];
                              const on = cur === lv;
                              const tone = lv === 'none' ? 'bg-slate-600' : lv === 'read' ? 'bg-amber-500' : 'bg-emerald-600';
                              return (
                                <button key={lv} type="button" role="radio" aria-checked={on} disabled={off || busy} onClick={() => setLevel(p.key, lv)}
                                  className={`px-2 py-0.5 text-[11px] ${on ? `${tone} font-semibold text-white` : 'bg-white text-slate-600 hover:bg-slate-50'} disabled:cursor-not-allowed disabled:opacity-40`}>
                                  {lv === 'none' ? 'Band' : lv === 'read' ? 'Read' : 'Write'}
                                </button>
                              );
                            })}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
          <div className="mt-4 flex gap-2">
            <Btn onClick={save} disabled={busy}>Save access</Btn>
            <Btn tone="slate" onClick={() => setOpen(null)} disabled={busy}>Cancel</Btn>
          </div>
        </Card>
      ) : (
        <Card title={`People (${data?.users.length ?? '…'})`}>
          <input className="mb-3 w-full max-w-xs rounded border border-slate-300 px-2 py-1 text-xs" placeholder="Search name, email, role" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-500">
                  <th className="py-1.5 pr-3">Name</th>
                  <th className="pr-3">Email / login</th>
                  <th className="pr-3">Role</th>
                  <th className="pr-3">Signs in with</th>
                  <th className="pr-3">Account made by</th>
                  <th className="pr-3">Last login</th>
                  <th className="pr-3">Pages open (write)</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className={`border-b border-slate-100 ${u.isActive ? '' : 'opacity-50'}`}>
                    <td className="py-1.5 pr-3 font-semibold">{u.name}{!u.isActive && <span className="ml-1 font-normal text-slate-500">(left)</span>}{u.developer && <span className="ml-1"><Badge tone="green">Developer</Badge></span>}</td>
                    <td className="pr-3 text-slate-600">{u.email}</td>
                    <td className="pr-3">
                      {roleParts(u.role).includes('Pending') ? <Badge tone="amber">Waiting for access</Badge> : roleText(u.role)}
                    </td>
                    <td className="pr-3">
                      {u.signIn === 'Google' ? <Badge tone="blue">Google</Badge> : u.signIn === 'Password' ? <Badge tone="slate">Password</Badge> : <span className="text-slate-400">never signed in</span>}
                    </td>
                    <td className="pr-3 text-slate-600">{u.createdVia}</td>
                    <td className="pr-3">{fmtDT(u.lastLoginAt as unknown as string)}</td>
                    <td className="pr-3">
                      {u.readCount} of {data?.total} ({u.writeCount})
                      {u.changed > 0 && <span className="ml-1 text-[10px] text-amber-700">· {u.changed} set by Admin</span>}
                    </td>
                    <td className="py-1"><Btn small disabled={busy || !u.isActive} onClick={() => openPerson(u.id)}>{u.developer ? 'View' : 'Open'}</Btn></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
