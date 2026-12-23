import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { purchaseHead } from '@/lib/finance/profit';
import { reconcileSales,
  DEFAULT_RECON,
  normParty,
  qtyToKg,
  reconcileJobwork,
  reconcilePurchase,
  type AppJobMove,
  type AppPoLine,
  type JobContract,
  type ReconSettingsInput,
  type TallyJobRow,
  type TallyPurchaseRow,
} from '@/lib/finance/reconcile';
import type { ReconDrill, ReconView } from '../types';
import { partyIdMap, partyResolver } from '@/modules/accounts/server/partyMap';
import { tallyHref, tallyLoaded } from './tally';
import { BACKFILL_NO_PREFIX } from '@/lib/inspection/inspectionBackfill';

// Finance → Reconciliation (Puja 01-12-2026 "Key checks"; legacy D15 / D16). Loads the Tally rows
// (T05, T06), the app indent / PO lines, galvanising + outside job-work challans and the rate contracts,
// and runs the pure matching in src/lib/finance/reconcile.ts. Nothing is written except remarks.

const dec = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const today = () => new Date().toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;

export async function reconSettings(): Promise<ReconSettingsInput> {
  const s = await prisma.reconSettings.findUnique({ where: { id: 1 } });
  if (!s) return DEFAULT_RECON;
  return { qtyTolPct: s.qtyTolPct.toNumber(), rateTolPct: s.rateTolPct.toNumber(), poWaitDays: s.poWaitDays, jwWaitDays: s.jwWaitDays };
}

export async function saveReconSettings(input: Record<string, unknown>, user: AuthUser) {
  const num = (k: keyof ReconSettingsInput, max: number) => {
    const v = Number(input[k]);
    if (!Number.isFinite(v) || v < 0 || v > max) throw new UserError(`${k} must be between 0 and ${max}.`);
    return v;
  };
  const next = { qtyTolPct: num('qtyTolPct', 50), rateTolPct: num('rateTolPct', 50), poWaitDays: Math.round(num('poWaitDays', 365)), jwWaitDays: Math.round(num('jwWaitDays', 365)) };
  const old = await reconSettings();
  await prisma.reconSettings.upsert({ where: { id: 1 }, create: { id: 1, ...next, updatedByName: user.name }, update: { ...next, updatedByName: user.name, updatedAt: new Date() } });
  await prisma.editLog.create({ data: { tableName: 'recon_settings', recordId: 1, fieldName: 'ALL_FIELDS', oldValue: JSON.stringify(old), newValue: JSON.stringify(next), ...auditUser(user) } });
  return next;
}

/** Remark on an exception (EXPLAINED = accounts have checked it; REOPENED = flag it again). */
export async function addReconNote(key: unknown, status: unknown, remark: unknown, user: AuthUser) {
  const k = String(key ?? '').trim().slice(0, 500);
  const st = String(status ?? 'EXPLAINED').toUpperCase();
  const rm = String(remark ?? '').trim().slice(0, 500);
  if (!k) throw new UserError('Exception missing.');
  if (!['EXPLAINED', 'REOPENED'].includes(st)) throw new UserError('Status must be EXPLAINED or REOPENED.');
  if (!rm) throw new UserError('A remark is required.');
  const n = await prisma.reconExceptionNote.create({ data: { exceptionKey: k, status: st, remark: rm, createdByName: user.name } });
  await prisma.editLog.create({ data: { tableName: 'recon_exception_notes', recordId: n.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ key: k, status: st, remark: rm }), ...auditUser(user) } });
  return { id: n.id };
}

export async function getReconciliation(): Promise<ReconView> {
  const asOf = today();
  const [loaded, settings] = await Promise.all([tallyLoaded(), reconSettings()]);
  const drill: Record<string, ReconDrill> = {};
  const view: ReconView = { asOf, settings, loaded: { T05: loaded.T05, T06: loaded.T06, T01: loaded.T01 }, purchase: null, jobwork: null, sales: null, drill, notes: {} };
  if (!loaded.T05 && !loaded.T06 && !loaded.T01) return view;

  // Tally party names linked on Accounts > Tally party names (Puja 06-12-2026): used before the name-spelling match.
  const [mappedName, mappedId] = await Promise.all([partyResolver(), partyIdMap()]);
  const { tallyLinkCounts } = await import('./tallyLinks');
  view.linkCounts = await tallyLinkCounts();
  const notes = await prisma.reconExceptionNote.findMany({ orderBy: { createdAt: 'asc' } });
  for (const n of notes) view.notes[n.exceptionKey] = { status: n.status, remark: n.remark, by: n.createdByName, at: n.createdAt.toISOString() };

  if (loaded.T01) {
    // Tally sales ↔ app invoices (user 05-12-2026): matched by invoice no.; amount / kg beyond tolerance, missing both ways.
    const [inv, sales] = await Promise.all([
      prisma.invoice.findMany({ select: { id: true, orderId: true, invoiceNo: true, invoiceDate: true, taxableAmount: true, wtKg: true, order: { select: { poNumber: true } } } }),
      prisma.tlSales.findMany({ select: { id: true, voucherNo: true, voucherDate: true, partyName: true, taxableValue: true, qty: true, uom: true } }),
    ]);
    view.sales = reconcileSales(
      inv.map((i) => ({ id: i.id, orderId: i.orderId, poNumber: i.order.poNumber, invoiceNo: i.invoiceNo, date: ymd(i.invoiceDate)!, amount: dec(i.taxableAmount), kg: dec(i.wtKg) })),
      sales.map((t) => ({ id: String(t.id), voucherNo: t.voucherNo, date: ymd(t.voucherDate)!, party: t.partyName, amount: dec(t.taxableValue), kg: qtyToKg(dec(t.qty), t.uom) })),
      settings,
      asOf,
    );
  }
  if (loaded.T05) {
    const [lines, tally] = await Promise.all([
      prisma.rmIndentLine.findMany({
        where: { orderedToKind: { in: ['SUPPLIER', 'LOCAL_PURCHASE'] }, indent: { status: { not: 'CANCELLED' } } },
        select: { id: true, sectionKey: true, sectionLabel: true, barLengthMm: true, bars: true, bufferBars: true, orderedBars: true, kgPerM: true, wtKg: true, orderedToName: true, orderRef: true, orderDate: true, orderedAt: true, orderRate: true, indent: { select: { indentNo: true, orderId: true, order: { select: { poNumber: true } } } } },
      }),
      prisma.tlPurchase.findMany({ omit: { raw: true }, orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }] }),
    ]);
    const app: AppPoLine[] = lines.map((l) => {
      const kgm = dec(l.kgPerM);
      const bars = l.orderedBars ?? l.bars + l.bufferBars;
      const kg = kgm !== null ? (bars * l.barLengthMm * kgm) / 1000 : (dec(l.wtKg) ?? 0);
      return { id: l.id, orderId: l.indent.orderId, poNumber: l.indent.order.poNumber, indentNo: l.indent.indentNo, ref: l.orderRef, refDate: ymd(l.orderDate) ?? ymd(l.orderedAt), vendor: l.orderedToName, sectionKey: l.sectionKey, sectionLabel: l.sectionLabel, kg, rate: dec(l.orderRate) };
    });
    const rows: TallyPurchaseRow[] = tally.map((p) => ({ id: String(p.id), date: ymd(p.voucherDate)!, voucherNo: p.voucherNo, party: mappedName(p.partyName), ref: p.orderRef, item: p.itemName ?? p.ledgerName, qtyKg: qtyToKg(dec(p.qty), p.uom), amount: dec(p.amount), isRm: purchaseHead(p) === 'RM' }));
    view.purchase = reconcilePurchase(app, rows, settings, asOf);
    for (const a of app) drill[`A:${a.id}`] = { side: 'APP', label: `Indent ${a.indentNo} – ${a.sectionLabel ?? a.sectionKey}${a.ref ? ` · PO ${a.ref}` : ' · no PO ref'}`, date: a.refDate, party: a.vendor, qty: r2(a.kg), rate: a.rate, amount: a.rate === null ? null : r2(a.kg * a.rate), href: `/orders/${a.orderId}?tab=indent`, order: a.poNumber };
    for (const t of rows) drill[`T:tl_purchase:${t.id}`] = { side: 'TALLY', label: `Purchase ${t.voucherNo ?? ''} – ${t.item ?? ''}${t.ref ? ` · ref ${t.ref}` : ''}`, date: t.date, party: t.party, qty: t.qtyKg, rate: t.qtyKg ? r2((t.amount ?? 0) / t.qtyKg) : null, amount: t.amount, href: tallyHref('tl_purchase', BigInt(t.id)), order: null };
  }

  if (loaded.T06) {
    const [galv, outside, tally, parties, aliases, contracts] = await Promise.all([
      // Rule 227: inspection-backfill galvanising lots (BF-IC…) record work billed in Tally long ago – never a movement to charge.
      prisma.galvChallan.findMany({ where: { NOT: { challanNo: { startsWith: BACKFILL_NO_PREFIX, mode: 'insensitive' } } }, select: { id: true, orderId: true, challanNo: true, direction: true, challanDate: true, jobWorker: true, vendorId: true, blackWtKg: true, galvWtKg: true, order: { select: { poNumber: true } }, lines: { select: { pieces: true } } } }),
      prisma.outsideChallan.findMany({ where: { kind: 'JOB_WORK' }, select: { id: true, challanNo: true, direction: true, partyId: true, partyName: true, partyRef: true, challanDate: true, lines: { select: { qty: true, weightKg: true, card: { select: { orderId: true, poNumber: true, process: true } } } } } }),
      prisma.tlJobwork.findMany({ omit: { raw: true }, orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }] }),
      prisma.partyMaster.findMany({ select: { id: true, name: true } }),
      prisma.partyAlias.findMany({ select: { partyId: true, alias: true } }),
      prisma.vendorRateContract.findMany({ select: { partyId: true, process: true, rateBasis: true, rate: true, effectiveFrom: true, validTo: true, item: true } }),
    ]);
    const byName = new Map<string, number>();
    for (const p of parties) if (normParty(p.name)) byName.set(normParty(p.name), p.id);
    for (const a of aliases) if (normParty(a.alias) && !byName.has(normParty(a.alias))) byName.set(normParty(a.alias), a.partyId);
    const partyOf = (name: string | null | undefined) => (name ? (byName.get(normParty(name)) ?? null) : null);
    const moves: AppJobMove[] = [
      ...galv.map((g) => {
        const dir = g.direction.toUpperCase() === 'IN' ? 'IN' : 'OUT';
        const kg = dir === 'IN' ? (dec(g.galvWtKg) ?? dec(g.blackWtKg)) : dec(g.blackWtKg);
        return { id: `G:${g.id}`, kind: 'GALV' as const, direction: dir as 'IN' | 'OUT', challanNo: g.challanNo, partyRef: null, date: ymd(g.challanDate)!, party: g.jobWorker, partyId: g.vendorId ?? partyOf(g.jobWorker), orderIds: [g.orderId], poNumbers: [g.order.poNumber], kg, pieces: g.lines.length ? g.lines.reduce((a, l) => a + l.pieces, 0) : null, process: 'GALVANISING' };
      }),
      ...outside.map((o) => {
        const dir = o.direction.toUpperCase() === 'IN' ? 'IN' : 'OUT';
        const cards = o.lines.map((l) => l.card).filter((c): c is NonNullable<typeof c> => !!c);
        return {
          id: `O:${o.id}`, kind: 'OUTSIDE' as const, direction: dir as 'IN' | 'OUT', challanNo: o.challanNo, partyRef: o.partyRef, date: ymd(o.challanDate)!, party: o.partyName, partyId: o.partyId ?? partyOf(o.partyName),
          orderIds: [...new Set(cards.map((c) => c.orderId))], poNumbers: [...new Set(cards.map((c) => c.poNumber))],
          kg: o.lines.some((l) => l.weightKg === null) ? null : o.lines.reduce((a, l) => a + (dec(l.weightKg) ?? 0), 0), pieces: o.lines.reduce((a, l) => a + l.qty, 0), process: cards[0]?.process ?? 'OUTSIDE JOB WORK',
        };
      }),
    ];
    const rows: TallyJobRow[] = tally.map((j) => ({ id: String(j.id), date: ymd(j.voucherDate)!, voucherNo: j.voucherNo, party: j.partyName, partyId: (j.partyName ? mappedId.get(j.partyName.trim().toUpperCase()) : undefined) ?? partyOf(j.partyName), challanNo: j.challanNo, ref: j.orderRef, process: j.process ?? j.itemName, qtyKg: dec(j.qtyKg), amount: dec(j.amount) }));
    const jc: JobContract[] = contracts.map((c) => ({ partyId: c.partyId, process: c.process ?? (/galv|hdg/i.test(c.item) ? 'GALVANISING' : null), rateBasis: c.rateBasis, rate: c.rate.toNumber(), effectiveFrom: ymd(c.effectiveFrom)!, validTo: ymd(c.validTo) }));
    view.jobwork = reconcileJobwork(moves, rows, jc, settings, asOf);
    for (const m of moves) drill[`A:${m.id}`] = { side: 'APP', label: `${m.kind === 'GALV' ? 'Galv' : 'Outside'} challan ${m.challanNo} (${m.direction})${m.partyRef ? ` · party ref ${m.partyRef}` : ''}`, date: m.date, party: m.party, qty: m.kg, rate: null, amount: null, href: m.kind === 'GALV' ? `/orders/${m.orderIds[0]}?tab=galv` : '/production/outside', order: m.poNumbers.join(', ') || null };
    for (const t of rows) drill[`T:tl_jobwork:${t.id}`] = { side: 'TALLY', label: `Job work ${t.voucherNo ?? ''}${t.challanNo ? ` · challan ${t.challanNo}` : ''}${t.process ? ` – ${t.process}` : ''}`, date: t.date, party: t.party, qty: t.qtyKg, rate: t.qtyKg ? r2((t.amount ?? 0) / t.qtyKg) : null, amount: t.amount, href: tallyHref('tl_jobwork', BigInt(t.id)), order: null };
  }
  return view;
}
