'use client';

import { isAdminRole } from '@/lib/auth/session';
import { MoreList } from '@/components/MoreList';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { History, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { addRateAction, costingMasterAction, deleteRateAction, rmMasterStatusAction, upsertPurchaseItemAction } from '@/app/actions/costing';
import { RATE_KINDS, RATE_META, RATE_TYPES, familyOf, isInterim, type RateKind } from '@/lib/costing/calc';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { FAB_CATS, FAB_CAT_BY_CODE, fabCatLabel } from '@/lib/costing/fab';
import { INDEX_FAMILIES, LOT_SLAB_LABEL, type LotSlab } from '@/lib/costing/rmRate';
import type { PurchaseItemRow, RateListRow } from '../server/master';
import type { RmItemStatus } from '../server/rmEnquiry';
import { Badge, card, inr, td, th } from './shared';
import { LastPurchasePanel } from './LastPurchasePanel';
import { RegularItemsPanel } from './RegularItemsPanel';

const CATS = ['CHANNEL', 'ANGLE', 'FLAT', 'ROD', 'OTHER'];
const today = () => new Date().toISOString().slice(0, 10);

// Steel rate logic (Puja 06-12-2026): what the costing uses per section – tiles filter the RM table to their rows.
const RM_FILTERS: { key: string; label: string; tone: 'green' | 'slate' | 'amber' | 'red'; match: (s: RmItemStatus | undefined) => boolean }[] = [
  { key: 'FIRM', label: 'Firm', tone: 'green', match: (s) => s?.basis === 'FIRM' },
  { key: 'PROVISIONAL', label: 'Provisional – index', tone: 'slate', match: (s) => s?.basis === 'PROVISIONAL' },
  { key: 'OLD', label: 'Old rate – enquiry pending', tone: 'amber', match: (s) => s?.basis === 'OLD' },
  { key: 'ESTIMATE', label: 'Estimate – no firm rate', tone: 'amber', match: (s) => s?.basis === 'ESTIMATE' },
  { key: 'NONE', label: 'No rate', tone: 'red', match: (s) => !s || s.basis === null },
];
const TONE: Record<RmItemStatus['tone'], 'green' | 'slate' | 'amber' | 'red'> = { green: 'green', grey: 'slate', amber: 'amber', red: 'red' };
const SLABS: LotSlab[] = ['TRUCK_10MT', 'PART_5MT', 'SMALL_1MT', 'LOOSE'];

const GROUPS: { title: string; kinds: RateKind[] }[] = [
  {
    title: 'Raw material (steel Rs/kg excl. GST, landed Dhulagarh, full truck). Firm = PO / GRN / regular-supplier quote not older than RM_FIRM_MAX_DAYS; older = moved by the market index (RM_INDEX). Quantity slabs and size extras are below.',
    kinds: ['RM_RATE', 'WASTAGE_PCT', 'RM_INDEX', 'RM_FIRM_MAX_DAYS', 'RM_AUTO_MAX_MOVE_PCT', 'RM_ENQUIRY_MIN_MT', 'RM_REPLY_WAIT_DAYS'],
  },
  { title: 'Fabrication / conversion', kinds: ['FAB_RATE'] },
  { title: 'Galvanising (GI cost master): labour + zinc pick-up % x zinc rate + transport. Zinc rate = actual UIC purchase rate (UIC RM RATE sheet, via n8n); pick-up by section = surface m²/kg x coating g/m² x galvaniser efficiency (flat zinc % only when the section cannot be measured)', kinds: ['GALV_RATE', 'ZINC_RATE', 'COATING_GSM', 'GALV_EFFICIENCY', 'ZINC_PCT', 'GALV_TRANSPORT'] },
  { title: 'Galvaniser data for reference (Satya 01-12-2026): contractual zinc consumption % per galvaniser and GI transport chart per route', kinds: ['GALV_ZINC_PCT', 'GALV_TRANSPORT_ROUTE'] },
  { title: 'Freight (FOR, by destination state; no destination = ex-works). Lanes: STATE|truck MT, trip rate = higher of latest / 6-month highest trip; reference shows the source trip date', kinds: ['FREIGHT_LANE', 'FREIGHT_MT', 'FREIGHT_TRIP'] },
  { title: 'Painting (painted finish, e.g. DTR fencing)', kinds: ['PAINT_RATE'] },
  { title: 'Finance and VA (interest = credit days ÷ 30 × % of selling value)', kinds: ['VA_PCT', 'VA_PCT_NON_KG', 'MIN_VA_PCT', 'INTEREST_PCT', 'CREDIT_DAYS', 'LC_BG_PCT', 'INSPECTION', 'PACKING'] },
  { title: 'Nuts & bolts and bought-out items (separate offer lines; own margin %, else VA %)', kinds: ['NB_RATE', 'NB_SMALL_LOT_KG', 'NB_MARGIN_PCT', 'NB_QUOTE_RATE', 'BOUGHT_OUT', 'BO_MARGIN_PCT'] },
  { title: 'Finance module – actual cost (not used in offers): consumables + factory overhead Rs/kg, one version per month (effective from the 1st)', kinds: ['OVERHEAD_PER_KG'] },
  {
    title: 'Welding content (Puja 06-12-2026): cost of the welded portion per weld-m + extra zinc of welded parts (ESTIMATE defaults – confirm), safe slab when an enquiry has no basis and no past orders, re-price limit',
    kinds: ['WELD_COST', 'WELD_BASIS'],
  },
  { title: 'Rate age on the costing page (Puja 06-12-2026): up to OK_DAYS no flag, over RED_DAYS red and the offer PDF is blocked (Admin override with a reason)', kinds: ['RATE_AGE_DAYS'] },
];

interface RateForm {
  kind: RateKind;
  subject: string;
  value: string;
  unit: string;
  effectiveFrom: string;
  source: string;
  rateType: string;
  supplier: string;
  owner: string;
  updateFreqDays: string;
  validTo: string;
}
const blankMeta = { rateType: '', supplier: '', owner: '', updateFreqDays: '', validTo: '' };

export function CostingMasterPage({ role, onlyIds = null, backHref = null }: { role: string; onlyIds?: number[] | null; backHref?: string | null }) {
  const isAdmin = isAdminRole(role);
  const [items, setItems] = useState<PurchaseItemRow[]>([]);
  const [rates, setRates] = useState<RateListRow[]>([]);
  const [error, setError] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [rateForm, setRateForm] = useState<null | RateForm>(null);
  const [itemForm, setItemForm] = useState<null | { label: string; category: string; sortOrder: string; active: boolean }>(null);

  const [rmStatus, setRmStatus] = useState<Map<string, RmItemStatus>>(new Map());
  const [rmMaxDays, setRmMaxDays] = useState<number | null>(null);
  // ?rm=FIRM|PROVISIONAL|OLD|ESTIMATE|NONE or a family (flag link): the RM table shows only those rows.
  const [rmFilter, setRmFilterState] = useState<string | null>(null);
  const setRmFilter = (f: string | null) => {
    setRmFilterState(f);
    const u = new URL(window.location.href);
    if (f) u.searchParams.set('rm', f);
    else u.searchParams.delete('rm');
    window.history.replaceState(window.history.state, '', u.toString());
  };

  const load = useCallback(async () => {
    const [r, s] = await Promise.all([costingMasterAction(), rmMasterStatusAction()]);
    if (!r.success) return setError(r.error);
    setItems(r.data.purchaseItems);
    setRates(r.data.rates);
    if (s.success) {
      setRmStatus(new Map(s.data.items.map((x) => [x.sectionKey, x])));
      setRmMaxDays(s.data.maxDays);
    }
  }, []);
  useEffect(() => {
    void load();
    setRmFilterState(new URLSearchParams(window.location.search).get('rm')?.toUpperCase() || null);
  }, [load]);

  const rmRows = useMemo(() => {
    const fam = INDEX_FAMILIES.map((f) => ({ id: -1, sectionKey: f as string, label: `${f} – family base`, category: f as string, active: true, sortOrder: -1, kgPerM: null, inGtp: true, family: true }));
    const all = [...fam, ...items.map((i) => ({ ...i, family: false }))];
    if (!rmFilter) return all;
    const f = RM_FILTERS.find((x) => x.key === rmFilter);
    return all.filter((i) => (f ? f.match(rmStatus.get(i.sectionKey)) : i.category === rmFilter || i.sectionKey === rmFilter));
  }, [items, rmFilter, rmStatus]);
  const rmCount = (f: (typeof RM_FILTERS)[number]) => [...INDEX_FAMILIES, ...items.map((i) => i.sectionKey)].filter((k) => f.match(rmStatus.get(k))).length;

  // Puja 06-12-2026: opened from a costing's "Update rates" = only the rates (kind + subject) that costing uses.
  const [focusOn, setFocusOn] = useState(!!onlyIds?.length);
  const focus = useMemo(() => {
    if (!focusOn || !onlyIds?.length) return null;
    const ids = new Set(onlyIds);
    return new Set(rates.filter((r) => ids.has(r.id)).map((r) => `${r.kind}|${r.subject}`));
  }, [focusOn, onlyIds, rates]);
  const shown = useMemo(() => {
    const base = showHistory ? rates : rates.filter((r) => r.current || r.effectiveFrom > today());
    return focus ? base.filter((r) => focus.has(`${r.kind}|${r.subject}`)) : base;
  }, [rates, showHistory, focus]);
  // Today's supplier offers (QUOTE rows with a supplier, effective or entered today) for the same kind + subject /
  // section family, other than the version in force: suggested as the new rate.
  const offersFor = (r: RateListRow) => {
    const fam = r.kind === 'RM_RATE' ? (familyOf(r.subject) ?? r.subject) : null;
    return rates.filter(
      (x) =>
        x.id !== r.id &&
        x.kind === r.kind &&
        x.rateType === 'QUOTE' &&
        !!x.supplier &&
        (x.effectiveFrom === today() || x.createdAt.slice(0, 10) === today()) &&
        (x.subject === r.subject || (fam !== null && (x.subject === fam || familyOf(x.subject) === fam))),
    );
  };
  const groupsShown = useMemo(() => {
    if (!focus) return GROUPS;
    const known = new Set(GROUPS.flatMap((g) => g.kinds as string[]));
    const other = [...new Set(shown.map((r) => r.kind).filter((k) => !known.has(k)))] as RateKind[];
    const gs = GROUPS.filter((g) => shown.some((r) => (g.kinds as string[]).includes(r.kind)));
    return other.length ? [...gs, { title: 'Other rates this costing uses', kinds: other }] : gs;
  }, [focus, shown]);
  const labelOf = (kind: string, subject: string) =>
    kind === 'RM_RATE' || kind === 'WASTAGE_PCT' ? items.find((i) => i.sectionKey === subject)?.label ?? subject : kind === 'FAB_RATE' ? fabCatLabel(subject) : subject;

  const openRate = (kind: RateKind, subject = '') => setRateForm({ kind, subject, value: '', unit: RATE_META[kind].units[0], effectiveFrom: today(), source: '', ...blankMeta });

  const missing = useMemo(() => {
    const has = (k: string, s?: string) => rates.some((r) => r.kind === k && r.current && (s === undefined || r.subject === s));
    const out: string[] = [];
    for (const i of items.filter((x) => x.active)) {
      if (!has('RM_RATE', i.sectionKey)) out.push(`RM rate for ${i.label}`);
      if (!i.inGtp) out.push(`kg/m for ${i.label} (GTP Sections)`);
    }
    for (const f of FAB_CATS) if (!has('FAB_RATE', f.code)) out.push(`Fabrication rate – ${f.label}`);
    for (const k of ['GALV_RATE', 'COATING_GSM', 'ZINC_RATE', 'GALV_TRANSPORT', 'VA_PCT', 'MIN_VA_PCT', 'FREIGHT_MT', 'INTEREST_PCT', 'CREDIT_DAYS', 'LC_BG_PCT', 'INSPECTION', 'PACKING'] as const) if (!has(k)) out.push(RATE_META[k].label);
    return out;
  }, [items, rates]);

  return (
    <div className="flex flex-col gap-4">
      <div>
        {backHref && (
          <Link href={backHref} className="inline-flex items-center gap-1 text-xs text-slate-700 hover:text-slate-800">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to the costing
          </Link>
        )}
        <h1 className="text-xl font-semibold text-slate-900">Costing Master</h1>
        <p className="text-xs text-slate-700">
          Every factor used by the BOM costing is read from here – nothing is hard-coded. Each value has an effective date and is kept as a version: a new value is a new row, so an
          old quotation always shows the rates of its date. Only Admins can change it; every change goes to the Audit Log.
        </p>
      </div>
      <FormError error={error} />
      {!!onlyIds?.length && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
          {focus ? <b>Showing only the rates this costing uses ({focus.size}). Enter today&apos;s rate as a new version, then re-cost the item.</b> : <b>Showing all rates.</b>}
          <button type="button" className="font-semibold text-blue-800 hover:underline" onClick={() => setFocusOn(!focusOn)}>
            {focus ? 'Show all rates' : 'Only the rates of the costing'}
          </button>
          {backHref && (
            <Link href={backHref} className="font-semibold text-blue-800 hover:underline">
              Back to the costing
            </Link>
          )}
        </div>
      )}
      {!focus && missing.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <b>Not set yet ({missing.length}):</b> <MoreList items={missing} limit={12} sep=" · " />. Lines needing these are flagged and not costed.
        </div>
      )}

      {!focus && (
      <section className={card} id="raw-material">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">RM purchase list</h2>
            <p className="text-xs text-slate-700">
              Short, fixed list of sections actually bought. A BOM line must map to one of these (one rate); any other section is flagged, not costed. &quot;Rate used&quot; is what a costing of today
              takes: firm (PO / GRN / regular-supplier quote, not older than {rmMaxDays ?? '–'} days), else provisional (old firm rate moved by the steel index), else the old rate while the enquiry is
              pending. Quantity slab and size extra are added per costing.
            </p>
          </div>
          {isAdmin && (
            <Button size="sm" onClick={() => setItemForm({ label: '', category: 'CHANNEL', sortOrder: String(items.length + 1), active: true })}>
              <Plus /> Add item
            </Button>
          )}
        </div>
        <div className="mb-2 flex flex-wrap gap-2">
          {RM_FILTERS.map((f) => {
            const nRows = rmCount(f);
            const on = rmFilter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setRmFilter(on ? null : f.key)}
                className={`rounded-lg border px-3 py-1.5 text-left text-xs ${on ? 'border-blue-500 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
                title={`Show only the ${nRows} row(s) behind this number`}
              >
                <span className="block text-lg font-semibold text-slate-900">{nRows}</span>
                <Badge tone={f.tone}>{f.label}</Badge>
              </button>
            );
          })}
          {rmFilter && (
            <button type="button" className="text-xs font-semibold text-blue-800 hover:underline" onClick={() => setRmFilter(null)}>
              Show all ({rmFilter.toLowerCase()} filter on)
            </button>
          )}
        </div>
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>Section</th>
              <th className={th}>Category</th>
              <th className={`${th} text-right`}>kg/m (GTP)</th>
              <th className={`${th} text-right`}>Latest RM rate (Rs/kg)</th>
              <th className={`${th} text-right`}>Rate used today</th>
              <th className={th}>Firm / Provisional</th>
              <th className={`${th} text-right`}>Age (days)</th>
              <th className={th}>Enquiry status</th>
              <th className={th}>Status</th>
              {isAdmin && <th className={th} />}
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td className={`${td} py-4 text-center text-slate-700`} colSpan={10}>No purchase items yet. Add ISMC 75x40, ISMC 100x50, the angles, flats and round bar actually bought.</td>
              </tr>
            )}
            {rmRows.map((i) => {
              const r = rates.find((x) => x.kind === 'RM_RATE' && x.subject === i.sectionKey && x.current);
              const s = rmStatus.get(i.sectionKey);
              const stale = !!s && s.ageDays !== null && rmMaxDays !== null && s.ageDays > rmMaxDays;
              return (
                <tr key={`${i.family ? 'f' : 'i'}${i.sectionKey}`} className={i.family ? 'bg-slate-50' : ''}>
                  <td className={`${td} font-semibold`}>{i.label} {!i.family && <span className="font-normal text-slate-700">{i.sectionKey}</span>}</td>
                  <td className={td}>{i.family ? 'Family' : i.category}</td>
                  <td className={`${td} text-right`}>{i.family ? '' : (i.kgPerM ?? <Badge tone="amber">add in GTP Sections</Badge>)}</td>
                  <td className={`${td} text-right`}>
                    {r ? `${inr(r.value)} from ${r.effectiveFrom}${r.rateType ? ` (${r.rateType})` : ''}` : i.family ? '–' : <Badge tone="slate">uses the family rate</Badge>}
                    {isAdmin && (
                      <button type="button" className="ml-2 text-xs font-semibold text-blue-800 hover:underline" onClick={() => openRate('RM_RATE', i.family ? i.sectionKey : i.label)}>
                        new rate
                      </button>
                    )}
                  </td>
                  <td className={`${td} text-right font-semibold`}>{s?.value != null ? inr(s.value) : '–'}{s?.from === 'FAMILY' && !i.family ? <span className="block text-[11px] font-normal text-slate-600">family rate</span> : null}</td>
                  <td className={td}>{s ? <span title={s.label}><Badge tone={TONE[s.tone]}>{s.basis === null ? 'No rate' : s.label}</Badge></span> : '–'}</td>
                  <td className={`${td} text-right ${stale ? 'font-semibold text-rose-700' : ''}`}>{s?.ageDays ?? '–'}</td>
                  <td className={`${td} text-xs`}>{s?.enquiry ?? '–'}</td>
                  <td className={td}>{i.family ? '' : i.active ? <Badge tone="green">Active</Badge> : <Badge tone="slate">Inactive</Badge>}</td>
                  {isAdmin && (
                    <td className={td}>
                      {!i.family && (
                        <button type="button" className="text-xs font-semibold text-blue-800 hover:underline" onClick={() => setItemForm({ label: i.label, category: i.category, sortOrder: String(i.sortOrder), active: i.active })}>
                          edit
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <section className={card} id="qty-slabs">
          <h3 className="text-sm font-semibold">Qty slabs (steel, whole costing)</h3>
          <p className="mb-2 text-xs text-slate-700">The whole costing&apos;s black steel decides the slab; the adder goes on every steel line. A short cut-length line in a full-truck costing adds the short-line extra on that line only.</p>
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>Slab</th>
                <th className={`${th} text-right`}>From (kg)</th>
                <th className={`${th} text-right`}>Adder (Rs/kg)</th>
                <th className={th}>Effective from</th>
              </tr>
            </thead>
            <tbody>
              {[...SLABS, 'SHORT_CUT_LINE' as const].map((slab) => {
                const from = rates.find((x) => x.kind === 'RM_LOT_SLAB_KG' && x.subject === slab && x.current);
                const add = rates.find((x) => x.kind === 'RM_LOT_EXTRA' && x.subject === slab && x.current);
                const edit = (kind: RateKind, row: RateListRow | undefined) =>
                  isAdmin && (
                    <button type="button" className="ml-2 text-xs font-semibold text-blue-800 hover:underline" onClick={() => setRateForm({ kind, subject: slab, value: row ? String(row.value) : '', unit: RATE_META[kind].units[0], effectiveFrom: today(), source: '', ...blankMeta, owner: 'Purchase – Baptu' })}>
                      change
                    </button>
                  );
                return (
                  <tr key={slab}>
                    <td className={td}>{slab === 'SHORT_CUT_LINE' ? 'Short cut-length line (full truck)' : LOT_SLAB_LABEL[slab as LotSlab]}</td>
                    <td className={`${td} text-right`}>
                      {slab === 'LOOSE' ? 'below 1 MT slab' : slab === 'SHORT_CUT_LINE' ? 'line under 5 MT slab' : from ? inr(from.value, 0) : <Badge tone="red">not set</Badge>}
                      {slab !== 'LOOSE' && slab !== 'SHORT_CUT_LINE' && edit('RM_LOT_SLAB_KG', from)}
                    </td>
                    <td className={`${td} text-right font-semibold`}>
                      {add ? inr(add.value) : <Badge tone="red">not set</Badge>}
                      {edit('RM_LOT_EXTRA', add)}
                    </td>
                    <td className={td}>{[add?.effectiveFrom, from?.effectiveFrom].filter(Boolean).sort().at(-1) ?? '–'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
        <section className={card} id="size-extras">
          <div className="mb-1 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Size extras (on the family rate only)</h3>
            {isAdmin && (
              <Button size="xs" variant="outline" onClick={() => setRateForm({ kind: 'RM_SIZE_EXTRA', subject: '', value: '', unit: 'Rs/kg', effectiveFrom: today(), source: '', ...blankMeta, owner: 'Purchase – Baptu' })}>
                <Plus /> Size extra
              </Button>
            )}
          </div>
          <p className="mb-2 text-xs text-slate-700">Added when a section is costed on its family rate; a size&apos;s own rate already includes it.</p>
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>Section</th>
                <th className={`${th} text-right`}>Extra (Rs/kg)</th>
                <th className={th}>Effective from</th>
              </tr>
            </thead>
            <tbody>
              {(showHistory ? rates : rates.filter((x) => x.current)).filter((x) => x.kind === 'RM_SIZE_EXTRA').length === 0 && (
                <tr>
                  <td className={`${td} py-3 text-center text-slate-700`} colSpan={3}>Not set</td>
                </tr>
              )}
              {(showHistory ? rates : rates.filter((x) => x.current))
                .filter((x) => x.kind === 'RM_SIZE_EXTRA')
                .map((x) => (
                  <tr key={x.id} className={x.current ? '' : 'text-slate-600'}>
                    <td className={td}>{items.find((i) => i.sectionKey === x.subject)?.label ?? x.subject}</td>
                    <td className={`${td} text-right font-semibold`}>
                      {inr(x.value)}
                      {isAdmin && x.current && (
                        <button type="button" className="ml-2 text-xs font-semibold text-blue-800 hover:underline" onClick={() => setRateForm({ kind: 'RM_SIZE_EXTRA', subject: x.subject, value: String(x.value), unit: 'Rs/kg', effectiveFrom: today(), source: '', ...blankMeta, owner: 'Purchase – Baptu' })}>
                          change
                        </button>
                      )}
                    </td>
                    <td className={td}>{x.effectiveFrom}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      </div>

      {!onlyIds && <LastPurchasePanel isAdmin={isAdmin} onSaved={() => void load()} />}
      {!onlyIds && <RegularItemsPanel isAdmin={isAdmin} />}

      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Rates</h2>
        <label className="flex items-center gap-2 text-xs text-slate-700">
          <input type="checkbox" checked={showHistory} onChange={(e) => setShowHistory(e.target.checked)} />
          <History className="h-3.5 w-3.5" /> Show all versions (history)
        </label>
      </div>
      {groupsShown.map((g) => (
        <section key={g.title} className={card}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{g.title}</h3>
            {isAdmin && (
              <div className="flex flex-wrap gap-1">
                {g.kinds.map((k) => (
                  <Button key={k} size="xs" variant="outline" onClick={() => openRate(k)}>
                    <Plus /> {RATE_META[k].label}
                  </Button>
                ))}
              </div>
            )}
          </div>
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>Factor</th>
                <th className={th}>For</th>
                <th className={`${th} text-right`}>Value</th>
                <th className={th}>Unit</th>
                <th className={th}>Effective from</th>
                <th className={th}>Source / ref</th>
                <th className={th}>Entered by</th>
                {isAdmin && <th className={th} />}
              </tr>
            </thead>
            <tbody>
              {shown.filter((r) => (g.kinds as string[]).includes(r.kind)).length === 0 && (
                <tr>
                  <td className={`${td} py-3 text-center text-slate-700`} colSpan={8}>Not set</td>
                </tr>
              )}
              {shown
                .filter((r) => (g.kinds as string[]).includes(r.kind))
                .map((r) => (
                  <tr key={r.id} className={r.current ? '' : 'text-slate-700'}>
                    <td className={td}>
                      {RATE_META[r.kind as RateKind]?.label ?? r.kind}{' '}
                      {r.withdrawnAt ? (
                        <span title={r.withdrawnReason ?? ''}><Badge tone="red">withdrawn</Badge></span>
                      ) : r.current ? (
                        <Badge tone="green">in force</Badge>
                      ) : r.effectiveFrom > today() ? (
                        <Badge tone="blue">future</Badge>
                      ) : (
                        <Badge tone="slate">old</Badge>
                      )}
                    </td>
                    <td className={td}>{labelOf(r.kind, r.subject)}</td>
                    <td className={`${td} text-right font-semibold`}>{inr(r.value, r.unit === 'days' ? 0 : 2)}</td>
                    <td className={td}>{r.unit}</td>
                    <td className={td}>{r.effectiveFrom}</td>
                    <td className={td}>
                      {r.rateType ? <Badge tone={r.rateType === 'ESTIMATE' || r.rateType === 'QUOTE' ? 'amber' : 'green'}>{r.rateType}</Badge> : isInterim(r) && <Badge tone="amber">ESTIMATE</Badge>}{' '}
                      {r.overdue && <Badge tone="red">{r.kind === 'ZINC_RATE' ? 'Zinc rate too old (age limit in Planning Settings)' : 'update overdue'}{r.owner ? ` – ${r.owner}` : ''}</Badge>}{' '}
                      {r.current && r.kind.startsWith('FREIGHT') && /Freight rate stale/.test(r.source ?? '') && <Badge tone="amber">stale – confirm with logistics</Badge>} {r.supplier ? `${r.supplier} · ` : ''}
                      {r.source ?? ''}
                    </td>
                    <td className={td}>
                      {r.createdByName ?? ''}
                      {/* Puja 06-12-2026: today's supplier offers suggested for the rate in force. */}
                      {r.current &&
                        offersFor(r).map((o) => (
                          <div key={o.id} className="mt-0.5 text-[11px] text-emerald-800">
                            Today: {o.supplier} ₹{inr(o.value)} {o.unit.replace(/^Rs/, '')}
                            {isAdmin && (
                              <button
                                type="button"
                                className="ml-1 font-semibold text-blue-800 hover:underline"
                                onClick={() =>
                                  setRateForm({ kind: r.kind as RateKind, subject: r.kind === 'RM_RATE' || r.kind === 'WASTAGE_PCT' ? labelOf(r.kind, r.subject) : r.subject === 'DEFAULT' ? '' : r.subject, value: String(o.value), unit: o.unit, effectiveFrom: today(), source: `${o.supplier} offer ${o.effectiveFrom}${o.source ? ` – ${o.source}` : ''}`.slice(0, 300), rateType: 'QUOTE', supplier: o.supplier ?? '', owner: r.owner ?? '', updateFreqDays: r.updateFreqDays ? String(r.updateFreqDays) : '', validTo: '' })
                                }
                              >
                                use
                              </button>
                            )}
                          </div>
                        ))}
                    </td>
                    {isAdmin && (
                      <td className={td}>
                        <div className="flex gap-1">
                          <button type="button" className="text-xs font-semibold text-blue-800 hover:underline" onClick={() => setRateForm({ kind: r.kind as RateKind, subject: r.kind === 'RM_RATE' || r.kind === 'WASTAGE_PCT' ? (r.subject === 'DEFAULT' ? '' : labelOf(r.kind, r.subject)) : r.subject === 'DEFAULT' ? '' : r.subject, value: String(r.value), unit: r.unit, effectiveFrom: today(), source: '', rateType: r.rateType ?? '', supplier: r.supplier ?? '', owner: r.owner ?? '', updateFreqDays: r.updateFreqDays ? String(r.updateFreqDays) : '', validTo: '' })}>
                            new version
                          </button>
                          <button
                            type="button"
                            aria-label="Delete this version"
                            className="rounded p-0.5 text-slate-700 hover:text-rose-600"
                            onClick={async () => {
                              if (!window.confirm('Delete this rate version? Only possible if no saved costing used it.')) return;
                              const res = await deleteRateAction(r.id);
                              if (!res.success) return setError(res.error);
                              void load();
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      ))}
      {!isAdmin && <p className="text-xs text-slate-700">Only Admins can change the Costing Master.</p>}

      {rateForm && (
        <Modal title={`New ${RATE_META[rateForm.kind].label}`} onClose={() => setRateForm(null)}>
          <form
            className="flex flex-col gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const subject = rateForm.kind === 'RM_RATE' || rateForm.kind === 'WASTAGE_PCT' ? items.find((i) => i.label === rateForm.subject)?.label ?? rateForm.subject : rateForm.subject;
              const r = await addRateAction({ ...rateForm, subject });
              if (!r.success) return setError(r.error);
              setError('');
              setRateForm(null);
              void load();
            }}
          >
            {RATE_META[rateForm.kind].perSubject && (
              <div>
                <label className={labelCls} htmlFor="r-subj">For ({RATE_META[rateForm.kind].subject})</label>
                {rateForm.kind === 'RM_RATE' || rateForm.kind === 'WASTAGE_PCT' ? (
                  <select id="r-subj" className={fieldCls} value={rateForm.subject} onChange={(e) => setRateForm({ ...rateForm, subject: e.target.value })}>
                    <option value="">{rateForm.kind === 'WASTAGE_PCT' ? 'DEFAULT (all sections without a plan)' : 'Choose…'}</option>
                    {rateForm.kind === 'RM_RATE' &&
                      INDEX_FAMILIES.map((f) => (
                        <option key={f} value={f}>{f} – family base</option>
                      ))}
                    {items.map((i) => (
                      <option key={i.id} value={i.label}>{i.label}</option>
                    ))}
                  </select>
                ) : rateForm.kind === 'FAB_RATE' ? (
                  <select
                    id="r-subj"
                    className={fieldCls}
                    value={rateForm.subject}
                    onChange={(e) => setRateForm({ ...rateForm, subject: e.target.value, unit: FAB_CAT_BY_CODE[e.target.value]?.unit ?? rateForm.unit })}
                  >
                    <option value="">Choose…</option>
                    {FAB_CATS.map((f) => (
                      <option key={f.code} value={f.code}>{f.label} ({f.unit})</option>
                    ))}
                  </select>
                ) : (
                  <input id="r-subj" className={fieldCls} placeholder={rateForm.kind === 'FREIGHT_LANE' ? 'BIHAR|10 (state|truck MT)' : rateForm.kind === 'FREIGHT_MT' || rateForm.kind === 'FREIGHT_TRIP' ? 'Bihar (blank = DEFAULT)' : rateForm.kind === 'NB_RATE' ? 'M16X40 or SMALL_LOT (blank = DEFAULT)' : 'Danger board'} value={rateForm.subject} onChange={(e) => setRateForm({ ...rateForm, subject: e.target.value })} />
                )}
              </div>
            )}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className={labelCls} htmlFor="r-val">Value</label>
                <input id="r-val" required inputMode="decimal" className={fieldCls} value={rateForm.value} onChange={(e) => setRateForm({ ...rateForm, value: e.target.value })} />
              </div>
              <div>
                <label className={labelCls} htmlFor="r-unit">Unit</label>
                <select id="r-unit" className={fieldCls} value={rateForm.unit} onChange={(e) => setRateForm({ ...rateForm, unit: e.target.value })}>
                  {RATE_META[rateForm.kind].units.map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="r-eff">Effective from</label>
                <input id="r-eff" type="date" required className={fieldCls} value={rateForm.effectiveFrom} onChange={(e) => setRateForm({ ...rateForm, effectiveFrom: e.target.value })} />
              </div>
            </div>
            <div>
              <label className={labelCls} htmlFor="r-src">Source / reference</label>
              <input id="r-src" className={fieldCls} placeholder={rateForm.kind === 'RM_RATE' ? 'PO 1234 / GRN 567 dt 15-11-2026' : 'GI cost master Nov-2026'} value={rateForm.source} onChange={(e) => setRateForm({ ...rateForm, source: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls} htmlFor="r-type">Rate type</label>
                <select id="r-type" className={fieldCls} value={rateForm.rateType} onChange={(e) => setRateForm({ ...rateForm, rateType: e.target.value })}>
                  <option value="">Not stated</option>
                  {RATE_TYPES.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="r-sup">Supplier</label>
                <input id="r-sup" className={fieldCls} value={rateForm.supplier} onChange={(e) => setRateForm({ ...rateForm, supplier: e.target.value })} />
              </div>
              <div>
                <label className={labelCls} htmlFor="r-freq">Update every (days)</label>
                <input id="r-freq" inputMode="numeric" className={fieldCls} placeholder="7 = weekly, 30 = monthly" value={rateForm.updateFreqDays} onChange={(e) => setRateForm({ ...rateForm, updateFreqDays: e.target.value })} />
              </div>
              <div>
                <label className={labelCls} htmlFor="r-own">Owner</label>
                <input id="r-own" className={fieldCls} placeholder="Purchase – Baptu" value={rateForm.owner} onChange={(e) => setRateForm({ ...rateForm, owner: e.target.value })} />
              </div>
              <div>
                <label className={labelCls} htmlFor="r-vto">Valid to (optional)</label>
                <input id="r-vto" type="date" className={fieldCls} value={rateForm.validTo} onChange={(e) => setRateForm({ ...rateForm, validTo: e.target.value })} />
              </div>
            </div>
            <p className="text-xs text-slate-700">The previous value is kept; quotations dated before the effective date keep using it.</p>
            <FormError error={error} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setRateForm(null)}>Cancel</Button>
              <Button type="submit">Save</Button>
            </div>
          </form>
        </Modal>
      )}

      {itemForm && (
        <Modal title="RM purchase item" onClose={() => setItemForm(null)}>
          <form
            className="flex flex-col gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await upsertPurchaseItemAction(itemForm);
              if (!r.success) return setError(r.error);
              setError('');
              setItemForm(null);
              void load();
            }}
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className={labelCls} htmlFor="p-l">Section (as bought)</label>
                <input id="p-l" required className={fieldCls} placeholder="ISMC 75x40" value={itemForm.label} onChange={(e) => setItemForm({ ...itemForm, label: e.target.value })} />
              </div>
              <div>
                <label className={labelCls} htmlFor="p-c">Category</label>
                <select id="p-c" className={fieldCls} value={itemForm.category} onChange={(e) => setItemForm({ ...itemForm, category: e.target.value })}>
                  {CATS.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="p-s">Sort order</label>
                <input id="p-s" inputMode="numeric" className={fieldCls} value={itemForm.sortOrder} onChange={(e) => setItemForm({ ...itemForm, sortOrder: e.target.value })} />
              </div>
              <label className="col-span-2 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={itemForm.active} onChange={(e) => setItemForm({ ...itemForm, active: e.target.checked })} /> Active (bought now)
              </label>
            </div>
            <p className="text-xs text-slate-700">Matched to BOM lines and GTP Sections by the normalised section (spaces, “x”, “mm” ignored). Same section again = update.</p>
            <FormError error={error} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setItemForm(null)}>Cancel</Button>
              <Button type="submit">Save</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
