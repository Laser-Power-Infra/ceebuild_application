'use client';

// Galvanising OUT challan print (UI template FAC-01: "Challan print (material + zinc on same challan)").
// Opens a plain print window; brand "Ceebuild Company (P) Ltd." only; no client / party names (goes to the job worker).

export interface ChallanPrintData {
  challanNo: string;
  date: string;
  galvaniser: string | null;
  vehicleNo: string | null;
  ownVehicle: boolean;
  weighbridgeKg: number | null;
  weighbridgeSlip: string | null;
  blackKg: number | null;
  zincKg: number | null;
  /** Zinc calculation (user 04-12-2026): line by line from the approved norm in force on the dispatch date. */
  zincCalc?: { lines: { part: string; thicknessMm: number | null; pcs: number; steelKg: number; zincPct: number | null; zincKg: number | null }[]; zincKg: number; warning: string | null; withGalvaniserKg?: number | null } | null;
  items: { sectionType: string; size: string; lengthMm: number | null; markNo: string | null; pieces: number; weightKg: number | null }[];
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function challanHtml(d: ChallanPrintData): string {
  const pcs = d.items.reduce((t, i) => t + i.pieces, 0);
  const rows = d.items
    .map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.sectionType)}</td><td>${esc(i.size)}</td><td>${esc(i.lengthMm ?? '')}</td><td>${esc(i.markNo ?? '')}</td><td class="r">${i.pieces}</td><td class="r">${esc(i.weightKg ?? '')}</td></tr>`)
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Challan ${esc(d.challanNo)}</title><style>
body{font-family:Arial,sans-serif;font-size:12px;margin:24px;color:#111}h1{font-size:18px;margin:0}h2{font-size:14px;margin:16px 0 4px}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:4px 6px;text-align:left}.r{text-align:right}.meta td{border:none;padding:2px 6px}
.sign{margin-top:48px;display:flex;justify-content:space-between}</style></head><body>
<h1>Ceebuild Company (P) Ltd.</h1><div>Delivery challan – material for galvanising (job work) with zinc</div>
<table class="meta"><tr><td>Challan no.: <b>${esc(d.challanNo)}</b></td><td>Date: ${esc(d.date)}</td></tr>
<tr><td>To (galvaniser): ${esc(d.galvaniser ?? '')}</td><td>Vehicle: ${esc(d.vehicleNo ?? '')}${d.ownVehicle ? ' (own)' : ''}</td></tr>
<tr><td>Weighbridge: ${esc(d.weighbridgeKg ?? '')} kg ${d.weighbridgeSlip ? `(slip ${esc(d.weighbridgeSlip)})` : ''}</td><td>Black weight: ${esc(d.blackKg ?? '')} kg</td></tr></table>
<h2>A. Material (black)</h2><table><tr><th>#</th><th>Section type</th><th>Size</th><th>Length mm</th><th>Mark</th><th class="r">Pcs</th><th class="r">Kg</th></tr>${rows || '<tr><td colspan="7">No items entered</td></tr>'}
<tr><td colspan="5"><b>Total</b></td><td class="r"><b>${pcs}</b></td><td class="r"><b>${esc(d.blackKg ?? '')}</b></td></tr></table>
<h2>B. Zinc – calculation (approved norm on the dispatch date) and zinc sent</h2>${d.zincCalc ? `<table><tr><th>Part / section</th><th class="r">Thickness mm</th><th class="r">Pcs</th><th class="r">Steel kg</th><th class="r">Zinc %</th><th class="r">Zinc kg</th></tr>${d.zincCalc.lines.map((l) => `<tr><td>${esc(l.part)}</td><td class="r">${esc(l.thicknessMm ?? '–')}</td><td class="r">${l.pcs}</td><td class="r">${l.steelKg}</td><td class="r">${esc(l.zincPct ?? '–')}</td><td class="r">${esc(l.zincKg ?? '–')}</td></tr>`).join('')}<tr><td colspan="5"><b>Zinc required</b></td><td class="r"><b>${d.zincCalc.zincKg}</b></td></tr></table>${d.zincCalc.warning ? `<p>${esc(d.zincCalc.warning)}</p>` : ''}` : ''}<table style="margin-top:6px"><tr><th>Item</th><th class="r">Kg</th></tr><tr><td>Zinc sent on this challan</td><td class="r">${esc(d.zincKg ?? '')}</td></tr>${d.zincCalc?.withGalvaniserKg ? `<tr><td>Zinc already lying with the galvaniser (unadjusted)</td><td class="r">${esc(d.zincCalc.withGalvaniserKg)}</td></tr>` : ''}</table>
<div class="sign"><div>Received by (galvaniser)</div><div>For Ceebuild Company (P) Ltd.</div></div>
<script>window.onload=function(){window.print()}</script></body></html>`;
}

export function ChallanPrintButton({ data }: { data: ChallanPrintData }) {
  return (
    <button
      type="button"
      className="h-8 rounded border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
      onClick={() => {
        const w = window.open('', '_blank');
        if (!w) return;
        w.document.write(challanHtml(data));
        w.document.close();
      }}
    >
      Print challan (material + zinc)
    </button>
  );
}
