'use client';
import { useState } from 'react';

/**
 * Manual bought-out entry rows (user 15-12-2026 "brought out me multiple item ho sakta he"): one party / invoice / WO /
 * date for the challan, "+" adds an item row (item, spec / size, qty, unit). Field names itemName_n / spec_n / qty_n /
 * uom_n – read by receiveBoughtOutManualRows.
 */
type Row = { k: number };
const UOMS = ['NOS', 'SET', 'KG', 'MTR', 'PKT'];

export function BoManualRows({ field, startRows = 1 }: { field: string; startRows?: number }) {
  const [rows, setRows] = useState<Row[]>(() => Array.from({ length: startRows }, (_, k) => ({ k })));
  const [next, setNext] = useState(startRows);
  return (
    <div style={{ width: '100%' }}>
      <table className="text-sm">
        <thead>
          <tr><th>#</th><th>Item</th><th>Spec / size</th><th>Qty</th><th>Unit</th><th /></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.k}>
              <td>{i + 1}</td>
              <td><input name={`itemName_${r.k}`} required placeholder="Foundation bolt / Hinge" className={field} /></td>
              <td><input name={`spec_${r.k}`} placeholder="20 mm x 615" className={field} /></td>
              <td><input name={`qty_${r.k}`} type="number" min={0.001} step="any" required className={field} style={{ width: 90 }} /></td>
              <td><select name={`uom_${r.k}`} className={field} defaultValue="NOS">{UOMS.map((u) => <option key={u}>{u}</option>)}</select></td>
              <td>
                {rows.length > 1 && (
                  <button type="button" title="Remove row" aria-label="Remove row" onClick={() => setRows((rs) => rs.filter((x) => x.k !== r.k))} style={{ border: '1px solid #cbd5e1', borderRadius: 6, padding: '2px 8px', color: '#b91c1c' }}>
                    ×
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center gap-3" style={{ marginTop: 6 }}>
        <button type="button" onClick={() => { setRows((rs) => [...rs, { k: next }]); setNext((n) => n + 1); }} title="Add item row" style={{ border: '2px solid #b45309', borderRadius: 999, width: 32, height: 32, fontSize: 20, lineHeight: '26px', color: '#b45309', fontWeight: 700 }}>
          +
        </button>
        <span className="small">Add item row</span>
      </div>
    </div>
  );
}
