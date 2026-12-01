// Item 26: recost the galvanised dockets with the pick-up by section and the actual zinc rate.
// Dry run (default): preview only, old vs new offer value. --save: a NEW draft costing per BOM (never
// applied; applied / quoted costings are not touched; each draft keeps the reference costing's date
// and VA %). Nothing is sent.
//   node --env-file=.env --conditions=react-server --import tsx scripts/item26_recost.ts [--save] [--out=<md>]
import fs from 'fs';
import { prisma } from '../src/lib/prisma';
import { previewCosting, saveCosting } from '../src/modules/costing/server/compute';
import type { RateRow } from '../src/lib/costing/calc';

const save = process.argv.includes('--save');
const out = process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? null;
const r2 = (n: number) => Math.round(n * 100) / 100;
const now0 = (r: { discount: { finalPrice: number } | null; grandSell: number }) => (r.discount ? r.discount.finalPrice : r.grandSell);
const inr = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 0 });

(async () => {
  const boms = await prisma.itemBom.findMany({ where: { galvanised: true }, orderBy: { id: 'asc' }, select: { id: true, itemId: true } });
  // Latest BOM per item only.
  const latest = new Map<number, number>();
  for (const b of boms) latest.set(b.itemId, Math.max(latest.get(b.itemId) ?? 0, b.id));
  const u = await prisma.user.findFirst({ where: { name: { contains: 'minmoy', mode: 'insensitive' } } });
  const user = { id: u!.id, name: u!.name, role: 'Admin' } as Parameters<typeof saveCosting>[2];
  // Baseline = the Costing Master as it was before the item 26 load (backup cost_rates_bak_0112i26):
  // same code, same date, flat 3.8% and the LME zinc estimate -> isolates the item 26 effect.
  const [{ maxId }] = await prisma.$queryRaw<{ maxId: number }[]>`SELECT max(id)::int AS "maxId" FROM cost_rates_bak_0112i26`;
  const base: RateRow[] = (await prisma.costRate.findMany({ where: { id: { lte: maxId } } })).map((r) => ({ id: r.id, kind: r.kind, subject: r.subject, value: r.value.toNumber(), unit: r.unit, effectiveFrom: r.effectiveFrom.toISOString().slice(0, 10), source: r.source, rateType: r.rateType, updateFreqDays: r.updateFreqDays }));
  const rows: string[] = [];
  const all: string[] = [];
  for (const [itemId, bomId] of latest) {
    const item = await prisma.itemTable.findUnique({ where: { id: itemId }, select: { docketNoQtnNo: true, itemNameParty: true } });
    const docket = item?.docketNoQtnNo ? await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: item.docketNoQtnNo }, select: { id: true, _count: { select: { orders: true } } } }) : null;
    const costings = await prisma.itemCosting.findMany({ where: { bomId }, orderBy: { id: 'desc' } });
    const ref = costings.find((c) => c.applied) ?? costings[0];
    if (!ref) {
      all.push(`| ${item?.docketNoQtnNo} | ${itemId} | BOM ${bomId} | no costing yet | – | – | – |`);
      continue;
    }
    const quoteDate = ref.quoteDate.toISOString().slice(0, 10);
    const old = ref.sellTotal.toNumber();
    const d = (ref.detail as { result?: { discount?: { mode: 'PCT' | 'RS_PER_KG' | 'LUMP'; value: number; reason: string | null } | null; checks?: { staleRates?: string[] } } }).result;
    const discount = d?.discount ? { mode: d.discount.mode, value: d.discount.value, reason: d.discount.reason } : null;
    const p = await previewCosting(bomId, { quoteDate, vaPct: ref.vaPct.toNumber(), discount });
    const res = p.result;
    const b = (await previewCosting(bomId, { quoteDate, vaPct: ref.vaPct.toNumber(), discount, rates: base })).result;
    const bv = b.discount ? b.discount.finalPrice : b.grandSell;
    const i26 = bv > 0 ? ((now0(res) - bv) / bv) * 100 : null;
    const now = res.discount ? res.discount.finalPrice : res.grandSell;
    const pct = old > 0 ? ((now - old) / old) * 100 : null;
    const zinc = res.ratesUsed.find((x) => x.kind === 'ZINC_RATE');
    const zl = res.lines.filter((l) => l.status === 'COSTED' && l.category === 'STRUCTURE' && l.zincPct != null);
    const avgZn = res.structure.blackWtKg > 0 ? (res.structure.galvWtKg / res.structure.blackWtKg - 1) * 100 : 0;
    let saved = '';
    if (save && Math.abs(pct ?? 0) > 1e-9) {
      const s = await saveCosting(bomId, { quoteDate, vaPct: ref.vaPct.toNumber(), discount, apply: false, note: 'Item 26 recost (zinc pick-up by section, actual zinc rate)' }, user);
      saved = ` → draft #${s.id}`;
    }
    const line = `| ${item?.docketNoQtnNo}${docket?._count.orders ? ' (has PO)' : ''} | ${itemId} | #${ref.id}${ref.applied ? ' applied' : ' draft'}, ${quoteDate} | ${inr(old)} (Rs ${ref.sellPerKg.toNumber()}/kg) | ${inr(now)} (Rs ${r2(res.structure.sellPerKg)}/kg)${saved} | ${pct === null ? '–' : `${pct > 0 ? '+' : ''}${r2(pct)}%`} | ${inr(bv)} → ${i26 === null ? '–' : `${i26 > 0 ? '+' : ''}${r2(i26)}%`} | zinc Rs ${zinc?.value ?? '–'} (${zinc?.effectiveFrom ?? ''}), avg pick-up ${r2(avgZn)}% over ${zl.length} lines (was ${r2((ref.galvWtKg.toNumber() / Math.max(1, ref.blackWtKg.toNumber()) - 1) * 100)}%) |`;
    all.push(line);
    if (pct !== null && Math.abs(pct) > 2) rows.push(line);
    console.log(line);
  }
  const head =
    '| Docket | Item | Reference costing | Old offer value Rs | New offer value Rs | Change old → new | Item 26 alone: same date, pre-item-26 masters Rs → % | Why |\n|---|---|---|---|---|---|---|---|';
  const md = `# Item 26 – recost of galvanised dockets (${save ? 'drafts saved' : 'DRY RUN'}, ${new Date().toISOString().slice(0, 10)})

Zinc pick-up by section (surface m²/kg x 610 g/m² x galvaniser efficiency 1.0) instead of the flat 3.8%, and the actual UIC zinc purchase rate
(Rs 390/kg from 26-11-2026; the LME-based estimate Rs 389 of 28-11 is withdrawn). Each docket is recosted at the date and VA % of its reference
costing (the applied one, else the latest); applied / quoted costings are not changed, new costings are drafts (not applied). Nothing was sent.

## Offer value changes of more than 2%

${rows.length ? `${head}\n${rows.join('\n')}` : 'None.'}

## All galvanised dockets

${head}
${all.join('\n')}
`;
  if (out) fs.writeFileSync(out, md);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
