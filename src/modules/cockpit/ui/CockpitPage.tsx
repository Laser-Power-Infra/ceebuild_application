'use client';

import { Fragment, useMemo, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Mail, MessageCircle, RefreshCw, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BomChip } from '@/components/BomChip';
import { logFollowUpAction, saveCockpitSettingsAction, setRmPromisedDateAction } from '@/app/actions/cockpit';
import { addFollowUpAction, closeFollowUpAction } from '@/app/actions/controls';
import { FOLLOWUP_CATEGORIES, FOLLOWUP_CATEGORY_LABEL, VENDOR_SUBTYPES, type FollowUpCategory } from '@/lib/cockpit/followupCategory';
import type { ActionItem, CockpitData, CockpitKpi, CockpitSettingsView, DeliveryRisk, FollowUpItem, OrderBoardRow, ReadinessRiskRow } from '../types';

const inr = (n: number) => Math.round(n).toLocaleString('en-IN');
const fmtDate = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'UTC' }) : '–');

function kpiValue(k: CockpitKpi) {
  if (k.value === null) return '–';
  if (k.unit === 'MT') return `${k.value.toLocaleString('en-IN', { maximumFractionDigits: 1 })} MT`;
  if (k.unit === '%') return `${k.value.toFixed(1)} %`;
  if (k.unit === 'Rs') {
    const v = k.value;
    return Math.abs(v) >= 1e7 ? `₹ ${(v / 1e7).toFixed(2)} Cr` : Math.abs(v) >= 1e5 ? `₹ ${(v / 1e5).toFixed(2)} L` : `₹ ${inr(v)}`;
  }
  return inr(k.value);
}

const TONE_TEXT = { red: 'text-rose-700', amber: 'text-amber-700', green: 'text-emerald-700', grey: 'text-slate-500' } as const;
const TONE_ROW = { red: 'bg-rose-50/60', amber: 'bg-amber-50/60', green: '', grey: '' } as const;
const TONE_DOT = { red: 'bg-rose-500', amber: 'bg-amber-500', green: 'bg-emerald-500', grey: 'bg-slate-300' } as const;

/** A panel; long lists stay collapsed (first `limit` rows) with a search box. */
function Panel<T>({
  title,
  subtitle,
  rows,
  limit = 12,
  search,
  empty,
  head,
  render,
  extra,
}: {
  title: string;
  subtitle?: ReactNode;
  rows: T[];
  limit?: number;
  search: (r: T) => string;
  empty: string;
  head: ReactNode;
  render: (r: T) => ReactNode;
  extra?: ReactNode;
}) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? rows.filter((r) => search(r).toLowerCase().includes(s)) : rows;
  }, [rows, q, search]);
  const visible = all ? shown : shown.slice(0, limit);
  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            {title} <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">{rows.length}</span>
          </h2>
          {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2">
          {extra}
          {rows.length > limit && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="h-8 w-44 rounded-md border border-slate-200 px-2 text-xs" />}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-xs text-slate-400">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">{head}</thead>
            <tbody>{visible.map(render)}</tbody>
          </table>
          {shown.length > limit && (
            <button type="button" onClick={() => setAll((x) => !x)} className="w-full border-t border-slate-100 py-1.5 text-xs font-medium text-blue-700 hover:bg-slate-50">
              {all ? 'Show less' : `Show all ${shown.length}`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

const th = 'px-3 py-2 font-semibold';
const td = 'px-3 py-1.5 align-top';

function ActionsPanel({ rows }: { rows: ActionItem[] }) {
  return (
    <Panel
      title="Actions to be taken (by me)"
      subtitle="Approve, decide, send, reply or arrange – by deadline. Red = overdue, amber = due within 2 days."
      rows={rows}
      search={(r) => `${r.order} ${r.client} ${r.action} ${r.detail}`}
      empty="Nothing to act on."
      head={
        <tr>
          <th className={th}>Order</th>
          <th className={th}>Action</th>
          <th className={th}>Due</th>
          <th className={`${th} text-right`}>Days overdue</th>
          <th className={th}></th>
        </tr>
      }
      render={(a) => (
        <tr key={a.key} className={`border-t border-slate-100 ${TONE_ROW[a.tone]}`}>
          <td className={td}>
            <div className="font-medium text-slate-800">{a.order}</div>
            {a.client && <div className="text-[11px] text-slate-500">{a.client}</div>}
          </td>
          <td className={td}>
            <div className={`font-semibold ${TONE_TEXT[a.tone]}`}>
              <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${TONE_DOT[a.tone]}`} />
              {a.action}
            </div>
            <div className="text-[11px] text-slate-500">
              {a.source} · {a.detail}
            </div>
          </td>
          <td className={`${td} whitespace-nowrap`}>{fmtDate(a.due)}</td>
          <td className={`${td} text-right font-semibold tabular-nums ${TONE_TEXT[a.tone]}`}>{a.daysOverdue || ''}</td>
          <td className={td}>
            <a href={a.href} {...(/^https?:/.test(a.href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})} className="inline-block rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700">
              {a.button}
            </a>
          </td>
        </tr>
      )}
    />
  );
}

function waLink(phone: string | null, text: string) {
  const digits = (phone ?? '').replace(/\D/g, '');
  const num = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
}

function FollowUpCategories({ rows, cat, setCat }: { rows: FollowUpItem[]; cat: string; setCat: (c: string) => void }) {
  const [adding, setAdding] = useState(false);
  const count = (c: string) => rows.filter((r) => c === 'ALL' || r.category === c).length;
  const fld = 'rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px]';
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1">
        {['ALL', ...FOLLOWUP_CATEGORIES].map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCat(c)}
            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${cat === c ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
          >
            {c === 'ALL' ? 'All' : FOLLOWUP_CATEGORY_LABEL[c as FollowUpCategory]} ({count(c)})
          </button>
        ))}
        <button type="button" onClick={() => setAdding((a) => !a)} className="rounded-md border border-slate-200 px-2 py-0.5 text-[11px] font-medium hover:bg-slate-50">
          + Add follow-up
        </button>
      </div>
      {adding && (
        <form action={addFollowUpAction} className="flex flex-wrap items-center gap-1">
          <input type="hidden" name="back" value="/home" />
          <select name="category" aria-label="Category" className={fld} defaultValue={cat === 'ALL' ? 'VENDOR' : cat}>
            {FOLLOWUP_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {FOLLOWUP_CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
          <select name="subType" aria-label="Sub-type" className={fld} defaultValue="">
            <option value="">–</option>
            {VENDOR_SUBTYPES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <input name="who" required placeholder="Who" className={fld} />
          <input name="what" required placeholder="What is awaited" className={fld} />
          <input name="phone" placeholder="Mobile" className={fld} />
          <input name="email" placeholder="E-mail" className={fld} />
          <input name="sentOn" type="date" aria-label="Asked on" className={fld} />
          <button className="rounded-md bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white">Add</button>
        </form>
      )}
    </div>
  );
}

function FollowUpsPanel({ rows: allRows }: { rows: FollowUpItem[] }) {
  const router = useRouter();
  const [done, setDone] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const [cat, setCat] = useState('ALL');
  const rows = useMemo(() => (cat === 'ALL' ? allRows : allRows.filter((r) => r.category === cat)), [allRows, cat]);
  const follow = (f: FollowUpItem, channel: 'MAIL' | 'WHATSAPP') => {
    // Open the draft first (pop-up blockers need it inside the click), then log the date.
    const url =
      channel === 'WHATSAPP'
        ? waLink(f.phone, `${f.subject}\n\n${f.message}`)
        : f.threadUrl ?? `mailto:${encodeURIComponent(f.email ?? '')}?subject=${encodeURIComponent(f.subject)}&body=${encodeURIComponent(f.message)}`;
    window.open(url, '_blank', 'noopener');
    void logFollowUpAction({ itemKey: f.key, orderId: f.orderId, who: f.who, what: f.what, channel }).then((r) => {
      if (!r.success) return setErr(r.error);
      setDone((d) => ({ ...d, [f.key]: r.data.at.slice(0, 10) }));
      router.refresh();
    });
  };
  return (
    <Panel
      title="Follow-ups required (others owe us)"
      subtitle="Client approvals, MCs, supplier confirmations, factory (Tanmay), vendors. Flagged = no response within 2 working days of the last follow-up."
      rows={rows}
      search={(r) => `${r.order} ${r.who} ${r.whoType} ${r.what}`}
      empty="Nothing awaited from others."
      extra={
        <>
          <FollowUpCategories rows={allRows} cat={cat} setCat={setCat} />
          {err ? <span className="text-xs text-rose-700">{err}</span> : null}
        </>
      }
      head={
        <tr>
          <th className={th}>Who</th>
          <th className={th}>What</th>
          <th className={th}>Sent on</th>
          <th className={`${th} text-right`}>Days pending</th>
          <th className={th}>Last follow-up</th>
          <th className={th}>Follow up</th>
        </tr>
      }
      render={(f) => (
        <tr key={f.key} className={`border-t border-slate-100 ${f.flagged ? 'bg-rose-50/60' : ''}`}>
          <td className={td}>
            <div className="font-medium text-slate-800">{f.who}</div>
            <div className="text-[11px] text-slate-500">
              {FOLLOWUP_CATEGORY_LABEL[f.category as FollowUpCategory] ?? f.category} · {f.whoType}
            </div>
            {f.key.startsWith('fu:') && (
              <form action={closeFollowUpAction}>
                <input type="hidden" name="back" value="/home" />
                <input type="hidden" name="id" value={f.key.split(':')[1]} />
                <button className="text-[11px] text-emerald-700 hover:underline">Mark received</button>
              </form>
            )}
          </td>
          <td className={td}>
            <a href={f.href} className="font-medium text-blue-700 hover:underline">
              {f.order}
            </a>
            <div className="text-slate-700">{f.what}</div>
            {f.flagged && <div className="text-[11px] font-semibold text-rose-700">No response – follow up again</div>}
          </td>
          <td className={`${td} whitespace-nowrap`}>{fmtDate(f.sentOn)}</td>
          <td className={`${td} text-right tabular-nums`}>{f.daysPending ?? '–'}</td>
          <td className={`${td} whitespace-nowrap`}>
            {fmtDate(done[f.key] ?? f.lastFollowUp)}
            {f.followUps > 0 && <span className="ml-1 text-[11px] text-slate-400">({f.followUps}×)</span>}
          </td>
          <td className={`${td} whitespace-nowrap`}>
            <button type="button" onClick={() => follow(f, 'MAIL')} title={f.email ?? 'No e-mail on record – the draft opens without an address'} className="mr-1 inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium hover:bg-slate-50">
              <Mail className="h-3 w-3" /> Mail
            </button>
            <button type="button" onClick={() => follow(f, 'WHATSAPP')} title={f.phone ?? 'No phone on record – pick the contact in WhatsApp'} className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium hover:bg-slate-50">
              <MessageCircle className="h-3 w-3" /> WhatsApp
            </button>
          </td>
        </tr>
      )}
    />
  );
}

function PromisedDate({ r }: { r: DeliveryRisk }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState('');
  if (!r.indentId) return <span className="text-[11px] text-slate-400">no issued indent</span>;
  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="date"
        defaultValue={r.rmPromisedDate ?? ''}
        disabled={pending}
        title="Supplier's promised date for this order's RM"
        className="h-7 rounded border border-slate-200 px-1 text-[11px]"
        onChange={(e) =>
          start(async () => {
            const res = await setRmPromisedDateAction(r.indentId, e.target.value);
            if (!res.success) setErr(res.error);
            else router.refresh();
          })
        }
      />
      {err && <span className="text-[11px] text-rose-700">{err}</span>}
    </span>
  );
}

function DeliveriesPanel({ rows, noDueDate }: { rows: DeliveryRisk[]; noDueDate: number }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Panel
      title="Deliveries at risk of missing the deadline"
      subtitle={`Forecast = today + RM (supplier promised date) + fabrication of the balance kg at the actual daily output + galvanizing turnaround + inspection (3 working days' notice + visit) + dispatch.${noDueDate ? ` ${noDueDate} open order(s) have no delivery due date and are not forecast.` : ''}`}
      rows={rows}
      search={(r) => `${r.order} ${r.client} ${r.lot} ${r.stage}`}
      empty="No open order with a delivery due date."
      head={
        <tr>
          <th className={th}>Order</th>
          <th className={th}>Lot</th>
          <th className={th}>Due</th>
          <th className={th}>Forecast</th>
          <th className={`${th} text-right`}>Slip (days)</th>
          <th className={th}>Delaying stage</th>
          <th className={th}>RM promised</th>
        </tr>
      }
      render={(r) => (
        <Fragment key={r.key}>
          <tr className={`cursor-pointer border-t border-slate-100 ${TONE_ROW[r.status]}`} onClick={() => setOpen((o) => (o === r.key ? null : r.key))}>
            <td className={td}>
              <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${TONE_DOT[r.status]}`} />
              <a href={`/orders/${r.orderId}`} className="font-medium text-blue-700 hover:underline" onClick={(e) => e.stopPropagation()}>
                {r.order}
              </a>
              {r.client && <div className="text-[11px] text-slate-500">{r.client}</div>}
              <div className="mt-0.5"><BomChip orderId={r.orderId} /></div>
            </td>
            <td className={td}>{r.lot}</td>
            <td className={`${td} whitespace-nowrap`}>{fmtDate(r.due)}</td>
            <td className={`${td} whitespace-nowrap font-semibold ${TONE_TEXT[r.status]}`}>{fmtDate(r.forecast)}</td>
            <td className={`${td} text-right font-semibold tabular-nums ${TONE_TEXT[r.status]}`}>{r.slipDays === null ? '–' : r.slipDays > 0 ? `+${r.slipDays}` : r.slipDays}</td>
            <td className={td}>{r.stage ?? '–'}</td>
            <td className={td} onClick={(e) => e.stopPropagation()}>
              <PromisedDate r={r} />
            </td>
          </tr>
          {open === r.key && (
            <tr className="bg-slate-50">
              <td colSpan={7} className="px-6 py-2 text-[11px] text-slate-600">
                {r.steps.length ? r.steps.map((s) => `${s.stage}: +${s.days} d → ${fmtDate(s.end)} (${s.note})`).join('  ·  ') : 'Nothing left to do.'}
              </td>
            </tr>
          )}
        </Fragment>
      )}
    />
  );
}

/** Delivery risk card (03-12-2026 r4): projected readiness after the committed / latest completion date. */
function ReadinessRiskPanel({ rows }: { rows: ReadinessRiskRow[] }) {
  return (
    <Panel
      title="Delivery risk – projected readiness after the committed date"
      subtitle="Committed = latest revised date told to the client, else the delivery due date. Projected = inspection readiness (RM date + factory lead, else end of production / galvanising in the forecast), else the completion forecast. Worst lot per order, most days late first."
      rows={rows}
      search={(r) => `${r.order} ${r.client ?? ''} ${r.lot}`}
      empty="No order is projected to be ready after its committed date."
      head={
        <tr>
          <th className={th}>Order</th>
          <th className={th}>Lot</th>
          <th className={th}>Committed</th>
          <th className={th}>Projected ready</th>
          <th className={`${th} text-right`}>Days late</th>
          <th className={th}>Basis</th>
        </tr>
      }
      render={(r) => (
        <tr key={r.orderId} className={`border-t border-slate-100 ${TONE_ROW.red}`}>
          <td className={td}>
            <a href={`/orders/${r.orderId}`} className="font-medium text-blue-700 hover:underline">
              {r.order}
            </a>
            {r.client && <div className="text-[11px] text-slate-500">{r.client}</div>}
            <div className="mt-0.5"><BomChip orderId={r.orderId} /></div>
          </td>
          <td className={td}>
            {r.lot}
            {r.lateLots > 1 && <div className="text-[11px] text-slate-500">{r.lateLots} lots late</div>}
          </td>
          <td className={`${td} whitespace-nowrap`}>
            {fmtDate(r.committed)} <span className="text-[11px] text-slate-500">{r.committedBasis === 'TOLD' ? '(told to client)' : '(due)'}</span>
          </td>
          <td className={`${td} whitespace-nowrap font-semibold ${TONE_TEXT.red}`}>{fmtDate(r.projected)}</td>
          <td className={`${td} text-right font-semibold tabular-nums ${TONE_TEXT.red}`}>+{r.daysLate}</td>
          <td className={`${td} text-[11px] text-slate-600`}>{r.note}</td>
        </tr>
      )}
    />
  );
}

function BoardPanel({ rows, money }: { rows: OrderBoardRow[]; money: boolean }) {
  const va = (n: number | null) => (n === null ? '–' : `${n.toFixed(1)} %`);
  return (
    <Panel
      title="Order board"
      subtitle="One row per open order."
      rows={rows}
      limit={10}
      search={(r) => `${r.po} ${r.client} ${r.stage} ${r.nextAction}`}
      empty="No open orders."
      head={
        <tr>
          <th className={th}>Client / PO</th>
          <th className={th}>Stage</th>
          <th className={th}>Next action</th>
          <th className={`${th} text-right`}>Balance MT</th>
          <th className={th}>Due</th>
          <th className={`${th} text-right`}>Days late</th>
          {money && <th className={`${th} text-right`}>VA % quoted / actual</th>}
        </tr>
      }
      render={(r) => (
        <tr key={r.orderId} className="border-t border-slate-100">
          <td className={td}>
            <a href={`/orders/${r.orderId}`} className="font-medium text-blue-700 hover:underline">
              {r.po}
            </a>
            <div className="text-[11px] text-slate-500">{r.client}</div>
            <div className="mt-0.5"><BomChip orderId={r.orderId} /></div>
          </td>
          <td className={td}>{r.stage}</td>
          <td className={td}>{r.nextAction}</td>
          <td className={`${td} text-right tabular-nums`}>{r.balanceMt === null ? '–' : r.balanceMt.toFixed(2)}</td>
          <td className={`${td} whitespace-nowrap`}>{fmtDate(r.due)}</td>
          <td className={`${td} text-right font-semibold tabular-nums text-rose-700`}>{r.daysLate || ''}</td>
          {money && (
            <td className={`${td} whitespace-nowrap text-right tabular-nums`}>
              {va(r.vaQuoted)} /{' '}
              <span className={r.vaActual === null ? '' : r.vaActual < 8 ? 'font-semibold text-rose-700' : r.vaQuoted !== null && r.vaActual < r.vaQuoted ? 'font-semibold text-amber-700' : 'text-emerald-700'}>{va(r.vaActual)}</span>
              {r.vaSource === 'estimate' && <span className="ml-1 text-[10px] text-slate-400" title="PO-progress estimate (Tally cost not loaded)">est.</span>}
            </td>
          )}
        </tr>
      )}
    />
  );
}

function FactoryPanel({ data }: { data: CockpitData['factory'] }) {
  return (
    <Panel
      title={`Factory today (${fmtDate(data.date)})`}
      subtitle={
        <>
          {data.bottleneck ? (
            <>
              Bottleneck: <b className="text-rose-700">{data.bottleneck}</b>.{' '}
            </>
          ) : null}
          Average output: {data.avgDailyKg ? `${inr(data.avgDailyKg)} kg/day` : '–'} ({data.avgSource}).
        </>
      }
      rows={data.machines}
      search={(m) => `${m.machineCode} ${m.operation}`}
      empty="No released daily plan or production entry today."
      head={
        <tr>
          <th className={th}>Machine</th>
          <th className={th}>Operation</th>
          <th className={`${th} text-right`}>Planned pcs</th>
          <th className={`${th} text-right`}>Made pcs</th>
          <th className={`${th} text-right`}>%</th>
          <th className={`${th} text-right`}>Planned / made kg</th>
        </tr>
      }
      render={(m) => (
        <tr key={`${m.machineCode}|${m.operation}`} className="border-t border-slate-100">
          <td className={`${td} font-medium`}>{m.machineCode}</td>
          <td className={td}>{m.operation}</td>
          <td className={`${td} text-right tabular-nums`}>{m.plannedPcs}</td>
          <td className={`${td} text-right tabular-nums`}>{m.madePcs}</td>
          <td className={`${td} text-right tabular-nums ${m.pct !== null && m.pct < 80 ? 'font-semibold text-rose-700' : ''}`}>{m.pct ?? '–'}</td>
          <td className={`${td} text-right tabular-nums`}>
            {m.plannedKg === null ? '–' : inr(m.plannedKg)} / {m.madeKg === null ? '–' : inr(m.madeKg)}
          </td>
        </tr>
      )}
    />
  );
}

const SETTING_LABELS: [keyof CockpitSettingsView, string][] = [
  ['rmDefaultDays', 'RM lead days when no promised date'],
  ['defaultDailyKg', 'Default daily output (kg/day)'],
  ['outputWindowDays', 'Average output over last (days)'],
  ['priorityLowSlackDays', 'Daily plan: Low priority when forecast is more than (days) before due'],
  ['dataStaleDays', 'Home tiles: data older than (days) shows "as of" in amber'],
  ['galvDefaultDays', 'Galvanizing turnaround default (days)'],
  ['inspectionNoticeWd', 'Inspection notice (working days)'],
  ['inspectionVisitDays', 'Inspection visit (working days)'],
  ['dispatchDays', 'Dispatch (working days)'],
  ['amberDays', 'Delivery amber within (days)'],
  ['actionAmberDays', 'Action amber when due within (days)'],
  ['followupFlagWd', 'Flag follow-up after (working days)'],
];

function SettingsForm({ s }: { s: CockpitSettingsView }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(SETTING_LABELS.map(([k]) => [k, String(s[k])])));
  const [msg, setMsg] = useState('');
  const [pending, start] = useTransition();
  if (!open)
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Settings2 /> Forecast settings
      </Button>
    );
  return (
    <div className="w-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {SETTING_LABELS.map(([k, label]) => (
          <label key={k} className="text-[11px] text-slate-600">
            {label}
            <input value={vals[k]} onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value }))} className="mt-0.5 h-8 w-full rounded border border-slate-200 px-2 text-xs" inputMode="decimal" />
          </label>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Button
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await saveCockpitSettingsAction(vals);
              setMsg(r.success ? 'Saved' : r.error);
              if (r.success) router.refresh();
            })
          }
        >
          Save
        </Button>
        <Button variant="outline" onClick={() => setOpen(false)}>
          Close
        </Button>
        {msg && <span className="text-xs text-slate-600">{msg}</span>}
      </div>
    </div>
  );
}

/** Home cockpit (Puja 01-12-2026, msgs 10-12): everything on one screen, top to bottom. */
export function CockpitPage({ data, admin }: { data: CockpitData; admin: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const redActions = data.actions.filter((a) => a.tone === 'red').length;
  const redDeliveries = data.deliveries.filter((d) => d.status === 'red').length;
  const flagged = data.followUps.filter((f) => f.flagged).length;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Home</h1>
          <p className="mt-0.5 text-[13px] text-slate-500">
            {fmtDate(data.today)} · {data.actions.length} action(s){redActions ? <b className="text-rose-700"> · {redActions} overdue</b> : null}
            {redDeliveries ? <b className="text-rose-700"> · {redDeliveries} delivery(ies) at risk</b> : null}
            {flagged ? <b className="text-rose-700"> · {flagged} follow-up(s) without response</b> : null}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href="/home/pending-orders" className="inline-flex h-9 items-center rounded-md border border-slate-200 bg-white px-3 text-sm font-medium hover:bg-slate-50">
            Pending orders as on date
          </a>
          {admin && <SettingsForm s={data.settings} />}
          <Button variant="outline" disabled={pending} onClick={() => start(() => router.refresh())}>
            <RefreshCw /> Refresh
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-10">
        <a
          href="#delivery-risk"
          title="Orders whose projected readiness is after the committed / latest completion date"
          className={`rounded-xl border px-3 py-2 shadow-sm ${data.readinessRisk.length ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white'}`}
        >
          <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Delivery risk</div>
          <div className={`mt-0.5 text-lg font-semibold tabular-nums ${data.readinessRisk.length ? 'text-rose-700' : 'text-emerald-700'}`}>{data.readinessRisk.length}</div>
          <div className="text-[11px] text-slate-500">order(s) late vs committed</div>
        </a>
        {data.kpis.map((k) => (
          <div key={k.key} title={k.hint} className="rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm">
            <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{k.label}</div>
            <div className={`mt-0.5 text-lg font-semibold tabular-nums ${k.value === null ? 'text-slate-300' : k.tone ? TONE_TEXT[k.tone] : 'text-slate-900'}`}>{kpiValue(k)}</div>
            {k.sub && <div className="text-[11px] text-slate-500">{k.sub}</div>}
          </div>
        ))}
      </div>

      {data.warnings.length > 0 && <p className="rounded-md bg-amber-50 px-3 py-1.5 text-xs text-amber-800">Some sources did not load: {data.warnings.join('; ')}.</p>}
      {data.receivableSplit && <ReceivableSplitPanel split={data.receivableSplit} />}

      <ActionsPanel rows={data.actions} />
      <FollowUpsPanel rows={data.followUps} />
      <div id="delivery-risk">
        <ReadinessRiskPanel rows={data.readinessRisk} />
      </div>
      <DeliveriesPanel rows={data.deliveries} noDueDate={data.noDueDate} />
      <div className="grid gap-4 xl:grid-cols-2">
        <BoardPanel rows={data.board} money={data.money} />
        <FactoryPanel data={data.factory} />
      </div>
      <p className="text-[11px] text-slate-400">
        Receivables / payables ageing and the profit roll-ups come from the Financial module (Tally T09/T10/T11). Full order list with flags:{' '}
        <a href="/overview" className="text-blue-700 hover:underline">
          Control Tower
        </a>
        .
      </p>
    </div>
  );
}

/** Receivable party-wise (Puja 05-12-2026): every ledger on its own line, group companies apart from customers. */
function ReceivableSplitPanel({ split }: { split: import('@/lib/finance/receivableSplit').ReceivableSplit }) {
  const rsF = (n: number) => `Rs ${Math.round(n).toLocaleString('en-IN')}`;
  const side = (title: string, rows: typeof split.group, tot: { amount: number; overdue: number }) => (
    <div className="min-w-0">
      <div className="mb-1 flex items-baseline justify-between text-xs">
        <b className="text-slate-700">{title}</b>
        <span className="text-slate-500">
          {rsF(tot.amount)} · <span className={tot.overdue ? 'font-semibold text-rose-700' : ''}>overdue {rsF(tot.overdue)}</span>
        </span>
      </div>
      <div className="max-h-64 overflow-auto rounded border border-slate-100">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-slate-50 text-left text-slate-500">
            <tr>
              <th className="p-1">Party (Tally ledger)</th>
              <th className="p-1 text-right">Receivable</th>
              <th className="p-1 text-right">Overdue</th>
              <th className="p-1 text-right">Bills</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.party} className="border-t border-slate-100">
                <td className="p-1">{r.party}</td>
                <td className="p-1 text-right tabular-nums">{rsF(r.amount)}</td>
                <td className={`p-1 text-right tabular-nums ${r.overdue ? 'font-semibold text-rose-700' : 'text-slate-400'}`}>{r.overdue ? rsF(r.overdue) : '–'}</td>
                <td className="p-1 text-right tabular-nums">{r.bills}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={4} className="p-2 text-slate-400">None</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <h2 className="mb-2 text-sm font-semibold text-slate-800">Receivable – party-wise (Tally T10)</h2>
      <div className="grid gap-3 lg:grid-cols-2">
        {side('Group companies (inter-company) – each ledger', split.group, split.groupTotal)}
        {side('Customers', split.customers, split.customerTotal)}
      </div>
    </section>
  );
}
