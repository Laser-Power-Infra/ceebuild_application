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
  /** From the client's address sheet on the DI (Puja 19-12-2026). */
  billingAddress?: string | null;
  contactPersons?: string | null;
  projectName?: string | null;
  transporter?: string | null;
  driverMobile?: string | null;
  /** Logo URL for the header (Puja 19-12-2026: dispatch documents carry the Ceebuild logo). */
  logoUrl?: string | null;
  /** DI line items – the packing list follows them (item no., description, unit as in the party's DI / report). */
  diLines?: { lineNo: number; description: string; uom: string | null; qty: number }[];
  lines: { item: string | null; markNo: string; partNo: string | null; section: string | null; lengthMm: number | null; pieces: number; unitWtKg: number | null; wtKg: number | null; clientQty?: number | null; clientUom?: string | null; inspQty?: number | null; inspRef?: string | null; diLineNo?: number | null }[];
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const kg = (n: number | null) => (n === null ? '' : n.toLocaleString('en-IN', { maximumFractionDigits: 3 }));

/** Letterhead: logo + company block (Puja 19-12-2026). */
export function docHead(d: Pick<DeliveryChallanData, 'company' | 'companyAddress' | 'companyEmail' | 'logoUrl'>): string {
  return `<div class="hd">${d.logoUrl ? `<img src="${esc(d.logoUrl)}" alt="Ceebuild" style="height:46px">` : `<h1>${esc(d.company)}</h1>`}<div class="co"><b>${esc(d.company)}</b><br>${esc(d.companyAddress)}<br>${esc(d.companyEmail)}</div></div>`;
}

/** Consignee (with "A/c of" as on the DI) / buyer / billing / delivery / contacts rows. */
export function partiesRows(d: DeliveryChallanData): string {
  const cons = d.diConsignee ? `Consignee: <b>${esc(d.diConsignee)}</b>` : `Consignee: <b>${esc(d.buyer ?? '')}</b>`;
  const left = `${cons}${d.contactPersons ? `<br>Contact persons: ${esc(d.contactPersons)}` : ''}`;
  const right = `${d.billingAddress ? `Billing address: ${esc(d.billingAddress)}<br>` : `Buyer: <b>${esc(d.buyer ?? '')}</b>${d.buyerGstin ? ` (GSTIN ${esc(d.buyerGstin)})` : ''}<br>`}Delivery address: ${esc(d.deliveryAddress ?? '')}`;
  return `<tr><td>${left}</td><td>${right}</td></tr>`;
}

export const DOC_CSS = `body{font-family:Arial,sans-serif;font-size:12px;margin:24px;color:#111}h1{font-size:18px;margin:0}.sub{font-size:11px;color:#333}
.hd{display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid #c0392b;padding-bottom:6px;margin-bottom:6px}.co{text-align:right;font-size:11px;line-height:1.35}
h2{font-size:15px;text-align:center;margin:14px 0 8px;letter-spacing:1px}table{border-collapse:collapse;width:100%}
td,th{border:1px solid #444;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eee}.r{text-align:right}.c{text-align:center}
.meta td{width:50%}.item td{background:#f6f6f6}.sign{margin-top:56px;display:flex;justify-content:space-between}.page{page-break-after:always}.page:last-child{page-break-after:auto}
@media print{button{display:none}}`;

export function deliveryChallanHtml(d: DeliveryChallanData, opts: { autoPrint?: boolean; withDocs?: boolean } = {}): string {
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
  return `<!doctype html><html><head><meta charset="utf-8"><title>Delivery challan ${esc(d.challanNo)}</title><style>${DOC_CSS}</style></head><body><div class="page">
${docHead(d)}
<h2>DELIVERY CHALLAN</h2>
<table class="meta">
<tr><td>Challan no.: <b>${esc(d.challanNo)}</b></td><td>Date: <b>${esc(d.date)}</b></td></tr>
${partiesRows(d)}
<tr><td>PO no.: <b>${esc(d.poNumber)}</b>${d.poDate ? ` dt ${esc(d.poDate)}` : ''}${d.projectName || d.project ? `<br>Project: ${esc(d.projectName ?? d.project)}` : ''}</td><td>DI: ${esc(d.diNo ?? '–')}</td></tr>
<tr><td>Vehicle no.: <b>${esc(d.vehicleNo ?? '')}</b>${d.transporter ? `<br>Transporter: ${esc(d.transporter)}` : ''}${d.lrNo ? ` · LR ${esc(d.lrNo)}` : ''}${d.driverMobile ? `<br>Driver mobile: ${esc(d.driverMobile)}` : ''}</td><td>Invoice: ${esc(d.invoiceNo ?? '–')} · E-way bill: ${esc(d.ewayBillNo ?? '–')}</td></tr>
${d.kantaNetKg !== null ? `<tr><td colspan="2">Weighbridge (kanta) net: <b>${kg(d.kantaNetKg)} kg</b>${d.kantaGroups?.length ? ` (${d.kantaGroups.map((g) => `${esc(g.label ?? 'group')}: ${kg(g.netKg)} kg${g.slipNo ? `, slip ${esc(g.slipNo)}` : ''}`).join('; ')})` : ''}</td></tr>` : ''}
</table>
<table style="margin-top:10px"><tr><th>#</th><th>Mark</th><th>Section</th><th class="r">Length mm</th><th class="r">Qty (DI unit)</th><th class="r">Qty inspected</th><th class="r">Pcs</th><th class="r">Unit wt kg</th><th class="r">Wt kg</th></tr>
${body || `<tr><td colspan="9">No mark-wise lines – total only: ${esc(d.pieces ?? '')} pcs, ${kg(d.wtKg)} kg</td></tr>`}
${d.lines.length ? `<tr><td colspan="6"><b>Total</b></td><td class="r"><b>${linePcs}</b></td><td></td><td class="r"><b>${kg(lineKg)}</b></td></tr>` : ''}
</table>
${d.wtKg !== null && d.lines.length && Math.abs(d.wtKg - lineKg) > 0.5 ? `<p>Despatch weight entered: <b>${kg(d.wtKg)} kg</b> (marks above: ${kg(lineKg)} kg by standard weight).</p>` : ''}
${d.remarks ? `<p>Remarks: ${esc(d.remarks)}</p>` : ''}
<p class="sub">Material sent against the above PO.</p>
<div class="sign"><div>Received the above in good condition<br><br>Signature &amp; seal of consignee</div><div>For ${esc(d.company)}<br><br>Authorised signatory</div></div></div>
${opts.withDocs ? packingListPage(d) + guaranteePage(d) : ''}
<p><button onclick="window.print()">Print</button></p>
${opts.autoPrint ? '<script>window.onload=function(){window.print()}</script>' : ''}</body></html>`;
}

/** Qty in one unit → the DI line's unit (KM ↔ MTR, MT ↔ KG); other pairs unchanged. */
export function toUom(qty: number, from: string | null | undefined, to: string | null | undefined): number {
  const f = String(from ?? '').toUpperCase().replace(/[^A-Z]/g, ''), t = String(to ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  const m = (u: string) => (u === 'KM' ? 1000 : u === 'MTR' || u === 'M' || u === 'MTRS' ? 1 : null);
  const k = (u: string) => (u === 'MT' ? 1000 : u === 'KG' || u === 'KGS' ? 1 : null);
  if (f && t && f !== t) {
    if (m(f) && m(t)) return (qty * m(f)!) / m(t)!;
    if (k(f) && k(t)) return (qty * k(f)!) / k(t)!;
  }
  return qty;
}

const qtyTxt = (v: number, uom: string | null) => `${v.toLocaleString('en-IN', { maximumFractionDigits: 3 })}${uom ? ` ${uom}` : ''}`;

/** Party line items of this dispatch: DI line → qty (client unit), pcs, kg. Lines without a DI line no. are grouped by item. */
export function partyLines(d: DeliveryChallanData) {
  const di = new Map((d.diLines ?? []).map((l) => [l.lineNo, l]));
  const rows = new Map<string, { no: number | null; description: string; uom: string | null; qty: number; pcs: number; kg: number }>();
  for (const l of d.lines) {
    const dl = l.diLineNo != null ? di.get(l.diLineNo) : undefined;
    const key = dl ? `di:${dl.lineNo}` : `item:${l.item ?? l.markNo}`;
    const r = rows.get(key) ?? { no: dl?.lineNo ?? null, description: dl?.description ?? l.item ?? l.markNo, uom: dl?.uom ?? l.clientUom ?? null, qty: 0, pcs: 0, kg: 0 };
    r.qty += toUom(l.clientQty ?? 0, l.clientUom, r.uom);
    r.pcs += l.pieces;
    r.kg += l.wtKg ?? 0;
    rows.set(key, r);
  }
  return [...rows.values()].sort((a, b) => (a.no ?? 999) - (b.no ?? 999));
}

/** Packing list on the party's line items (Puja 19-12-2026); never says "bought-out". */
export function packingListPage(d: DeliveryChallanData): string {
  const rows = partyLines(d);
  const kgT = rows.reduce((t, r) => t + r.kg, 0);
  return `<div class="page">${docHead(d)}<h2>PACKING LIST</h2>
<table class="meta"><tr><td>Against challan <b>${esc(d.challanNo)}</b> dt ${esc(d.date)}${d.transporter ? `<br>Transporter: ${esc(d.transporter)}${d.lrNo ? ` · LR ${esc(d.lrNo)}` : ''}` : ''}</td><td>Vehicle: <b>${esc(d.vehicleNo ?? '')}</b> · PO ${esc(d.poNumber)} · DI ${esc(d.diNo ?? '–')}</td></tr></table><br>
<table><tr><th>DI item</th><th>Description (as per DI / inspection report)</th><th>Unit</th><th class="r">Qty</th><th class="r">Pcs</th><th class="r">Wt kg</th></tr>
${rows.map((r) => `<tr><td class="c">${r.no ?? ''}</td><td>${esc(r.description)}</td><td class="c">${esc(r.uom ?? '')}</td><td class="r">${r.qty ? qtyTxt(Math.round(r.qty * 1000) / 1000, null) : ''}</td><td class="r">${r.pcs}</td><td class="r">${kg(Math.round(r.kg * 10) / 10)}</td></tr>`).join('')}
<tr><td colspan="4" class="r"><b>Total</b></td><td class="r"><b>${rows.reduce((t, r) => t + r.pcs, 0)}</b></td><td class="r"><b>${kg(Math.round(kgT * 10) / 10)}</b></td></tr></table>
<p class="sub">Item nos. and descriptions as per the DI / inspection report. Each bundle carries a tag with PO no., item and qty. Weights standard; actual as per kanta.</p>
<div class="sign"><div>Checked by (Stores / QC)</div><div>For ${esc(d.company)}<br><br>Authorised signatory</div></div></div>`;
}

/** One document of a dispatch on its own (Dispatch Docs tab, Puja 21-12-2026): packing list or guarantee certificate. */
export function singleDispatchDocHtml(d: DeliveryChallanData, which: 'packing' | 'guarantee', opts: { autoPrint?: boolean } = {}): string {
  const title = which === 'packing' ? 'Packing list' : 'Guarantee certificate';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title} ${esc(d.challanNo)}</title><style>${DOC_CSS}</style></head><body>
${which === 'packing' ? packingListPage(d) : guaranteePage(d)}
<p><button onclick="window.print()">Print</button></p>
${opts.autoPrint ? '<script>window.onload=function(){window.print()}</script>' : ''}</body></html>`;
}

/** Guarantee certificate for the material of this dispatch (Puja 19-12-2026). Period: PO terms, else 18 / 12 months. */
export function guaranteePage(d: DeliveryChallanData, opts: { period?: string } = {}): string {
  const rows = partyLines(d);
  const period = opts.period ?? '18 months from the date of supply or 12 months from the date of commissioning, whichever is earlier, or as per the terms of the PO, whichever is longer';
  return `<div class="page">${docHead(d)}<h2>GUARANTEE CERTIFICATE</h2>
<p>Ref.: Challan no. <b>${esc(d.challanNo)}</b> dt ${esc(d.date)} · Vehicle <b>${esc(d.vehicleNo ?? '')}</b> · PO no. <b>${esc(d.poNumber)}</b>${d.poDate ? ` dt ${esc(d.poDate)}` : ''} · DI ${esc(d.diNo ?? '–')}</p>
<p>To,<br>${esc(d.buyer ?? '')}${d.diConsignee ? `<br>Consignee: ${esc(d.diConsignee)}` : ''}</p>
<p>We hereby certify that the following material supplied by us against the above PO is new, conforms to the PO specification and approved drawings / GTP, is hot-dip galvanised as per the relevant IS (IS 4759 / IS 2629 for structural parts, IS 4736 for pipes) and has been inspected and cleared by the client before despatch.</p>
<table><tr><th>DI item</th><th>Material</th><th>Unit</th><th class="r">Qty</th></tr>${rows.map((r) => `<tr><td class="c">${r.no ?? ''}</td><td>${esc(r.description)}</td><td class="c">${esc(r.uom ?? '')}</td><td class="r">${r.qty ? qtyTxt(Math.round(r.qty * 1000) / 1000, null) : r.pcs}</td></tr>`).join('')}</table>
<p>We guarantee the above material against any defect arising from faulty material, workmanship or galvanising for a period of <b>${esc(period)}</b>. Any material found defective within the guarantee period shall be replaced / rectified by us free of cost at site.</p>
<div class="sign"><div>Place: Howrah<br>Date: ${esc(d.date)}</div><div>For ${esc(d.company)}<br><br>Authorised signatory (with seal)</div></div></div>`;
}

/** Dispatch intimation mail for a DI (Puja 20-12-2026): every dispatch against it, "final" when the DI qty is covered. */
export function dispatchIntimation(di: { diNo: string; clientDiNo: string | null; poNumber: string; poDate: string | null; projectName: string | null; consignee: string | null; deliveryTo: string | null; inspRef: string | null; lines: { lineNo: number; description: string; uom: string | null; qty: number }[] }, dispatches: { date: string; vehicleNo: string | null; challanNo: string | null; transporter: string | null; lrNo: string | null; driverMobile: string | null; wtKg: number | null; lines: { diLineNo: number | null; item: string | null; clientQty: number | null; clientUom: string | null; pieces: number }[] }[]) {
  const sent = new Map<number, number>();
  const uomOf = new Map(di.lines.map((l) => [l.lineNo, l.uom]));
  for (const d of dispatches) for (const l of d.lines) if (l.diLineNo != null) sent.set(l.diLineNo, (sent.get(l.diLineNo) ?? 0) + toUom(l.clientQty ?? 0, l.clientUom, uomOf.get(l.diLineNo)));
  const pending = di.lines.filter((l) => (sent.get(l.lineNo) ?? 0) < l.qty * 0.99);
  const final = di.lines.length > 0 && pending.length === 0;
  const name = (n: number | null, item: string | null) => di.lines.find((l) => l.lineNo === n)?.description ?? item ?? '';
  const vehicles = dispatches.map((d, i) => `${i + 1}) ${d.date} – Vehicle ${d.vehicleNo ?? '–'}${d.transporter ? ` (${d.transporter}${d.lrNo ? `, LR No. ${d.lrNo}` : ''}${d.driverMobile ? `, driver ${d.driverMobile}` : ''})` : d.lrNo ? ` (LR No. ${d.lrNo})` : ''} – Challan ${d.challanNo ?? '–'}: ${d.lines.map((l) => `${name(l.diLineNo, l.item)} ${l.clientQty != null ? qtyTxt(l.clientQty, l.clientUom) : ''} (${l.pieces} nos)`).join(', ')}${d.wtKg ? `. Approx. ${(d.wtKg / 1000).toFixed(2)} MT.` : '.'}`);
  const subject = `${final ? 'Final dispatch intimation' : 'Dispatch intimation'} – DI ${di.diNo} – PO ${di.poNumber}${di.projectName ? ` – ${di.projectName}` : ''}`;
  const body = [
    'Dear Sir,',
    '',
    `${final ? 'This is the final dispatch intimation' : 'Please note the dispatch'} against your DI No. ${di.diNo}${di.clientDiNo ? ` (client DI ${di.clientDiNo})` : ''}, PO No. ${di.poNumber}${di.poDate ? ` dt ${di.poDate}` : ''}${di.projectName ? `, ${di.projectName}` : ''}${di.inspRef ? `, inspected vide ${di.inspRef}` : ''}.${final ? ' With the vehicles below, the full DI quantity stands dispatched.' : ''}`,
    '',
    ...vehicles.flatMap((v) => [v, '']),
    ...(final ? [] : ['Balance against the DI: ' + pending.map((l) => `${l.description} ${qtyTxt(Math.round((l.qty - (sent.get(l.lineNo) ?? 0)) * 1000) / 1000, l.uom)}`).join(', ') + '.', '']),
    ...(di.consignee ? [`Consignee: ${di.consignee}${di.deliveryTo ? `; delivery at ${di.deliveryTo}` : ''}.`, ''] : []),
    'Delivery challan, packing list and guarantee certificate go with each vehicle, along with the consignee copy of the LR.',
    '',
    'Kindly arrange receipt at site.',
  ].join('\n');
  return { subject, body, final, pending };
}
