import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';

// Data Satya sent on WhatsApp on 18-12-2026, entered by the system for Puja ("jo aa chuka hai uske hisaab se code mein
// data update karo, provider ke naam se", Puja 19-12-2026):
//  1. 2:57 pm "Shiw Shakti Iron Stores material details": bar-by-bar lengths of GRN RCV-261210-SSIS121 (invoice 121/26-27).
//  2. 3:02 pm count of 50x50x6 pieces already cut for Lanarsy: 2296 mm 36 pcs, 1940 mm 36 pcs, 1737 mm 69 pcs.

export const SATYA_1812 = { id: 0, username: 'system', name: 'Satya Nayak WhatsApp 18-12-2026 (entered by system for Puja)', role: 'Admin' } as AuthUser;

export const SSIS121 = 'RCV-261210-SSIS121';

/** [section numbers, invoice length, bars on invoice, measured bar lengths (blank = not measured)] */
export const SSIS121_BARS: { sec: [number, number]; invoiceMm: number; nos: number; bars: number[] }[] = [
  { sec: [200, 75], invoiceMm: 6034, nos: 2, bars: [6080] },
  { sec: [150, 75], invoiceMm: 6075, nos: 16, bars: [6085, 6092, 6087, 6090, 6095, 6080, 6085, 6087, 6090, 6084, 6092, 6090, 6087, 6089, 6090, 6090] },
  { sec: [150, 75], invoiceMm: 3500, nos: 2, bars: [3510, 3510] },
  { sec: [150, 75], invoiceMm: 2995, nos: 16, bars: [3010, 3008, 3009, 3011, 3009, 3010, 3012, 3007, 3010, 3008, 3012, 3010, 3007, 3009, 3010, 3010] },
  { sec: [125, 65], invoiceMm: 5260, nos: 8, bars: [5290, 5280, 5285, 5288, 5287, 5290, 5285, 5290] },
  { sec: [125, 65], invoiceMm: 5890, nos: 2, bars: [5900, 5905] },
  { sec: [125, 65], invoiceMm: 4250, nos: 8, bars: [4260, 4265, 4262, 4260, 4264, 4260, 4265, 4260] },
  { sec: [125, 65], invoiceMm: 4540, nos: 2, bars: [4550, 4555] },
];

/** The length a lot is planned with: the shortest bar measured (no bar is assumed longer than it is). */
export function plannedLength(bars: number[]): number {
  return Math.min(...bars);
}

export function sectionMatches(key: string, sec: [number, number]): boolean {
  const nums = (key.match(/\d+/g) ?? []).map(Number);
  return nums.includes(sec[0]) && nums.includes(sec[1]);
}

export async function ssis121Lengths(by: AuthUser = SATYA_1812): Promise<string[]> {
  const r = await prisma.rmReceipt.findFirst({ where: { receiptNo: SSIS121 }, include: { lots: true } });
  if (!r) return [`${SSIS121} not found – nothing changed`];
  const { editReceiptLot } = await import('@/modules/rm/server/receipts');
  const out: string[] = [];
  const used = new Set<number>();
  for (const b of SSIS121_BARS) {
    const lot = r.lots
      .filter((l) => !used.has(l.id) && sectionMatches(l.sectionKey, b.sec) && Math.abs(l.orderedLengthMm - b.invoiceMm) <= 60)
      .sort((x, y) => Math.abs(x.orderedLengthMm - b.invoiceMm) - Math.abs(y.orderedLengthMm - b.invoiceMm))[0];
    const label = `${b.sec.join('x')} ${b.invoiceMm} mm x ${b.nos}`;
    if (!lot) {
      out.push(`${label}: no lot on the GRN – skipped`);
      continue;
    }
    used.add(lot.id);
    const measured = plannedLength(b.bars);
    const note = `Satya 18-12-2026: bars measured ${b.bars.join(', ')} mm${b.bars.length < b.nos ? ` (${b.nos - b.bars.length} bar not measured)` : ''}; received ${b.nos} = invoice ${b.nos}`;
    if (lot.measuredLengthMm !== measured || lot.nos !== b.nos) {
      try {
        await editReceiptLot(lot.id, { measuredLengthMm: measured, nos: b.nos, wtKg: lot.wtKg === null ? '' : String(lot.wtKg), heatNo: lot.heatNo ?? '' }, by);
      } catch (e) {
        out.push(`${label}: lot ${lot.id} not changed – ${(e as Error).message.slice(0, 150)}`);
        continue;
      }
    }
    if (!String(lot.remarks ?? '').includes('Satya 18-12-2026')) {
      const remarks = [lot.remarks, note].filter(Boolean).join(' | ').slice(0, 1000);
      await prisma.rmReceiptLot.update({ where: { id: lot.id }, data: { remarks } });
      await prisma.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: lot.id, fieldName: 'remarks', oldValue: lot.remarks, newValue: remarks, ...auditUser(by) } });
    }
    out.push(`${label}: lot ${lot.id} length ${lot.measuredLengthMm} -> ${measured} mm, ${b.nos} bars`);
  }
  const left = r.lots.filter((l) => !used.has(l.id));
  if (left.length) out.push(`lots on the GRN not in Satya's list: ${left.map((l) => `${l.sectionKey} ${l.orderedLengthMm} x ${l.nos}`).join(', ')}`);
  return out;
}

/** Satya's count 18-12-2026 3:02 pm of 50x50x6 pieces already cut for Lanarsy (order 2). */
export const LANARSY_CUT_COUNT: { lengthMm: number; found: number }[] = [
  { lengthMm: 2296, found: 36 },
  { lengthMm: 1940, found: 36 },
  { lengthMm: 1737, found: 69 },
];

/**
 * Loose cut pieces: counted through the normal physical count (short = Head Office request, nothing written off here).
 * Pieces booked by production entries (FAB rows) cannot be counted there: the gap is recorded for Puja, entries stay.
 */
export async function lanarsyCutCount(by: AuthUser = SATYA_1812): Promise<string[]> {
  const { stockCheckView, recordStockCount } = await import('@/modules/satya/server/stockCheck');
  const view = await stockCheckView();
  const out: string[] = [];
  for (const c of LANARSY_CUT_COUNT) {
    const rows = view.rows.filter((r) => r.factoryOrder === 'WO-2' && r.lengthMm === c.lengthMm && /50\s*x\s*50\s*x\s*6|l50|isa\s*50/i.test(r.section) && ['CUT', 'FAB'].includes(r.group));
    const book = rows.reduce((s, r) => s + r.pcs, 0);
    if (!rows.length) {
      out.push(`${c.lengthMm} mm: no WO-2 row in stock – Satya found ${c.found}`);
      continue;
    }
    let left = c.found;
    const cutRows = rows.filter((r) => r.group === 'CUT');
    for (const r of cutRows) {
      const f = Math.min(left, r.pcs);
      left -= f;
      try {
        out.push(`${c.lengthMm} mm ${r.key}: ${await recordStockCount(r.key, f, by)}`);
      } catch (e) {
        out.push(`${c.lengthMm} mm ${r.key}: not counted – ${(e as Error).message.slice(0, 120)}`);
      }
    }
    const fabBook = rows.filter((r) => r.group === 'FAB').reduce((s, r) => s + r.pcs, 0);
    if (fabBook) {
      const gap = fabBook - left;
      await prisma.editLog.create({ data: { tableName: 'orders', recordId: 2, fieldName: `physical count L50x50x6 ${c.lengthMm} mm`, oldValue: `book ${fabBook} (production entries)`, newValue: `Satya found ${left}${gap > 0 ? ` – ${gap} pcs less than booked, Puja to check the production entries` : ''}`, ...auditUser(by) } });
      out.push(`${c.lengthMm} mm: production book ${fabBook}, Satya found ${left}${gap > 0 ? ` – ${gap} less (sent to Puja, entries not changed)` : ''}`);
    }
    if (!fabBook && book) out.push(`${c.lengthMm} mm: book ${book}, found ${c.found}`);
  }
  return out;
}

/**
 * Lanarsy L50x50x6 double booking (Puja 19-12-2026 "tum code m fix kro"): the old-stock cutting of 01-12-2026 (Satya's
 * "Required Part Drawings" 02-12 = Puja's sheet to Minmoy 04-12: 2296 x 36, 1940 x 36, 1737 x 69 – cut from old 6000 mm
 * stock bars, so no indent) was entered again from Satya's "Old offcut cutting sheet" (mail 08-12). Satya's physical count
 * of 18-12 is 36 / 36 / 69 = the first booking only. The later cutting rows of the same pieces (dated after 01-12 and
 * before Souren's new cutting of 18-12) are removed only when they add up exactly to the double; otherwise nothing is
 * changed and the rows are listed for Puja. Removed rows (production_entries, their card entries and scrap rows) are
 * copied into edit_logs.
 */
export const LANARSY_DOUBLE: { lengthMm: number; marks: string[]; double: number }[] = [
  { lengthMm: 1940, marks: ['EPC-PD-2023-HT-029/909'], double: 36 },
  { lengthMm: 1737, marks: ['EPC-PD-2023-HT-025/910', 'EPC-PD-2023-HT-029/910'], double: 69 },
];

export async function lanarsyDoubleBooking(by: AuthUser = SATYA_1812): Promise<string[]> {
  const out: string[] = [];
  const from = new Date('2026-12-02T00:00:00Z');
  const to = new Date('2026-12-18T00:00:00Z'); // before 18-12 (Souren's new cutting from 5240 bars)
  for (const d of LANARSY_DOUBLE) {
    const rows = await prisma.productionEntry.findMany({
      where: { orderId: 2, operation: { in: ['CROPPING', 'SHEARING'] }, entryDate: { gte: from, lt: to }, OR: [{ lengthMm: d.lengthMm }, { markNo: { in: d.marks } }] },
      orderBy: { id: 'asc' },
    });
    const sum = rows.reduce((s, r) => s + r.pieces, 0);
    const list = rows.map((r) => `#${r.id} ${r.entryDate.toISOString().slice(0, 10)} ${r.markNo} ${r.pieces} pcs`).join(', ') || 'none';
    if (sum !== d.double) {
      out.push(`${d.lengthMm} mm: later cutting rows add up to ${sum}, the double is ${d.double} – nothing changed (${list})`);
      continue;
    }
    await prisma.$transaction(async (tx) => {
      for (const r of rows) {
        const cards = await tx.cardEntry.findMany({ where: { productionEntriesId: r.id } });
        const scrap = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM scrap_entries WHERE production_entry_id = ${r.id} AND deleted_at IS NULL`.catch(() => [] as { id: number }[]);
        if (scrap.length) await tx.$executeRaw`UPDATE scrap_entries SET deleted_at = now() WHERE production_entry_id = ${r.id} AND deleted_at IS NULL`;
        for (const c of cards) {
          await tx.cardEntry.delete({ where: { id: c.id } });
          await tx.editLog.create({ data: { tableName: 'production_entry', recordId: c.id, fieldName: 'DELETED (double booking, Satya count 18-12-2026)', oldValue: JSON.stringify(c).slice(0, 4000), newValue: null, ...auditUser(by) } });
        }
        await tx.productionEntry.delete({ where: { id: r.id } });
        await tx.editLog.create({ data: { tableName: 'production_entries', recordId: r.id, fieldName: 'DELETED (double booking, Satya count 18-12-2026)', oldValue: JSON.stringify(r).slice(0, 4000), newValue: `same pieces as the old-stock cutting of 01-12-2026; ${cards.length} card entr(ies), ${scrap.length} scrap row(s) removed`, ...auditUser(by) } });
      }
    });
    out.push(`${d.lengthMm} mm: ${rows.length} double row(s) removed, ${sum} pcs (${list})`);
  }
  return out;
}

/** Read-only (Puja 20-12-2026 "tum hi confirm krdo"): every WO-2 cutting row of 1737 mm dated 18-12-2026 – who, when, card, bars. */
export async function lanarsy1737On1812(): Promise<string[]> {
  const day = new Date('2026-12-18T00:00:00Z');
  const rows = await prisma.productionEntry.findMany({
    where: { orderId: 2, entryDate: day, operation: { in: ['CROPPING', 'SHEARING'] }, OR: [{ lengthMm: 1737 }, { markNo: { endsWith: '/910' } }] },
    orderBy: { id: 'asc' },
  });
  const out = [`rows ${rows.length}, pieces ${rows.reduce((s, r) => s + r.pieces, 0)}`];
  for (const r of rows) {
    const cards = await prisma.cardEntry.findMany({ where: { productionEntriesId: r.id }, select: { id: true, cardNo: true, cardLineId: true, qtyMade: true, enteredBy: true, enteredAt: true, machineCode: true, materialSource: true, remark: true, splitGroup: true } });
    out.push(`#${r.id} ${r.markNo} ${r.pieces} pcs · by ${r.createdByName ?? '–'} at ${r.createdAt.toISOString()} · machine ${r.machineId} · ${r.remarks ?? ''} · card ${cards.map((c) => `${c.cardNo ?? '–'}/line ${c.cardLineId} ${c.qtyMade} pcs by ${c.enteredBy} ${c.enteredAt.toISOString()} ${c.machineCode} ${c.materialSource ?? ''} ${c.remark ?? ''} ${c.splitGroup ?? ''}`).join('; ') || 'none'}`.slice(0, 600));
  }
  const lineIds = [...new Set((await prisma.cardEntry.findMany({ where: { productionEntriesId: { in: rows.map((r) => r.id) } }, select: { cardLineId: true } })).map((c) => c.cardLineId).filter((x): x is number => !!x))];
  if (lineIds.length) {
    const lines = await prisma.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT l.card_line_id, l.card_no, l.mark_no, l.cut_length_mm, l.planned_pcs, c.* FROM production_card_line l LEFT JOIN production_card c ON c.card_id = l.card_id WHERE l.card_line_id = ANY($1::int[])`, lineIds).catch((e) => [{ error: String(e).slice(0, 200) }]);
    for (const l of lines) out.push(`card line ${JSON.stringify(l).slice(0, 500)}`);
  }
  return out;
}

/** Read-only (Puja 20-12-2026 "phle dekhna hoga"): card PC-261202-001 – plan, lines, entries; Lanarsy orders and status. One audit row per line. */
export async function oldCardReport(): Promise<string[]> {
  const out: string[] = [];
  const card = await prisma.planCard.findUnique({ where: { cardNo: 'PC-261202-001' }, include: { lines: true, plan: { select: { id: true, planNo: true, status: true, createdAt: true } } } }).catch((e) => { out.push(`card read failed: ${String(e).slice(0, 200)}`); return null; });
  if (card) {
    out.push(`CARD ${card.cardNo} date ${card.cardDate.toISOString().slice(0, 10)} status ${card.status} section ${card.sectionKey} bar ${card.barLengthMm} mm × ${card.barsUsed} bars, ${card.pieces} pcs, created ${card.createdAt.toISOString()}, validated ${card.validatedBy ?? '–'} · plan ${JSON.stringify(card.plan)}`);
    out.push(`PATTERN ${JSON.stringify(card.cuttingPattern).slice(0, 900)}`);
    for (const l of card.lines) out.push(`LINE ${l.id} order ${l.orderId} ${l.poNumber} mark ${l.markNo} cut ${l.cutLengthMm} planned ${l.plannedPcs} closed ${l.closedAt ? l.closedAt.toISOString().slice(0, 10) : '–'}`);
    const es = await prisma.cardEntry.findMany({ where: { cardId: card.id }, orderBy: { id: 'asc' } });
    for (const e of es) out.push(`ENTRY ${e.id} line ${e.cardLineId} ${e.operation} ${e.qtyMade} pcs date ${e.entryDate?.toISOString().slice(0, 10) ?? '–'} by ${e.enteredBy} at ${e.enteredAt.toISOString()} src ${e.materialSource ?? '–'} pe ${e.productionEntriesId ?? '–'} ${e.remark ?? ''}`.slice(0, 400));
  }
  const orders = await prisma.$queryRawUnsafe<{ id: number; po: string; status: string | null; cancel: string | null; created: string }[]>(`SELECT id, po_number AS po, coalesce(job_status, '') || ' / ' || coalesce(drawing_status, '') AS status, cancel_status AS cancel, created_at::date::text AS created FROM orders WHERE upper(coalesce(client, '') || ' ' || coalesce(po_number, '') || ' ' || coalesce(end_client, '')) LIKE '%LANARSY%' OR id = 2 ORDER BY id`).catch((e) => [{ id: 0, po: String(e).slice(0, 200), status: null, cancel: null, created: '' }]);
  for (const o of orders) out.push(`ORDER ${o.id} ${o.po} status ${o.status ?? '–'} cancel ${o.cancel ?? '–'} created ${o.created}`);
  return out;
}

/** Read-only: WO-2 cutting rows of 18-12-2026 grouped by card (card, bar length, planned vs entered, material source). */
export async function cards1812Report(): Promise<string[]> {
  const out: string[] = [];
  const es = await prisma.cardEntry.findMany({ where: { entryDate: new Date('2026-12-18T00:00:00Z'), operation: { in: ['CROPPING', 'SHEARING'] }, OR: [{ orderId: 2 }, { productionEntriesId: { not: null } }] }, orderBy: { id: 'asc' } });
  const pe = new Map((await prisma.productionEntry.findMany({ where: { id: { in: es.map((e) => e.productionEntriesId).filter((x): x is number => !!x) } }, select: { id: true, orderId: true, markNo: true } })).map((p) => [p.id, p]));
  const byCard = new Map<string, typeof es>();
  for (const e of es) {
    const p = e.productionEntriesId ? pe.get(e.productionEntriesId) : undefined;
    if ((p?.orderId ?? e.orderId) !== 2) continue;
    const k = e.cardNo ?? `no card (${e.mapStatus ?? 'unplanned'})`;
    byCard.set(k, [...(byCard.get(k) ?? []), e]);
  }
  for (const [k, list] of byCard) {
    const card = list[0].cardId ? await prisma.planCard.findUnique({ where: { id: list[0].cardId }, select: { cardDate: true, barLengthMm: true, barsUsed: true, pieces: true, status: true, validatedBy: true, plan: { select: { planNo: true } } } }) : null;
    const pcs = list.reduce((s, e) => s + e.qtyMade, 0);
    out.push(`CARD ${k}${card ? ` (${card.plan.planNo}, ${card.cardDate.toISOString().slice(0, 10)}, bar ${card.barLengthMm} × ${card.barsUsed}, planned ${card.pieces} pcs, ${card.status}, validated ${card.validatedBy ?? '–'})` : ''}: ${list.length} entries, ${pcs} pcs, src ${[...new Set(list.map((e) => e.materialSource ?? '–'))].join('/')}, by ${[...new Set(list.map((e) => e.enteredBy))].join('/')}, ${list[0].enteredAt.toISOString().slice(11, 16)}–${list[list.length - 1].enteredAt.toISOString().slice(11, 16)} UTC`);
    for (const e of list) out.push(`  ${e.cardNo ?? '–'} line ${e.cardLineId} ${e.qtyMade} pcs ${e.lengthMm ?? ''} ${(e.productionEntriesId && pe.get(e.productionEntriesId)?.markNo) || e.manualMarkNo || ''}`);
  }
  return out;
}

/**
 * Puja 20-12-2026: "agr ye us contract ki h jo cancelled h to close kro warna new cutting plan k sath merge kr do".
 * Open lines of card PC-261202-001 (02-12 old-stock plan, never released): order cancelled / superseded / short-closed / closed
 * → line closed; live order → line closed so its balance (planned − cut) goes back to the open need and is planned with the
 * new bars in the next cutting plan (an open card line holds its pieces away from new plans). Entries already made stay.
 */
export async function closeOrMergeOldCard(by: AuthUser): Promise<string[]> {
  const card = await prisma.planCard.findUnique({ where: { cardNo: OLD_CARD_NO }, include: { lines: true } });
  if (!card) return [`${OLD_CARD_NO} not found – nothing changed`];
  const out: string[] = [];
  const orders = new Map((await prisma.order.findMany({ where: { id: { in: [...new Set(card.lines.map((l) => l.orderId))] } }, select: { id: true, poNumber: true, cancelStatus: true } })).map((o) => [o.id, o]));
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    for (const l of card.lines) {
      if (l.status !== 'OPEN') { out.push(`line ${l.id} ${l.markNo}: already ${l.status}`); continue; }
      const made = (await tx.cardEntry.aggregate({ where: { cardLineId: l.id, operation: { in: ['CROPPING', 'SHEARING'] } }, _sum: { qtyMade: true } }))._sum.qtyMade ?? 0;
      const bal = Math.max(0, l.plannedPcs - made);
      const o = orders.get(l.orderId);
      const dead = !!o?.cancelStatus && ['CANCELLED', 'SUPERSEDED', 'SHORT_CLOSED', 'CLOSED'].includes(o.cancelStatus.toUpperCase());
      const why = dead ? `order ${o?.poNumber} ${o?.cancelStatus} – line closed` : `live order ${o?.poNumber} – balance ${bal} pcs merged into the new cutting plan`;
      await tx.planCardLine.update({ where: { id: l.id }, data: { status: 'CLOSED', closedAt: now, priorityNote: [l.priorityNote, `Puja 20-12-2026: ${why}`].filter(Boolean).join(' | ').slice(0, 500) } });
      await tx.editLog.create({ data: { tableName: 'production_card_line', recordId: l.id, fieldName: 'status', oldValue: `OPEN (planned ${l.plannedPcs}, cut ${made})`, newValue: `CLOSED – ${why}`, ...auditUser(by) } });
      out.push(`line ${l.id} ${l.markNo} ${l.cutLengthMm} mm: planned ${l.plannedPcs}, cut ${made} → ${why}`);
    }
    await tx.planCard.update({ where: { id: card.id }, data: { status: 'CLOSED', closedAt: now, validationNote: 'Closed (Puja 20-12-2026): old 02-12 plan; cancelled-contract lines closed, live balances merged into the new cutting plan' } });
    await tx.editLog.create({ data: { tableName: 'production_card', recordId: card.id, fieldName: 'status', oldValue: card.status, newValue: 'CLOSED (Puja 20-12-2026)', ...auditUser(by) } });
  });
  return out;
}
const OLD_CARD_NO = 'PC-261202-001';

/** Puja 20-12-2026 rule: open card lines of a cancelled / superseded / short-closed / closed order are closed (all cards). */
export async function closeDeadOrderCardLines(by: AuthUser): Promise<string[]> {
  const { DEAD_ORDER_STATUSES } = await import('@/modules/production/server/cuttingSheet');
  const lines = await prisma.planCardLine.findMany({ where: { status: 'OPEN', card: { status: { not: 'CLOSED' } } }, select: { id: true, cardNo: true, orderId: true, poNumber: true, markNo: true, cutLengthMm: true, plannedPcs: true } });
  const dead = new Map((await prisma.order.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.orderId))] }, cancelStatus: { in: DEAD_ORDER_STATUSES } }, select: { id: true, cancelStatus: true } })).map((o) => [o.id, o.cancelStatus]));
  const out: string[] = [];
  const now = new Date();
  for (const l of lines.filter((x) => dead.has(x.orderId))) {
    await prisma.planCardLine.update({ where: { id: l.id }, data: { status: 'CLOSED', closedAt: now } });
    await prisma.editLog.create({ data: { tableName: 'production_card_line', recordId: l.id, fieldName: 'status', oldValue: 'OPEN', newValue: `CLOSED – order ${l.poNumber} ${dead.get(l.orderId)} (Puja 20-12-2026 rule)`, ...auditUser(by) } });
    out.push(`${l.cardNo} line ${l.id}: ${l.poNumber} ${l.markNo} ${l.cutLengthMm}×${l.plannedPcs} – ${dead.get(l.orderId)}`);
  }
  // A card left with no open line is closed too.
  const cardIds = [...new Set((await prisma.planCardLine.findMany({ where: { id: { in: lines.filter((x) => dead.has(x.orderId)).map((x) => x.id) } }, select: { cardId: true } })).map((r) => r.cardId))];
  for (const id of cardIds) if (!(await prisma.planCardLine.count({ where: { cardId: id, status: 'OPEN' } }))) await prisma.planCard.update({ where: { id }, data: { status: 'CLOSED', closedAt: now } });
  return out.length ? out : ['no open line of a closed order'];
}

/** Puja 20-12-2026: check every not-validated card of a draft plan; validate (system, for Puja) only the cards with no FAIL. */
export async function validateCheckedCards(by: AuthUser, planId?: number): Promise<string[]> {
  const { checkCard } = await import('@/lib/planning/cardCheck');
  const { DEAD_ORDER_STATUSES } = await import('@/modules/production/server/cuttingSheet');
  const { validateCard } = await import('@/modules/production/server/dailyPlan');
  const { cardDrawingGaps } = await import('@/modules/drawingmap/server/approvedRefs');
  const { getPlanSettings } = await import('@/modules/settings/server');
  const s = await getPlanSettings();
  const cards = await prisma.planCard.findMany({ where: { status: { not: 'CLOSED' }, validatedAt: null, plan: { status: 'DRAFT' }, ...(planId ? { planId } : {}) }, include: { lines: { where: { status: 'OPEN' } } }, orderBy: { cardNo: 'asc' } });
  const allOpen = await prisma.planCardLine.findMany({ where: { status: 'OPEN', card: { status: { not: 'CLOSED' } } }, select: { orderId: true, markNo: true, cutLengthMm: true, plannedPcs: true } });
  const sumKey = (o: number, m: string, l: number) => `${o}|${m.toUpperCase()}|${l}`;
  const planned = new Map<string, number>();
  for (const l of allOpen) planned.set(sumKey(l.orderId, l.markNo, l.cutLengthMm), (planned.get(sumKey(l.orderId, l.markNo, l.cutLengthMm)) ?? 0) + l.plannedPcs);
  const lines = cards.flatMap((c) => c.lines);
  const orders = new Map((await prisma.order.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.orderId))] } }, select: { id: true, cancelStatus: true } })).map((o) => [o.id, o.cancelStatus]));
  const boms = new Map((await prisma.bomPiece.findMany({ where: { id: { in: lines.map((l) => l.bomLineId).filter((x): x is number => x != null) } }, select: { id: true, lengthMm: true, sectionKey: true, totalQty: true, supplyHold: true, scopeRemoved: true, clientSupply: true } })).map((b) => [b.id, b]));
  const subs = await prisma.sectionSubstitution.findMany({ select: { orderId: true, fromKey: true, toKey: true } });
  const k = (x: string | null | undefined) => String(x ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const subOk = (orderId: number, from: string | null, to: string) => subs.some((x) => (x.orderId == null || x.orderId === orderId) && k(x.fromKey) === k(from) && k(x.toKey) === k(to));
  const gaps = await cardDrawingGaps(cards.map((c) => c.id));
  const out: string[] = [];
  let ok = 0, bad = 0;
  for (const c of cards) {
    const r = checkCard({
      cardNo: c.cardNo, sectionKey: c.sectionKey, barLengthMm: c.barLengthMm, barsUsed: c.barsUsed,
      pattern: (Array.isArray(c.cuttingPattern) ? c.cuttingPattern : []).map((p) => { const o = p as { bars?: number; cuts?: number[] }; return { bars: Number(o.bars ?? 0), cuts: (o.cuts ?? []).map(Number) }; }),
      lines: c.lines.map((l) => {
        const b = l.bomLineId != null ? boms.get(l.bomLineId) : undefined;
        const st = orders.get(l.orderId) ?? null;
        return {
          id: l.id, orderId: l.orderId, poNumber: l.poNumber, markNo: l.markNo, cutLengthMm: l.cutLengthMm, plannedPcs: l.plannedPcs,
          orderDead: st && (DEAD_ORDER_STATUSES as readonly string[]).includes(st) ? st : null,
          bom: b ? { lengthMm: b.lengthMm, sectionKey: b.sectionKey, totalQty: b.totalQty == null ? null : Number(b.totalQty), hold: b.scopeRemoved ? 'removed from scope' : b.clientSupply ? 'client supply' : b.supplyHold ? 'on supply hold' : null, substitutionOk: subOk(l.orderId, b.sectionKey, c.sectionKey) } : null,
          plannedAllOpenCards: planned.get(sumKey(l.orderId, l.markNo, l.cutLengthMm)) ?? 0,
        };
      }),
    }, s.kerfMm, s.tolPlusMm);
    const g = gaps.get(c.id);
    const info = [...r.notes, ...(g?.length ? [`approved drawing not available: ${g.slice(0, 3).join(', ')} (release gate, not validation)`] : [])];
    if (!r.fails.length) {
      await validateCard(c.id, by, { note: `System check OK (Puja 20-12-2026)${info.length ? ` – ${info.join('; ')}` : ''}` });
      ok++; out.push(`VALIDATED ${c.cardNo} ${c.sectionKey} ${c.barLengthMm}${info.length ? ` – ${info.join('; ')}` : ''}`);
    } else { bad++; out.push(`NOT validated ${c.cardNo} ${c.sectionKey} ${c.barLengthMm}: ${r.fails.join('; ')}${info.length ? ` | ${info.join('; ')}` : ''}`); }
  }
  const res = [`${ok} validated, ${bad} not validated (of ${cards.length})`, ...out];
  for (const [i, t] of res.entries()) await prisma.editLog.create({ data: { tableName: 'app_maintenance', recordId: 0, fieldName: `card check ${new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(5, 16).replace("T", " ")} ${String(i).padStart(3, "0")}`, oldValue: null, newValue: t.slice(0, 4000), ...auditUser(by) } }).catch(() => null);
  return res;
}

/**
 * Puja 20-12-2026: a mark planned on more than one open card (or more than its BOM qty) is merged to ONE balance line.
 * No entry is moved: each other line keeps only what was already cut on it (0 cut = line closed); the newest card's
 * line carries its own cut + the balance (BOM qty − everything cut on these lines). Pandeyji's count 21-12 then
 * settles what is pending and the plan is updated from it.
 */
export async function mergeDoublePlanned(by: AuthUser): Promise<string[]> {
  const CUT_OPS = ['CROPPING', 'SHEARING'];
  const lines = await prisma.planCardLine.findMany({
    where: { status: 'OPEN', card: { status: { not: 'CLOSED' }, plan: { status: { in: ['DRAFT', 'RELEASED'] } } } },
    select: { id: true, cardId: true, cardNo: true, orderId: true, poNumber: true, markNo: true, cutLengthMm: true, plannedPcs: true, bomLineId: true, card: { select: { createdAt: true } } },
  });
  const made = new Map((lines.length ? await prisma.cardEntry.groupBy({ by: ['cardLineId'], where: { cardLineId: { in: lines.map((l) => l.id) }, operation: { in: CUT_OPS } }, _sum: { qtyMade: true } }) : []).map((r) => [r.cardLineId!, r._sum.qtyMade ?? 0]));
  const boms = new Map((await prisma.bomPiece.findMany({ where: { id: { in: lines.map((l) => l.bomLineId).filter((x): x is number => x != null) } }, select: { id: true, totalQty: true } })).map((b) => [b.id, b.totalQty == null ? null : Number(b.totalQty)]));
  const groups = new Map<string, typeof lines>();
  for (const l of lines) { const k = `${l.orderId}|${l.markNo.toUpperCase()}|${l.cutLengthMm}`; groups.set(k, [...(groups.get(k) ?? []), l]); }
  const out: string[] = [];
  const now = new Date();
  for (const g of groups.values()) {
    const bomQty = g.map((l) => (l.bomLineId != null ? boms.get(l.bomLineId) : null)).find((x) => x != null) ?? null;
    const planned = g.reduce((a, l) => a + l.plannedPcs, 0);
    if (g.length < 2 && (bomQty == null || planned <= bomQty)) continue;
    if (bomQty == null) { out.push(`SKIPPED ${g[0].poNumber} ${g[0].markNo} ${g[0].cutLengthMm}: BOM qty blank (${g.map((l) => l.cardNo).join(', ')})`); continue; }
    const cut = g.reduce((a, l) => a + (made.get(l.id) ?? 0), 0);
    const balance = Math.max(0, bomQty - cut);
    const keeper = [...g].sort((a, b) => +b.card.createdAt - +a.card.createdAt || b.id - a.id)[0];
    const changes: string[] = [];
    for (const l of g) {
      const m = made.get(l.id) ?? 0;
      const next = l.id === keeper.id ? m + balance : m;
      if (next === l.plannedPcs) continue;
      const close = next === 0;
      await prisma.planCardLine.update({ where: { id: l.id }, data: close ? { plannedPcs: 0, status: 'CLOSED', closedAt: now } : { plannedPcs: next } });
      await prisma.editLog.create({ data: { tableName: 'production_card_line', recordId: l.id, fieldName: 'planned_pcs', oldValue: String(l.plannedPcs), newValue: `${next}${close ? ' (CLOSED)' : ''} – merged: BOM ${bomQty}, cut ${cut} on ${g.length} lines, balance ${balance} on ${keeper.cardNo} (Puja 20-12-2026)`, ...auditUser(by) } });
      changes.push(`${l.cardNo} ${l.plannedPcs}→${next}${close ? ' closed' : ''}`);
    }
    out.push(`${g[0].poNumber} ${g[0].markNo} ${g[0].cutLengthMm}: BOM ${bomQty}, planned ${planned} on ${g.length} cards, cut ${cut}, balance ${balance} → ${keeper.cardNo} | ${changes.join(', ') || 'no change'}`);
  }
  // Marks without an approved drawing on open cards, by order (for Arpan's follow-up).
  const { cardDrawingGaps } = await import('@/modules/drawingmap/server/approvedRefs');
  const openCards = [...new Set((await prisma.planCardLine.findMany({ where: { status: 'OPEN', card: { status: { not: 'CLOSED' } } }, select: { cardId: true } })).map((r) => r.cardId))];
  const gaps = await cardDrawingGaps(openCards);
  const gapLines = await prisma.planCardLine.findMany({ where: { cardId: { in: [...gaps.keys()] }, status: 'OPEN' }, select: { cardId: true, poNumber: true, markNo: true, client: true } });
  const byPo = new Map<string, Set<string>>();
  for (const l of gapLines) if ((gaps.get(l.cardId) ?? []).some((x) => x.toUpperCase().startsWith(l.markNo.toUpperCase()))) { const k = `${l.client ?? ''} PO ${l.poNumber}`; byPo.set(k, (byPo.get(k) ?? new Set()).add(l.markNo)); }
  for (const [po, marks] of byPo) out.push(`DRAWING GAP ${po}: ${[...marks].sort().join(', ')}`);
  const res = out.length ? out : ['nothing to merge'];
  for (const [i, t] of res.entries()) await prisma.editLog.create({ data: { tableName: 'app_maintenance', recordId: 0, fieldName: `merge plan 20-12 ${String(i).padStart(3, '0')}`, oldValue: null, newValue: t.slice(0, 4000), ...auditUser(by) } }).catch(() => null);
  return res;
}

/**
 * Correction of mergeDoublePlanned (20-12-2026): the balance must never raise the plan above what was planned on the
 * cards (BOM qty includes pieces cut earlier off-card / planned later). Target = min(planned before merge, BOM qty);
 * keeper = its cut + (target − cut on the group); other lines = their cut (0 = closed). Old values from edit_logs.
 */
export async function fixMergeDoublePlanned(by: AuthUser): Promise<string[]> {
  const CUT_OPS = ['CROPPING', 'SHEARING'];
  const logs = await prisma.editLog.findMany({ where: { tableName: 'production_card_line', fieldName: 'planned_pcs', newValue: { contains: 'merged: BOM' } }, orderBy: { id: 'asc' }, select: { recordId: true, oldValue: true, newValue: true } });
  const orig = new Map<number, number>();
  for (const l of logs) if (!orig.has(l.recordId)) orig.set(l.recordId, Number(l.oldValue));
  if (!orig.size) return ['no merge found'];
  const logged = await prisma.planCardLine.findMany({ where: { id: { in: [...orig.keys()] } }, select: { orderId: true, markNo: true, cutLengthMm: true } });
  const keys = new Set(logged.map((l) => `${l.orderId}|${l.markNo.toUpperCase()}|${l.cutLengthMm}`));
  const cand = await prisma.planCardLine.findMany({
    where: { OR: [{ id: { in: [...orig.keys()] } }, { status: 'OPEN', card: { status: { not: 'CLOSED' }, plan: { status: { in: ['DRAFT', 'RELEASED'] } } }, orderId: { in: [...new Set(logged.map((l) => l.orderId))] } }] },
    select: { id: true, cardNo: true, orderId: true, poNumber: true, markNo: true, cutLengthMm: true, plannedPcs: true, status: true, bomLineId: true, card: { select: { createdAt: true } } },
  });
  const lines = cand.filter((l) => keys.has(`${l.orderId}|${l.markNo.toUpperCase()}|${l.cutLengthMm}`));
  const made = new Map((await prisma.cardEntry.groupBy({ by: ['cardLineId'], where: { cardLineId: { in: lines.map((l) => l.id) }, operation: { in: CUT_OPS } }, _sum: { qtyMade: true } })).map((r) => [r.cardLineId!, r._sum.qtyMade ?? 0]));
  const boms = new Map((await prisma.bomPiece.findMany({ where: { id: { in: lines.map((l) => l.bomLineId).filter((x): x is number => x != null) } }, select: { id: true, totalQty: true } })).map((b) => [b.id, b.totalQty == null ? null : Number(b.totalQty)]));
  const groups = new Map<string, typeof lines>();
  for (const l of lines) { const k = `${l.orderId}|${l.markNo.toUpperCase()}|${l.cutLengthMm}`; groups.set(k, [...(groups.get(k) ?? []), l]); }
  const out: string[] = [];
  const now = new Date();
  for (const g of groups.values()) {
    const bomQty = g.map((l) => (l.bomLineId != null ? boms.get(l.bomLineId) : null)).find((x) => x != null) ?? Infinity;
    const before = g.reduce((a, l) => a + (orig.get(l.id) ?? l.plannedPcs), 0);
    const target = Math.min(before, bomQty);
    const cut = g.reduce((a, l) => a + (made.get(l.id) ?? 0), 0);
    const keeper = [...g].sort((a, b) => +b.card.createdAt - +a.card.createdAt || b.id - a.id)[0];
    const ch: string[] = [];
    for (const l of g) {
      const m = made.get(l.id) ?? 0;
      const next = l.id === keeper.id ? m + Math.max(0, target - cut) : m;
      const status = next === 0 ? 'CLOSED' : 'OPEN';
      if (next === l.plannedPcs && status === l.status) continue;
      await prisma.planCardLine.update({ where: { id: l.id }, data: { plannedPcs: next, status, closedAt: status === 'CLOSED' ? now : null } });
      await prisma.editLog.create({ data: { tableName: 'production_card_line', recordId: l.id, fieldName: 'planned_pcs', oldValue: String(l.plannedPcs), newValue: `${next}${status === 'CLOSED' ? ' (CLOSED)' : ''} – merge corrected: planned before ${before}, BOM ${bomQty}, cut ${cut} (never above the plan)`, ...auditUser(by) } });
      ch.push(`${l.cardNo} ${l.plannedPcs}→${next}`);
    }
    out.push(`${g[0].poNumber.slice(-28)} ${g[0].markNo} ${g[0].cutLengthMm}: before ${before}, BOM ${bomQty}, cut ${cut}, open ${Math.max(0, target - cut)} on ${keeper.cardNo} | ${ch.join(', ') || 'ok'}`);
  }
  for (const [i, t] of out.entries()) await prisma.editLog.create({ data: { tableName: 'app_maintenance', recordId: 0, fieldName: `merge fix 20-12 ${String(i).padStart(3, '0')}`, oldValue: null, newValue: t.slice(0, 4000), ...auditUser(by) } }).catch(() => null);
  return out;
}

/** Puja 20-12-2026: instruments "honge zaroor" – locate in the factory and enter them (need rows marked TO_CHECK + remark). */
export async function labLocateInstruments(): Promise<string[]> {
  const { Prisma } = await import('@prisma/client');
  const note = 'Puja 20-12-2026: shayad factory mein hai – dhoondh kar make / serial / range / calibration ke saath enter karein (Satya / Pandeyji).';
  const notAvail = ['%try square%', '%bevel protractor%', '%radius%', '%fillet%', '%plug / pin gauge%', '%thread ring%', '%adhesion%'];
  const spec = ['%vernier%', '%measuring tape%'];
  const out: string[] = [];
  const a = await prisma.$executeRaw(Prisma.sql`UPDATE lab_instrument_needs SET availability = 'TO_CHECK', remarks = left(concat_ws(' | ', remarks, ${note}), 500), updated_by_name = 'Puja Agarwal instruction 20-12-2026 (entered by system)', updated_at = now()
    WHERE active AND availability = 'NOT_AVAILABLE' AND label ILIKE ANY (${notAvail}::text[])`);
  const b = await prisma.$executeRaw(Prisma.sql`UPDATE lab_instrument_needs SET remarks = left(concat_ws(' | ', remarks, ${'Puja 20-12-2026: 300 mm vernier / 10 m tape shayad factory mein hai – dhoondh kar enter karein.'}), 500), updated_by_name = 'Puja Agarwal instruction 20-12-2026 (entered by system)', updated_at = now()
    WHERE active AND label ILIKE ANY (${spec}::text[])`);
  out.push(`${a} need rows set "To check – locate", ${b} vernier / tape rows noted`);
  await prisma.editLog.create({ data: { tableName: 'lab_instrument_needs', recordId: 0, fieldName: 'remarks', oldValue: null, newValue: out[0], userName: 'Puja Agarwal instruction 20-12-2026 (entered by system)' } }).catch(() => null);
  return out;
}

/**
 * Puja 20-12-2026 ("abhi kro"): UPCL joint inspection 02-12-2026 (Er. Dinesh Chauhan, letter 1486/SE(I&QA)/UPCL dt
 * 21-11-2026; Arpan's WhatsApp "Inspection Report – CEEBUILD – Lot1", 18-12) – all offered qty accepted; DA No. 1583 dt
 * 08-12-2026. Order NC26Y-00008. A sent / scheduled call of the order gets INSPECTED → result (all accepted) → MICC
 * through the app's own functions; with no such call, one inspection register row (never a duplicate).
 */
export async function upclLot1Inspection(by: AuthUser): Promise<string[]> {
  const out: string[] = [];
  const REMARK = 'UPCL joint inspection 02-12-2026 by Er. Dinesh Chauhan (AE I&QA), letter 1486/SE(I&QA)/UPCL dt 21-11-2026 – all offered qty accepted: GI pipe 150 mm 1.302 km, GI pipe 100 mm 1.795 km, channel 125x65x6 1336 kg, GI strip 35x6 595.003 kg, GI strip 25x6 1125 m, earthing rod 1500 nos, 33 kV danger board 2, 11 kV danger board 4, 33 kV stay set 6, 11 kV stay set 8, stay clamp 14. DA No. 1583 dt 08-12-2026. Report: Arpan WhatsApp 18-12-2026 "Inspection Report - CEEBUILD - Lot1.pdf" (upload the copy on the order).';
  const order = await prisma.order.findFirst({ where: { poNumber: 'NC26Y-00008' }, select: { id: true } });
  if (!order) return ['order NC26Y-00008 not found – nothing recorded'];
  const calls = await prisma.inspectionCall.findMany({ where: { orderId: order.id, status: { not: 'CANCELLED' } }, include: { lines: true }, orderBy: { id: 'asc' } });
  out.push(`calls of NC26Y-00008: ${calls.map((c) => `${c.callNo ?? `#${c.id}`} ${c.status} ${c.callDate?.toISOString().slice(0, 10) ?? ''}`).join(', ') || 'none'}`);
  const calls2 = calls.filter((c) => ['SENT', 'SCHEDULED', 'INSPECTED'].includes(c.status));
  if (calls2.length === 1) {
    const c = calls2[0];
    const calls_ = await import('@/modules/inspection/server/calls');
    if (c.status === 'SENT') await calls_.moveCall(c.id, 'SCHEDULED', { scheduledDate: '2026-12-02', inspector: 'Er. Dinesh Chauhan, AE (I&QA), UPCL' }, by);
    const fresh = await prisma.inspectionCall.findUnique({ where: { id: c.id }, select: { status: true } });
    if (fresh?.status === 'SCHEDULED') await calls_.moveCall(c.id, 'INSPECTED', { inspectedDate: '2026-12-02' }, by);
    await calls_.recordResult(c.id, { inspectedDate: '2026-12-02', remarks: REMARK, lines: c.lines.map((l) => ({ id: l.id, acceptedQty: l.inspQty, reworkQty: 0 })) }, by);
    await calls_.recordMicc(c.id, { miccNo: 'DA No. 1583', miccDate: '2026-12-08' }, by);
    out.push(`call ${c.callNo ?? c.id}: inspected 02-12, all ${c.lines.reduce((a, l) => a + l.inspQty, 0)} pcs accepted, MICC = DA No. 1583 dt 08-12-2026`);
    return out;
  }
  if (calls2.length > 1) { out.push('more than one open call – not recorded, choose on the Client inspection page'); return out; }
  const dup = await prisma.inspection.findFirst({ where: { orderId: order.id, OR: [{ mcNo: { contains: '1583' } }, { inspectionNo: { contains: '1583' } }, { inspectionDate: new Date('2026-12-02T00:00:00Z') }] }, select: { id: true, inspectionNo: true } });
  if (dup) { out.push(`already in the inspection register: #${dup.id} ${dup.inspectionNo} – not duplicated`); return out; }
  const row = await prisma.inspection.create({ data: { orderId: order.id, inspectionNo: 'UPCL JIR 02-12-2026 (Lot 1)', mcNo: 'DA No. 1583 dt 08-12-2026', inspectionDate: new Date('2026-12-02T00:00:00Z'), remarks: REMARK.slice(0, 1000), createdByName: by.name } });
  await prisma.editLog.create({ data: { tableName: 'inspections', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: REMARK.slice(0, 4000), ...auditUser(by) } });
  out.push(`inspection register row #${row.id} added (no open call on the order)`);
  return out;
}
