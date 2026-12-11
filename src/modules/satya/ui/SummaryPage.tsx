'use client';

import { useMemo, useState } from 'react';
import { BomChip } from '@/components/BomChip';
import { useRouter } from 'next/navigation';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Card } from '@/modules/rm/ui/parts';
import { DrawingLink, StatusPill, TemplateBreadcrumb, TemplateTable, TemplateTile, type Crumb, type TemplateRow } from '@/components/ui/templateF';
import { fmtKg, fmtMt, toneOf, type TColumn, type TileDef, type Tone } from '@/lib/ui/templateF';
import { requestReassignAction, requestStockScrapAction, runInspectionTriggersAction, setVehicleLoadAction } from '@/app/actions/satya';
import type { StockGroup, TreeNode } from '@/lib/satya/stock';
import type { SectionListRow, SummaryData } from '../types';

const dt = (s: string) => new Date(s).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

/** Tile of the stock tree (template SAT-01): label + kg / MT + Rs lakh and weighted avg Rs/kg (money roles) + count of list rows. */
const tileOf = (key: string, label: string, node: TreeNode, count: number, money: boolean, tone?: Tone): TileDef => ({
  key,
  label,
  kg: node.kg,
  rs: node.valueRs,
  count,
  countLabel: count === 1 ? 'line' : 'lines',
  sub: money && node.avgRsPerKg !== null ? `wtd avg Rs ${node.avgRsPerKg}/kg (lot purchase rate)` : undefined,
  tone,
});
const GROUP_TONE: Partial<Record<StockGroup, Tone>> = { READY: 'ok', FOR_MODIFICATION: 'due', CUT_NOT_ASSIGNED: 'due', UNCUT_FREE: 'info' };
const statusTone = (s: string): Tone => (s.startsWith('Divertible') ? 'ok' : s.startsWith('Locked') ? 'due' : s.startsWith('Free') ? (s.includes('pending') ? 'due' : 'info') : toneOf(s));
const markingDone = (m: string) => (m.startsWith('Marked') ? 'Done' : m === 'Not marked' ? 'Not done' : '–');

const SECTION_COLS: TColumn[] = [
  { key: 'order', label: 'Order' },
  { key: 'partCode', label: 'Part code' },
  { key: 'section', label: 'Section · length' },
  { key: 'pcs', label: 'Pcs', align: 'right', filter: false },
  { key: 'kg', label: 'Kg', align: 'right', filter: false },
  { key: 'stage', label: 'Stage' },
  { key: 'age', label: 'Age (days)', align: 'right', filter: false },
  { key: 'marking', label: 'Marking (done/not)' },
  { key: 'canGoTo', label: 'Can go to (orders with same part code)', filter: false },
  { key: 'status', label: 'Status' },
];
const PROGRESS_COLS: TColumn[] = [
  { key: 'order', label: 'Order' },
  { key: 'due', label: 'Due', filter: false },
  { key: 'pct', label: 'Progress %', align: 'right', filter: false },
  { key: 'total', label: 'Total MT', align: 'right', filter: false },
  { key: 'fab', label: 'Fabricated MT', align: 'right', filter: false },
  { key: 'galv', label: 'Galvanised MT', align: 'right', filter: false },
  { key: 'disp', label: 'Dispatched MT', align: 'right', filter: false },
  { key: 'rno', label: 'Ready not offered MT', align: 'right', filter: false },
  { key: 'vehicle', label: 'Vehicle load (MT)', align: 'right', filter: false, sort: false },
];
const LOG_COLS: TColumn[] = [
  { key: 'when', label: 'When', filter: false },
  { key: 'order', label: 'Order' },
  { key: 'kind', label: 'Kind' },
  { key: 'load', label: 'Load', filter: false },
  { key: 'to', label: 'To' },
  { key: 'status', label: 'Status' },
  { key: 'message', label: 'Message', filter: false },
];

export function SummaryPage({ data, startNow, approvalsHref = null }: { data: SummaryData; startNow?: { mt: number; orders: number; kg: number } | null; approvalsHref?: string | null }) {
  const router = useRouter();
  const [group, setGroup] = useState<StockGroup | null>(null);
  const [party, setParty] = useState<string | null>(null);
  const [mode, setMode] = useState<'ALL' | 'DIVERTIBLE' | 'LOCKED'>('ALL');
  const [reassign, setReassign] = useState<SectionListRow | null>(null);
  const [scrap, setScrap] = useState<SectionListRow | null>(null);
  const [agedOnly, setAgedOnly] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const g = data.tree.groups.find((x) => x.key === group) ?? null;
  const p = g?.parties.find((x) => x.party === party) ?? null;
  // User 04-12-2026: no account figures on factory screens, whoever opens them.
  const money = false as boolean;
  void data.money;

  const count = (fn: (r: SectionListRow) => boolean) => data.rows.filter(fn).length;
  const rows = useMemo(
    () =>
      data.rows.filter((r) => {
        if (group && r.group !== group) return false;
        if (party && r.party !== party) return false;
        if (mode === 'DIVERTIBLE' && r.divertibleKg <= 0) return false;
        if (mode === 'LOCKED' && r.lockedKg <= 0) return false;
        if (agedOnly && !r.aged) return false;
        return true;
      }),
    [data.rows, group, party, mode, agedOnly],
  );
  const cards = useMemo(() => {
    const a = rows.filter((r) => r.orderId !== null);
    return {
      assigned: a.reduce((s, r) => s + r.kg, 0),
      ready: rows.filter((r) => r.group === 'READY').reduce((s, r) => s + r.kg, 0),
      divertible: a.reduce((s, r) => s + r.divertibleKg, 0),
      locked: a.reduce((s, r) => s + r.lockedKg, 0),
    };
  }, [rows]);

  const openOrder = (orderId: number) => router.push(`/factory/production?order=${orderId}`);
  const back = () => (party ? setParty(null) : setGroup(null));
  const trail: Crumb[] = [{ label: 'Total stock', onClick: () => { setGroup(null); setParty(null); } }];
  if (g) trail.push({ label: g.label, onClick: () => setParty(null) });
  if (p) trail.push({ label: p.party });

  const sectionRows: TemplateRow[] = rows.map((r) => ({
    id: r.key,
    values: {
      order: r.poNumber ?? 'Free',
      partCode: r.partCode ?? '',
      section: `${r.section}${r.lengthMm ? ` · ${r.lengthMm} mm` : ''}`,
      pcs: r.pcs || null,
      kg: Math.round(r.kg),
      stage: r.stage,
      age: r.ageDays ?? null,
      marking: markingDone(r.marking),
      canGoTo: r.canGoTo.map((t) => `${t.poNumber} ${t.markNo} (${t.openPcs})`).join(', '),
      status: r.status,
      mark: r.markNo ?? '',
      party: r.party ?? '',
    },
    cells: {
      order: r.orderId ? (
        <span>
          <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => openOrder(r.orderId!)}>
            {r.poNumber}
          </button>
          {r.markNo && <span className="block text-[11px] text-slate-500">{r.markNo}</span>}
          <BomChip orderId={r.orderId} />
        </span>
      ) : (
        <span className="text-slate-500">Free{r.markNo ? <span className="block text-[11px]">{r.markNo}</span> : null}</span>
      ),
      section: (
        <span>
          {r.section}
          {r.lengthMm ? ` · ${r.lengthMm} mm` : ''}
          {r.note && <span className="block text-[11px] text-slate-500">{r.note}</span>}
        </span>
      ),
      kg: Math.round(r.kg).toLocaleString('en-IN'),
      age: r.ageDays === null || r.ageDays === undefined ? '–' : <span className={r.aged ? 'font-bold text-amber-800' : ''} title={r.aged ? `Over ${data.cutFlagDays} days in "Cut – not assigned" – decide reuse or scrap` : undefined}>{r.ageDays}</span>,
      marking: r.marking === '–' ? '–' : <StatusPill status={r.marking} tone={r.marking.startsWith('Marked') ? 'ok' : 'due'} />,
      canGoTo: <span className="text-xs">{r.canGoTo.length ? r.canGoTo.map((t) => `${t.poNumber} ${t.markNo} (${t.openPcs})`).join(', ') : '–'}</span>,
      status: <StatusPill status={r.status} tone={statusTone(r.status)} />,
    },
    action: (
      <span className="inline-flex flex-wrap items-center justify-end gap-2">
        {data.canEdit && r.divertiblePcs > 0 && r.group === 'CUT_ASSIGNED' && r.canGoTo.length > 0 && (
          <button type="button" className="rounded border border-blue-300 bg-white px-2 py-0.5 text-xs font-semibold text-blue-700 hover:bg-blue-50" onClick={() => setReassign(r)} title="Needs Puja's approval">
            Request reassign
          </button>
        )}
        {data.canEdit && r.stockSource && r.sourceId !== null && (r.scrapRequestId ? (
          <span className="text-[11px] text-amber-800">Scrap request #{r.scrapRequestId} with Puja{approvalsHref ? <> – <a className="font-semibold text-blue-700 underline" href={approvalsHref}>Approvals →</a></> : null}</span>
        ) : r.keyway ? (
          <span className="text-[11px] text-slate-500" title="Square bar pieces are never scrap">Keyway bin (G.M. Dalui)</span>
        ) : (
          <button type="button" className="rounded border border-rose-300 bg-white px-2 py-0.5 text-xs font-semibold text-rose-700 hover:bg-rose-50" onClick={() => setScrap(r)} title="Needs Puja's approval">
            Scrap
          </button>
        ))}
        <DrawingLink orderId={r.orderId} mark={r.markNo} label="Open drawing" />
      </span>
    ),
  }));

  const progressRows: TemplateRow[] = data.progress.map((o) => ({
    id: o.orderId,
    tone: o.readyNotOfferedMt >= o.vehicleMt && o.readyNotOfferedMt > 0 ? 'due' : undefined,
    values: { order: o.poNumber, party: o.party, due: o.deliveryDue ?? '', pct: o.progressPct, total: o.totalMt, fab: o.fabricatedMt, galv: o.galvanisedMt, disp: o.dispatchedMt, rno: o.readyNotOfferedMt, vehicle: o.vehicleMt },
    cells: {
      order: (
        <span>
          <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => openOrder(o.orderId)}>
            {o.poNumber}
          </button>
          <span className="block text-[11px] text-slate-500">{o.party}</span>
          <BomChip orderId={o.orderId} />
        </span>
      ),
      pct: (
        <span className="inline-block text-left">
          <span className="block h-2 w-28 rounded bg-slate-100">
            <span className="block h-2 rounded bg-blue-600" style={{ width: `${o.progressPct}%` }} />
          </span>
          <span className="text-[11px] text-slate-600">
            {o.progressPct}% fab · {o.galvanisedPct}% galv · {o.dispatchedPct}% disp
          </span>
        </span>
      ),
      rno: <span className={o.readyNotOfferedMt >= o.vehicleMt && o.readyNotOfferedMt > 0 ? 'font-bold text-amber-800' : ''}>{o.readyNotOfferedMt}</span>,
      vehicle: data.canEdit ? (
        <input
          className={`${fieldCls} w-20 py-1`}
          defaultValue={o.vehicleOwn ? o.vehicleMt : ''}
          placeholder={String(o.vehicleMt)}
          onBlur={async (e) => {
            const v = e.target.value;
            if (v === (o.vehicleOwn ? String(o.vehicleMt) : '')) return;
            const r = await setVehicleLoadAction(o.orderId, v);
            if (!r.success) setError(r.error);
            else setMsg(`${o.poNumber}: vehicle load ${v || 'default'} saved.`);
          }}
        />
      ) : (
        String(o.vehicleMt)
      ),
    },
  }));

  const logRows: TemplateRow[] = data.log.map((l) => ({
    id: l.id,
    values: {
      when: l.createdAt.slice(0, 16).replace('T', ' '),
      order: l.poNumber ?? `#${l.orderId}`,
      kind: l.kind.replace('_', ' ').toLowerCase(),
      load: l.loadNo,
      to: l.recipient ?? '',
      status: l.status.replace('_', ' '),
      message: [l.message, l.reason].filter(Boolean).join(' – '),
    },
    cells: {
      when: <span className="whitespace-nowrap text-xs">{dt(l.createdAt)}</span>,
      status: <StatusPill status={l.status.replace('_', ' ')} tone={l.status === 'HELD' || l.status === 'REQUESTED' ? 'due' : l.status === 'FAILED' || l.status === 'REJECTED' ? 'blocked' : 'ok'} />,
      message: (
        <span className="text-xs">
          {l.message}
          {l.reason && <span className="block text-slate-500">{l.reason}</span>}
        </span>
      ),
    },
  }));

  return (
    <div className="space-y-4">
      {(msg || error) && <div className={`rounded-lg px-3 py-2 text-sm font-semibold ${error ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-800'}`}>{error || msg}</div>}
      {data.settingsPending.length > 0 && (
        <p className="text-xs text-amber-700">
          Interim settings pending Puja&apos;s confirmation: {data.settingsPending.join(' · ')}. &quot;Ready&quot; = {data.readyDefinition === 'GALVANISED' ? 'back from the galvaniser' : 'galvanised and post-galvanising checks passed'}
          {money ? `; stock valued at ${data.valuation === 'RM_RATE' ? 'RM purchase rate only' : 'RM rate + processing cost to date'}` : ''}. <a className="font-semibold text-blue-700 underline" href="/admin/interim-values">Interim values (Admin) →</a>
        </p>
      )}
      {data.cutAged.rows > 0 && (
        <button type="button" onClick={() => { setGroup('CUT_NOT_ASSIGNED'); setParty(null); setAgedOnly(true); }} className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-left text-sm font-semibold text-amber-900 hover:bg-amber-100">
          Decide: reuse or scrap – {data.cutAged.rows} row{data.cutAged.rows === 1 ? '' : 's'} ({data.cutAged.pcs} pcs, {Math.round(data.cutAged.kg).toLocaleString('en-IN')} kg) in &quot;Cut – not assigned&quot; for more than {data.cutFlagDays} days
          <span className="text-xs font-normal text-amber-800">(show them →)</span>
        </button>
      )}
      {agedOnly && (
        <p className="text-xs text-amber-800">
          Showing only rows over {data.cutFlagDays} days. <button type="button" className="underline" onClick={() => setAgedOnly(false)}>Show all</button>
        </p>
      )}
      {startNow && startNow.orders > 0 && (
        <a href="/factory/from-stock" className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-900 hover:bg-emerald-100">
          Can start now from stock – {startNow.mt} MT across {startNow.orders} order{startNow.orders === 1 ? '' : 's'}
          <span className="text-xs font-normal text-emerald-700">(Puja approves the allocation) →</span>
        </a>
      )}

      {/* ---- tile tree: level 0 total, level 1 groups, level 2 parties, level 3 orders */}
      <Card title="Stock">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <TemplateTile tile={tileOf('TOTAL', 'Total stock', data.tree.total, data.rows.length, money)} money={money} active={!group} onClick={() => { setGroup(null); setParty(null); }} />
          </div>
          <div className="flex flex-wrap gap-2">
            {data.tree.groups.map((x) => (
              <TemplateTile
                key={x.key}
                tile={tileOf(x.key, x.label, x, count((r) => r.group === x.key), money, GROUP_TONE[x.key])}
                money={money}
                active={group === x.key}
                onClick={() => {
                  setGroup(group === x.key ? null : x.key);
                  setParty(null);
                }}
              />
            ))}
          </div>
          {g && g.perOrder && (
            <div className="flex flex-wrap gap-2 border-l-4 border-blue-200 pl-3">
              {g.parties.length === 0 && <span className="text-xs text-slate-500">Nothing in this group.</span>}
              {g.parties.map((x) => (
                <TemplateTile
                  key={x.party}
                  small
                  tile={tileOf(x.party, x.party, x, count((r) => r.group === g.key && r.party === x.party), money)}
                  money={money}
                  active={party === x.party}
                  onClick={() => (x.orders.length === 1 ? openOrder(x.orders[0].orderId) : setParty(party === x.party ? null : x.party))}
                />
              ))}
            </div>
          )}
          {g && p && (
            <div className="flex flex-wrap gap-2 border-l-4 border-emerald-200 pl-6">
              {p.orders.map((o) => (
                <TemplateTile key={o.orderId} small tile={tileOf(String(o.orderId), o.poNumber, o, count((r) => r.group === g.key && r.orderId === o.orderId), money)} money={money} onClick={() => openOrder(o.orderId)} />
              ))}
            </div>
          )}
          {g && !g.perOrder && <p className="text-xs text-slate-500">Free stock and unassigned offcuts / cut pieces go straight to the section list below.</p>}
          <TemplateBreadcrumb trail={trail} onBack={group ? back : undefined} />
        </div>
      </Card>

      {/* ---- section list */}
      <Card title={`Section list${g ? ` – ${g.label}` : ''}${party ? ` – ${party}` : ''}`}>
        <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
          {(
            [
              ['Assigned kg', cards.assigned, 'text-slate-900'],
              ['Ready kg', cards.ready, 'text-emerald-700'],
              ['Divertible kg', cards.divertible, 'text-blue-700'],
              ['Locked kg', cards.locked, 'text-amber-700'],
            ] as const
          ).map(([l, v, c]) => (
            <div key={l} className="rounded-lg border border-slate-200 px-3 py-2">
              <div className="text-[11px] font-semibold uppercase text-slate-500">{l}</div>
              <div className={`text-base font-bold ${c}`}>{fmtKg(v)}</div>
              <div className="text-[11px] text-slate-500">{fmtMt(v)}</div>
            </div>
          ))}
        </div>
        <TemplateTable
          columns={SECTION_COLS}
          rows={sectionRows}
          money={money}
          exportName="Section list"
          searchPlaceholder="Search order, mark, part code, section"
          pageSize={100}
          toolbar={
            <span className="inline-flex flex-wrap gap-1">
              {(['ALL', 'DIVERTIBLE', 'LOCKED'] as const).map((m) => (
                <button key={m} type="button" onClick={() => setMode(m)} className={`rounded-full px-3 py-1 text-xs font-semibold ${mode === m ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>
                  {m === 'ALL' ? 'All' : m === 'DIVERTIBLE' ? 'Divertible' : 'Locked'}
                </button>
              ))}
            </span>
          }
        />
        <p className="mt-1 text-[11px] text-slate-500">Request reassign goes to Puja for approval; marked pieces can go only to an order with the same mark no.</p>
      </Card>

      {/* ---- order progress strip */}
      <Card
        title="Order progress (% and MT total / fabricated / galvanised / dispatched)"
        actions={
          data.canEdit ? (
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                setError('');
                const r = await runInspectionTriggersAction();
                if (!r.success) return setError(r.error);
                setMsg(`Inspection trigger checked ${r.data.checked} orders: ${r.data.created} new notice(s), ${r.data.released} released, ${r.data.held} held.`);
                router.refresh();
              }}
            >
              Check inspection triggers
            </Button>
          ) : null
        }
      >
        <TemplateTable columns={PROGRESS_COLS} rows={progressRows} money={money} exportName="Order progress" searchPlaceholder="Search order / party" empty="No open order with a validated BOM." />
      </Card>

      {/* ---- inspection trigger list / execution plan log */}
      <Card title="Inspection trigger list & execution plan log (every 20 MT ready and not offered → notice to Arpan; reassignments; from-stock allocations)">
        <TemplateTable columns={LOG_COLS} rows={logRows} money={money} exportName="Execution plan log" searchPlaceholder="Search order, kind, message" pageSize={50} empty="Nothing logged yet." />
      </Card>

      {scrap && (
        <ScrapModal
          row={scrap}
          onClose={() => setScrap(null)}
          onDone={(t) => {
            setScrap(null);
            setMsg(t);
            router.refresh();
          }}
        />
      )}
      {reassign && (
        <ReassignModal
          row={reassign}
          onClose={() => setReassign(null)}
          onDone={(t) => {
            setReassign(null);
            setMsg(t);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function ReassignModal({ row, onClose, onDone }: { row: SectionListRow; onClose: () => void; onDone: (msg: string) => void }) {
  const [target, setTarget] = useState(row.canGoTo[0] ? `${row.canGoTo[0].orderId}|${row.canGoTo[0].markNo}` : '');
  const [pcs, setPcs] = useState(String(row.divertiblePcs));
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Request reassign ${row.markNo} (${row.partCode}) from ${row.poNumber} – needs Puja's approval`} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const [toOrderId, toMarkNo] = target.split('|');
          setBusy(true);
          const r = await requestReassignAction({ fromOrderId: row.orderId, markNo: row.markNo, toOrderId: Number(toOrderId), toMarkNo, pcs: Number(pcs), reason });
          setBusy(false);
          if (!r.success) return setError(r.error);
          onDone(`Reassign request #${r.data.id} sent to Puja. The material stays with ${row.poNumber} until approved.`);
        }}
      >
        <div>
          <label className={labelCls}>Receiving order (same common part code)</label>
          <select className={fieldCls} value={target} onChange={(e) => setTarget(e.target.value)}>
            {row.canGoTo.map((t) => (
              <option key={`${t.orderId}|${t.markNo}`} value={`${t.orderId}|${t.markNo}`}>
                {t.poNumber} – {t.markNo} (needs {t.openPcs})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>Pieces (divertible {row.divertiblePcs})</label>
          <input className={fieldCls} type="number" min={1} max={row.divertiblePcs} value={pcs} onChange={(e) => setPcs(e.target.value)} />
        </div>
        <div>
          <label className={labelCls}>Reason (goes to Puja and the log)</label>
          <textarea className={fieldCls} rows={3} minLength={5} required value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <p className="text-xs text-slate-500">Marked pieces can go only to an order with the same mark no. Every reassignment needs Puja&apos;s approval.</p>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !target}>
            {busy ? 'Sending…' : 'Send to Puja'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ScrapModal({ row, onClose, onDone }: { row: SectionListRow; onClose: () => void; onDone: (msg: string) => void }) {
  const [pcs, setPcs] = useState(String(row.pcs));
  const [reason, setReason] = useState(row.aged ? `Not reused for ${row.ageDays} days in "Cut – not assigned".` : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Scrap ${row.section}${row.lengthMm ? ` · ${row.lengthMm} mm` : ''} – needs Puja's approval`} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const r = await requestStockScrapAction({ source: row.stockSource, stockId: row.sourceId, pcs: Number(pcs), reason });
          setBusy(false);
          if (!r.success) return setError(r.error);
          onDone(`Scrap request #${r.data.id} sent to Puja. The pieces stay in stock until approved.`);
        }}
      >
        <div>
          <label className={labelCls}>Pieces (in stock {row.pcs}{row.ageDays !== null && row.ageDays !== undefined ? `, ${row.ageDays} days unassigned` : ''})</label>
          <input className={fieldCls} type="number" min={1} max={row.pcs} value={pcs} onChange={(e) => setPcs(e.target.value)} />
        </div>
        <div>
          <label className={labelCls}>Reason (goes to Puja and the log)</label>
          <textarea className={fieldCls} rows={3} minLength={5} required value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <p className="text-xs text-slate-500">On approval the pieces leave the stock and their weight is booked to the scrap yard. Square bar pieces are never scrap (keyway bin for G.M. Dalui).</p>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send to Puja'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
