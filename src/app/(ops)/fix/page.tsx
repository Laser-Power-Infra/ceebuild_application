import Link from 'next/link';
import { notFound } from 'next/navigation';
import { currentRole } from '@/lib/useCanEdit';
import { isAdminRole } from '@/lib/auth/session';
import { FIX_STATUS_LABEL, moneySafeFix, stripMoney, type FixStatus } from '@/lib/fix/core';
import { canFix, providerOf } from '@/modules/fix/server/registry';
import { aiReviewOf, fixTableMissing, FIX_MIGRATION_TEXT } from '@/modules/fix/server/records';
import { prisma } from '@/lib/prisma';
import { fixFormAction } from '@/app/actions/fix';
import { CopiesCell, type CopyRegisterKey } from '@/modules/registers/ui/CopyUpload';
import { can } from '@/lib/auth/permissions';

export const metadata = { title: 'Fix · Ceebuild' };
export const dynamic = 'force-dynamic';

// The shared Fix screen (Puja 06-12-2026): what is wrong, the suggested fix (best match first), one-tap actions
// (Link / Map / Create entry / Mark as not applicable + reason). Plain words only – no tables, ids or SQL.

type SP = Promise<Record<string, string | undefined>>;
const box = 'rounded-lg border border-slate-200 bg-white p-3';
const btn = 'inline-flex h-9 items-center rounded-lg border px-3 text-sm font-semibold';
const field = 'h-9 rounded-lg border border-slate-300 px-2 text-sm';
const when = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export default async function Page({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const role = await currentRole();
  if (role === 'Guest') notFound();
  const p = providerOf(sp.list);
  const k = sp.k ?? '';
  const back = sp.back && sp.back.startsWith('/') && !sp.back.startsWith('//') ? sp.back : '/accounts/tally';
  if (!p) return <div className="p-4 text-sm">Unknown list.</div>;
  const loaded = await p.load(k).catch((e) => {
    if (fixTableMissing(e)) return null;
    throw e;
  });
  // Factory roles (no money.view) never see ₹ / rates on the Fix screen.
  const money = can(role, 'money.view');
  const m = loaded && !money ? moneySafeFix(loaded) : loaded;
  const admin = isAdminRole(role);
  const mayFix = canFix(role, p);
  const history = await prisma.fixRecord.findMany({ where: { listKey: p.listKey, OR: [{ rowKey: k }, { alsoCloses: { has: k } }] }, orderBy: { fixedAt: 'desc' }, take: 10 }).catch(() => null);
  const hidden = (op: string) => (
    <>
      <input type="hidden" name="op" value={op} />
      <input type="hidden" name="list" value={p.listKey} />
      <input type="hidden" name="k" value={k} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  const open = !m?.state || m.state.state === 'REJECTED' || m.state.state === 'NOTED';
  const ai = m?.state ? await aiReviewOf(m.state.recordId) : null;
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-3 p-3">
      <div className="flex items-center gap-2">
        <Link href={back} className="text-sm text-blue-700 underline">← back to the list</Link>
        <span className="text-xs text-slate-500">{p.title}</span>
      </div>
      {sp.ok && <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{sp.ok}</div>}
      {sp.err && <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{sp.err}</div>}
      {history === null && <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">{FIX_MIGRATION_TEXT}</div>}
      {!m ? (
        <div className={box}>
          <p className="text-sm">This row is no longer in the list – it was fixed, or it changed after a new data load.</p>
        </div>
      ) : (
        <>
          <div className={box}>
            <h1 className="text-lg font-bold">{m.title}</h1>
            <p className="mt-1 text-sm text-slate-800">{m.whatsWrong}</p>
            <dl className="mt-2 grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1 text-sm">
              {m.facts.map((f) => (
                <div key={f.label} className="contents">
                  <dt className="text-slate-500">{f.label}</dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
              <dt className="text-slate-500">Owner</dt>
              <dd>{m.owner}</dd>
            </dl>
            {m.state && (
              <p className={`mt-2 text-sm font-semibold ${m.state.state === 'CLOSED' ? 'text-emerald-700' : m.state.state === 'WAITING_ADMIN' ? 'text-amber-700' : 'text-slate-700'}`}>
                {m.state.state === 'CLOSED' ? '✓ ' : ''}
                {m.state.text} · {m.state.by}, {when(new Date(m.state.at))}
              </p>
            )}
          </div>

          {m.copies && m.copies.length > 0 && can(role, 'billing.view') && (
            <div className={box}>
              <h2 className="text-sm font-bold">Bill / challan copies</h2>
              <p className="text-xs text-slate-500">Upload the bill, weighment slip, challan or packing list for this row – it stays with the record.</p>
              {m.copies.map((c) => (
                <div key={c.register + c.entryId} className="mt-2 flex flex-wrap items-start gap-2 text-sm">
                  <span className="w-40 text-slate-600">{c.label}</span>
                  <CopiesCell register={c.register as CopyRegisterKey} entryId={c.entryId} canAttach={can(role, c.register === 'invoice' ? 'billing.edit' : c.register === 'scrap' ? 'stock.edit' : 'accounts.edit')} />
                </div>
              ))}
            </div>
          )}

          {ai && (
            <div className={`${box} ${ai.reviewedAt ? 'border-slate-200' : 'border-violet-300 bg-violet-50'}`}>
              <h2 className="text-sm font-bold">AI applied – for Puja&apos;s review</h2>
              {ai.reviewedAt ? (
                <p className="mt-1 text-sm">Reviewed: {ai.reviewRemark} · {ai.reviewedByName}, {when(new Date(ai.reviewedAt))}</p>
              ) : admin ? (
                <form action={fixFormAction} className="mt-2 flex flex-wrap items-center gap-2">
                  {hidden('review')}
                  <input type="hidden" name="id" value={ai.id} />
                  <input name="remark" placeholder="review remark (needed if not OK)" className={`${field} w-72`} />
                  <button type="submit" name="ok" value="1" className={`${btn} border-emerald-500 bg-emerald-600 text-white`}>OK</button>
                  <button type="submit" name="ok" value="0" className={`${btn} border-red-300 text-red-700`}>Not OK – undo</button>
                </form>
              ) : (
                <p className="mt-1 text-xs text-slate-600">Waiting for Puja&apos;s review remark.</p>
              )}
            </div>
          )}

          {open && !mayFix && <p className="text-sm text-slate-600">Your login can see this row but not fix it – the owner ({m.owner}) fixes it.</p>}

          {open && mayFix && m.map && (
            <div className={box}>
              <h2 className="text-sm font-bold">Map</h2>
              <form action={fixFormAction} className="mt-2 flex flex-wrap items-end gap-2">
                {hidden('map')}
                <label className="flex flex-col text-xs text-slate-600">
                  {m.map.label}
                  <select name="value" defaultValue={m.map.suggested ?? ''} className={`${field} w-72`}>
                    {!m.map.suggested && <option value="">– choose –</option>}
                    {m.map.options.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}{o.value === m.map!.suggested ? ` (${m.map!.suggestedBy === 'AI' ? 'AI suggestion' : 'best match'})` : ''}</option>
                    ))}
                    {m.map.notApplicableLabel && <option value="__NOT_STEEL__">{m.map.notApplicableLabel}</option>}
                  </select>
                </label>
                <button type="submit" className={`${btn} border-blue-600 bg-blue-600 text-white`}>Save mapping</button>
              </form>
              {m.map.help && <p className="mt-1 text-xs text-slate-500">{m.map.help}</p>}
            </div>
          )}

          {open && mayFix && m.suggestions.length > 0 && (
            <div className={box}>
              <h2 className="text-sm font-bold">Suggested {m.suggestions.some((s) => s.choice.startsWith('link:')) ? 'match' : 'fix'} (best first)</h2>
              <ul className="mt-2 flex flex-col gap-2">
                {m.suggestions.map((s, i) => (
                  <li key={s.choice} className={`flex flex-wrap items-center gap-2 rounded border p-2 ${i === 0 ? 'border-blue-300 bg-blue-50' : 'border-slate-200'}`}>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold">{s.title}{s.ai ? ' (AI suggestion)' : ''}</div>
                      <div className="text-xs text-slate-600">{s.detail}</div>
                      <div className={`text-xs ${s.ruleOk ? 'text-emerald-700' : 'text-amber-700'}`}>{s.ruleOk ? 'Within Puja rules – applies at once' : `Rule break – waits for Admin: ${s.ruleNote}`}</div>
                    </div>
                    <form action={fixFormAction}>
                      {hidden('apply')}
                      <input type="hidden" name="choice" value={s.choice} />
                      <button type="submit" className={`${btn} ${s.ruleOk ? 'border-emerald-500 bg-emerald-600 text-white' : 'border-amber-400 bg-amber-50 text-amber-900'}`}>{s.choice === 'confirm' ? 'Confirm' : 'Link'}</button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {open && mayFix && (m.creates.length > 0 || m.note) && (
            <div className={box}>
              <h2 className="text-sm font-bold">{m.creates.length ? 'No match? Create the entry' : 'Entry to be made'}</h2>
              <div className="mt-2 flex flex-col gap-2">
                {m.creates.map((c) => (
                  <div key={c.href + c.label}>
                    <Link href={c.href} className={`${btn} border-blue-600 text-blue-700`}>{c.label}</Link>
                    {c.note && <span className="ml-2 text-xs text-slate-500">{c.note}</span>}
                  </div>
                ))}
                {m.note && (
                  <form action={fixFormAction} className="flex flex-wrap items-center gap-2">
                    {hidden('note')}
                    <input name="reason" placeholder="note (optional)" className={`${field} w-64`} />
                    <button type="submit" className={`${btn} border-slate-400`}>{m.note.label}</button>
                    <span className="text-xs text-slate-500">{m.note.help}</span>
                  </form>
                )}
              </div>
            </div>
          )}

          {open && mayFix && m.notApplicable && (
            <div className={box}>
              <h2 className="text-sm font-bold">Mark as not applicable</h2>
              <form action={fixFormAction} className="mt-2 flex flex-wrap items-center gap-2">
                {hidden('na')}
                <input name="reason" required placeholder={m.notApplicable.placeholder ?? 'reason'} className={`${field} w-72`} />
                <button type="submit" className={`${btn} border-slate-400`}>{m.notApplicable.label}</button>
              </form>
              <p className={`mt-1 text-xs ${m.notApplicable.ruleOk ? 'text-emerald-700' : 'text-amber-700'}`}>{m.notApplicable.ruleOk ? 'Within Puja rules – applies at once.' : `Waits for Admin: ${m.notApplicable.ruleNote}`}</p>
            </div>
          )}

          {m.state?.state === 'WAITING_ADMIN' && admin && (
            <div className={`${box} border-amber-300`}>
              <h2 className="text-sm font-bold">Admin decision</h2>
              <form action={fixFormAction} className="mt-2 flex flex-wrap items-center gap-2">
                {hidden('decide')}
                <input type="hidden" name="id" value={m.state.recordId} />
                <input name="remark" placeholder="remark (needed to reject)" className={`${field} w-72`} />
                <button type="submit" name="approve" value="1" className={`${btn} border-emerald-500 bg-emerald-600 text-white`}>Approve</button>
                <button type="submit" name="approve" value="0" className={`${btn} border-red-300 text-red-700`}>Reject</button>
              </form>
            </div>
          )}

          {m.state && (m.state.state !== 'REJECTED') && (admin || m.state.state !== 'CLOSED') && (
            <form action={fixFormAction}>
              {hidden('undo')}
              <input type="hidden" name="id" value={m.state.recordId} />
              <button type="submit" className="text-xs text-blue-700 underline">Undo this fix</button>
            </form>
          )}
        </>
      )}

      {history && history.length > 0 && (
        <div className={box}>
          <h2 className="text-sm font-bold">History</h2>
          <ul className="mt-1 text-xs text-slate-700">
            {history.map((h) => (
              <li key={h.id}>
                {when(h.fixedAt)} · {h.fixedByName} · {money ? (h.targetLabel ?? h.action) : stripMoney(h.targetLabel ?? h.action)}
                {h.reason ? ` (${money ? h.reason : stripMoney(h.reason)})` : ''} · {FIX_STATUS_LABEL[h.status as FixStatus] ?? h.status}
                {h.decidedByName ? ` · ${h.status === 'APPROVED' ? 'approved' : 'decided'} by ${h.decidedByName}${h.decisionRemark ? `: ${h.decisionRemark}` : ''}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
