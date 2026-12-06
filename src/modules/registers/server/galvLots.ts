import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { partyKey } from '@/lib/legacy/masters';
import {
  contractZincPct,
  galvaniserBalances,
  linkProblems,
  lotFigures,
  proposeSplit,
  type GalvaniserBalance,
  type LotFigures,
  type ZincRateRow,
} from '@/lib/registers/galvLots';
import { requireVendor } from '@/modules/vendor/server/master';
import { assertGalvaniserAllowed } from '@/modules/vendor/server/galvOptions';
import { d10, logEdit, numOf, obj, optNum, reqDate, reqNum, str, type Input } from './parse';

// Galvanising lots (OUT challan = lot, IN challans linked with black / galv kg) and zinc issued by us,
// per galvaniser (Puja / Satya 01-12-2026). Logic in src/lib/registers/galvLots.ts.

export interface LotLinkView {
  id: number;
  inId: number;
  inChallanNo: string;
  inDate: string;
  blackKg: number;
  galvKg: number | null;
  pieces: number | null;
  remarks: string | null;
}
export interface LotView {
  id: number;
  orderId: number;
  poNumber: string;
  challanNo: string;
  date: string;
  partyId: number | null;
  party: string;
  lotZincPct: number | null;
  /** LOT (typed on the lot) | MASTER (Costing Master GALV_ZINC_PCT) | null */
  pctSource: 'LOT' | 'MASTER' | null;
  pctNote: string | null;
  figures: LotFigures;
  links: LotLinkView[];
}
export interface InChallanView {
  id: number;
  orderId: number;
  poNumber: string;
  challanNo: string;
  date: string;
  partyId: number | null;
  party: string;
  galvWtKg: number | null;
  blackWtKg: number | null;
  linkedGalvKg: number;
  linkedBlackKg: number;
  lots: number;
}
export interface ZincIssueView {
  id: number;
  date: string;
  partyId: number;
  party: string;
  kg: number;
  rate: number | null;
  outChallanId: number | null;
  lotLabel: string | null;
  lotRef: string | null;
  docNo: string | null;
  remarks: string | null;
  createdByName: string | null;
}
export interface GalvOverview {
  lots: LotView[];
  ins: InChallanView[];
  balances: GalvaniserBalance[];
  zincIssues: ZincIssueView[];
  galvanisers: { id: number; name: string }[];
}

async function zincRates(): Promise<ZincRateRow[]> {
  const rows = await prisma.costRate.findMany({ where: { kind: 'GALV_ZINC_PCT', withdrawnAt: null }, select: { subject: true, value: true, effectiveFrom: true } });
  return rows.map((r) => ({ subject: r.subject, value: r.value.toNumber(), effectiveFrom: d10(r.effectiveFrom)! }));
}

export async function galvOverview(money: boolean): Promise<GalvOverview> {
  const [challans, links, issues, rates, parties] = await Promise.all([
    prisma.galvChallan.findMany({
      orderBy: [{ challanDate: 'asc' }, { id: 'asc' }],
      select: { id: true, orderId: true, challanNo: true, direction: true, challanDate: true, jobWorker: true, vendorId: true, blackWtKg: true, galvWtKg: true, contractZincPct: true, order: { select: { poNumber: true } } },
    }),
    prisma.galvLotLink.findMany({ orderBy: { id: 'asc' } }),
    prisma.zincIssue.findMany({ orderBy: [{ issueDate: 'desc' }, { id: 'desc' }] }),
    zincRates(),
    prisma.partyMaster.findMany({ where: { vendorCode: { not: null }, vendorTypes: { hasSome: ['GALVANISER', 'JOB_WORKER'] } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  const vendorIds = [...new Set(challans.map((c) => c.vendorId).filter((v): v is number => v !== null))];
  const extra = await prisma.partyMaster.findMany({ where: { id: { in: [...vendorIds, ...issues.map((z) => z.partyId)] } }, select: { id: true, name: true } });
  const names = new Map<number, string>([...parties, ...extra].map((p) => [p.id, p.name]));
  const partyOf = (c: { vendorId: number | null; jobWorker: string | null }) => (c.vendorId !== null ? names.get(c.vendorId) ?? c.jobWorker ?? '' : c.jobWorker ?? '');
  const byId = new Map(challans.map((c) => [c.id, c]));

  const lots: LotView[] = challans
    .filter((c) => c.direction === 'OUT')
    .map((c) => {
      const my = links.filter((l) => l.outChallanId === c.id);
      const party = partyOf(c);
      const typed = numOf(c.contractZincPct);
      const master = typed === null ? contractZincPct(party, rates, d10(c.challanDate)!) : null;
      const pct = typed ?? master?.pct ?? null;
      const figures = lotFigures(numOf(c.blackWtKg) ?? 0, pct, my.map((l) => ({ outId: l.outChallanId, inId: l.inChallanId, blackKg: l.blackKg.toNumber(), galvKg: numOf(l.galvKg) })));
      return {
        id: c.id,
        orderId: c.orderId,
        poNumber: c.order.poNumber,
        challanNo: c.challanNo,
        date: d10(c.challanDate)!,
        partyId: c.vendorId,
        party,
        lotZincPct: typed,
        pctSource: typed !== null ? 'LOT' : master?.pct !== null && master?.pct !== undefined ? 'MASTER' : null,
        pctNote: typed === null ? (master?.note ?? null) : null,
        figures,
        links: my.map((l) => {
          const i = byId.get(l.inChallanId);
          return { id: l.id, inId: l.inChallanId, inChallanNo: i?.challanNo ?? '?', inDate: d10(i?.challanDate) ?? '', blackKg: l.blackKg.toNumber(), galvKg: numOf(l.galvKg), pieces: l.pieces, remarks: l.remarks };
        }),
      } satisfies LotView;
    });

  const ins: InChallanView[] = challans
    .filter((c) => c.direction === 'IN')
    .map((c) => {
      const my = links.filter((l) => l.inChallanId === c.id);
      return {
        id: c.id,
        orderId: c.orderId,
        poNumber: c.order.poNumber,
        challanNo: c.challanNo,
        date: d10(c.challanDate)!,
        partyId: c.vendorId,
        party: partyOf(c),
        galvWtKg: numOf(c.galvWtKg),
        blackWtKg: numOf(c.blackWtKg),
        linkedGalvKg: Math.round(my.reduce((s, l) => s + (numOf(l.galvKg) ?? 0), 0) * 1000) / 1000,
        linkedBlackKg: Math.round(my.reduce((s, l) => s + l.blackKg.toNumber(), 0) * 1000) / 1000,
        lots: my.length,
      };
    });

  const lotLabel = new Map(lots.map((l) => [l.id, `${l.challanNo} (${l.date}, PO ${l.poNumber})`]));
  const balances = galvaniserBalances(
    lots.map((l) => ({ partyId: l.partyId, party: l.party, figures: l.figures })),
    issues.map((z) => ({ partyId: z.partyId, kg: z.kg.toNumber(), rate: numOf(z.rate) })),
    names,
  ).map((b) => (money ? b : { ...b, zincIssuedRs: null }));
  return {
    lots: lots.reverse(),
    ins: ins.reverse(),
    balances,
    zincIssues: issues.map((z) => ({
      id: z.id,
      date: d10(z.issueDate)!,
      partyId: z.partyId,
      party: names.get(z.partyId) ?? `#${z.partyId}`,
      kg: z.kg.toNumber(),
      rate: money ? numOf(z.rate) : null,
      outChallanId: z.outChallanId,
      lotLabel: z.outChallanId ? lotLabel.get(z.outChallanId) ?? null : null,
      lotRef: z.lotRef,
      docNo: z.docNo,
      remarks: z.remarks,
      createdByName: z.createdByName,
    })),
    galvanisers: parties,
  };
}

/** Proposal for an IN challan: its galvanised kg spread over the galvaniser's open lots, oldest first. */
export async function proposeLotSplit(inId: number) {
  const ov = await galvOverview(false);
  const inn = ov.ins.find((i) => i.id === inId);
  if (!inn) throw new UserError('IN challan not found.');
  const left = (inn.galvWtKg ?? 0) - inn.linkedGalvKg;
  if (left <= 0) return [];
  const key = partyKey(inn.party);
  const open = ov.lots
    .filter((l) => (inn.partyId !== null && l.partyId !== null ? l.partyId === inn.partyId : partyKey(l.party) === key) && l.figures.balanceBlackKg > 0 && l.date <= inn.date)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  return proposeSplit(
    left,
    open.map((l) => ({ outId: l.id, balanceBlackKg: l.figures.balanceBlackKg, zincPct: l.figures.contractZincPct })),
  );
}

async function challanForLink(tx: Prisma.TransactionClient, id: number) {
  const c = await tx.galvChallan.findUnique({ where: { id }, select: { id: true, direction: true, challanNo: true, jobWorker: true, vendorId: true, blackWtKg: true, galvWtKg: true } });
  if (!c) throw new UserError('Challan not found.');
  const name = c.vendorId !== null ? (await tx.partyMaster.findUnique({ where: { id: c.vendorId }, select: { name: true } }))?.name ?? c.jobWorker : c.jobWorker;
  return { ...c, partyKey: partyKey(name) };
}

/** Link an IN challan (trip) to a lot (OUT challan) with the black kg returned and galvanised kg received. */
export async function addLotLink(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const outId = Number(i.outChallanId);
  const inId = Number(i.inChallanId);
  if (!Number.isInteger(outId) || !Number.isInteger(inId)) throw new UserError('Choose the lot (OUT challan) and the IN challan.');
  const blackKg = reqNum(i.blackKg, 'Black kg returned', { max: 1e7 });
  const galvKg = optNum(i.galvKg, 'Galvanised kg', { max: 1e7 });
  const pieces = optNum(i.pieces, 'Pieces', { max: 1e7 });
  return prisma.$transaction(async (tx) => {
    // one save at a time per lot (the over-return check and the insert must not interleave)
    await tx.$queryRaw(Prisma.sql`SELECT id FROM galv_challans WHERE id IN (${outId}, ${inId}) ORDER BY id FOR UPDATE`);
    const [out, inn] = await Promise.all([challanForLink(tx, outId), challanForLink(tx, inId)]);
    if (await tx.galvLotLink.findUnique({ where: { outChallanId_inChallanId: { outChallanId: outId, inChallanId: inId } } })) throw new UserError('This IN challan is already linked to the lot – delete the link to change it.');
    const [lb, lg] = await Promise.all([
      tx.galvLotLink.aggregate({ where: { outChallanId: outId }, _sum: { blackKg: true } }),
      tx.galvLotLink.aggregate({ where: { inChallanId: inId }, _sum: { galvKg: true } }),
    ]);
    const problems = linkProblems(
      { blackKg, galvKg },
      { blackSentKg: numOf(out.blackWtKg), linkedBlackKg: numOf(lb._sum.blackKg) ?? 0, direction: out.direction, partyKey: out.partyKey },
      { galvWtKg: numOf(inn.galvWtKg), linkedGalvKg: numOf(lg._sum.galvKg) ?? 0, direction: inn.direction, partyKey: inn.partyKey },
    );
    if (problems.length) throw new UserError(problems.join(' '));
    const row = await tx.galvLotLink.create({ data: { outChallanId: outId, inChallanId: inId, blackKg, galvKg, pieces: pieces === null ? null : Math.round(pieces), remarks: str(i.remarks, 300), createdByName: user.name } });
    await logEdit(tx, user, 'galv_lot_links', row.id, 'CREATED', null, { lot: out.challanNo, in: inn.challanNo, blackKg, galvKg });
    return { id: row.id };
  });
}

export async function deleteLotLink(id: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const row = await tx.galvLotLink.findUnique({ where: { id } });
    if (!row) throw new UserError('Link not found.');
    await tx.galvLotLink.delete({ where: { id } });
    await logEdit(tx, user, 'galv_lot_links', id, 'DELETED', { ...row, blackKg: row.blackKg.toNumber(), galvKg: numOf(row.galvKg) }, null);
    return { id };
  });
}

/** Contract zinc % typed on a lot (blank = Costing Master GALV_ZINC_PCT of the galvaniser). */
export async function setLotZincPct(outId: number, raw: unknown, user: AuthUser) {
  const pct = optNum(raw, 'Contract zinc %', { max: 30 });
  return prisma.$transaction(async (tx) => {
    const c = await tx.galvChallan.findUnique({ where: { id: outId }, select: { direction: true, contractZincPct: true } });
    if (!c || c.direction !== 'OUT') throw new UserError('Lot (OUT challan) not found.');
    await tx.galvChallan.update({ where: { id: outId }, data: { contractZincPct: pct } });
    await logEdit(tx, user, 'galv_challans', outId, 'contract_zinc_pct', numOf(c.contractZincPct), pct);
    return { id: outId };
  });
}

/** Zinc issued by us to a galvaniser (kg; rate Rs/kg optional; against a lot or a reference). */
export async function addZincIssue(raw: unknown, user: AuthUser) {
  const i: Input = obj(raw);
  const issueDate = reqDate(i.issueDate, 'Issue date');
  const kg = reqNum(i.kg, 'Zinc kg', { max: 1e6, allowNegative: true });
  if (kg === 0) throw new UserError('Zinc kg cannot be 0 (use a negative kg for zinc returned).');
  const rate = optNum(i.rate, 'Zinc rate (Rs/kg)', { max: 10000 });
  const outChallanId = i.outChallanId === null || i.outChallanId === undefined || i.outChallanId === '' ? null : Number(i.outChallanId);
  return prisma.$transaction(async (tx) => {
    const vendor = await requireVendor(tx, i.partyId, ['GALVANISER', 'JOB_WORKER'], 'Galvaniser');
    // Fix 20: zinc goes only to a galvaniser with a GI master contract (Admin: any). Returns (negative kg) always allowed.
    if (kg > 0) await assertGalvaniserAllowed(vendor.id, user.role, issueDate.toISOString().slice(0, 10), tx);
    if (outChallanId !== null) {
      const c = await tx.galvChallan.findUnique({ where: { id: outChallanId }, select: { direction: true, vendorId: true } });
      if (!c || c.direction !== 'OUT') throw new UserError('Lot (OUT challan) not found.');
      if (c.vendorId !== null && c.vendorId !== vendor.id) throw new UserError('The lot belongs to another galvaniser.');
      // One zinc issue per lot (05-12-2026: no duplicate entry); a return (negative kg) is a separate entry.
      if (kg > 0) {
        const had = await tx.zincIssue.findFirst({ where: { outChallanId, kg: { gt: 0 } }, select: { id: true } });
        if (had) throw new UserError(`Zinc for this lot is already issued (#${had.id}). Not entered again – correct that entry instead.`);
      }
    }
    const row = await tx.zincIssue.create({
      data: { issueDate, partyId: vendor.id, kg, rate, outChallanId, lotRef: str(i.lotRef, 100), docNo: str(i.docNo, 100), remarks: str(i.remarks, 300), createdByName: user.name },
    });
    await logEdit(tx, user, 'zinc_issues', row.id, 'CREATED', null, { date: d10(issueDate), party: vendor.id, kg, rate, outChallanId });
    return { id: row.id };
  });
}

export async function deleteZincIssue(id: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const row = await tx.zincIssue.findUnique({ where: { id } });
    if (!row) throw new UserError('Zinc issue not found.');
    await tx.zincIssue.delete({ where: { id } });
    await logEdit(tx, user, 'zinc_issues', id, 'DELETED', { date: d10(row.issueDate), party: row.partyId, kg: row.kg.toNumber(), rate: numOf(row.rate) }, null);
    return { id };
  });
}

