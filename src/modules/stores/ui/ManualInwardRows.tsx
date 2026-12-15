'use client';
import { useEffect, useState } from 'react';
import { sectionKey } from '@/lib/bom/parse';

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

/** kg/m of a typed section: master by key (or label), else the flat formula; null = unknown. */
export function kgmOf(text: string, kgPerM: Record<string, number>): number | null {
  const t = text.trim();
  if (!t) return null;
  const direct = kgPerM[t] ?? kgPerM[t.toUpperCase().replace(/\s+/g, '')];
  if (direct) return direct;
  let key = sectionKey(t);
  // "75x6 flat" (size first) -> FLAT75X6
  const sizeFirst = /^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:ms\s*)?(?:flat|fl|strip)$/i.exec(t);
  if (sizeFirst) key = `FLAT${sizeFirst[1]}X${sizeFirst[2]}`;
  if (key && kgPerM[key]) return kgPerM[key];
  const flat = /^FLAT(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)$/.exec(key ?? '');
  return flat ? Math.round(Number(flat[1]) * Number(flat[2]) * 0.00785 * 1000) / 1000 : null;
}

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
              const k = kgmOf(r.sec || headSec, kgPerM);
              const auto = autoKg(r);
              return (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>
                    <input name={`sec_${i}`} list="manual-sec-list" placeholder={text.same} value={r.sec} onChange={(e) => set(i, { sec: e.target.value })} className={`${field} w-40`} />
                    {(r.sec || headSec) && <div className="small muted">{k ? `${k} kg/m` : text.noKgm}</div>}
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
