'use client';
import { useEffect, useState } from 'react';
import { angleApproxKgm, is808Kgm, itemStandardKgm, typedSectionKey } from '@/lib/bom/itemStdWeight';

/**
 * Manual RM inward rows (user 15-12-2026): a "+" adds a row (any number of sections on one invoice); each row's kg =
 * section kg/m × length × bars, filled by itself as soon as section, length and bars are typed – "flat 75x6", "FL 75X6",
 * "ISA 40x40x5", "RD 16" … are read by the BOM section rule (sectionKey) and looked up in the section master; a flat
 * not in the master = width × thickness × 0.00785. A kg typed by hand is kept (empty the box to go back to auto).
 * Field names sec_n / len_n / pcs_n / kg_n as before (savePurchaseEntryForm reads every pcs_n).
 */
type RowState = { sec: string; len: string; pcs: string; kg: string; typed: boolean };
const blank = (): RowState => ({ sec: '', len: '', pcs: '', kg: '', typed: false });

export interface ManualInwardRowsText {
  section: string;
  length: string;
  bars: string;
  kg: string;
  same: string;
  add: string;
  remove: string;
  hint: string;
  noKgm: string;
}

/**
 * kg/m of a typed section (user 15-12-2026: every section gets a weight): master by key (or label), else the standard
 * (flat W × T × 0.00785, round d² × 0.00617, square a² × 0.00785, pipe IS 1239 by the class written, angle / ISMC
 * from the IS 808 table), else an angle not in the table approx (A + B − T) × T × 0.00785 (approx = true). The
 * master's own wording ("Flat / plate 145x6", "MS Flat 145 x 6 mm") is read too. kgm null = unknown.
 */
export function kgmInfo(text: string, kgPerM: Record<string, number>): { kgm: number | null; approx: boolean } {
  const t = text.trim();
  if (!t) return { kgm: null, approx: false };
  const direct = kgPerM[t] ?? kgPerM[t.toUpperCase().replace(/\s+/g, '')];
  if (direct) return { kgm: direct, approx: false };
  // "Flat / plate 145x6" (master label style) = flat 145x6; "75x6 flat" (size first) = FLAT75X6.
  const { key, norm } = typedSectionKey(t);
  if (key && kgPerM[key]) return { kgm: kgPerM[key], approx: false };
  const std = itemStandardKgm(key, [norm]);
  // A plate by thickness only is kg per m² – not a kg/m, needs the width: no auto weight.
  if (std.kgPerM && !/^PLATE/.test(std.key ?? '')) return { kgm: std.kgPerM, approx: false };
  const is808 = is808Kgm(key);
  if (is808) return { kgm: is808, approx: false };
  const approx = angleApproxKgm(key);
  return { kgm: approx, approx: approx !== null };
}

export const kgmOf = (text: string, kgPerM: Record<string, number>): number | null => kgmInfo(text, kgPerM).kgm;

export function ManualInwardRows({ formId, kgPerM, text, field, startRows = 3 }: { formId: string; kgPerM: Record<string, number>; text: ManualInwardRowsText; field: string; startRows?: number }) {
  const [rows, setRows] = useState<RowState[]>(() => Array.from({ length: startRows }, blank));
  const [headSec, setHeadSec] = useState('');

  // The section box above the rows ("blank = as above").
  useEffect(() => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    const box = form?.elements.namedItem('sectionKey') as HTMLInputElement | null;
    if (!box) return;
    const on = () => setHeadSec(box.value);
    on();
    box.addEventListener('input', on);
    box.addEventListener('change', on);
    return () => {
      box.removeEventListener('input', on);
      box.removeEventListener('change', on);
    };
  }, [formId]);

  const autoKg = (r: RowState) => {
    const k = kgmOf(r.sec || headSec, kgPerM);
    const len = Number(r.len);
    const pcs = Number(r.pcs);
    return k && len > 0 && pcs > 0 ? String(Math.round(k * (len / 1000) * pcs * 1000) / 1000) : '';
  };
  const set = (i: number, patch: Partial<RowState>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const total = rows.reduce((t, r) => t + (Number(r.typed ? r.kg : autoKg(r)) || 0), 0);

  return (
    <div>
      <p className="small muted" style={{ margin: '0 0 6px' }}>{text.hint}</p>
      <div className="tw">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{text.section}</th>
              <th>{text.length}</th>
              <th>{text.bars}</th>
              <th>{text.kg}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const { kgm: k, approx } = kgmInfo(r.sec || headSec, kgPerM);
              const auto = autoKg(r);
              return (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>
                    <input name={`sec_${i}`} list="manual-sec-list" placeholder={text.same} value={r.sec} onChange={(e) => set(i, { sec: e.target.value })} className={`${field} w-40`} />
                    {(r.sec || headSec) && <div className="small muted">{k ? `${approx ? '≈ ' : ''}${k} kg/m${approx ? ' (approx – not in IS 808 table)' : ''}` : text.noKgm}</div>}
                  </td>
                  <td><input name={`len_${i}`} type="number" min={100} max={20000} placeholder="6000" value={r.len} onChange={(e) => set(i, { len: e.target.value })} className={`${field} w-32`} /></td>
                  <td><input name={`pcs_${i}`} type="number" min={1} value={r.pcs} onChange={(e) => set(i, { pcs: e.target.value })} className={`${field} w-24`} /></td>
                  <td>
                    <input
                      name={`kg_${i}`}
                      type="number"
                      min={0.001}
                      step="0.001"
                      value={r.typed ? r.kg : auto}
                      onChange={(e) => set(i, { kg: e.target.value, typed: e.target.value.trim() !== '' })}
                      className={`${field} w-28`}
                      style={r.typed ? undefined : { background: '#f0fdf4' }}
                    />
                  </td>
                  <td>
                    {rows.length > 1 && (
                      <button type="button" title={text.remove} aria-label={text.remove} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} style={{ border: '1px solid #cbd5e1', borderRadius: 6, padding: '2px 8px', color: '#b91c1c' }}>
                        ×
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3" style={{ marginTop: 6 }}>
        <button type="button" onClick={() => setRows((rs) => [...rs, blank()])} title={text.add} style={{ border: '2px solid #b45309', borderRadius: 999, width: 32, height: 32, fontSize: 20, lineHeight: '26px', color: '#b45309', fontWeight: 700 }}>
          +
        </button>
        <span className="small">{text.add}</span>
        <span className="small" style={{ marginLeft: 'auto' }}><b>Total: {Math.round(total * 1000) / 1000} kg</b></span>
      </div>
    </div>
  );
}
