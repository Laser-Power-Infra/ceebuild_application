// Quoted vs approved drawing on the live orders (Puja 30-11, P2): every order with both a quoted item
// BOM and an order BOM (other than the quotation copy) is compared, the results are stored in
// quote_drawing_checks (Control Tower flags) and written as a markdown report.
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/quoted-vs-approved.ts [out.md]
import fs from 'node:fs';
import { prisma } from '../src/lib/prisma';
import { refreshAllQuoteChecks, refreshQuoteCheck } from '../src/modules/costing/server/quotedVsApproved';

const out = process.argv[2] ?? 'scratch/quoted_vs_approved.md';
const n = (v: number | null | undefined, d = 0) => (v === null || v === undefined ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: d }));

(async () => {
  const done = await refreshAllQuoteChecks();
  // Orders with a quoted item BOM but only the quotation copy are listed too (nothing to compare yet).
  const other = await prisma.$queryRaw<{ id: number }[]>`
    SELECT DISTINCT o.id FROM orders o JOIN item_boms b ON b.docket_id = o.docket_id
    WHERE o.cancel_status IS NULL ORDER BY o.id`;
  const pending = [];
  for (const { id } of other) if (!done.some((d) => d.orderId === id)) pending.push(await refreshQuoteCheck(id));
  const orders = await prisma.order.findMany({ where: { id: { in: [...done, ...pending].map((v) => v.orderId) } }, select: { id: true, poNumber: true, docketNo: true } });
  const po = (id: number) => orders.find((o) => o.id === id);
  const L: string[] = [`# Quoted vs approved drawing – live orders (${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC)`, ''];
  L.push('Quoted side: the docket item BOM behind the applied costing (else latest confirmed / latest). Approved side: the order\'s latest BOM that is not the quotation copy. Price impact = weight difference x quoted Rs/kg + approved weight x RM rate change of a changed section (Costing Master, quoted date).', '');
  L.push('| Order | PO | Docket | Quoted BOM(s) | Approved BOM | Marks same / added / missing / section / length / qty | Wt/set quoted → approved (kg) | Δ kg total | Price impact Rs | Flags |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const v of [...done, ...pending]) {
    const o = po(v.orderId);
    const r = v.result;
    const flags = !r ? v.message : [r.scopeDifference && 'Scope difference', r.priceDifference && 'Price difference'].filter(Boolean).join(', ') || 'none';
    L.push(
      `| ${v.orderId} | ${o?.poNumber ?? ''} | ${o?.docketNo ?? ''} | ${v.quoted.map((q) => `#${q.itemBomId} ${q.drawingRef ?? ''}${q.ratePerKg !== null ? ` @ Rs ${q.ratePerKg}/kg` : ''}`).join('; ')} | ${v.approved ? `#${v.approved.uploadId} ${v.approved.fileName}` : '–'} | ${r ? `${r.counts.same} / ${r.counts.added} / ${r.counts.missing} / ${r.counts.section} / ${r.counts.length} / ${r.counts.qty}` : '–'} | ${r ? `${n(r.quotedWtPerSetKg, 1)} → ${n(r.approvedWtPerSetKg, 1)}` : '–'} | ${r ? n(r.deltaKg) : '–'} | ${r ? n(r.priceImpactRs) : '–'}${r?.unpriced ? ` (${r.unpriced} not valued)` : ''} | ${flags} |`,
    );
  }
  for (const v of done) {
    const r = v.result;
    if (!r) continue;
    const diffs = r.rows.filter((x) => !x.kinds.includes('SAME'));
    L.push('', `## Order ${v.orderId} – ${po(v.orderId)?.poNumber ?? ''}`, '', r.summary, '');
    if (r.byDrawing.length > 1) {
      L.push('| Drawing | kg/set quoted | kg/set approved | Δ |', '|---|---|---|---|');
      for (const d of r.byDrawing) L.push(`| ${d.drawingNo ?? '–'} | ${n(d.quotedWtPerSetKg, 2)} | ${n(d.approvedWtPerSetKg, 2)} | ${n(d.diffKg, 2)} |`);
      L.push('');
    }
    if (diffs.length) {
      L.push('| Drawing | Mark | Difference | Section q → a | Length q → a | Qty/set q → a | Δ kg | Rs |', '|---|---|---|---|---|---|---|---|');
      for (const x of diffs.slice(0, 200))
        L.push(
          `| ${x.drawingNo ?? '–'} | ${x.mark} | ${x.kinds.join(', ')} | ${x.quoted?.section ?? '–'} → ${x.approved?.section ?? '–'} | ${n(x.quoted?.lengthMm)} → ${n(x.approved?.lengthMm)} | ${n(x.quoted?.qtyPerSet, 3)} → ${n(x.approved?.qtyPerSet, 3)} | ${n(x.deltaKg, 1)} | ${x.weightImpactRs === null && x.sectionRateImpactRs === null ? '–' : n((x.weightImpactRs ?? 0) + (x.sectionRateImpactRs ?? 0))} |`,
        );
      if (diffs.length > 200) L.push(`| … ${diffs.length - 200} more | | | | | | | |`);
    }
  }
  fs.writeFileSync(out, L.join('\n') + '\n');
  console.log(`${done.length} compared, ${pending.length} waiting for the approved BOM -> ${out}`);
  process.exit(0);
})();
