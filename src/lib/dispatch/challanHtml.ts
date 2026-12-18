// Delivery challan of a dispatch (Puja 18-12-2026): made right after the dispatch entry, item -> mark -> pieces / kg.
// Goes with the truck to the consignee, so it names the buyer and PO; no rates or amounts.

export interface DeliveryChallanData {
  company: string;
  companyAddress: string;
  companyEmail: string;
  challanNo: string;
  date: string;
  buyer: string | null;
  /** Consignee named on the DI (e.g. the utility's division), printed beside the buyer. */
  diConsignee?: string | null;
  buyerGstin: string | null;
  poNumber: string;
  poDate: string | null;
  project: string | null;
  deliveryAddress: string | null;
  diNo: string | null;
  vehicleNo: string | null;
  lrNo: string | null;
  invoiceNo: string | null;
  ewayBillNo: string | null;
  kantaNetKg: number | null;
  /** Load groups when the truck was weighed in parts (two UoM groups). */
  kantaGroups?: { label: string | null; slipNo: string | null; netKg: number }[];
  pieces: number | null;
  wtKg: number | null;
  remarks: string | null;
  lines: { item: string | null; markNo: string; partNo: string | null; section: string | null; lengthMm: number | null; pieces: number; unitWtKg: number | null; wtKg: number | null; clientQty?: number | null; clientUom?: string | null; inspQty?: number | null; inspRef?: string | null }[];
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const kg = (n: number | null) => (n === null ? '' : n.toLocaleString('en-IN', { maximumFractionDigits: 3 }));

export function deliveryChallanHtml(d: DeliveryChallanData, opts: { autoPrint?: boolean } = {}): string {
  const items = new Map<string, DeliveryChallanData['lines']>();
  for (const l of d.lines) {
    const k = l.item ?? 'Other';
    items.set(k, [...(items.get(k) ?? []), l]);
  }
  let n = 0;
  const body = [...items.entries()]
    .map(([item, ls]) => {
      const pcs = ls.reduce((t, l) => t + l.pieces, 0);
      const w = ls.reduce((t, l) => t + (l.wtKg ?? 0), 0);
      return `<tr class="item"><td colspan="6"><b>Item: ${esc(item)}</b></td><td class="r"><b>${pcs}</b></td><td></td><td class="r"><b>${kg(Math.round(w * 1000) / 1000)}</b></td></tr>${ls
        .map((l) => `<tr><td>${++n}</td><td>${esc(l.partNo ? `${l.partNo} · ${l.markNo}` : l.markNo)}</td><td>${esc(l.section ?? '')}</td><td class="r">${esc(l.lengthMm ?? '')}</td><td class="r">${l.clientQty != null ? `${kg(l.clientQty)} ${esc(l.clientUom ?? '')}` : ''}</td><td class="r">${l.inspQty != null ? `${kg(l.inspQty)}` : ''}${l.inspRef ? `<br><span class="sub">${esc(l.inspRef)}</span>` : ''}</td><td class="r">${l.pieces}</td><td class="r">${kg(l.unitWtKg)}</td><td class="r">${kg(l.wtKg)}</td></tr>`)
        .join('')}`;
    })
    .join('');
  const linePcs = d.lines.reduce((t, l) => t + l.pieces, 0);
  const lineKg = Math.round(d.lines.reduce((t, l) => t + (l.wtKg ?? 0), 0) * 1000) / 1000;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Delivery challan ${esc(d.challanNo)}</title><style>
body{font-family:Arial,sans-serif;font-size:12px;margin:24px;color:#111}h1{font-size:18px;margin:0}.sub{font-size:11px;color:#333}
h2{font-size:15px;text-align:center;margin:14px 0 8px;letter-spacing:1px}table{border-collapse:collapse;width:100%}
td,th{border:1px solid #444;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eee}.r{text-align:right}
.meta td{width:50%}.item td{background:#f6f6f6}.sign{margin-top:56px;display:flex;justify-content:space-between}
@media print{button{display:none}}</style></head><body>
<h1>${esc(d.company)}</h1><div class="sub">${esc(d.companyAddress)} · ${esc(d.companyEmail)}</div>
<h2>DELIVERY CHALLAN</h2>
<table class="meta">
<tr><td>Challan no.: <b>${esc(d.challanNo)}</b></td><td>Date: <b>${esc(d.date)}</b></td></tr>
<tr><td>${d.diConsignee ? `Consignee: <b>${esc(d.diConsignee)}</b><br>Buyer: <b>${esc(d.buyer ?? '')}</b>` : `Consignee: <b>${esc(d.buyer ?? '')}</b>`}${d.buyerGstin ? `<br>Buyer GSTIN: ${esc(d.buyerGstin)}` : ''}</td><td>Dispatch to: ${esc(d.deliveryAddress ?? '')}</td></tr>
<tr><td>PO no.: <b>${esc(d.poNumber)}</b>${d.poDate ? ` dt ${esc(d.poDate)}` : ''}${d.project ? `<br>Project: ${esc(d.project)}` : ''}</td><td>DI: ${esc(d.diNo ?? '–')}</td></tr>
<tr><td>Vehicle no.: <b>${esc(d.vehicleNo ?? '')}</b>${d.lrNo ? ` · LR ${esc(d.lrNo)}` : ''}</td><td>Invoice: ${esc(d.invoiceNo ?? '–')} · E-way bill: ${esc(d.ewayBillNo ?? '–')}</td></tr>
${d.kantaNetKg !== null ? `<tr><td colspan="2">Weighbridge (kanta) net: <b>${kg(d.kantaNetKg)} kg</b>${d.kantaGroups?.length ? ` (${d.kantaGroups.map((g) => `${esc(g.label ?? 'group')}: ${kg(g.netKg)} kg${g.slipNo ? `, slip ${esc(g.slipNo)}` : ''}`).join('; ')})` : ''}</td></tr>` : ''}
</table>
<table style="margin-top:10px"><tr><th>#</th><th>Mark</th><th>Section</th><th class="r">Length mm</th><th class="r">Qty (DI unit)</th><th class="r">Qty inspected</th><th class="r">Pcs</th><th class="r">Unit wt kg</th><th class="r">Wt kg</th></tr>
${body || `<tr><td colspan="9">No mark-wise lines – total only: ${esc(d.pieces ?? '')} pcs, ${kg(d.wtKg)} kg</td></tr>`}
${d.lines.length ? `<tr><td colspan="6"><b>Total</b></td><td class="r"><b>${linePcs}</b></td><td></td><td class="r"><b>${kg(lineKg)}</b></td></tr>` : ''}
</table>
${d.wtKg !== null && d.lines.length && Math.abs(d.wtKg - lineKg) > 0.5 ? `<p>Despatch weight entered: <b>${kg(d.wtKg)} kg</b> (marks above: ${kg(lineKg)} kg by standard weight).</p>` : ''}
${d.remarks ? `<p>Remarks: ${esc(d.remarks)}</p>` : ''}
<p class="sub">Material sent against the above PO.</p>
<div class="sign"><div>Received the above in good condition<br><br>Signature &amp; seal of consignee</div><div>For ${esc(d.company)}<br><br>Authorised signatory</div></div>
<p><button onclick="window.print()">Print</button></p>
${opts.autoPrint ? '<script>window.onload=function(){window.print()}</script>' : ''}</body></html>`;
}
