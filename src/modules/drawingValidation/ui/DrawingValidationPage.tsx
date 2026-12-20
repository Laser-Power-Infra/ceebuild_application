'use client';

import { isAdminRole } from '@/lib/auth/session';
import { hasAnyRole } from '@/lib/auth/session';
import { BomChip } from '@/components/BomChip';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ActionResult } from '@/lib/actionResult';
import type { Bend, Hole } from '@/lib/drawingValidation/data';
import {
  dvClientReplyAction,
  dvConfirmRouteAAction,
  dvDraftQueryAction,
  dvEditQueryAction,
  dvGeneratePartDrawingsAction,
  dvOrderAction,
  dvOrdersAction,
  dvOverrideAction,
  dvRejectRequestAction,
  dvRequestChangeAction,
  dvAddHolesAction,
  dvResolveAction,
  dvSubmitQueryAction,
  dvUndoValidationAction,
  dvValidateAction,
} from '@/app/actions/drawingValidation';
import type { DvMarkRow, DvOrderOption, DvOrderView, DvQueryView, DvRequestView } from '../types';

// /factory/drawing-validation (spec section 2, 02-12-2026 r2): Satya validates each generated part / GA
// drawing side by side with the client-approved sheet; Route A modification -> next revision; Route B
// client query -> Puja approves -> draft on the order mail thread -> reply mapped -> next revision.

const field = 'w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none';
const btn = 'inline-flex items-center rounded-md bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50';
const btnGreen = 'inline-flex items-center rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50';
const btnOutline = 'inline-flex items-center rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const th = 'px-2 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500';
const td = 'px-2 py-1.5 align-top text-xs text-slate-700';

const STATE_TONE: Record<string, string> = {
  VALIDATED: 'bg-emerald-100 text-emerald-800',
  PENDING: 'bg-amber-100 text-amber-800',
  RECHECK: 'bg-amber-100 text-amber-800',
  CHANGE_REQUESTED: 'bg-blue-100 text-blue-800',
  QUERY_DRAFT: 'bg-rose-100 text-rose-800',
  CLARIFICATION_AWAITED: 'bg-rose-100 text-rose-800',
  NO_DRAWING: 'bg-slate-100 text-slate-600',
};
const Badge = ({ tone, children }: { tone: string; children: React.ReactNode }) => <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{children}</span>;

/** "18@50, 18@1410 g35" -> holes; "90@300" -> bends. */
function parseHoles(s: string): Hole[] | undefined {
  if (!s.trim()) return undefined;
  if (/^none$/i.test(s.trim())) return [];
  return s.split(/[,;]+/).map((p) => p.trim().match(/^(\d+(?:\.\d+)?)\s*@\s*(\d+(?:\.\d+)?)(?:\s*g\s*(\d+(?:\.\d+)?))?$/i)).filter(Boolean).map((m) => ({ diaMm: Number(m![1]), positionMm: Number(m![2]), gaugeMm: m![3] ? Number(m![3]) : null }));
}
function parseBends(s: string): Bend[] | undefined {
  if (!s.trim()) return undefined;
  if (/^none$/i.test(s.trim())) return [];
  return s.split(/[,;]+/).map((p) => p.trim().match(/^(\d+(?:\.\d+)?)\s*@\s*(\d+(?:\.\d+)?)$/)).filter(Boolean).map((m) => ({ angleDeg: Number(m![1]), positionMm: Number(m![2]) }));
}
const holesText = (h: Hole[] | null) => (h === null ? 'not captured' : h.length ? h.map((x) => `${x.diaMm}@${x.positionMm}${x.gaugeMm != null ? ` g${x.gaugeMm}` : ''}`).join(', ') : 'none');
const bendsText = (b: Bend[] | null) => (b === null ? 'not captured' : b.length ? b.map((x) => `${x.angleDeg}@${x.positionMm}`).join(', ') : 'none');
const dt = (s: string | null) => (s ? new Date(s).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'short' }) : '–');

export function DrawingValidationPage({ initialOrderId, role }: { initialOrderId: number | null; role: string }) {
  const router = useRouter();
  const [orders, setOrders] = useState<DvOrderOption[]>([]);
  const [orderId, setOrderId] = useState<number | null>(initialOrderId);
  const [view, setView] = useState<DvOrderView | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const isAdmin = isAdminRole(role);
  const canValidate = isAdminRole(role) || hasAnyRole(role, ['Production']);
  const canShop = canValidate || role === 'User';

  useEffect(() => {
    dvOrdersAction().then((r) => r.success && setOrders(r.data));
  }, []);
  const load = useCallback(async (id: number) => {
    const r = await dvOrderAction(id);
    if (r.success) setView(r.data);
    else setMsg({ ok: false, text: r.error });
  }, []);
  useEffect(() => {
    if (orderId) void load(orderId);
    else setView(null);
  }, [orderId, load]);

  async function run<T>(p: Promise<ActionResult<T>>, ok: (d: T) => string) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await p;
      if (r.success) {
        setMsg({ ok: true, text: ok(r.data) });
        if (orderId) await load(orderId);
      } else setMsg({ ok: false, text: r.error });
    } finally {
      setBusy(false);
    }
  }

  const mark = useMemo(() => view?.marks.find((m) => m.mark === sel) ?? null, [view, sel]);
  const openB = view?.marks.flatMap((m) => m.requests.filter((r) => r.route === 'B' && r.status === 'ROUTE_B_OPEN')).length ?? 0;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Drawing validation</h1>
        <p className="mt-1 max-w-4xl text-xs text-slate-500">
          Generated GA / production drawings are internal production drawings. Validate each one side by side with the client-approved sheet. No production card for a mark until its drawing is validated. A change to anything fixed by the approved drawing (section, overall dimensions, hole pattern shown) goes to the client as a query (Route B); other changes make the next revision (Route A).
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${field} max-w-md`}
          value={orderId ?? ''}
          onChange={(e) => {
            const id = Number(e.target.value) || null;
            setOrderId(id);
            setSel(null);
            router.replace(id ? `/factory/drawing-validation?order=${id}` : '/factory/drawing-validation');
          }}
        >
          <option value="">Choose an order…</option>
          {orders.map((o) => (
            <option key={o.id} value={o.id}>
              {worksOrderNo(o.id)} {o.pending ? `· ${o.pending} to validate` : ''} {o.awaiting ? `· ${o.awaiting} clarification awaited` : ''}
            </option>
          ))}
        </select>
        {view && canShop && (
          <button className={btnOutline} disabled={busy} onClick={() => run(dvGeneratePartDrawingsAction(view.order.id), (d) => d.note)}>
            Generate missing production drawings
          </button>
        )}
      </div>
      {msg && <p className={`whitespace-pre-wrap rounded-lg border px-3 py-2 text-sm ${msg.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-800'}`}>{msg.text}</p>}
      {view && (
        <>
          <div className="flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700">
            {/* Rule 241 (Puja 11-12-2026): works order no. only – no client PO, party or project on the factory screen. */}
            <span>
              <b>WO</b> {worksOrderNo(view.order.id)}
            </span>
            <BomChip orderId={view.order.id} />
            <span>
              <b>Our drawings need client approval:</b> {view.order.needsClientApproval === null ? 'not set (order set-up) – printed for approval' : view.order.needsClientApproval ? 'Yes' : 'No – internal production drawings'}
            </span>
            <span>{view.order.gateApplies ? <Badge tone="bg-amber-100 text-amber-800">Production gate on</Badge> : <Badge tone="bg-slate-100 text-slate-600">Order before {view.settings.gateFrom} – not held</Badge>}</span>
            <span className="text-slate-500">Client letters: {view.settings.autoSend ? 'auto-send on' : 'draft only (auto-send off)'} · AI reading {view.settings.aiInterpret ? 'on' : 'off'}</span>
          </div>

          <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
            <section className="rounded-xl border border-slate-200 bg-white">
              <h3 className="border-b border-slate-100 px-3 py-2 text-sm font-semibold">Production drawings ({view.marks.length})</h3>
              <div className="max-h-[70vh] overflow-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className={th}>Mark</th>
                      <th className={th}>Rev</th>
                      <th className={th}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.marks.map((m) => (
                      <tr key={m.mark} className={`cursor-pointer border-t border-slate-100 ${sel === m.mark ? 'bg-blue-50' : 'hover:bg-slate-50'}`} onClick={() => setSel(m.mark)}>
                        <td className={td}>
                          <b>{m.mark}</b>
                          <div className="text-[11px] text-slate-500">{m.description ?? m.item ?? ''}</div>
                        </td>
                        <td className={td}>{m.drawing?.revision ?? '–'}</td>
                        <td className={td}>
                          <Badge tone={STATE_TONE[m.state] ?? 'bg-slate-100'}>{m.stateLabel}</Badge>
                        </td>
                      </tr>
                    ))}
                    {!view.marks.length && (
                      <tr>
                        <td className={td} colSpan={3}>
                          No BOM marks / production drawings on this order yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
            <div className="space-y-4">{mark ? <MarkPanel key={mark.mark + (mark.drawing?.ref ?? '')} m={mark} orderId={view.order.id} busy={busy} run={run} canValidate={canValidate} isAdmin={isAdmin} /> : <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">Choose a mark to see its production drawing next to the approved drawing.</p>}</div>
          </div>

          <GaSection view={view} busy={busy} run={run} canValidate={canValidate} />

          <section className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
              <h3 className="text-sm font-semibold">Client queries (Route B)</h3>
              <div className="flex-1" />
              {canShop && (
                <button className={btn} disabled={busy || !openB} onClick={() => run(dvDraftQueryAction(view.order.id), (d) => `Letter #${d.id} drafted (${d.requests} point(s)${d.aiUsed ? ', consolidated by AI' : ''}). Check it and send it for Puja's approval.`)}>
                  Draft one letter for {openB} open query(ies)
                </button>
              )}
            </div>
            <div className="space-y-3 p-4">
              {view.queries.map((q) => (
                <QueryCard key={q.id} q={q} busy={busy} run={run} canShop={canShop} canValidate={canValidate} />
              ))}
              {!view.queries.length && <p className="text-xs text-slate-500">No client query letter on this order.</p>}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

type Run = <T>(p: Promise<ActionResult<T>>, ok: (d: T) => string) => Promise<void>;

/** Rule 271 (Puja 19-12-2026): holes not captured – type them here; a new revision of the sheet is made at once. */
function AddHolesBox({ m, orderId, busy, run }: { m: DvMarkRow; orderId: number; busy: boolean; run: Run }) {
  const [text, setText] = useState('');
  const [face, setFace] = useState('leg A');
  const [basis, setBasis] = useState('');
  const [same, setSame] = useState(true);
  return (
    <section className="rounded-xl border border-amber-300 bg-amber-50 p-3">
      <h4 className="mb-1 text-sm font-semibold text-amber-900">Holes not captured – add holes</h4>
      <p className="mb-2 text-[11px] text-amber-900">
        Position from end A in mm. Hole: <b>18@50</b> · several positions: <b>18@385/1352</b> · gauge: <b>18@50 g28</b> · slot: <b>18x36@50</b>. Separate with commas. The sheet gets a new revision (FOR APPROVAL, to confirm on the first-off) and goes to validation; the old revision is superseded.
      </p>
      <textarea className={`${field} h-14`} value={text} onChange={(e) => setText(e.target.value)} placeholder="18x36@50/1687 g28, 18@385/1352 g28, 10@758.5/978.5 g28" />
      <div className="mt-2 grid gap-2 md:grid-cols-3">
        <input className={field} placeholder="Face (leg A / leg B / web)" value={face} onChange={(e) => setFace(e.target.value)} />
        <input className={field} placeholder="Taken from (e.g. Lanarsy drg HT-025 rev 0)" value={basis} onChange={(e) => setBasis(e.target.value)} />
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={same} onChange={(e) => setSame(e.target.checked)} /> Also on the same part ({m.data.section ?? '–'} × {m.data.lengthMm ?? '–'} mm) on the order's other drawings
        </label>
      </div>
      <button
        className={`${btn} mt-2`}
        disabled={busy || text.trim().length < 3 || basis.trim().length < 3}
        onClick={() =>
          run(dvAddHolesAction({ orderId, mark: m.mark, text, face, basis, samePart: same }), (d) => `Holes ${d.holes} added on ${d.marks.join(', ')}${d.remade.length ? ` – new revision made for ${d.remade.join(', ')}, to validate` : ''}${d.notes.length ? `. ${d.notes.join('; ')}` : ''}`)
        }
      >
        Add holes and re-make the drawing
      </button>
    </section>
  );
}

function MarkPanel({ m, orderId, busy, run, canValidate, isAdmin }: { m: DvMarkRow; orderId: number; busy: boolean; run: Run; canValidate: boolean; isAdmin: boolean }) {
  const [remarks, setRemarks] = useState('');
  const [comment, setComment] = useState('');
  const [section, setSection] = useState('');
  const [length, setLength] = useState('');
  const [holes, setHoles] = useState('');
  const [bends, setBends] = useState('');
  const [ovReason, setOvReason] = useState('');
  const openReq = m.requests.some((r) => ['PROPOSED', 'ROUTE_B_OPEN', 'IN_QUERY', 'CLARIFICATION_AWAITED'].includes(r.status));
  return (
    <>
      <section className="rounded-xl border border-slate-200 bg-white p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          <b>{m.mark}</b>
          <Badge tone={STATE_TONE[m.state] ?? 'bg-slate-100'}>{m.stateLabel}</Badge>
          <span className="text-xs text-slate-500">
            {m.drawing && !m.drawing.combined ? `${m.drawing.drawingNo} Rev ${m.drawing.revision}` : m.drawing ? 'per-mark sheet not made yet' : 'no production drawing'} · approved {m.approved.drawingNo ?? '–'}
            {m.approved.revision ? ` Rev ${m.approved.revision}` : ''}
          </span>
          {/* Rule 216: the combined / multi-mark drawing is a reference only. */}
          {m.reference && (
            <a className="text-xs text-slate-500 underline" href={m.reference.url} target="_blank" rel="noreferrer">
              {m.reference.label}
            </a>
          )}
          {m.validation?.status === 'VALIDATED' && (
            <span className="text-xs text-emerald-700">
              validated by {m.validation.by}, {dt(m.validation.at)}
              {m.validation.remarks ? ` – ${m.validation.remarks}` : ''}
            </span>
          )}
        </div>
        <div className="grid gap-2 md:grid-cols-2">
          <div>
            <div className="mb-1 text-[11px] font-semibold uppercase text-slate-500">{m.drawing?.combined ? 'Reference: combined drawing (per-mark sheet not made yet)' : 'Generated drawing (stamped)'}</div>
            {m.drawing ? <iframe title="generated" src={m.drawing.url} className="h-[520px] w-full rounded border" /> : <p className="text-xs text-slate-500">No production drawing generated yet – use "Generate missing production drawings".</p>}
          </div>
          <div>
            <div className="mb-1 text-[11px] font-semibold uppercase text-slate-500">Client-approved drawing</div>
            {m.approved.url ? <iframe title="approved" src={m.approved.url} className="h-[520px] w-full rounded border" /> : <p className="text-xs font-semibold text-rose-700">Approved drawing not available.</p>}
          </div>
        </div>
        <table className="mt-3 w-full">
          <thead>
            <tr>
              <th className={th}></th>
              <th className={th}>Section</th>
              <th className={th}>Length</th>
              <th className={th}>Holes (dia@pos)</th>
              <th className={th}>Bends (angle@pos)</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-slate-100">
              <td className={td}>Generated</td>
              <td className={td}>{m.data.section ?? '–'}</td>
              <td className={td}>{m.data.lengthMm ?? '–'}</td>
              <td className={td}>{holesText(m.data.holes)}</td>
              <td className={td}>{bendsText(m.data.bends)}</td>
            </tr>
            <tr className="border-t border-slate-100">
              <td className={td}>Approved fixes</td>
              <td className={td}>{m.approvedFix?.section ?? '–'}</td>
              <td className={td}>{m.approvedFix?.lengthMm ?? '–'}</td>
              <td className={td}>{m.approvedFix?.holeCount == null ? 'not shown' : `${m.approvedFix.holeCount} hole(s)`}</td>
              <td className={td}>{m.approvedFix?.bendCount == null ? 'not shown' : `${m.approvedFix.bendCount} bend(s)`}</td>
            </tr>
          </tbody>
        </table>
        {canValidate && m.drawing && (
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="min-w-[260px] flex-1 text-xs">
              Remarks (printed on the stamp)
              <input className={field} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            </label>
            <button className={btnGreen} disabled={busy || openReq || m.state === 'VALIDATED'} onClick={() => run(dvValidateAction({ orderId, unitKind: 'PART', key: m.mark, remarks }), (d) => `${d.mark} ${d.drawingNo} Rev ${d.revision} validated by ${d.by}.`)}>
              Validate
            </button>
            {m.validation?.status === 'VALIDATED' && (
              <button
                className={btnOutline}
                disabled={busy}
                onClick={() => {
                  const r = window.prompt('Reason to take the validation back');
                  if (r) void run(dvUndoValidationAction(m.validation!.id, r), () => 'Validation taken back.');
                }}
              >
                Take back
              </button>
            )}
          </div>
        )}
      </section>

      {canValidate && m.data.holes === null && !openReq && <AddHolesBox m={m} orderId={orderId} busy={busy} run={run} />}

      {canValidate && m.drawing && !openReq && (
        <section className="rounded-xl border border-slate-200 bg-white p-3">
          <h4 className="mb-2 text-sm font-semibold">Request change</h4>
          <p className="mb-2 text-[11px] text-slate-500">Write the comment. Enter the new values in the fields if you know them; if the fields are empty, the comment is read automatically (once). Holes: "18@50, 18@1410" (dia@mm from end A, "g35" for gauge); bends: "90@300"; "none" clears.</p>
          <textarea className={`${field} h-16`} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="e.g. hole at 1410 missing, add 18 dia" />
          <div className="mt-2 grid gap-2 md:grid-cols-4">
            <input className={field} placeholder={`Section (${m.data.section ?? '–'})`} value={section} onChange={(e) => setSection(e.target.value)} />
            <input className={field} placeholder={`Length mm (${m.data.lengthMm ?? '–'})`} value={length} onChange={(e) => setLength(e.target.value)} />
            <input className={field} placeholder="Holes (full new list)" value={holes} onChange={(e) => setHoles(e.target.value)} />
            <input className={field} placeholder="Bends (full new list)" value={bends} onChange={(e) => setBends(e.target.value)} />
          </div>
          <button
            className={`${btn} mt-2`}
            disabled={busy || comment.trim().length < 3}
            onClick={() =>
              run(
                dvRequestChangeAction({ orderId, mark: m.mark, comment, changes: { ...(section.trim() ? { section } : {}), ...(length.trim() ? { lengthMm: Number(length) } : {}), ...(parseHoles(holes) ? { holes: parseHoles(holes) } : {}), ...(parseBends(bends) ? { bends: parseBends(bends) } : {}) } }),
                (d) => (d.route === 'A' ? `Route A proposal #${d.id} – check the before / after and confirm.` : `Refused in Route A – goes to the client (Route B): ${d.reasons.join('; ')}`),
              )
            }
          >
            Check and propose
          </button>
        </section>
      )}

      {m.requests.map((r) => (
        <RequestCard key={r.id} r={r} busy={busy} run={run} canValidate={canValidate} />
      ))}

      {isAdmin && m.state !== 'VALIDATED' && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs">
          {m.override ? (
            <div className="flex flex-wrap items-center gap-2">
              <span>
                Admin override by {m.override.by}, {dt(m.override.at)}: {m.override.reason}
              </span>
              <button
                className={btnOutline}
                disabled={busy}
                onClick={() => {
                  const r = window.prompt('Reason to remove the override');
                  if (r) void run(dvOverrideAction({ orderId, mark: m.mark, reason: r, remove: true }), () => 'Override removed.');
                }}
              >
                Remove override
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex-1">
                Admin override – production card without validation (reason, logged)
                <input className={field} value={ovReason} onChange={(e) => setOvReason(e.target.value)} />
              </label>
              <button className={btnOutline} disabled={busy || ovReason.trim().length < 5} onClick={() => run(dvOverrideAction({ orderId, mark: m.mark, reason: ovReason }), (d) => `Mark ${d.mark} overridden.`)}>
                Override
              </button>
            </div>
          )}
        </section>
      )}
    </>
  );
}

function RequestCard({ r, busy, run, canValidate }: { r: DvRequestView; busy: boolean; run: Run; canValidate: boolean }) {
  return (
    <section className={`rounded-xl border p-3 text-xs ${r.route === 'B' ? 'border-rose-200 bg-rose-50/40' : 'border-blue-200 bg-blue-50/40'}`}>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <b>
          #{r.id} Route {r.route}
        </b>
        <Badge tone="bg-white text-slate-700">{r.status.replace(/_/g, ' ').toLowerCase()}</Badge>
        <span className="text-slate-500">
          {r.createdBy} · {dt(r.createdAt)} · read by {r.interpretedBy === 'AI' ? 'AI' : r.interpretedBy === 'FORM' ? 'form' : 'client reply'}
          {r.newRevision ? ` · new Rev ${r.newRevision}` : ''}
        </span>
      </div>
      <p className="mb-1">“{r.comment}”{r.understood ? <span className="text-slate-500"> – understood: {r.understood}</span> : null}</p>
      <table className="mb-1 w-full">
        <thead>
          <tr>
            <th className={th}>Field</th>
            <th className={th}>Before</th>
            <th className={th}>After</th>
          </tr>
        </thead>
        <tbody>
          {r.diff.map((d) => (
            <tr key={d.field} className="border-t border-slate-200">
              <td className={td}>{d.label}</td>
              <td className={td}>{d.before}</td>
              <td className={`${td} font-semibold`}>{d.after}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="mb-1 space-y-0.5">
        {r.checks.map((c, i) => (
          <li key={i} className={c.level === 'OK' ? 'text-emerald-700' : c.level === 'ROUTE_B' ? 'font-semibold text-rose-700' : 'text-amber-700'}>
            {c.level === 'OK' ? '✓' : '!'} {c.text}
          </li>
        ))}
      </ul>
      {canValidate && (
        <div className="flex flex-wrap gap-2">
          {r.route === 'A' && r.status === 'PROPOSED' && (
            <button className={btnGreen} disabled={busy} onClick={() => run(dvConfirmRouteAAction(r.id), (d) => `${d.drawingNo} Rev ${d.revision} generated; the old one is superseded. Validate the new revision.`)}>
              Confirm – make next revision
            </button>
          )}
          {['PROPOSED', 'ROUTE_B_OPEN'].includes(r.status) && (
            <button
              className={btnOutline}
              disabled={busy}
              onClick={() => {
                const x = window.prompt('Reason to withdraw');
                if (x) void run(dvRejectRequestAction(r.id, x), () => 'Request withdrawn.');
              }}
            >
              Withdraw
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function GaSection({ view, busy, run, canValidate }: { view: DvOrderView; busy: boolean; run: Run; canValidate: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!view.gas.length) return null;
  return (
    <section className="rounded-xl border border-slate-200 bg-white">
      <h3 className="border-b border-slate-100 px-4 py-3 text-sm font-semibold">GA drawings ({view.gas.length})</h3>
      <div className="space-y-2 p-4">
        {view.gas.map((g) => (
          <div key={g.ref} className="rounded-lg border border-slate-200 p-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <b>{g.drawingNo}</b> {g.revision} · {g.label}
              {g.validation?.status === 'VALIDATED' ? <Badge tone={STATE_TONE.VALIDATED}>validated by {g.validation.by}, {dt(g.validation.at)}</Badge> : <Badge tone={STATE_TONE.PENDING}>for factory validation</Badge>}
              {g.clientApproved && <Badge tone="bg-blue-100 text-blue-800">client approved</Badge>}
              <div className="flex-1" />
              <button className={btnOutline} onClick={() => setOpen(open === g.ref ? null : g.ref)}>
                {open === g.ref ? 'Hide' : 'Side by side'}
              </button>
              {canValidate && g.validation?.status !== 'VALIDATED' && (
                <button className={btnGreen} disabled={busy} onClick={() => run(dvValidateAction({ orderId: view.order.id, unitKind: 'GA', key: g.ref }), (d) => `${d.drawingNo} ${d.revision} validated.`)}>
                  Validate
                </button>
              )}
            </div>
            {open === g.ref && (
              <div className="mt-2 grid gap-2 md:grid-cols-2">
                <iframe title="ga" src={g.url} className="h-[520px] w-full rounded border" />
                {g.approvedUrls[0] ? <iframe title="approved" src={g.approvedUrls[0].url} className="h-[520px] w-full rounded border" /> : <p className="font-semibold text-rose-700">Approved drawing not available.</p>}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function QueryCard({ q, busy, run, canShop, canValidate }: { q: DvQueryView; busy: boolean; run: Run; canShop: boolean; canValidate: boolean }) {
  const [subject, setSubject] = useState(q.subject);
  const [body, setBody] = useState(q.body);
  const [reply, setReply] = useState('');
  const editable = q.status === 'DRAFT' || q.status === 'REJECTED';
  return (
    <div className="rounded-lg border border-slate-200 p-3 text-xs">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <b>Letter #{q.id}</b>
        <Badge tone={q.status === 'RESOLVED' ? STATE_TONE.VALIDATED : STATE_TONE.CLARIFICATION_AWAITED}>{q.status.replace(/_/g, ' ').toLowerCase()}</Badge>
        <span className="text-slate-500">marks {q.marks.join(', ')} · {dt(q.createdAt)}{q.aiUsed ? ' · consolidated by AI' : ''}</span>
        {q.approvedBy && <span className="text-emerald-700">approved by {q.approvedBy}</span>}
        {q.approvalRemark && <span className="text-amber-700">remark: {q.approvalRemark}</span>}
      </div>
      {editable && canShop ? (
        <>
          <input className={`${field} mb-1`} value={subject} onChange={(e) => setSubject(e.target.value)} />
          <textarea className={`${field} h-48 font-mono`} value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="mt-2 flex gap-2">
            <button className={btnOutline} disabled={busy} onClick={() => run(dvEditQueryAction(q.id, { subject, body }), () => 'Letter saved.')}>
              Save
            </button>
            <button className={btn} disabled={busy} onClick={() => run(dvSubmitQueryAction(q.id), (d) => `Sent to Puja's approval queue (item #${d.approvalItemId}).`)}>
              Send for Puja&apos;s approval
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="font-semibold">{q.subject}</div>
          <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 font-sans">{q.body}</pre>
        </>
      )}
      {q.sendResult && (
        <p className="mt-2 text-slate-600">
          {q.sendResult}
          {q.thread && (
            <>
              {' '}
              – thread:{' '}
              <a className="text-blue-700 underline" href={q.thread.link} target="_blank" rel="noreferrer">
                {q.thread.subject ?? 'open in Gmail'}
              </a>
            </>
          )}
        </p>
      )}
      {['DRAFT_ON_THREAD', 'SENT', 'REPLIED'].includes(q.status) && canShop && (
        <div className="mt-2">
          <textarea className={`${field} h-24`} placeholder="Paste the client's reply" value={reply} onChange={(e) => setReply(e.target.value)} />
          <button className={`${btn} mt-1`} disabled={busy || reply.trim().length < 5} onClick={() => run(dvClientReplyAction(q.id, reply), (d) => (d.aiMapped ? 'Reply saved; suggested answers below – confirm each.' : 'Reply saved (not read automatically) – confirm each point below.'))}>
            Save reply and map to the queries
          </button>
        </div>
      )}
      {q.replyText && <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-amber-50 p-2 font-sans">{q.replyText}</pre>}
      {q.suggestions && q.status !== 'RESOLVED' && (
        <table className="mt-2 w-full">
          <thead>
            <tr>
              <th className={th}>Mark</th>
              <th className={th}>Suggested</th>
              <th className={th}>Change</th>
              <th className={th}>Quote</th>
              <th className={th}></th>
            </tr>
          </thead>
          <tbody>
            {q.suggestions.map((s) => (
              <tr key={s.requestId} className="border-t border-slate-100">
                <td className={td}>
                  {s.mark} (#{s.requestId})
                </td>
                <td className={td}>{s.decision.toLowerCase()}</td>
                <td className={td}>{s.diff.map((d) => `${d.label}: ${d.before} → ${d.after}`).join('; ') || 'no change'}</td>
                <td className={td}>{s.quote}</td>
                <td className={td}>
                  {canValidate && (
                    <div className="flex flex-wrap gap-1">
                      <button className={btnGreen} disabled={busy} onClick={() => run(dvResolveAction({ requestId: s.requestId, decision: 'ACCEPTED' }), (d) => `Client accepted – ${d.drawingNo} Rev ${d.revision}.`)}>
                        Accepted
                      </button>
                      {s.decision === 'MODIFIED' && (
                        <button className={btn} disabled={busy} onClick={() => run(dvResolveAction({ requestId: s.requestId, decision: 'MODIFIED', changes: s.after }), (d) => `Client's values applied – ${d.drawingNo} Rev ${d.revision}.`)}>
                          Apply client values
                        </button>
                      )}
                      <button className={btnOutline} disabled={busy} onClick={() => run(dvResolveAction({ requestId: s.requestId, decision: 'REJECTED' }), () => 'Client rejected – drawing unchanged; validate it again.')}>
                        Rejected
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
