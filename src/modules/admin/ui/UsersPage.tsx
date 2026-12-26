'use client';

import { useState } from 'react';
import Link from 'next/link';
import { FormError, fieldCls } from '@/components/Modal';
import { Badge, Card, SimpleTable } from '@/modules/rm/ui/parts';
import { OFFERED_ROLES, ROLE_LABEL, joinRoles, roleParts } from '@/lib/auth/session';
import { createUserWithTempPasswordAction } from '@/app/actions/account';
import {
  addTaskAction,
  adminUsersAction,
  closeTaskAction,
  deactivateDuplicateUserAction,
  linkExemptPersonAction,
  reactivateUserAction,
  recordExitAction,
  resetTwoStepAction,
  setTwoStepRequiredAction,
  setUserExemptAction,
  setUserRoleAction,
  tasksAction,
} from '@/app/actions/adminPanel';
import { Btn, Field, PageHead, TextIn, fmtDT, useAdminData } from './common';

const loadOpenTasks = () => tasksAction(false);

/** Users, roles & access: roles, admin-exempt (no auto logout), 2-step, same-day exit, tasks. */
export function UsersPage() {
  const { data, error, setError, run, busy } = useAdminData(adminUsersAction);
  const tasks = useAdminData(loadOpenTasks);
  const [nu, setNu] = useState({ name: '', email: '', role: 'User' });
  const [temp, setTemp] = useState('');
  const [exit, setExit] = useState<{ userId: number; name: string; reason: string; date: string } | null>(null);
  const [exitMsg, setExitMsg] = useState('');
  const [task, setTask] = useState({ title: '', userId: '', dueDate: '' });

  // Access on approval (Puja 24-12-2026): new accounts waiting for their roles come first.
  const users = [...(data?.users ?? [])].sort((a, b) => Number(roleParts(b.role).includes('Pending')) - Number(roleParts(a.role).includes('Pending')));
  const pending = users.filter((u) => u.isActive && roleParts(u.role).includes('Pending')).length;
  const active = users.filter((u) => u.isActive);
  const dupActive = active.filter((u) => u.duplicate && !u.duplicate.keep).length;
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Users, roles & access">
        Individual logins, roles, admin users exempt from the 30-min auto logout (Puja, Minmoy, Deepak Goel, Devesh Goel, Rakhi ma&apos;am, other Goel family – not Amit Goel), 2-step login and same-day exit
        removal. See also <Link className="text-blue-600 underline" href="/admin/digital-assets">Digital assets</Link>, <Link className="text-blue-600 underline" href="/admin/integrations">Integrations</Link>,{' '}
        <Link className="text-blue-600 underline" href="/admin/settings">Admin settings</Link>.
      </PageHead>
      <FormError error={error || tasks.error} />
      {exitMsg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">{exitMsg}</div>}

      {pending > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
          {pending} new account{pending === 1 ? '' : 's'} waiting for access – open the Role list, tick the role(s) for the screens they should see, and
          &quot;Read only&quot; if they may only view. They see their screens after they sign in again.
        </div>
      )}
      <Card title={`Users (${active.length} active${pending ? ` · ${pending} waiting for access` : ''}${dupActive ? ` · ${dupActive} duplicate / demo login${dupActive === 1 ? '' : 's'} to check` : ''})`}>
        <SimpleTable
          head={['Name / login', 'Role', 'Admin-exempt', '2-step', 'Last login', 'Status', '']}
          rows={users.map((u) => [
            <div key="n">
              <div className="font-medium text-slate-900">{u.name}</div>
              <div className="text-[11px] text-slate-500">{u.email ?? u.username}</div>
              {roleParts(u.role).includes('Pending') && (
                <div className="mt-0.5">
                  <Badge tone="amber">Waiting for access</Badge>
                </div>
              )}
              {roleParts(u.role).includes('ReadOnly') && (
                <div className="mt-0.5">
                  <Badge tone="slate">Read only</Badge>
                </div>
              )}
              {u.duplicate && (
                <div className="mt-0.5 text-[11px]">
                  <Badge tone={u.duplicate.keep ? 'slate' : 'amber'}>{u.duplicate.demo ? 'Demo login' : u.duplicate.keep ? 'Keep (other logins below)' : 'Duplicate login'}</Badge>{' '}
                  <span className="text-slate-500">
                    {u.duplicate.why.join(', ')}
                    {u.duplicate.sameAsNames.length ? ` · same as ${u.duplicate.sameAsNames.join(', ')}` : ''}
                  </span>
                </div>
              )}
            </div>,
            <RolePicker key="r" name={u.name} value={u.role} disabled={busy || !u.isActive} onChange={(v) => void run(setUserRoleAction(u.id, v))} />,
            <div key="x" className="flex items-center gap-1 text-xs">
              <input type="checkbox" aria-label={`Admin-exempt ${u.name}`} checked={u.isAdminExempt} disabled={busy || !u.isActive || u.neverExempt} onChange={(e) => void run(setUserExemptAction(u.id, e.target.checked))} />
              {u.neverExempt && <span className="text-[10px] text-slate-500">normal rules</span>}
              {u.suggestExempt && <Badge tone="amber">suggested</Badge>}
            </div>,
            <div key="t" className="flex flex-col gap-1 text-xs">
              <span>{u.totpEnabled ? <Badge tone="green">on</Badge> : u.twoStepRequired ? <Badge tone="red">required – not set up</Badge> : <Badge>off</Badge>}</span>
              <label className="flex items-center gap-1 text-[11px]">
                <input type="checkbox" checked={u.twoStepRequired} disabled={busy} onChange={(e) => void run(setTwoStepRequiredAction(u.id, e.target.checked))} /> required
              </label>
              {u.totpEnabled && (
                <button type="button" className="text-left text-[11px] text-rose-700 underline" onClick={() => confirm(`Reset 2-step of ${u.name}? They enrol again.`) && void run(resetTwoStepAction(u.id))}>
                  reset
                </button>
              )}
            </div>,
            <span key="l" className="text-xs">{fmtDT(u.lastLoginAt)}</span>,
            u.isActive ? <Badge key="s" tone="green">Active</Badge> : <span key="s" className="text-xs text-slate-500">Exited {fmtDT(u.exitedAt)}{u.exitReason ? ` – ${u.exitReason}` : ''}</span>,
            u.isActive ? (
              <div key="b" className="flex flex-col gap-1">
                <Btn small tone="red" disabled={busy} onClick={() => setExit({ userId: u.id, name: u.name, reason: '', date: new Date().toISOString().slice(0, 10) })}>
                  Staff exit
                </Btn>
                {u.duplicate && !u.duplicate.keep && (
                  <Btn
                    small
                    tone="slate"
                    disabled={busy}
                    onClick={() => {
                      const why = prompt(`Deactivate the login of ${u.name} (${u.email ?? u.username})? It is not deleted – Reactivate undoes it.\nReason:`, u.duplicate!.demo ? 'demo login' : `duplicate of ${u.duplicate!.sameAsNames.join(', ')}`);
                      if (why !== null) void run(deactivateDuplicateUserAction(u.id, why));
                    }}
                  >
                    Deactivate
                  </Btn>
                )}
              </div>
            ) : (
              <Btn key="b" small tone="slate" disabled={busy} onClick={() => void run(reactivateUserAction(u.id))}>
                Reactivate
              </Btn>
            ),
          ])}
        />
        {data?.twoStepEnforced === false && <p className="mt-2 text-[11px] text-slate-500">2-step for admins / accountant is a setting (TWO_STEP_ENFORCED, pending): tick &quot;required&quot; per user, the user turns it on at My 2-step login.</p>}
      </Card>

      {exit && (
        <Card title={`Staff exit – ${exit.name}`}>
          <p className="mb-2 text-xs text-slate-600">The login is disabled now (open sessions end), the person is marked exited, and every digital asset the person owns / administers / logs into is flagged &quot;change password&quot; with a task to the vault owner.</p>
          <div className="grid gap-2 md:grid-cols-3">
            <Field label="Exit date"><TextIn type="date" value={exit.date} onChange={(v) => setExit({ ...exit, date: v })} /></Field>
            <Field label="Reason" className="md:col-span-2"><TextIn value={exit.reason} onChange={(v) => setExit({ ...exit, reason: v })} /></Field>
          </div>
          <div className="mt-3 flex gap-2">
            <Btn tone="red" disabled={busy} onClick={async () => {
              const r = await run(recordExitAction({ userId: exit.userId, date: exit.date, reason: exit.reason }));
              if (r) {
                setExitMsg(`${exit.name}: login disabled; ${r.assetsFlagged} digital asset(s) flagged for a password change.`);
                setExit(null);
                void tasks.reload();
              }
            }}>Disable login now</Btn>
            <Btn tone="slate" onClick={() => setExit(null)}>Cancel</Btn>
          </div>
        </Card>
      )}

      <Card title="New user (temporary password)">
        <div className="grid gap-2 md:grid-cols-4">
          <Field label="Full name"><TextIn value={nu.name} onChange={(v) => setNu({ ...nu, name: v })} /></Field>
          <Field label="Email"><TextIn value={nu.email} onChange={(v) => setNu({ ...nu, email: v })} /></Field>
          <Field label="Role">
            <RolePicker name="the new user" value={nu.role} disabled={busy} onChange={(v) => setNu({ ...nu, role: v })} />
          </Field>
          <div className="flex items-end">
            <Btn disabled={busy} onClick={async () => {
              const r = await run(createUserWithTempPasswordAction(nu.name, nu.email, nu.role));
              if (r) {
                setTemp(`${r.username}: temporary password ${r.tempPassword} (shown once – the user changes it at first sign-in)`);
                setNu({ name: '', email: '', role: 'User' });
              }
            }}>Create</Btn>
          </div>
        </div>
        {temp && <p className="mt-2 rounded bg-amber-50 px-2 py-1 font-mono text-xs text-amber-900">{temp}</p>}
      </Card>

      <Card title="Admin users list (exempt from auto logout)">
        <SimpleTable
          head={['Person', 'Status', 'Login', 'Remarks']}
          rows={(data?.exemptPeople ?? []).map((p) => [
            p.name,
            p.status === 'LINKED' ? <Badge key="s" tone="green">linked</Badge> : <Badge key="s" tone="amber">pending</Badge>,
            <select key="u" aria-label={`Login of ${p.name}`} className="rounded border border-slate-300 px-1 py-0.5 text-xs" value={p.userId ?? ''} disabled={busy} onChange={(e) => void run(linkExemptPersonAction(p.id, e.target.value))}>
              <option value="">– not linked –</option>
              {active.filter((u) => !u.neverExempt).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>,
            p.remarks ?? '',
          ])}
        />
      </Card>

      <Card title="Open tasks (assigned vs closed in the usage report)">
        <div className="mb-3 grid gap-2 md:grid-cols-4">
          <Field label="Task"><TextIn value={task.title} onChange={(v) => setTask({ ...task, title: v })} /></Field>
          <Field label="Assign to">
            <select className={fieldCls} value={task.userId} onChange={(e) => setTask({ ...task, userId: e.target.value })}>
              <option value="">–</option>
              {active.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </Field>
          <Field label="Due"><TextIn type="date" value={task.dueDate} onChange={(v) => setTask({ ...task, dueDate: v })} /></Field>
          <div className="flex items-end">
            <Btn disabled={busy} onClick={async () => { if (await run(addTaskAction(task))) { setTask({ title: '', userId: '', dueDate: '' }); void tasks.reload(); } }}>Add task</Btn>
          </div>
        </div>
        <SimpleTable
          head={['Task', 'Assigned to', 'Due', 'Source', '']}
          empty="No open tasks."
          rows={(tasks.data ?? []).map((t) => [
            <div key="t"><div className="font-medium">{t.title}</div>{t.details && <div className="text-[11px] text-slate-500">{t.details}</div>}</div>,
            t.assignedToName ?? '–',
            <span key="d" className={t.dueDate && t.dueDate < new Date().toISOString().slice(0, 10) ? 'font-semibold text-rose-700' : ''}>{t.dueDate ?? '–'}</span>,
            t.source ?? '',
            <div key="b" className="flex gap-1">
              <Btn small tone="green" onClick={() => void tasks.run(closeTaskAction(t.id, false)).then((r) => r === null && setError(tasks.error))}>Done</Btn>
              <Btn small tone="slate" onClick={() => void tasks.run(closeTaskAction(t.id, true))}>Cancel</Btn>
            </div>,
          ])}
        />
      </Card>
    </div>
  );
}

/**
 * Role(s) of a login (Puja 05-12-2026: one login may hold more than one role, e.g. Billing + Credit Control =
 * Accounts + Marketing / Execution). Admin is alone; the others can be combined. Stored as "Accounts+Execution".
 */
export function RolePicker({ name, value, disabled, onChange }: { name: string; value: string; disabled?: boolean; onChange: (v: string) => void }) {
  const parts = roleParts(value);
  const label = parts.map((p) => ROLE_LABEL[p] ?? p).join(' + ') || '–';
  const toggle = (r: string, on: boolean) => {
    if (r === 'Admin') return onChange(on ? 'Admin' : 'User');
    // 'Pending' goes once a real role is ticked; 'ReadOnly' alone is no access (needs a role for the screens).
    const next = on ? [...parts.filter((p) => p !== 'Admin' && p !== 'Pending'), r] : parts.filter((p) => p !== r);
    if (next.some((p) => p !== 'ReadOnly' && p !== 'Pending')) onChange(joinRoles(next));
  };
  return (
    <details className="relative text-xs">
      <summary className={`cursor-pointer list-none rounded border border-slate-300 bg-white px-2 py-0.5 ${disabled ? 'opacity-50' : ''}`} aria-label={`Roles of ${name}`}>
        {label} ▾
      </summary>
      <div className="absolute z-20 mt-1 flex min-w-48 flex-col gap-1 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
        {/* Seven roles (Puja 06-12-2026); a login still holding the old "Execution" shows it ticked until moved. */}
        {[...OFFERED_ROLES, ...(parts.includes('Execution') ? ['Execution'] : [])].map((r) => (
          <label key={r} className="flex items-center gap-1.5 whitespace-nowrap">
            <input type="checkbox" disabled={disabled} checked={parts.includes(r)} onChange={(e) => toggle(r, e.target.checked)} />
            {ROLE_LABEL[r] ?? r}
          </label>
        ))}
        <span className="text-[10px] text-slate-500">Tick more than one for a person in two departments. &quot;Read only&quot; = sees the screens of the ticked roles, cannot save.</span>
      </div>
    </details>
  );
}
