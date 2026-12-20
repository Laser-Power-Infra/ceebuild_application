'use client';

// "To validate this BOM" (Puja 10-12-2026, "BOM shows validation but nothing can be validated", UPCL NC26Y-00008):
// one checklist above the BOM rows with a step per kind of issue, its count, "Show these rows" (filters the table) and
// the way to clear it right here – type the missing qty / length, use the standard kg/m, or accept a section / a mark's
// lengths / fractional sets with a reason. Blank qty is never accepted. When every step is ✓ the person validating
// (Satya / Office / Admin) presses ✓ Correct BOM without an Admin.

import { useState, type ReactNode } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Modal, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { acceptBomFlagsAction, applyStandardKgmAction, updatePieceAction, withdrawBomAcceptanceAction } from '@/app/actions/bom';
import type { BomValidationView, ValidationRow } from '../server/validation';
import type { FlagKey } from '../columns';

const MAX_ROWS = 30;
const fmt = (n: number | null | undefined) => (n === null || n === undefined ? '–' : String(Math.round(n * 1000) / 1000));
const dt = (s: string) => new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' });

type AcceptItem = { kind: 'SECTION' | 'MARK_LENGTH' | 'FRACTIONAL_SETS'; key: string; label: string };

export function BomValidationPanel({
  view,
  canFix,
  canValidate,
  admin,
  activeFlag,
  showRows,
  onChanged,
  onConfirm,
  onError,
}: {
  view: BomValidationView;
  /** May type into the draft rows (bom.validate). */
  canFix: boolean;
  /** May accept with a reason / mark ✓ Correct (bom.validate). */
  canValidate: boolean;
  admin: boolean;
  activeFlag: string | undefined;
  showRows: (flag: FlagKey | 'any' | null) => void;
  onChanged: () => void;
  onConfirm: () => void;
  onError: (msg: string) => void;
}) {
  const [accepting, setAccepting] = useState<{ title: string; items: AcceptItem[] } | null>(null);
  const [showAccepted, setShowAccepted] = useState(false);
  const locked = view.status === 'CORRECT';
  const o = view.open;
  // Order BOM checks (C2 / C4 / C6 / C7 / C8 / C11): a failed check counts like an open row.
  const checks = view.orderChecks ?? [];
  const failed = checks.filter((c) => c.status === 'FAIL');
  const open = o.rows + failed.length;
  const edit = canFix && !locked;
  const accept = canValidate && !locked && view.tableReady;
  const acceptTitle = !view.tableReady ? `Accepting is not set up yet – migration ${view.migration} is set up by the app on its next start.` : undefined;

  const run = async (p: Promise<{ success: true } | { success: false; error: string }>) => {
    const r = await p;
    if (!r.success) onError(r.error);
    else onChanged();
    return r.success;
  };

  if (locked)
    return view.accepted.length || failed.length ? (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-900">
        {view.accepted.length > 0 && (
          <>
            ✓ Correct BOM. {view.accepted.length} issue(s) were accepted with a reason.{' '}
            <button className="font-semibold underline" onClick={() => setShowAccepted((x) => !x)}>{showAccepted ? 'hide' : 'show'}</button>
            {showAccepted && <AcceptedList view={view} canWithdraw={false} run={run} />}
          </>
        )}
        {/* A confirmed BOM still shows the order checks that fail now (fix through Fix line / a new version). */}
        {failed.length > 0 && <OrderChecks checks={checks} />}
      </div>
    ) : null;

  const sectionsToAccept = view.sections.filter((s) => !s.blank);
  const blankSections = view.sections.filter((s) => s.blank);

  return (
    <section className="rounded-xl border-2 border-amber-300 bg-amber-50/60 p-4 text-sm" aria-label="To validate this BOM">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-base font-bold text-slate-900">To validate this BOM</h3>
        {open === 0 ? (
          <span className="font-semibold text-emerald-800">All issues are fixed or accepted – the BOM can be marked ✓ Correct.</span>
        ) : (
          <span className="text-slate-700">
            <b className="text-rose-700">{o.rows} row(s)</b>{failed.length ? <> and <b className="text-rose-700">{failed.length} check(s)</b></> : null} need attention. Go step by step: fix the row, or – where allowed – accept it with a reason. Then press ✓ Correct BOM.
          </span>
        )}
        <div className="flex-1" />
        {canValidate && (
          <Button size="sm" disabled={o.blankQty > 0 || (open > 0 && !admin)} onClick={onConfirm} title={open > 0 && !admin ? 'Finish the steps below first.' : undefined}>
            <CheckCircle2 /> Correct BOM
          </Button>
        )}
      </div>
      {!canFix && <p className="mt-1 text-xs text-slate-500">View only: the steps are done by Tanmay / Office / Admin.</p>}
      {checks.length > 0 && <OrderChecks checks={checks} />}

      <ol className="mt-3 flex flex-col gap-2">
        <Step
          n={1}
          title="Quantity missing"
          count={o.blankQty}
          flag="flagBlankQty"
          activeFlag={activeFlag}
          showRows={showRows}
          how="Type the Sets or the Total qty (0 if the row is not supplied). A quantity is never assumed – this cannot be accepted, not even by an Admin."
        >
          <RowsTable
            rows={view.blankQty}
            cols={[
              ['qtyPerSet', 'Qty/set'],
              ['sets', 'Sets'],
              ['totalQty', 'Total qty'],
            ]}
            editable={edit ? (r, f) => r[f] === null || f !== 'qtyPerSet' : undefined}
            note={(r) => (r as ValidationRow & { text: string }).text}
            run={run}
          />
        </Step>

        <Step
          n={2}
          title="Same mark, different length"
          count={o.markLength}
          flag="flagMarkLength"
          activeFlag={activeFlag}
          showRows={showRows}
          how="Correct the wrong length, or – if the lengths really differ – press “Lengths differ on purpose” and write why."
        >
          {view.markLengths.slice(0, MAX_ROWS).map((g) => (
            <div key={g.key} className="rounded-lg border border-slate-200 bg-white p-2">
              <div className="flex flex-wrap items-center gap-2">
                <b>Mark {g.mark}</b>
                <span className="text-slate-600">lengths {g.lengths.join(' mm, ')} mm</span>
                <div className="flex-1" />
                {canValidate && (
                  <Button size="xs" variant="outline" disabled={!accept} title={acceptTitle} onClick={() => setAccepting({ title: `Mark ${g.mark}: lengths differ on purpose`, items: [{ kind: 'MARK_LENGTH', key: g.key, label: `Mark ${g.mark}: ${g.lengths.join(', ')} mm (${g.rows.length} rows)` }] })}>
                    Lengths differ on purpose…
                  </Button>
                )}
              </div>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                {g.rows.map((r) => (
                  <div key={r.id} className="rounded border border-slate-200 px-2 py-1 text-xs">
                    <div className="font-semibold">Row {r.rowNo} · {r.section ?? '–'}</div>
                    <div className="flex flex-wrap items-center gap-2">
                      Length <CellInput key={String(r.lengthMm)} row={r} field="lengthMm" editable={edit} run={run} /> mm · qty/set {fmt(r.qtyPerSet)} · sets {fmt(r.sets)} · total {fmt(r.totalQty)}
                    </div>
                    {r.description && <div className="text-slate-500">{r.description}</div>}
                  </div>
                ))}
              </div>
            </div>
          ))}
          {view.markLengths.length > MAX_ROWS && <More n={view.markLengths.length - MAX_ROWS} />}
        </Step>

        <Step
          n={3}
          title="Fractional sets"
          count={o.fractional}
          flag="flagFractionalSets"
          activeFlag={activeFlag}
          showRows={showRows}
          how="Check the working. Correct the qty/set, sets or total qty, or – if it is right – accept it with a reason."
        >
          {view.fractional.slice(0, MAX_ROWS).map((g) => (
            <div key={g.key} className="rounded-lg border border-slate-200 bg-white p-2">
              <div className="flex flex-wrap items-center gap-2">
                <b>{g.rows[0]?.markNo ?? '(no mark)'}</b>
                <span className="text-rose-800">{g.text}</span>
                <div className="flex-1" />
                {canValidate && (
                  <Button size="xs" variant="outline" disabled={!accept} title={acceptTitle} onClick={() => setAccepting({ title: 'Accept fractional sets', items: [{ kind: 'FRACTIONAL_SETS', key: g.key, label: `${g.rows[0]?.markNo ?? '(no mark)'}: ${g.text}` }] })}>
                    Accept with reason…
                  </Button>
                )}
              </div>
              <RowsTable rows={g.rows} cols={[['qtyPerSet', 'Qty/set'], ['sets', 'Sets'], ['totalQty', 'Total qty']]} editable={edit ? () => true : undefined} run={run} />
            </div>
          ))}
          {view.fractional.length > MAX_ROWS && <More n={view.fractional.length - MAX_ROWS} />}
        </Step>

        <Step
          n={4}
          title="Section not in the approved GTP list"
          count={o.section}
          flag="flagSection"
          activeFlag={activeFlag}
          showRows={showRows}
          how="If the section is written wrongly, correct it in the Section column. If it is right for this order (client drawing / GTP / PO says so), accept it for this order with a reason – it then applies to every row of that section. An Admin can add it to GTP sections for all orders."
          extra={
            canValidate && sectionsToAccept.length > 1 ? (
              <Button
                size="xs"
                variant="outline"
                disabled={!accept}
                title={acceptTitle}
                onClick={() => setAccepting({ title: `Accept all ${sectionsToAccept.length} sections for this order`, items: sectionsToAccept.map((s) => ({ kind: 'SECTION', key: s.key, label: `${s.label} – ${s.rows} row(s)` })) })}
              >
                Accept all {sectionsToAccept.length} sections…
              </Button>
            ) : null
          }
        >
          <table className="w-full text-xs">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1">Section</th>
                <th>Rows</th>
                <th>Why flagged</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {view.sections.slice(0, MAX_ROWS).map((s) => (
                <tr key={s.key || '(blank)'} className="border-t border-slate-200 bg-white">
                  <td className="p-1 font-semibold">{s.blank ? '(blank)' : s.label}</td>
                  <td className="p-1">
                    {s.rows} <span className="text-slate-500">(row {s.rowNos.slice(0, 8).join(', ')}{s.rowNos.length > 8 ? ' …' : ''})</span>
                  </td>
                  <td className="p-1 text-slate-600">{s.blank ? 'Section is blank – type it in the Section column (cannot be accepted)' : s.inMaster ? 'In the section master but not approved in the GTP' : 'Not in the section master / GTP list'}</td>
                  <td className="p-1 text-right">
                    {canValidate && !s.blank && (
                      <Button size="xs" variant="outline" disabled={!accept} title={acceptTitle} onClick={() => setAccepting({ title: `Accept section ${s.label} for this order`, items: [{ kind: 'SECTION', key: s.key, label: `${s.label} – ${s.rows} row(s)` }] })}>
                        Accept for this order…
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {view.sections.length > MAX_ROWS && <More n={view.sections.length - MAX_ROWS} />}
          {blankSections.length > 0 && <p className="text-xs text-slate-600">Blank section rows: press “Show these rows” and type the section in the table.</p>}
        </Step>

        <Step
          n={5}
          title="kg/m off by more than ±5%"
          count={o.kgm}
          flag="flagKgm"
          activeFlag={activeFlag}
          showRows={showRows}
          how="Weights are standard, never typed: use the section master's standard kg/m (unit and total weight follow), or correct the section if it is wrong."
          extra={
            edit && view.kgm.length > 1 ? (
              <Button size="xs" variant="outline" onClick={() => void run(applyStandardKgmAction(view.uploadId, null))}>
                Use standard kg/m on all {view.kgm.length} rows
              </Button>
            ) : null
          }
        >
          <table className="w-full text-xs">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1">Row</th>
                <th>Mark</th>
                <th>Section</th>
                <th className="text-right">Given kg/m</th>
                <th className="text-right">Standard</th>
                <th className="text-right">Off</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {view.kgm.slice(0, MAX_ROWS).map((r) => (
                <tr key={r.id} className="border-t border-slate-200 bg-white">
                  <td className="p-1">{r.rowNo}</td>
                  <td className="p-1">{r.markNo ?? '–'}</td>
                  <td className="p-1">{r.section ?? '–'}</td>
                  <td className="p-1 text-right">{fmt(r.given)}</td>
                  <td className="p-1 text-right">{fmt(r.std)}</td>
                  <td className="p-1 text-right text-rose-700">{r.pct === null ? '–' : `${r.pct > 0 ? '+' : ''}${r.pct}%`}</td>
                  <td className="p-1 text-right">
                    {edit && r.std !== null && (
                      <Button size="xs" variant="outline" onClick={() => void run(applyStandardKgmAction(view.uploadId, r.id))}>
                        Use standard
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {view.kgm.length > MAX_ROWS && <More n={view.kgm.length - MAX_ROWS} />}
        </Step>
      </ol>

      {!view.tableReady && canValidate && <p className="mt-2 text-xs font-semibold text-amber-800">{acceptTitle}</p>}

      {view.accepted.length > 0 && (
        <div className="mt-3 rounded-lg border border-slate-200 bg-white p-2 text-xs">
          <button className="font-semibold text-slate-800 underline" onClick={() => setShowAccepted((x) => !x)}>
            {showAccepted ? '▾' : '▸'} Accepted with a reason ({view.accepted.length})
          </button>
          {showAccepted && <AcceptedList view={view} canWithdraw={canValidate} run={run} />}
        </div>
      )}

      {accepting && (
        <AcceptModal
          title={accepting.title}
          items={accepting.items}
          onClose={() => setAccepting(null)}
          onAccept={async (reason) => {
            const ok = await run(acceptBomFlagsAction(view.uploadId, accepting.items.map((i) => ({ kind: i.kind, key: i.key })), reason));
            if (ok) setAccepting(null);
          }}
        />
      )}
    </section>
  );
}

function Step({
  n,
  title,
  count,
  flag,
  activeFlag,
  showRows,
  how,
  extra,
  children,
}: {
  n: number;
  title: string;
  count: number;
  flag: FlagKey;
  activeFlag: string | undefined;
  showRows: (flag: FlagKey | 'any' | null) => void;
  how: string;
  extra?: ReactNode;
  children: ReactNode;
}) {
  const done = count === 0;
  const active = activeFlag === flag;
  return (
    <li className={`rounded-lg border px-3 py-2 ${done ? 'border-emerald-200 bg-emerald-50/70' : 'border-rose-200 bg-white'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex size-6 items-center justify-center rounded-full text-xs font-bold ${done ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'}`}>{done ? '✓' : n}</span>
        <b className={done ? 'text-emerald-900' : 'text-slate-900'}>{title}</b>
        <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${done ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>{done ? 'none' : `${count} row(s)`}</span>
        {!done && (
          <Button size="xs" variant={active ? 'default' : 'outline'} onClick={() => showRows(active ? null : flag)}>
            {active ? 'Show all rows' : 'Show these rows'}
          </Button>
        )}
        <div className="flex-1" />
        {!done && extra}
      </div>
      {!done && (
        <div className="mt-1 flex flex-col gap-2">
          <p className="text-xs text-slate-600">{how}</p>
          {children}
        </div>
      )}
    </li>
  );
}

const More = ({ n }: { n: number }) => <p className="text-xs text-slate-500">+ {n} more – press “Show these rows”.</p>;

type NumField = 'qtyPerSet' | 'sets' | 'totalQty' | 'lengthMm';

function RowsTable({
  rows,
  cols,
  editable,
  note,
  run,
}: {
  rows: ValidationRow[];
  cols: [NumField, string][];
  editable?: (r: ValidationRow, f: NumField) => boolean;
  note?: (r: ValidationRow) => string;
  run: (p: Promise<{ success: true } | { success: false; error: string }>) => Promise<boolean>;
}) {
  return (
    <>
      <table className="w-full text-xs">
        <thead className="text-left text-slate-500">
          <tr>
            <th className="py-1">Row</th>
            <th>Mark</th>
            <th>Section</th>
            <th className="text-right">Length</th>
            {cols.map(([f, l]) => (
              <th key={f} className="text-right">{l}</th>
            ))}
            {note && <th>What is missing</th>}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, MAX_ROWS).map((r) => (
            <tr key={r.id} className="border-t border-slate-200 bg-white">
              <td className="p-1">{r.rowNo}</td>
              <td className="p-1 font-semibold">{r.markNo ?? '–'}</td>
              <td className="p-1">{r.section ?? '–'}</td>
              <td className="p-1 text-right">{fmt(r.lengthMm)}</td>
              {cols.map(([f]) => (
                <td key={f} className="p-1 text-right">
                  <CellInput key={`${f}:${r[f]}`} row={r} field={f} editable={!!editable?.(r, f)} run={run} />
                </td>
              ))}
              {note && <td className="p-1 text-rose-800">{note(r)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > MAX_ROWS && <More n={rows.length - MAX_ROWS} />}
    </>
  );
}

/** A number typed into one cell of the draft BOM; saved on Enter / leaving the box (updatePiece, logged). */
function CellInput({ row, field, editable, run }: { row: ValidationRow; field: NumField; editable: boolean; run: (p: Promise<{ success: true } | { success: false; error: string }>) => Promise<boolean> }) {
  const cur = row[field];
  const [v, setV] = useState(cur === null ? '' : String(cur));
  const [busy, setBusy] = useState(false);
  if (!editable) return <span className={cur === null ? 'font-semibold text-rose-700' : undefined}>{cur === null ? 'blank' : fmt(cur)}</span>;
  const save = async () => {
    if (v.trim() === (cur === null ? '' : String(cur))) return;
    setBusy(true);
    const ok = await run(updatePieceAction(row.id, field, v.trim()));
    setBusy(false);
    if (!ok) setV(cur === null ? '' : String(cur));
  };
  return (
    <input
      aria-label={`Row ${row.rowNo} ${field}`}
      inputMode="decimal"
      className={`h-7 w-20 rounded border px-1 text-right text-xs ${cur === null ? 'border-rose-400 bg-rose-50' : 'border-slate-300'}`}
      placeholder="type"
      value={v}
      disabled={busy}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => void save()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

function AcceptedList({ view, canWithdraw, run }: { view: BomValidationView; canWithdraw: boolean; run: (p: Promise<{ success: true } | { success: false; error: string }>) => Promise<boolean> }) {
  return (
    <table className="mt-1 w-full text-xs">
      <thead className="text-left text-slate-500">
        <tr>
          <th className="py-1">What</th>
          <th>Item</th>
          <th>Reason</th>
          <th>By / date</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {view.accepted.map((a) => (
          <tr key={a.id} className="border-t border-slate-200">
            <td className="p-1">{a.kindLabel}</td>
            <td className="p-1">
              {a.detail ?? a.itemKey}
              {!a.inThisBom && <span className="text-slate-400"> (not in this BOM version)</span>}
            </td>
            <td className="p-1">{a.reason}</td>
            <td className="p-1">{a.by ?? '–'} · {dt(a.at)}</td>
            <td className="p-1 text-right">
              {canWithdraw && (
                <Button size="xs" variant="ghost" onClick={() => void run(withdrawBomAcceptanceAction(a.id))}>
                  Withdraw
                </Button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AcceptModal({ title, items, onClose, onAccept }: { title: string; items: AcceptItem[]; onClose: () => void; onAccept: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose}>
      <div className="flex flex-col gap-3 text-sm">
        <div>
          <p className="font-semibold text-slate-800">{items.length > 1 ? `These ${items.length} items will be accepted for this order:` : 'This will be accepted for this order:'}</p>
          <ul className="mt-1 max-h-48 list-disc overflow-auto pl-5 text-xs text-slate-700">
            {items.map((i) => (
              <li key={`${i.kind}:${i.key}`}>{i.label}</li>
            ))}
          </ul>
        </div>
        <div>
          <label className={labelCls} htmlFor="accept-reason">Reason (who confirmed it / where it is written – kept in the log)</label>
          <textarea id="accept-reason" className={fieldCls} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Client GTP rev 2 / approved drawing shows ISA 50x50x5" />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            disabled={busy || reason.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              await onAccept(reason.trim());
              setBusy(false);
            }}
          >
            <CheckCircle2 /> Accept
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** Order BOM checks C2 / C4 / C6 / C7 / C8 / C11 (rules, Puja 13-12-2026) – status per check, the differences below. */
function OrderChecks({ checks }: { checks: BomValidationView['orderChecks'] }) {
  const [open, setOpen] = useState<string | null>(null);
  const tone = (s: string) => (s === 'PASS' ? 'bg-emerald-100 text-emerald-800' : s === 'FAIL' ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-600');
  return (
    <div className="mt-3 rounded-lg border border-slate-200 bg-white p-2">
      <div className="text-xs font-semibold text-slate-700">Order BOM checks (rules)</div>
      <ul className="mt-1 flex flex-col gap-1">
        {checks.map((c) => (
          <li key={c.code} className="text-xs">
            <button type="button" className="flex w-full flex-wrap items-center gap-2 text-left" onClick={() => setOpen(open === c.code ? null : c.code)} disabled={!c.lines.length}>
              <span className={`rounded px-1.5 py-0.5 font-bold ${tone(c.status)}`}>{c.code} {c.status === 'NA' ? 'n/a' : c.status}</span>
              <b>{c.title}</b>
              <span className="text-slate-600">{c.reason}</span>
              {c.hardFail && <span className="font-bold text-rose-700">must be corrected</span>}
              {c.lines.length > 0 && <span className="text-slate-500 underline">{open === c.code ? 'hide' : `show ${c.lines.length}`}</span>}
            </button>
            {open === c.code && (
              <ul className="ml-6 mt-1 list-disc text-slate-700">
                {c.lines.slice(0, 200).map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
