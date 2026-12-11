'use client';

import { useCallback, useEffect, useState } from 'react';
import { errOf, okOr, useLoadEffect } from '@/lib/ui/initial';
import { Button } from '@/components/ui/button';
import { listStoreStockAction, saveStoreStockAction, setStoreStockActiveAction } from '@/app/actions/storeStock';
import type { StoreStockList } from '@/modules/rm/server/storeStock';
import { Badge, card, cellInput, td, th } from '@/modules/costing/ui/shared';
import { KeywayBinPanel } from '@/modules/outsideJob/ui/KeywayBinPanel';
import { EntryDeleteBanner, EntryDeleteCell, useEntryDeleteStates } from '@/modules/stores/ui/EntryDelete';

const EMPTY = { section: '', lengthMm: '', qty: '', kind: 'OFFCUT', forPieceLengthMm: '', location: '', note: '', notToCut: '' };

/**
 * Rev 2 §10: store stock used before new bars are ordered. A new indent plan takes the active rows of
 * its sections (OFFCUT USED sheet of the Excel indent); the rows are deducted when the indent is issued.
 */
export function StoreStockPage({ canEdit, admin = false, initial }: { canEdit: boolean; admin?: boolean; initial?: Awaited<ReturnType<typeof listStoreStockAction>> }) {
  const [data, setData] = useState<StoreStockList | null>(okOr(initial, null));
  const rows = data?.rows ?? null;
  const [form, setForm] = useState<typeof EMPTY & { id?: number }>(EMPTY);
  const [err, setErr] = useState(errOf(initial));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [binKey, setBinKey] = useState(0);
  const load = useCallback(() => {
    void listStoreStockAction().then((r) => (r.success ? setData(r.data) : setErr(r.error)));
  }, []);
  useLoadEffect(load, initial);
  // A form elsewhere on the page (e.g. "found" stock) redirects back here: take the fresh server data.
  useEffect(() => {
    if (initial?.success) setData(initial.data);
  }, [initial]);
  // Entry delete with Admin approval (Puja 07-12-2026): per-row state + Request delete / Delete (Admin).
  const del = useEntryDeleteStates('STORE_STOCK', rows?.map((r) => r.id) ?? []);

  const save = async () => {
    setBusy(true);
    const r = await saveStoreStockAction(form);
    setBusy(false);
    if (!r.success) return setErr(r.error);
    setErr('');
    setNote(r.data.note ?? '');
    if (r.data.keywayBinMoveId) setBinKey((k) => k + 1);
    setForm(EMPTY);
    load();
  };
  const toggle = async (id: number, active: boolean) => {
    const r = await setStoreStockActiveAction(id, active);
    if (!r.success) return setErr(r.error);
    load();
  };
  const f = (k: keyof typeof EMPTY, ph: string, w = '') => (
    <input className={`${cellInput} ${w}`} placeholder={ph} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Store stock (offcuts &amp; spare bars)</h1>
        <p className="text-xs text-slate-700">
          Used before any new bar is ordered: a row with a piece length goes to that length first; other rows are nested first with the 6 m pieces of the section.
          A draft indent only shows the use; the stock is deducted when the indent is issued.
        </p>
      </div>
      {err && <p className="text-xs text-rose-800">{err}</p>}
      {note && <p className="rounded bg-violet-50 p-2 text-xs font-semibold text-violet-900">{note}</p>}
      {canEdit && (
        <section className={card}>
          <h2 className="mb-2 text-sm font-semibold">{form.id ? `Edit row #${form.id}` : 'Add stock'}</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            {f('section', 'Section, e.g. FLAT 50X8', 'lg:col-span-2')}
            {f('lengthMm', 'Length mm')}
            {f('qty', 'Nos')}
            <select className={cellInput} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              <option value="OFFCUT">Offcut</option>
              <option value="FULL">Full bar</option>
            </select>
            {f('forPieceLengthMm', 'For piece mm (opt.)')}
            {f('location', 'Location')}
            {f('note', 'Note')}
            {f('notToCut', 'Not to be cut – reason (opt.)', 'lg:col-span-2')}
          </div>
          <div className="mt-2 flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => void save()}>{form.id ? 'Save' : 'Add'}</Button>
            {form.id && <Button size="sm" variant="outline" onClick={() => setForm(EMPTY)}>Cancel</Button>}
          </div>
        </section>
      )}
      <EntryDeleteBanner states={del.states} />
      {data && <TonnagePanel data={data} />}
      <KeywayBinPanel key={binKey} canEdit={canEdit} />
      <section className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[1100px] border-collapse">
          <thead>
            <tr>
              <th className={th}>Section</th>
              <th className={`${th} text-right`}>Length (mm)</th>
              <th className={`${th} text-right`}>Nos</th>
              <th className={`${th} text-right`}>kg/m</th>
              <th className={`${th} text-right`}>Weight (kg)</th>
              <th className={`${th} text-right`}>Reserved (nos / kg)</th>
              <th className={th}>Kind</th>
              <th className={`${th} text-right`}>For piece (mm)</th>
              <th className={th}>Location</th>
              <th className={th}>Note</th>
              <th className={th}>Status</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows?.length === 0 && (
              <tr>
                <td colSpan={12} className={`${td} py-6 text-center text-slate-700`}>No store stock entered yet.</td>
              </tr>
            )}
            {rows?.map((r) => (
              <tr key={r.id} className={r.active ? '' : 'text-slate-500'}>
                <td className={`${td} font-semibold`}>{r.section}</td>
                <td className={`${td} text-right`}>{r.lengthMm}</td>
                <td className={`${td} text-right`}>{r.qty}</td>
                <td className={`${td} text-right`}>{r.kgPerM ?? <span className="text-rose-700">no kg/m</span>}</td>
                <td className={`${td} text-right`}>{fmt(r.kg, 1)}</td>
                <td className={`${td} text-right`}>{r.reservedNos ? `${r.reservedNos} / ${fmt(r.reservedKg, 1)}` : '–'}</td>
                <td className={td}>{r.kind === 'FULL' ? 'Full bar' : 'Offcut'}</td>
                <td className={`${td} text-right`}>{r.forPieceLengthMm ?? '–'}</td>
                <td className={td}>{r.location ?? '–'}</td>
                <td className={td}>{r.note ?? '–'}</td>
                <td className={td}>
                  {r.active ? <Badge tone="green">In store</Badge> : <Badge tone="slate">Used / off</Badge>}
                  {r.nablFlag && <div className="mt-1"><span className="whitespace-nowrap rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">NABL TEST TO BE ARRANGED</span><div className="text-[11px] text-amber-900">No traceable mill TC – <a className="font-semibold text-blue-700 underline" href={`/quality/tc?view=store#lot-${r.id}`}>upload the NABL report on this lot →</a></div></div>}
                  {r.notToCut && <div className="mt-1"><Badge tone="red">Not to be cut</Badge><div className="text-[11px] text-rose-800">{r.notToCut}</div></div>}
                  {r.reservedIndentNo && <div className="text-[11px] text-slate-700">last used: {r.reservedLabel ?? r.reservedIndentNo}</div>}
                </td>
                <td className={td}>
                  {canEdit && (del.states?.rows[r.id]?.state ?? 'ACTIVE') === 'ACTIVE' && (
                    <div className="flex gap-1">
                      <button
                        className="text-xs text-blue-800 hover:underline"
                        onClick={() =>
                          setForm({ id: r.id, section: r.section, lengthMm: String(r.lengthMm), qty: String(r.qty), kind: r.kind, forPieceLengthMm: r.forPieceLengthMm ? String(r.forPieceLengthMm) : '', location: r.location ?? '', note: r.note ?? '', notToCut: r.notToCut ?? '' })
                        }
                      >
                        Edit
                      </button>
                      {/* Only Admin takes stock off; the factory marks scrap / not available and HO approves (storeStock.ts). */}
                      {r.active && !admin ? (
                        <a href="/receive?home=stock&stage=out" className="text-xs text-blue-800 hover:underline" title="Only Admin takes stock off – mark it scrap / not available, Head Office approves">
                          Mark scrap / not available →
                        </a>
                      ) : (
                        <button className="text-xs text-blue-800 hover:underline" onClick={() => void toggle(r.id, !r.active)}>
                          {r.active ? 'Take off' : 'Put back'}
                        </button>
                      )}
                    </div>
                  )}
                  <EntryDeleteCell kind="STORE_STOCK" id={r.id} st={del.states?.rows[r.id]} ready={del.states?.ready ?? true} label={`${r.section} ${r.lengthMm} mm × ${r.qty}`} refresh={() => (load(), del.reload())} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

const fmt = (n: number, d: number) => n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Tonnage: per section and overall, in store and reserved to production jobs (active rows). */
function TonnagePanel({ data }: { data: StoreStockList }) {
  const label = new Map(data.rows.map((r) => [r.sectionKey, r.section]));
  const t = data.tonnage;
  return (
    <section className={`${card} overflow-x-auto`}>
      <div className="mb-2 flex flex-wrap items-baseline gap-4">
        <h2 className="text-sm font-semibold">Stock weight</h2>
        <span className="text-sm">
          In store <strong>{fmt(t.inStoreKg / 1000, 3)} MT</strong>
        </span>
        <span className="text-sm">
          Reserved <strong>{fmt(t.reservedKg / 1000, 3)} MT</strong>
        </span>
        <span className="text-sm">
          Free <strong>{fmt((t.inStoreKg - t.reservedKg) / 1000, 3)} MT</strong>
        </span>
        <span className="text-[11px] text-slate-700">kg = length × nos × kg/m (GTP Sections), worked out on every load, so it follows use, remnant returns and additions.</span>
      </div>
      <table className="w-full min-w-[640px] border-collapse">
        <thead>
          <tr>
            <th className={th}>Section</th>
            <th className={`${th} text-right`}>Nos in store</th>
            <th className={`${th} text-right`}>In store (MT)</th>
            <th className={`${th} text-right`}>Reserved nos</th>
            <th className={`${th} text-right`}>Reserved (MT)</th>
            <th className={`${th} text-right`}>Free (MT)</th>
          </tr>
        </thead>
        <tbody>
          {t.sections.map((s) => (
            <tr key={s.sectionKey}>
              <td className={`${td} font-semibold`}>
                {label.get(s.sectionKey) ?? s.sectionKey}
                {s.noKgm && <span className="ml-1 text-[11px] text-rose-700">(no kg/m in GTP Sections)</span>}
              </td>
              <td className={`${td} text-right`}>{s.nos}</td>
              <td className={`${td} text-right`}>{fmt(s.inStoreKg / 1000, 3)}</td>
              <td className={`${td} text-right`}>{s.reservedNos || '–'}</td>
              <td className={`${td} text-right`}>{fmt(s.reservedKg / 1000, 3)}</td>
              <td className={`${td} text-right`}>{fmt((s.inStoreKg - s.reservedKg) / 1000, 3)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
