import 'server-only';
import { prisma } from '@/lib/prisma';
import { companyKey, normaliseAward, type TenderAwardIn } from '@/lib/growth/social';
import { latestL1, num, priceBand, ratePerKgOf, similarQuotes, spreadByMonth, winLossBy, type L1Entry, type QuoteLine } from '@/lib/growth/pricing';
import { purchaseHead } from '@/lib/finance/profit';
import { qtyToKg } from '@/lib/finance/reconcile';
import { tallyLoaded } from '@/modules/finance/server/tally';
import { getGrowthSettings } from './settings';

// Tenders & pricing intelligence (Puja 01-12-2026, 7D): Ceebuild quotes only to EPCs (and Laser) –
// n8n's AI scan of utility tenders / awards posts the winners here; structure-heavy winners become
// EPC prospects in Growth (source TENDER). Pricing intelligence is guidance only, never applied.

/** n8n POST /api/n8n/tender-awards: store awards (idempotent) and add structure-heavy winners as prospects. */
export async function ingestTenderAwards(items: TenderAwardIn[]) {
  const s = await getGrowthSettings();
  let stored = 0;
  let duplicate = 0;
  let prospects = 0;
  const rejected: number[] = [];
  for (const [i, x] of items.entries()) {
    const a = normaliseAward(x, s.tenderKeywords);
    if (!a) {
      rejected.push(i);
      continue;
    }
    const awardedKey = companyKey(a.awardedTo);
    const exists = await prisma.tenderAward.findUnique({ where: { source_tenderNo_awardedKey: { source: a.source, tenderNo: a.tenderNo, awardedKey } } });
    if (exists) {
      duplicate++;
      continue;
    }
    let prospectId: number | null = null;
    if (a.structureHeavy) {
      const p = await prisma.growthProspect.findFirst({ where: { nameKey: awardedKey, deletedAt: null } });
      if (p) prospectId = p.id;
      else {
        const np = await prisma.growthProspect.create({
          data: { name: a.awardedTo, nameKey: awardedKey, kind: 'EPC', state: a.state, source: 'TENDER', sourceRef: `${a.utility ?? ''} ${a.tenderNo}`.trim().slice(0, 300), products: a.title.slice(0, 300), notes: a.url, createdByName: 'n8n tender scan' },
        });
        await prisma.editLog.create({ data: { tableName: 'growth_prospects', recordId: np.id, fieldName: 'created', oldValue: '', newValue: `From tender award ${a.tenderNo} (${a.utility ?? '?'})`, userName: 'n8n' } });
        prospectId = np.id;
        prospects++;
      }
    }
    const row = await prisma.tenderAward.create({
      data: { ...a, awardedKey, valueRs: a.valueRs, awardDate: a.awardDate ? new Date(`${a.awardDate}T00:00:00Z`) : null, prospectId, raw: x as object },
    });
    await prisma.editLog.create({ data: { tableName: 'tender_awards', recordId: row.id, fieldName: 'created', oldValue: '', newValue: `${a.tenderNo} -> ${a.awardedTo}`, userName: 'n8n' } });
    stored++;
  }
  return { received: items.length, stored, duplicate, rejected, newProspects: prospects };
}

/** Every quoted item line (approved / sent quotation snapshots) with its outcome. */
async function quoteLines(): Promise<QuoteLine[]> {
  const snaps = await prisma.quotationSnapshot.findMany({ orderBy: [{ docketId: 'asc' }, { rev: 'desc' }], select: { docketId: true, docketNo: true, rev: true, quotedOn: true, payload: true } });
  const latest = new Map<number, (typeof snaps)[number]>();
  for (const s of snaps) if (!latest.has(s.docketId)) latest.set(s.docketId, s);
  const ids = [...latest.keys()];
  if (!ids.length) return [];
  const [dockets, orders, intakes] = await Promise.all([
    prisma.dockerPartyName.findMany({ where: { id: { in: ids } }, select: { id: true, partyName: true, state: true, deliveryState: true } }),
    prisma.order.findMany({ where: { docketId: { in: ids } }, select: { docketId: true } }),
    prisma.enquiryIntake.findMany({ where: { docketId: { in: ids } }, select: { docketId: true, outcome: true } }),
  ]);
  const out: QuoteLine[] = [];
  for (const [docketId, s] of latest) {
    const d = dockets.find((x) => x.id === docketId);
    const won = orders.some((o) => o.docketId === docketId) || intakes.some((i) => i.docketId === docketId && i.outcome === 'PO');
    const lost = intakes.some((i) => i.docketId === docketId && i.outcome === 'LOST');
    // Snapshot items (src/modules/costing/server/snapshot.ts SnapshotItem): sellPerKg from the costing, else the rate converted.
    const p = (s.payload ?? {}) as { items?: { itemNameParty?: string | null; ourItemName?: string | null; price?: string | null; uomOfQtn?: string | null; uom?: string | null; sellPerKg?: number | null; wtPerSetKg?: number | null }[] };
    for (const it of p.items ?? []) {
      const item = String(it.itemNameParty ?? it.ourItemName ?? '').trim();
      if (!item) continue;
      const rate = num(it.price ?? null);
      const uom = it.uomOfQtn || it.uom || null;
      const perKg = typeof it.sellPerKg === 'number' && it.sellPerKg > 0 ? it.sellPerKg : ratePerKgOf(rate, uom, it.wtPerSetKg ?? null);
      out.push({ docketId, docketNo: s.docketNo, party: d?.partyName ?? null, state: d?.deliveryState || d?.state || null, item, quotedOn: s.quotedOn.toISOString().slice(0, 10), rate, uom, ratePerKg: perKg, outcome: won ? 'WON' : lost ? 'LOST' : 'OPEN' });
    }
  }
  return out;
}

async function l1Entries(): Promise<L1Entry[]> {
  const rows = await prisma.enquiryOutcomeDetail.findMany({ where: { OR: [{ l1RatePerKg: { not: null } }, { competitor: { not: null } }] }, orderBy: { updatedAt: 'desc' } });
  const intakes = rows.length ? await prisma.enquiryIntake.findMany({ where: { id: { in: rows.map((r) => r.intakeId) } }, select: { id: true, partyName: true, subject: true } }) : [];
  return rows.map((r) => {
    const i = intakes.find((x) => x.id === r.intakeId);
    return { item: r.itemHint ?? i?.subject ?? null, party: i?.partyName ?? null, competitor: r.competitor, l1RatePerKg: r.l1RatePerKg?.toNumber() ?? null, ourRatePerKg: r.ourRatePerKg?.toNumber() ?? null, date: r.updatedAt.toISOString().slice(0, 10) };
  });
}

/** Offer screen panel: last 3 similar quotes + latest L1 per item of the docket (guidance only). */
export async function offerGuidance(docketId: number | null, items: string[]) {
  const [lines, l1] = await Promise.all([quoteLines(), l1Entries()]);
  return items.map((item) => ({ item, similar: similarQuotes(item, lines, docketId), l1: latestL1(item, l1) }));
}

export async function pricingIntel() {
  const [lines, l1, s, loaded] = await Promise.all([quoteLines(), l1Entries(), getGrowthSettings(), tallyLoaded()]);
  // Realised price (T01 kg lines) vs RM cost (T05 RM lines), per month.
  let spread: ReturnType<typeof spreadByMonth> = [];
  const notes: string[] = [];
  if (loaded.T01 && loaded.T05) {
    const [sales, purchase] = await Promise.all([
      prisma.tlSales.findMany({ select: { voucherDate: true, qty: true, uom: true, taxableValue: true } }),
      prisma.tlPurchase.findMany({ select: { voucherDate: true, qty: true, uom: true, amount: true, ledgerName: true, itemName: true, narration: true } }),
    ]);
    const m = (d: Date) => d.toISOString().slice(0, 7);
    spread = spreadByMonth(
      sales.map((x) => ({ month: m(x.voucherDate), amount: x.taxableValue?.toNumber() ?? 0, kg: qtyToKg(x.qty?.toNumber() ?? null, x.uom) ?? 0 })),
      purchase.filter((p) => purchaseHead(p) === 'RM').map((x) => ({ month: m(x.voucherDate), amount: x.amount?.toNumber() ?? 0, kg: qtyToKg(x.qty?.toNumber() ?? null, x.uom) ?? 0 })),
    );
  } else notes.push(`Realised price vs RM spread: – (Tally ${[!loaded.T01 && 'T01', !loaded.T05 && 'T05'].filter(Boolean).join(', ')} not loaded)`);
  if (!lines.length) notes.push('Win / loss: no approved / sent quotation snapshot yet.');
  return {
    spread,
    notes,
    competitorRates: l1,
    winLoss: {
      band: winLossBy(lines, (l) => priceBand(l.ratePerKg, s.priceBandStep)),
      client: winLossBy(lines, (l) => l.party ?? ''),
      state: winLossBy(lines, (l) => l.state ?? ''),
      item: winLossBy(lines, (l) => l.item.slice(0, 60)),
    },
  };
}

export async function tendersData() {
  const [awards, bids, s] = await Promise.all([
    prisma.tenderAward.findMany({ orderBy: { id: 'desc' }, take: 300 }),
    prisma.tenderBid.findMany({ where: { deletedAt: null }, orderBy: { id: 'desc' } }),
    getGrowthSettings(),
  ]);
  return { awards, bids, registerEnabled: s.tenderRegisterEnabled, keywords: s.tenderKeywords };
}
