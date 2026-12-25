import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { planBars, sortOpen, type BarPatternOut, type CutPlanOut } from '@/lib/planning/dailyPlan';
import {
  capGroups, defaultWindow, fillOffcuts, groupReceiptBars, lotClass, nextWorkingDay, offcutTag, receiptMarker, shortBarFits, tagsOf, type BarGroup, type LotClass,
} from '@/lib/planning/receiptPlan';
import { PRIORITY_LABEL } from '@/lib/planning/prodStages';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { getPlanSettings } from '@/modules/settings/server';
import { lotShares } from '@/modules/rm/server/lotAllocationRead';
import { audit } from '@/modules/rm/server/common';
import { markGates } from '@/modules/drawingValidation/server/service';
import { orderPriorities, type OrderPriority } from './priority';
import { appBaseUrl, attachPartDrawings, barStock, bomIssueRows, cardContext, lockPlans, openDemand, writeCard, type Demand } from './dailyPlan';
import type { ApprovalNeed, LotDecisionRow, ReceiptLotRow, ReceiptPlanGroup, ReceiptPlanOrder, ReceiptPlanPreview } from '../dailyPlanTypes';

// Plan from received material (Puja 06-12-2026, points 3 / 4 / 6 + offcut use + other orders on approval).
//
//  Receipts of a vendor in a date range -> their lots (OK lots first, then short / over lots decided Use / Debit note;
//  lots waiting for a decision and rejected lots are never planned) -> lot shares per order (lotShares; null = Free)
//  -> ONE combined plan in order priority (cards common per section + bar length, Puja 21-12-2026), against each order's BOM with the measured bar lengths:
//    1. each receipt order cuts its own share of bars;
//    2. Free bars and bars an order did not need go to the receipt orders by priority;
//    3. remnants of planned bars take pieces of orders with manufacturing clearance (MC) received and no indent / RM
//       ordered for that section ("Offcut use – <PO> <mark> (no indent yet)"), never a whole bar;
//    4. bars still spare go to other orders only after Puja approves (approval_requests PLAN_EXTRA_ORDERS + WhatsApp).
//  Orders with a Draft BOM are planned "Provisional" (bars kept for them) and get no cards until the BOM is validated.
//  Cards: dated the next working day, one card per order + section + bar length; release rules unchanged.

const sql = Prisma.sql;
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const day = (d: Date) => d.toISOString().slice(0, 10);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export interface ReceiptPlanParams {
  vendorId: number | null;
  from: string;
  to: string;
}

export function parseParams(i: unknown): ReceiptPlanParams {
  const o = (i && typeof i === 'object' ? i : {}) as Record<string, unknown>;
  const w = defaultWindow(istToday(), 2);
  const from = isDate(o.from) ? o.from : w.from;
  const to = isDate(o.to) ? o.to : w.to;
  if (from > to) throw new UserError('From date is after To date.');
  const v = Number(o.vendorId);
  return { vendorId: Number.isInteger(v) && v > 0 ? v : null, from, to };
}

type Role = 'RECEIPT' | 'OFFCUT' | 'APPROVED';

/** One card group under construction: owner order + section + bar length. */
interface Group {
  ownerId: number;
  sectionKey: string;
  barLengthMm: number;
  patterns: BarPatternOut[];
  barsUsed: number;
  alloc: Map<string, number>;
  lines: Map<string, Demand>;
  tags: Map<string, string>;
}

/**
 * Common cards (Puja 21-12-2026: "wo bhi isi m aega" – received-material plans make section-wise cards like the Daily
 * Plan): the order shares are still planned order by order (lot shares, priority), then every group of the same section
 * + bar length becomes ONE card; each cut keeps its PO + mark tag. Owner = the highest-priority order on the card.
 */
function commonGroups(gs: Group[], rank: (id: number) => number): (Group & { owners: number[] })[] {
  const m = new Map<string, Group & { owners: number[] }>();
  for (const g of [...gs].sort((a, b) => rank(a.ownerId) - rank(b.ownerId) || a.ownerId - b.ownerId)) {
    const k = `${g.sectionKey}|${g.barLengthMm}`;
    const c = m.get(k);
    if (!c) {
      m.set(k, { ...g, alloc: new Map(g.alloc), lines: new Map(g.lines), tags: new Map(g.tags), patterns: [...g.patterns], owners: [g.ownerId] });
      continue;
    }
    c.patterns.push(...g.patterns);
    c.barsUsed += g.barsUsed;
    if (!c.owners.includes(g.ownerId)) c.owners.push(g.ownerId);
    for (const [key, n] of g.alloc) c.alloc.set(key, (c.alloc.get(key) ?? 0) + n);
    for (const [key, d] of g.lines) c.lines.set(key, d);
    for (const [key, t] of g.tags) c.tags.set(key, t);
  }
  return [...m.values()].sort((a, b) => a.sectionKey.localeCompare(b.sectionKey) || b.barLengthMm - a.barLengthMm);
}

interface Computed {
  preview: ReceiptPlanPreview;
  groups: Group[];
  prio: Map<number, OrderPriority>;
  labels: Map<string, { label: string; kgPerM: number | null }>;
  bomStatus: Map<number, string>;
  rank: (id: number) => number;
}

/** Approved PLAN_EXTRA_ORDERS pieces (bom piece id -> pcs) of this plan date + filter. */
async function approvedExtras(planDate: string, p: ReceiptPlanParams, extra: { bomPieceId: number; pcs: number }[] = []) {
  const rows = await prisma.approvalRequest.findMany({ where: { type: 'PLAN_EXTRA_ORDERS' }, orderBy: { id: 'desc' }, take: 200, select: { id: true, status: true, summary: true, payload: true } }).catch(() => []);
  const mine = rows.filter((r) => {
    const x = (r.payload ?? {}) as Record<string, unknown>;
    return x.planDate === planDate && (Number(x.vendorId) || null) === p.vendorId && x.from === p.from && x.to === p.to;
  });
  const allowed = new Map<string, number>();
  const add = (id: number, pcs: number) => id > 0 && pcs > 0 && allowed.set(String(id), (allowed.get(String(id)) ?? 0) + pcs);
  for (const r of mine.filter((r) => r.status === 'APPROVED')) for (const it of ((r.payload as Record<string, unknown>).items as Record<string, unknown>[]) ?? []) add(Number(it.bomPieceId), Number(it.pcs));
  for (const it of extra) add(it.bomPieceId, it.pcs);
  return { allowed, requests: mine.map((r) => ({ id: r.id, status: r.status, summary: r.summary ?? '' })) };
}

/**
 * Orders with MC (manufacturing clearance) received and a BOM. MC = the order's MC register (Puja 10-12-2026): a recorded
 * MC, or one named in its documents / mails still to confirm (an MC document without its no. counted before as well).
 */
async function mcOrders(exclude: number[]): Promise<number[]> {
  const rows = await prisma
    .$queryRaw<{ id: number }[]>(sql`SELECT o.id FROM orders o
      WHERE o.cancel_status IS NULL ${exclude.length ? sql`AND o.id NOT IN (${Prisma.join(exclude)})` : sql``}
        AND EXISTS (SELECT 1 FROM bom_uploads u WHERE u.order_id = o.id)`)
    .catch(() => []);
  const { orderMcMap } = await import('@/modules/orders/server/mfgClearance');
  const mc = await orderMcMap(rows.map((r) => r.id));
  return rows.filter((r) => (mc.get(r.id)?.state ?? 'PENDING') !== 'PENDING').map((r) => r.id);
}

/** order|section pairs with an indent line actually ordered (Draft / Issued indent, ordered-to set or PO ref). */
async function orderedSections(orderIds: number[], sections: string[]): Promise<Set<string>> {
  if (!orderIds.length || !sections.length) return new Set();
  const rows = await prisma
    .$queryRaw<{ orderId: number; sectionKey: string }[]>(sql`SELECT DISTINCT i.order_id AS "orderId", l.section_key AS "sectionKey"
      FROM rm_indent_lines l JOIN rm_indents i ON i.id = l.indent_id
      WHERE i.status IN ('DRAFT', 'ISSUED') AND i.order_id IN (${Prisma.join(orderIds)}) AND l.section_key IN (${Prisma.join(sections)})
        AND (l.ordered_to_kind <> 'NOT_ORDERED' OR l.order_ref IS NOT NULL)`)
    .catch(() => []);
  return new Set(rows.map((r) => `${r.orderId}|${r.sectionKey}`));
}

async function vendorList() {
  const { rmVendors } = await import('@/modules/stores/server/inward');
  return rmVendors().catch(() => [] as { id: number; name: string }[]);
}

/** The combined plan. `forCards`: offcut / extra pieces only from validated BOMs (cards rule). */
/** owner order | section -> orders whose pieces the merged plan put on the owner's bars (and the reverse). */
async function clubPartners(orderIds: number[]): Promise<Map<string, Set<number>>> {
  const out = new Map<string, Set<number>>();
  if (!orderIds.length) return out;
  const inds = await prisma.rmIndent.findMany({ where: { orderId: { in: orderIds }, status: 'ISSUED' }, select: { orderId: true, indentNo: true, plan: true } });
  type P = { patterns?: { sectionKey?: string; forOthers?: { indentNo: string }[] }[]; clubbed?: { sectionKey: string; fromOthers?: { homeIndent: string }[] }[] };
  const want = new Map<string, Set<string>>();
  for (const i of inds) {
    const pl = (i.plan ?? {}) as P;
    for (const pt of pl.patterns ?? []) for (const f of pt.forOthers ?? []) if (pt.sectionKey) want.set(`${i.orderId}|${pt.sectionKey}`, (want.get(`${i.orderId}|${pt.sectionKey}`) ?? new Set()).add(f.indentNo));
    for (const c of pl.clubbed ?? []) for (const f of c.fromOthers ?? []) want.set(`${i.orderId}|${c.sectionKey}`, (want.get(`${i.orderId}|${c.sectionKey}`) ?? new Set()).add(f.homeIndent));
  }
  const nos = [...new Set([...want.values()].flatMap((x) => [...x]))];
  if (!nos.length) return out;
  const byNo = new Map((await prisma.rmIndent.findMany({ where: { indentNo: { in: nos } }, select: { indentNo: true, orderId: true } })).map((r) => [r.indentNo, r.orderId]));
  for (const [k, set] of want) {
    const ids = new Set([...set].map((n) => byNo.get(n)).filter((x): x is number => !!x && x !== Number(k.split('|')[0])));
    if (ids.size) out.set(k, ids);
  }
  return out;
}

async function compute(p: ReceiptPlanParams, o: { forCards: boolean; excludePlanId: number | null; planDate: string; extra?: { bomPieceId: number; pcs: number }[] }): Promise<Computed> {
  const s = await getPlanSettings();
  const vendors = await vendorList();
  const vendorName = p.vendorId ? (vendors.find((v) => v.id === p.vendorId)?.name ?? null) : null;
  const receipts = await prisma.rmReceipt.findMany({
    where: {
      receiptDate: { gte: new Date(`${p.from}T00:00:00Z`), lte: new Date(`${p.to}T00:00:00Z`) },
      ...(p.vendorId ? { OR: [{ vendorId: p.vendorId }, ...(vendorName ? [{ vendorId: null, supplier: { equals: vendorName, mode: 'insensitive' as const } }] : [])] } : {}),
    },
    select: { id: true, receiptNo: true, receiptDate: true, supplier: true, orderId: true, order: { select: { poNumber: true } }, lots: { orderBy: { id: 'asc' } } },
    orderBy: [{ receiptDate: 'asc' }, { id: 'asc' }],
  });
  // Puja 07-12-2026: deleted lots are gone; lots waiting for delete approval are on hold (never planned).
  const delHeld = new Set(await (await import('@/modules/stores/server/entryDelete')).pendingDeleteIds(prisma, 'RM_LOT'));
  const lotRows = receipts.flatMap((r) => r.lots.filter((l) => l.decision !== 'DELETED').map((l) => ({ r, l, cls: lotClass(l.decision, l.lengthStatus) as LotClass })));
  const usable = lotRows.filter((x) => (x.cls === 'OK' || x.cls === 'DECIDED') && !delHeld.has(x.l.id));
  const shares = await lotShares(usable.map((x) => x.l.id));
  const groupsIn = groupReceiptBars(usable.map((x) => ({ lotId: x.l.id, sectionKey: x.l.sectionKey, measuredLengthMm: x.l.measuredLengthMm, cls: x.cls, shares: (shares.get(x.l.id) ?? []).map((sh) => ({ orderId: sh.orderId, bars: sh.bars })) })));
  const sections = [...new Set(groupsIn.map((g) => g.sectionKey))];
  const receiptOrders = [...new Set(groupsIn.flatMap((g) => [...g.byOrder.keys()]).filter((x): x is number => x !== null))];
  const mc = await mcOrders(receiptOrders);
  const ordered = await orderedSections(mc, sections);
  const { allowed, requests } = await approvedExtras(o.planDate, p, o.extra);

  // Demand: receipt orders (Draft BOM = provisional), offcut-use orders (Draft BOM only in the preview), others (validated).
  const [rec, off, all] = await Promise.all([
    openDemand(prisma, null, null, o.excludePlanId, undefined, { orderIds: receiptOrders, includeDraft: true }),
    openDemand(prisma, null, null, o.excludePlanId, undefined, { orderIds: mc, includeDraft: !o.forCards }),
    sections.length ? openDemand(prisma, null, null, o.excludePlanId) : Promise.resolve({ lines: [] as Demand[], draftBoms: [] }),
  ]);
  const inSec = (d: Demand) => sections.includes(d.sectionKey);
  const recLines = rec.lines.filter(inSec);
  const offLines = off.lines.filter((d) => inSec(d) && !ordered.has(`${d.orderId}|${d.sectionKey}`));
  const known = new Set([...receiptOrders, ...offLines.map((d) => d.orderId)]);
  const otherLines = all.lines.filter((d) => inSec(d) && !known.has(d.orderId));
  const ids = [...new Set([...recLines, ...offLines, ...otherLines].map((d) => d.orderId).concat(receiptOrders))];
  const prio = await orderPriorities(ids);
  const rank = (id: number) => prio.get(id)?.rank ?? 2;
  for (const l of [...recLines, ...offLines, ...otherLines]) l.priority = prio.get(l.orderId)?.rank ?? null;

  // Drawing validation gate: held marks stay off the plan (as on the normal cards).
  const gates = await markGates([...recLines, ...offLines, ...otherLines].map((d) => ({ orderId: d.orderId, markNo: d.markNo })));
  const isHeld = (d: Demand) => gates.get(`${d.orderId}|${d.markNo.trim().toUpperCase()}`)?.ok === false;
  const held = new Map<number, Set<string>>();
  for (const d of [...recLines, ...offLines]) if (isHeld(d)) held.set(d.orderId, (held.get(d.orderId) ?? new Set()).add(d.markNo));

  const warnings: string[] = [];
  // Cap at the bars still in the plant (less bars on other open plans / already cut on closed plans).
  const stock = await barStock(prisma, sections, o.excludePlanId);
  const bySecLen = new Map<string, BarGroup[]>();
  for (const g of groupsIn) bySecLen.set(`${g.sectionKey}|${g.lengthMm}`, [...(bySecLen.get(`${g.sectionKey}|${g.lengthMm}`) ?? []), g]);
  const masters = await prisma.sectionMaster.findMany({ where: { sectionKey: { in: sections } }, select: { sectionKey: true, label: true, kgPerM: true } });
  const labels = new Map(masters.map((m) => [m.sectionKey, { label: m.label, kgPerM: m.kgPerM.toNumber() }]));
  const lbl = (k: string) => labels.get(k)?.label ?? k;
  for (const [k, gs] of bySecLen) {
    const [sk, len] = k.split('|');
    const avail = stock.get(sk)?.find((b) => b.lengthMm === Number(len))?.available ?? 0;
    const cut = capGroups(gs, avail, rank);
    if (cut) warnings.push(`${lbl(sk)} ${len} mm: ${cut} bar(s) of these receipts are already on other open plans or cut – left out.`);
  }

  const taken = new Map<string, number>();
  const openOf = (d: Demand) => d.open - (taken.get(d.key) ?? 0);
  const remaining = (ls: Demand[]) => ls.filter((d) => !isHeld(d)).map((d) => ({ ...d, open: openOf(d) })).filter((d) => d.open > 0);
  const out: Group[] = [];
  const roleOf = new Map<number, Role>(receiptOrders.map((id) => [id, 'RECEIPT' as Role]));
  const lineByKey = new Map([...recLines, ...offLines, ...otherLines].map((d) => [d.key, d]));

  const record = (ownerId: number, g: BarGroup, cut: CutPlanOut, offcuts: boolean) => {
    if (!cut.pieces) return;
    let patterns = cut.patterns;
    const alloc = new Map(cut.alloc);
    const tags = tagsOf(cut);
    for (const [k, n] of cut.alloc) taken.set(k, (taken.get(k) ?? 0) + n);
    if (offcuts) {
      const offRem = remaining(offLines.filter((d) => d.sectionKey === g.sectionKey));
      if (offRem.length) {
        const f = fillOffcuts(patterns, g.lengthMm, offRem, s);
        patterns = f.patterns;
        for (const [k, n] of f.alloc) {
          alloc.set(k, (alloc.get(k) ?? 0) + n);
          taken.set(k, (taken.get(k) ?? 0) + n);
          const d = lineByKey.get(k)!;
          tags.set(k, offcutTag(worksOrderNo(d.orderId), d.markNo)); // card note: works order no. (rule 241)
          if (!roleOf.has(d.orderId)) roleOf.set(d.orderId, 'OFFCUT');
        }
      }
    }
    const lines = new Map([...alloc.keys()].map((k) => [k, lineByKey.get(k)!]));
    out.push({ ownerId, sectionKey: g.sectionKey, barLengthMm: g.lengthMm, patterns, barsUsed: cut.barsUsed, alloc, lines, tags });
  };

  // Puja 25-12-2026: cutting follows the merged (clubbed) purchase plan – bars bought on an indent that shares them with
  // another order (rule 260 / 285, plan.patterns forOthers / clubbed fromOthers) cut that order's pieces too, no approval.
  const partners = await clubPartners(receiptOrders);
  const needs: ApprovalNeed[] = [];
  for (const g of groupsIn) {
    const secRec = recLines.filter((d) => d.sectionKey === g.sectionKey);
    // 1. Own share of each receipt order (priority order).
    let spare = g.byOrder.get(null) ?? 0;
    const owners = [...g.byOrder.keys()].filter((x): x is number => x !== null).sort((a, b) => rank(a) - rank(b) || a - b);
    for (const id of owners) {
      const bars = g.byOrder.get(id) ?? 0;
      const club = partners.get(`${id}|${g.sectionKey}`);
      const clubLines = club ? [...recLines, ...offLines, ...otherLines].filter((d) => d.sectionKey === g.sectionKey && club.has(d.orderId)) : [];
      for (const d of clubLines) if (!roleOf.has(d.orderId)) roleOf.set(d.orderId, 'APPROVED');
      const lines = remaining([...secRec.filter((d) => d.orderId === id), ...clubLines]);
      if (!bars) continue;
      if (!lines.length) {
        spare += bars;
        continue;
      }
      const cut = planBars(g.lengthMm, bars, lines, s);
      spare += cut.barsIdle;
      record(id, g, cut, true);
    }
    // 2. Free / unused bars: receipt orders by priority, one order after the other (shares; cards are common per section + bar).
    for (const id of [...new Set(secRec.map((d) => d.orderId))].sort((a, b) => rank(a) - rank(b) || a - b)) {
      if (spare <= 0) break;
      const lines = remaining(secRec.filter((d) => d.orderId === id));
      if (!lines.length) continue;
      const cut = planBars(g.lengthMm, spare, lines, s);
      if (!cut.pieces) continue;
      spare -= cut.barsUsed;
      record(id, g, cut, true);
    }
    if (spare <= 0) continue;
    // 3. Other orders: approved by Puja -> planned; the rest -> "Needs Puja's approval" (not planned).
    const secOther = otherLines.filter((d) => d.sectionKey === g.sectionKey);
    const approvedLines = secOther.filter((d) => allowed.has(d.key));
    for (const id of [...new Set(approvedLines.map((d) => d.orderId))].sort((a, b) => rank(a) - rank(b) || a - b)) {
      if (spare <= 0) break;
      const lines = remaining(approvedLines.filter((d) => d.orderId === id)).map((d) => ({ ...d, open: Math.min(d.open, allowed.get(d.key) ?? 0) })).filter((d) => d.open > 0);
      if (!lines.length) continue;
      const cut = planBars(g.lengthMm, spare, lines, s);
      if (!cut.pieces) continue;
      spare -= cut.barsUsed;
      for (const k of cut.alloc.keys()) allowed.set(k, Math.max(0, (allowed.get(k) ?? 0) - (cut.alloc.get(k) ?? 0)));
      roleOf.set(id, 'APPROVED');
      record(id, g, cut, true);
    }
    for (const id of [...new Set(secOther.map((d) => d.orderId))].sort((a, b) => rank(a) - rank(b) || a - b)) {
      if (spare <= 0) break;
      const lines = remaining(secOther.filter((d) => d.orderId === id && !allowed.has(d.key)));
      if (!lines.length) continue;
      const cut = planBars(g.lengthMm, spare, lines, s);
      if (!cut.pieces) continue;
      spare -= cut.barsUsed;
      const marks = lines.filter((d) => (cut.alloc.get(d.key) ?? 0) > 0).map((d) => ({ markNo: d.markNo, bomPieceId: d.bomPieceId, pcs: cut.alloc.get(d.key)!, kg: d.unitWtKg !== null ? r3(d.unitWtKg * cut.alloc.get(d.key)!) : null }));
      needs.push({
        orderId: id,
        poNumber: lines[0].poNumber,
        sectionKey: g.sectionKey,
        sectionLabel: lbl(g.sectionKey),
        barLengthMm: g.lengthMm,
        bars: cut.barsUsed,
        pcs: cut.pieces,
        kg: marks.every((m) => m.kg !== null) ? r3(marks.reduce((a, m) => a + (m.kg ?? 0), 0)) : null,
        marks,
      });
    }
    if (spare > 0) warnings.push(`${lbl(g.sectionKey)} ${g.lengthMm} mm: ${spare} bar(s) not needed by any order – they stay in stock.`);
  }

  // Merge passes of the same order + section + bar length into one card group.
  const merged = new Map<string, Group>();
  for (const g of out) {
    const k = `${g.ownerId}|${g.sectionKey}|${g.barLengthMm}`;
    const m = merged.get(k);
    if (!m) {
      merged.set(k, { ...g, alloc: new Map(g.alloc), lines: new Map(g.lines), tags: new Map(g.tags), patterns: [...g.patterns] });
      continue;
    }
    m.patterns.push(...g.patterns);
    m.barsUsed += g.barsUsed;
    for (const [key, n] of g.alloc) m.alloc.set(key, (m.alloc.get(key) ?? 0) + n);
    for (const [key, d] of g.lines) m.lines.set(key, d);
    for (const [key, t] of g.tags) m.tags.set(key, t);
  }
  const groups = [...merged.values()].sort((a, b) => rank(a.ownerId) - rank(b.ownerId) || a.ownerId - b.ownerId || a.sectionKey.localeCompare(b.sectionKey) || b.barLengthMm - a.barLengthMm);

  // BOM status / issues per order.
  const allDem = [...rec.lines, ...off.lines, ...all.lines];
  const bomStatus = new Map<number, string>();
  const uploadOf = new Map<number, number>();
  for (const d of allDem) {
    bomStatus.set(d.orderId, d.bomStatus);
    uploadOf.set(d.orderId, d.uploadId);
  }
  const ordersMeta = await prisma.order.findMany({ where: { id: { in: [...new Set([...receiptOrders, ...groups.map((g) => g.ownerId), ...groups.flatMap((g) => [...g.lines.values()].map((d) => d.orderId))])] } }, select: { id: true, poNumber: true, client: true, deliveryDue: true } });
  const latest = await prisma.$queryRaw<{ orderId: number; id: number; status: string }[]>(sql`SELECT DISTINCT ON (order_id) order_id AS "orderId", id, status FROM bom_uploads WHERE order_id IN (${Prisma.join(ordersMeta.map((x) => x.id).concat(0))}) ORDER BY order_id, id DESC`).catch(() => []);
  for (const u of latest) {
    bomStatus.set(u.orderId, u.status);
    uploadOf.set(u.orderId, u.id);
  }
  const draftUploads = latest.filter((u) => u.status !== 'CORRECT').map((u) => u.id);
  const issues = await bomIssueRows(draftUploads);
  const kgOf = (d: Demand, n: number) => (d.unitWtKg !== null ? r3(d.unitWtKg * n) : null);
  const orders: ReceiptPlanOrder[] = ordersMeta
    .map((om) => {
      const mineCards = groups.filter((g) => g.ownerId === om.id);
      let pieces = 0;
      let kg: number | null = 0;
      for (const g of groups)
        for (const [k, n] of g.alloc) {
          const d = g.lines.get(k)!;
          if (d.orderId !== om.id) continue;
          pieces += n;
          const w = kgOf(d, n);
          kg = kg === null || w === null ? null : r3(kg + w);
        }
      const st = bomStatus.get(om.id) ?? 'NONE';
      const up = uploadOf.get(om.id) ?? null;
      return {
        orderId: om.id,
        poNumber: om.poNumber,
        client: om.client,
        deliveryDue: om.deliveryDue ? day(om.deliveryDue) : null,
        priority: PRIORITY_LABEL[prio.get(om.id)?.priority ?? 'NORMAL'],
        role: roleOf.get(om.id) ?? 'RECEIPT',
        bomStatus: st,
        uploadId: up,
        provisional: st !== 'CORRECT',
        flaggedRows: up ? (issues.get(up)?.flagged ?? 0) : 0,
        issues: up ? (issues.get(up)?.rows ?? []) : [],
        pieces,
        bars: mineCards.reduce((a, g) => a + g.barsUsed, 0),
        kg,
        heldMarks: [...(held.get(om.id) ?? [])],
      };
    })
    .sort((a, b) => (a.role === b.role ? 0 : a.role === 'RECEIPT' ? -1 : b.role === 'RECEIPT' ? 1 : a.role.localeCompare(b.role)) || rank(a.orderId) - rank(b.orderId) || a.poNumber.localeCompare(b.poNumber));
  for (const id of receiptOrders) if (!bomStatus.has(id)) warnings.push(`${worksOrderNo(id)}: no BOM – nothing can be planned.`);

  const po = new Map(ordersMeta.map((x) => [x.id, x.poNumber]));
  const viewGroups: ReceiptPlanGroup[] = commonGroups(groups, rank).map((g) => {
    const lines = [...g.alloc.entries()].map(([k, n]) => {
      const d = g.lines.get(k)!;
      return { orderId: d.orderId, poNumber: d.poNumber, markNo: d.markNo, lengthMm: d.lengthMm, pcs: n, kg: kgOf(d, n), tag: g.tags.get(k) ?? null };
    });
    const used = g.patterns.reduce((a, x) => a + x.bars, 0);
    const scrap = used ? r2(g.patterns.reduce((a, x) => a + x.scrapPct * x.bars, 0) / used) : 0;
    return {
      key: `${g.sectionKey}|${g.barLengthMm}`,
      orderId: g.ownerId,
      poNumber: g.owners.map((id) => po.get(id) ?? `#${id}`).join(' + '),
      sectionKey: g.sectionKey,
      sectionLabel: lbl(g.sectionKey),
      barLengthMm: g.barLengthMm,
      bars: g.barsUsed,
      pieces: lines.reduce((a, l) => a + l.pcs, 0),
      kg: lines.every((l) => l.kg !== null) ? r3(lines.reduce((a, l) => a + (l.kg ?? 0), 0)) : null,
      scrapPct: scrap,
      patterns: g.patterns.map((x) => ({ cuts: x.cuts, bars: x.bars, scrapPct: x.scrapPct })),
      lines,
      provisional: g.owners.some((id) => (bomStatus.get(id) ?? 'DRAFT') !== 'CORRECT'),
    };
  });

  const lots: ReceiptLotRow[] = lotRows.map(({ r, l, cls }) => ({
    lotId: l.id,
    receiptNo: r.receiptNo,
    receiptDate: day(r.receiptDate),
    supplier: r.supplier,
    orderId: r.orderId,
    poNumber: r.order.poNumber,
    sectionKey: l.sectionKey,
    section: l.sectionLabel ?? lbl(l.sectionKey),
    orderedLengthMm: l.orderedLengthMm,
    measuredLengthMm: l.measuredLengthMm,
    nos: l.nos,
    lengthStatus: l.lengthStatus,
    decision: l.decision,
    cls,
    shares: (shares.get(l.id) ?? []).map((sh) => `${sh.orderId ? worksOrderNo(sh.orderId) : 'Free'} ${sh.bars}`).join(' · ') || (cls === 'WAITING' ? 'decision needed' : cls === 'REJECTED' ? 'rejected' : '–'),
  }));
  const waiting = lots.filter((l) => l.cls === 'WAITING');
  if (waiting.length) warnings.push(`${waiting.length} lot(s) wait for a decision (Use / Debit note / Reject in Flags to Puja) – not planned until decided.`);
  if (!receipts.length) warnings.push('No receipt in this range.');

  return {
    preview: { vendorId: p.vendorId, vendorName, from: p.from, to: p.to, planDate: o.planDate, receipts: receipts.length, lots, orders, groups: viewGroups, needsApproval: needs, requests, warnings, vendors },
    groups,
    prio,
    labels,
    bomStatus,
    rank,
  };
}

/** Preview of the plan from received material (nothing saved). */
export async function planFromReceipts(i: unknown): Promise<ReceiptPlanPreview> {
  const p = parseParams(i);
  const planDate = nextWorkingDay(istToday());
  const existing = await findReceiptPlan(planDate, p);
  return (await compute(p, { forCards: false, excludePlanId: existing?.id ?? null, planDate })).preview;
}

async function findReceiptPlan(planDate: string, p: ReceiptPlanParams) {
  const marker = receiptMarker(p);
  return prisma.dailyPlan.findFirst({ where: { planDate: new Date(`${planDate}T00:00:00Z`), status: 'DRAFT', note: { contains: marker } }, orderBy: { id: 'desc' } });
}

/**
 * Generate cards (next working day): one draft plan per filter + date (re-used when it exists), one plan line + card
 * per section + bar length (common card, Puja 21-12-2026). Only orders with a validated BOM get cards; Provisional orders keep their bars.
 */
export async function generateReceiptPlan(i: ReceiptPlanParams & { planId?: number | null }, user: AuthUser, opts: { generateDrawings?: boolean; extra?: { bomPieceId: number; pcs: number }[] } = {}) {
  const p = parseParams(i);
  let existing = i.planId ? await prisma.dailyPlan.findUnique({ where: { id: i.planId } }) : null;
  if (existing && existing.status !== 'DRAFT') throw new UserError(`Plan ${existing.planNo} is ${existing.status.toLowerCase()}: cards are fixed.`);
  const planDate = existing ? day(existing.planDate) : nextWorkingDay(istToday());
  if (!existing) existing = await findReceiptPlan(planDate, p);
  const c = await compute(p, { forCards: true, excludePlanId: existing?.id ?? null, planDate, extra: opts.extra });
  const cardGroups = commonGroups(c.groups.filter((g) => c.bomStatus.get(g.ownerId) === 'CORRECT'), c.rank);
  const provisional = c.preview.orders.filter((o) => o.provisional && o.role === 'RECEIPT' && o.pieces > 0).map((o) => worksOrderNo(o.orderId));
  const note = `From received material: ${c.preview.vendorName ?? 'all vendors'}, receipts ${p.from.split('-').reverse().join('-')} to ${p.to.split('-').reverse().join('-')} ${receiptMarker(p)}`;
  const res = await prisma.$transaction(
    async (tx) => {
      await lockPlans(tx);
      let plan;
      if (existing) {
        const cur = await tx.dailyPlan.findUnique({ where: { id: existing.id } });
        if (!cur || cur.status !== 'DRAFT') throw new UserError('The draft plan was released or removed meanwhile – refresh.');
        await tx.dailyPlanLine.deleteMany({ where: { planId: cur.id } });
        plan = await tx.dailyPlan.update({ where: { id: cur.id }, data: { note } });
        await audit(tx, user, 'daily_plan', plan.id, 'lines (received material – regenerated)', null, { from: p.from, to: p.to, vendorId: p.vendorId });
      } else {
        const n = await tx.dailyPlan.count({ where: { planDate: new Date(`${planDate}T00:00:00Z`) } });
        plan = await tx.dailyPlan.create({ data: { planNo: `DP-${planDate.replace(/-/g, '').slice(2)}-${n + 1}`, planDate: new Date(`${planDate}T00:00:00Z`), note, createdBy: user.name, createdById: user.id } });
        await audit(tx, user, 'daily_plan', plan.id, 'ALL_FIELDS', 'NONE (New Record)', { planNo: plan.planNo, date: planDate, from: p.from, to: p.to, vendorId: p.vendorId, source: 'received material' });
      }
      const ctx = await cardContext(tx, plan, user, c.prio);
      let lineNo = 0;
      for (const g of cardGroups) {
        const lab = c.labels.get(g.sectionKey);
        const lines = [...g.lines.values()];
        // Plan line item = the works order nos. on the common card (factory plan, rule 241).
        const owner = g.owners.map((id) => worksOrderNo(id)).join(' + ').slice(0, 200);
        const pl = await tx.dailyPlanLine.create({
          data: {
            planId: plan.id,
            lineNo: ++lineNo,
            item: owner,
            sectionKey: g.sectionKey,
            sectionLabel: lab?.label ?? g.sectionKey,
            barLengthMm: g.barLengthMm,
            qtyBars: g.barsUsed,
            qtyKg: lab?.kgPerM ? r3(g.barsUsed * (g.barLengthMm / 1000) * lab.kgPerM) : null,
            kgPerM: lab?.kgPerM ?? null,
            source: `reserved new bar (received ${p.from} to ${p.to})`,
            remarks: `Common card (section-wise) – received material, ${g.owners.length} order(s)${g.tags.size ? ` · ${g.tags.size} offcut line(s)` : ''}`,
          },
        });
        const used = g.patterns.reduce((a, x) => a + x.bars, 0);
        const scrap = used ? r2(g.patterns.reduce((a, x) => a + x.scrapPct * x.bars, 0) / used) : 0;
        const cut: CutPlanOut = { patterns: g.patterns, alloc: g.alloc, barsUsed: g.barsUsed, barsIdle: 0, pieces: [...g.alloc.values()].reduce((a, n) => a + n, 0), scrapPct: scrap };
        await writeCard(ctx, pl, sortOpen(lines), lines, cut, g.tags);
      }
      if (provisional.length) ctx.warnings.push(`Provisional (BOM not validated – validate the BOM to make cards): ${provisional.join(', ')}.`);
      if (!cardGroups.length) ctx.warnings.push('No card: nothing to cut for orders with a validated BOM.');
      return { planId: plan.id, planNo: plan.planNo, cardIds: ctx.cardIds, orderIds: [...ctx.orderIds], warnings: ctx.warnings };
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
  const notes = await attachPartDrawings(res.cardIds, res.orderIds, user, opts.generateDrawings !== false);
  // Puja 25-12-2026: the card is released when it is made (no Satya validation, no separate Release step).
  if (res.cardIds.length) {
    const rel = await (await import('./dailyPlan')).autoReleasePlans({ planId: res.planId }).catch((e: Error) => ({ released: [] as string[], held: [{ planNo: res.planNo, why: e.message }] }));
    if (rel.released.length) notes.push(`${res.planNo} released automatically – entries can be made.`);
    for (const h of rel.held) notes.push(`${h.planNo} not released (safety check): ${h.why}`);
  }
  return { planId: res.planId, planNo: res.planNo, planDate, cards: res.cardIds.length, warnings: [...res.warnings, ...c.preview.warnings.filter((w) => !/^No receipt/.test(w))], notes, provisional };
}

/** "Ask Puja": an approval request for the other orders' pieces + a WhatsApp link (the user taps Send). */
export async function askPujaPlanExtra(i: unknown, user: AuthUser) {
  const p = parseParams(i);
  const planDate = nextWorkingDay(istToday());
  const existing = await findReceiptPlan(planDate, p);
  const { preview } = await compute(p, { forCards: false, excludePlanId: existing?.id ?? null, planDate });
  if (!preview.needsApproval.length) throw new UserError('No other order needs approval for these bars.');
  const items = preview.needsApproval.flatMap((n) => n.marks.map((m) => ({ orderId: n.orderId, poNumber: n.poNumber, markNo: m.markNo, bomPieceId: m.bomPieceId, pcs: m.pcs, kg: m.kg, section: n.sectionLabel, barLengthMm: n.barLengthMm })));
  const kg = r3(items.reduce((a, x) => a + (x.kg ?? 0), 0));
  const bars = preview.needsApproval.reduce((a, n) => a + n.bars, 0);
  const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
  const reason = `Plan from received material (${preview.vendorName ?? 'all vendors'}, ${p.from} to ${p.to}): spare bars can cut pieces of other orders – ${[...new Set(items.map((x) => x.poNumber))].join(', ')}.`.slice(0, 1000);
  const r = await createApprovalRequest({ type: 'PLAN_EXTRA_ORDERS', orderId: null, reason, payload: { planDate, vendorId: p.vendorId, from: p.from, to: p.to, items, kg, bars, orders: preview.needsApproval.map((n) => ({ orderId: n.orderId, poNumber: n.poNumber, section: n.sectionLabel, barLengthMm: n.barLengthMm, bars: n.bars, pcs: n.pcs, kg: n.kg })) } }, user);
  // Rule 369 (Puja 25-12-2026): "goes to Puja" = one by one via Arpan – the request is in the approval queue and the
  // Arpan relay (puja-approval-relay) sends it; no WhatsApp link straight to Puja any more.
  const text = `Approval #${r.id}: plan ${planDate.split('-').reverse().join('-')} from received material – ${items.reduce((a, x) => a + x.pcs, 0)} pcs / ${Math.round(kg)} kg of ${[...new Set(items.map((x) => x.poNumber))].slice(0, 4).join(', ')} from ${bars} spare bar(s). Goes to Puja via Arpan (approval relay). ${appBaseUrl()}/approvals`;
  return { id: r.id, text, link: null as string | null };
}

/** Approve of a PLAN_EXTRA_ORDERS request: regenerate that date's draft plan from received material (if any). */
export async function applyPlanExtra(payload: Record<string, unknown>, admin: AuthUser): Promise<string> {
  const p = parseParams(payload);
  const planDate = String(payload.planDate ?? '');
  const items = (Array.isArray(payload.items) ? payload.items : []) as Record<string, unknown>[];
  const extra = items.map((x) => ({ bomPieceId: Number(x.bomPieceId), pcs: Number(x.pcs) })).filter((x) => x.bomPieceId > 0 && x.pcs > 0);
  const plan = await findReceiptPlan(planDate, p);
  if (!plan) return `Approved: ${extra.reduce((a, x) => a + x.pcs, 0)} pcs go on the plan of ${planDate} at the next "Generate cards".`;
  const r = await generateReceiptPlan({ ...p, planId: plan.id }, admin, { extra });
  return `Approved: ${r.planNo} regenerated with the approved pieces (${r.cards} card(s)).`;
}

/** Received lots waiting for a decision (Flags to Puja): pending / vendor hold / short / over tolerance, not decided. */
export async function lotsAwaitingDecision(): Promise<LotDecisionRow[]> {
  const s = await getPlanSettings();
  const lots = await prisma.rmReceiptLot
    .findMany({
      where: { decision: { notIn: ['ACCEPTED', 'ACCEPTED_REPLANNED', 'DEBIT_NOTE', 'REJECTED', 'DELETED'] } },
      select: { id: true, sectionKey: true, sectionLabel: true, orderedLengthMm: true, measuredLengthMm: true, nos: true, wtKg: true, lengthStatus: true, decision: true, decisionReason: true, receipt: { select: { receiptNo: true, receiptDate: true, supplier: true, orderId: true, order: { select: { poNumber: true, cancelStatus: true } } } } },
      orderBy: { id: 'desc' },
      take: 200,
    })
    .catch(() => []);
  const live = lots.filter((l) => !l.receipt.order.cancelStatus);
  if (!live.length) return [];
  const sections = [...new Set(live.filter((l) => l.lengthStatus !== 'OK').map((l) => l.sectionKey))];
  const dem = sections.length ? (await openDemand(prisma, null, null)).lines.filter((d) => sections.includes(d.sectionKey)) : [];
  return live.map((l) => ({
    lotId: l.id,
    receiptNo: l.receipt.receiptNo,
    receiptDate: day(l.receipt.receiptDate),
    supplier: l.receipt.supplier,
    poNumber: l.receipt.order.poNumber,
    orderId: l.receipt.orderId,
    section: l.sectionLabel ?? l.sectionKey,
    orderedLengthMm: l.orderedLengthMm,
    measuredLengthMm: l.measuredLengthMm,
    nos: l.nos,
    wtKg: l.wtKg?.toNumber() ?? null,
    lengthStatus: l.lengthStatus,
    decision: l.decision,
    reason: l.decisionReason,
    // Short / over bars: orders / marks whose length fits the measured bar (least waste first).
    fits: l.lengthStatus === 'OK' ? [] : shortBarFits(l.measuredLengthMm, dem.filter((d) => d.sectionKey === l.sectionKey), s),
  }));
}
