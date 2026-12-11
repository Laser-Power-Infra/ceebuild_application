import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { balanceOf, itemKey } from '@/lib/stores/storesMaster';
import { STORE_ITEM_KINDS, WIP_STAGES, countDiff, itemsFromIndents, stagesLeft, wipItem, wipText, type IndentItemIn, type StoreItemKind } from '@/lib/stores/wip';
import { audit, factoryItemNamer, reqDate, str, todayIst, ymd } from './common';
import { worksOrderNo } from '@/lib/orders/worksOrder';

// Stores additions (Puja 05-12-2026): item master from every indent ever made, semi-finished / finished product
// receipts with the stage completed + work left, physical counts confirmed by Satya, issues by employee code mapped to
// the client orders that employee worked on.

const sql = Prisma.sql;
const MIGRATION = 'Stores tables missing – apply migration 20261207130000_stores_wip_counts on the server (after a DB backup).';
const missing = (e: unknown) => /store_move_details|store_counts|bo_indent_lines/.test((e as Error)?.message ?? '') && /does not exist|relation/i.test((e as Error)?.message ?? '');

/** Add every section / item of every indent ever made (RM, bought-out, ERP) that is not yet in the stores master. */
export async function syncItemsFromIndents(user: AuthUser): Promise<string> {
  const [rm, erp, existing] = await Promise.all([
    prisma.$queryRaw<{ name: string | null }[]>(sql`SELECT DISTINCT coalesce(nullif(btrim(section_label), ''), section_key) AS name FROM rm_indent_lines`),
    prisma.$queryRaw<{ name: string | null; uom: string | null }[]>(sql`SELECT DISTINCT ON (upper(btrim(item_name))) item_name AS name, uom FROM erp_indent_lines WHERE coalesce(btrim(item_name), '') <> '' ORDER BY upper(btrim(item_name)), id DESC`),
    prisma.storeItem.findMany({ select: { itemKey: true } }),
  ]);
  // Bought-out lines exist only after the purchase migration (20261207090000).
  const bo = await prisma.$queryRaw<{ name: string | null }[]>(sql`SELECT DISTINCT description AS name FROM bo_indent_lines`).catch((e) => {
    if (missing(e)) return [];
    throw e;
  });
  const rows: IndentItemIn[] = [...rm.map((r) => ({ name: r.name, uom: 'KG', source: 'RM' as const })), ...bo.map((r) => ({ name: r.name, uom: 'NOS', source: 'BO' as const })), ...erp.map((r) => ({ name: r.name, uom: r.uom, source: 'ERP' as const }))];
  const add = itemsFromIndents(rows, new Set(existing.map((e) => e.itemKey)));
  if (!add.length) return 'Every indent item is already in the stores master.';
  const r = await prisma.storeItem.createMany({ data: add.map((a) => ({ itemKey: a.key, name: a.name, category: a.category, uom: a.uom, source: a.source })), skipDuplicates: true });
  const by = add.reduce<Record<string, number>>((t, a) => ({ ...t, [a.source]: (t[a.source] ?? 0) + 1 }), {});
  await audit(prisma, user, 'store_items', 0, 'sync_from_indents', null, { added: r.count, by });
  return `${r.count} item(s) added from the indents (${Object.entries(by).map(([k, v]) => `${k.replace('INDENT_', '')} ${v}`).join(', ')}).`;
}

/** Order + mark choices for a WIP / finished receipt: marks of the order's latest BOM. */
export async function markChoices(orderId: number) {
  const up = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!up) return [];
  const p = await prisma.bomPiece.findMany({ where: { uploadId: up.id, markNo: { not: null }, scopeRemoved: false, clientSupply: false }, select: { markNo: true, partNo: true, description: true, section: true }, orderBy: { rowNo: 'asc' } });
  return [...new Map(p.map((x) => [x.markNo!.toUpperCase(), x])).values()];
}

/** Receive a semi-finished / finished product into the store with the stage completed and the work left. */
export async function receiveWip(input: Record<string, unknown>, user: AuthUser): Promise<string> {
  const kind = String(input.itemKind ?? '') as StoreItemKind;
  if (kind !== 'SEMI_FINISHED' && kind !== 'FINISHED') throw new UserError('Choose Semi-finished or Finished product.');
  const orderId = Number(input.orderId);
  if (!Number.isInteger(orderId) || orderId <= 0) throw new UserError('Choose the order.');
  const markNo = str(input.markNo, 40)?.toUpperCase();
  if (!markNo) throw new UserError('Give the mark no.');
  const pcs = Number(String(input.pcs ?? '').trim());
  if (!Number.isInteger(pcs) || pcs <= 0) throw new UserError('Pieces must be a whole number above 0.');
  const kgRaw = String(input.kg ?? '').replace(/,/g, '').trim();
  const kg = kgRaw ? Number(kgRaw) : null;
  if (kg !== null && !(kg >= 0)) throw new UserError('kg must be a positive number.');
  const stageDone = kind === 'FINISHED' ? 'PACKING' : str(input.stageDone, 20);
  if (kind === 'SEMI_FINISHED' && !WIP_STAGES.some((s) => s.key === stageDone)) throw new UserError('Choose the production stage completed.');
  const picked = Object.keys(input).filter((k) => k.startsWith('left_')).map((k) => k.slice(5));
  const left = stagesLeft(kind, stageDone, null, picked);
  const workLeft = str(input.workLeft, 300);
  if (kind === 'SEMI_FINISHED' && !left.length && !workLeft) throw new UserError('Semi-finished: tick the stages still to be done (or write the work left).');
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true } });
  if (!order) throw new UserError('Order not found.');
  const marks = await markChoices(orderId);
  const m = marks.find((x) => x.markNo!.toUpperCase() === markNo);
  const it = wipItem(kind, order.poNumber, markNo, m?.description ?? m?.section ?? null, orderId);
  const date = reqDate(input.date ?? todayIst(), 'Date');
  const moveId = await prisma.$transaction(async (tx) => {
    const item = await tx.storeItem.upsert({
      where: { itemKey: itemKey(it.key) },
      create: { itemKey: itemKey(it.key), name: it.name, category: kind, uom: 'NOS', spec: m?.section ?? null, location: str(input.location, 60), source: 'WIP_RECEIPT' },
      update: { active: true, updatedAt: new Date() },
    });
    const mv = await tx.storeMove.create({ data: { itemId: item.id, moveDate: date, direction: 'IN', qty: pcs, kind: kind === 'FINISHED' ? 'FG_IN' : 'WIP_IN', orderId, remarks: str(input.remarks, 300), createdByName: user.name } });
    await tx.storeMoveDetail.create({ data: { moveId: mv.id, itemKind: kind, orderId, markNo, partNo: m?.partNo ?? null, pcs, kg, stageDone, stagesLeft: left, workLeft } });
    await audit(tx, user, 'store_moves', mv.id, 'ALL_FIELDS', 'NONE (New Record)', { item: it.name, kind, pcs, kg, stageDone, left, workLeft });
    return mv.id;
  }).catch((e) => {
    if (missing(e)) throw new UserError(MIGRATION);
    throw e;
  });
  void moveId;
  return `${pcs} pcs of ${markNo} (${worksOrderNo(orderId)}) received – ${wipText(kind, stageDone, left, workLeft)}.`;
}

export interface WipRow {
  itemId: number;
  name: string;
  kind: StoreItemKind;
  orderId: number | null;
  poNumber: string | null;
  markNo: string | null;
  partNo: string | null;
  balance: number;
  kg: number | null;
  stageDone: string | null;
  stagesLeft: string[];
  workLeft: string | null;
  status: string;
  lastDate: string | null;
}

/** Semi-finished / finished stock in the store with the latest stage and work left per order + mark. */
export async function wipStock(): Promise<WipRow[]> {
  const items = await prisma.storeItem.findMany({ where: { category: { in: ['SEMI_FINISHED', 'FINISHED'] }, active: true }, include: { moves: { where: { deletedAt: null }, orderBy: { id: 'asc' } } } });
  if (!items.length) return [];
  const moveIds = items.flatMap((i) => i.moves.map((m) => m.id));
  const details = await prisma.storeMoveDetail.findMany({ where: { moveId: { in: moveIds } } }).catch((e) => {
    if (missing(e)) return [];
    throw e;
  });
  const det = new Map(details.map((d) => [d.moveId, d]));
  const orders = await prisma.order.findMany({ where: { id: { in: [...new Set(details.map((d) => d.orderId).filter((x): x is number => !!x))] } }, select: { id: true, poNumber: true } });
  const po = new Map(orders.map((o) => [o.id, o.poNumber]));
  const itemName = await factoryItemNamer(items.map((i) => i.name)); // rule 241: "(PO …)" -> "(WO-29)"
  return items
    .map((i) => {
      const last = [...i.moves].reverse().find((m) => det.has(m.id));
      const d = last ? det.get(last.id)! : null;
      const kind = (STORE_ITEM_KINDS as readonly string[]).includes(i.category) ? (i.category as StoreItemKind) : 'SEMI_FINISHED';
      const kgIn = i.moves.reduce((t, m) => t + Number(det.get(m.id)?.kg ?? 0), 0);
      return {
        itemId: i.id, name: itemName(i.name), kind, orderId: d?.orderId ?? null, poNumber: d?.orderId ? (po.get(d.orderId) ?? null) : null, markNo: d?.markNo ?? null, partNo: d?.partNo ?? null,
        balance: balanceOf(i.moves.map((m) => ({ direction: m.direction, qty: Number(m.qty) }))), kg: kgIn || null, stageDone: d?.stageDone ?? null, stagesLeft: d?.stagesLeft ?? [],
        workLeft: d?.workLeft ?? null, status: wipText(kind, d?.stageDone ?? null, d?.stagesLeft ?? [], d?.workLeft ?? null), lastDate: last ? ymd(last.moveDate) : null,
      };
    })
    .filter((r) => r.balance > 0)
    .sort((a, b) => (a.orderId ?? 0) - (b.orderId ?? 0) || (a.markNo ?? '').localeCompare(b.markNo ?? ''));
}

// ---------------------------------------------------------------- physical count (Satya confirms)

export async function enterCount(input: Record<string, unknown>, user: AuthUser): Promise<string> {
  const itemId = Number(input.itemId);
  const physical = Number(String(input.physicalQty ?? '').replace(/,/g, '').trim());
  if (!Number.isInteger(itemId) || itemId <= 0) throw new UserError('Choose the item.');
  if (!(physical >= 0) || String(input.physicalQty ?? '').trim() === '') throw new UserError('Give the physical qty counted.');
  const it = await prisma.storeItem.findUnique({ where: { id: itemId }, include: { moves: { where: { deletedAt: null }, select: { direction: true, qty: true } } } });
  if (!it) throw new UserError('Item not found.');
  const book = balanceOf(it.moves.map((m) => ({ direction: m.direction, qty: Number(m.qty) })));
  const c = await prisma.storeCount.create({ data: { itemId, countDate: reqDate(input.date ?? todayIst(), 'Count date'), bookQty: book, physicalQty: physical, remarks: str(input.remarks, 300), countedByName: user.name } }).catch((e) => {
    if (missing(e)) throw new UserError(MIGRATION);
    throw e;
  });
  await audit(prisma, user, 'store_counts', c.id, 'ALL_FIELDS', 'NONE (New Record)', { item: it.name, book, physical });
  const d = countDiff(book, physical);
  return d === 0 ? `Count matches the book (${book} ${it.uom}).` : `Count saved: book ${book}, physical ${physical} (${d > 0 ? '+' : ''}${d} ${it.uom}) – waits for Satya's confirmation.`;
}

/** Satya confirms (book follows the floor: ADJ move of the difference) or rejects (recount). */
export async function decideCount(id: number, confirm: boolean, user: AuthUser): Promise<string> {
  const c = await prisma.storeCount.findUnique({ where: { id } });
  if (!c || c.status !== 'ENTERED') throw new UserError('No count waits for confirmation.');
  const d = countDiff(c.bookQty.toNumber(), c.physicalQty.toNumber());
  await prisma.$transaction(async (tx) => {
    let adj: number | null = null;
    if (confirm && d !== 0) {
      const mv = await tx.storeMove.create({ data: { itemId: c.itemId, moveDate: c.countDate, direction: 'ADJ', qty: d, kind: 'COUNT_ADJ', remarks: `Physical count ${ymd(c.countDate)} (book ${c.bookQty.toNumber()}, physical ${c.physicalQty.toNumber()})`, createdByName: user.name } });
      adj = mv.id;
    }
    await tx.storeCount.update({ where: { id }, data: { status: confirm ? 'CONFIRMED' : 'REJECTED', confirmedByName: user.name, confirmedAt: new Date(), adjMoveId: adj } });
    await audit(tx, user, 'store_counts', id, 'status', 'ENTERED', confirm ? `CONFIRMED (adj ${d})` : 'REJECTED');
  });
  return confirm ? (d ? `Confirmed – book adjusted by ${d > 0 ? '+' : ''}${d}.` : 'Confirmed – no difference.') : 'Count rejected – count again.';
}

export async function listCounts() {
  const rows = await prisma.storeCount.findMany({ orderBy: { id: 'desc' }, take: 200 }).catch((e) => {
    if (missing(e)) return null;
    throw e;
  });
  if (!rows) return null;
  const items = await prisma.storeItem.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.itemId))] } }, select: { id: true, name: true, uom: true } });
  const by = new Map(items.map((i) => [i.id, i]));
  const name = await factoryItemNamer(items.map((i) => i.name)); // rule 241: "(PO …)" -> "(WO-29)"
  return rows.map((r) => ({ id: r.id, item: name(by.get(r.itemId)?.name ?? `#${r.itemId}`), uom: by.get(r.itemId)?.uom ?? '', date: ymd(r.countDate), book: r.bookQty.toNumber(), physical: r.physicalQty.toNumber(), diff: countDiff(r.bookQty.toNumber(), r.physicalQty.toNumber()), status: r.status, remarks: r.remarks, by: r.countedByName, confirmedBy: r.confirmedByName }));
}

// ---------------------------------------------------------------- issues by employee -> client orders

/**
 * Issues against an employee code, each mapped to the client orders that employee worked on that day (production
 * entries with the employee as operator); none found = "not mapped".
 */
export async function employeeIssues() {
  const det = await prisma.storeMoveDetail.findMany({ where: { itemKind: 'ISSUE_EMPLOYEE' }, orderBy: { moveId: 'desc' }, take: 200 }).catch((e) => {
    if (missing(e)) return null;
    throw e;
  });
  if (!det?.length) return det ? [] : null;
  const [moves, people] = await Promise.all([
    prisma.storeMove.findMany({ where: { id: { in: det.map((d) => d.moveId) }, deletedAt: null }, include: { item: { select: { name: true, uom: true } } } }),
    prisma.person.findMany({ where: { id: { in: det.map((d) => d.personId).filter((x): x is number => !!x) } }, select: { id: true, name: true } }),
  ]);
  const pn = new Map(people.map((p) => [p.id, p.name]));
  const itemName = await factoryItemNamer(moves.map((m) => m.item.name));
  const out = [];
  for (const d of det) {
    const m = moves.find((x) => x.id === d.moveId);
    if (!m) continue;
    const name = d.personId ? pn.get(d.personId) : null;
    // Rule 241 (Puja 11-12-2026): the orders by works order no. (factory screen).
    const orders = name
      ? await prisma.$queryRaw<{ order_id: number }[]>(sql`
          SELECT DISTINCT e.order_id FROM production_entries e
          WHERE e.entry_date = ${m.moveDate} AND e.operator_name ILIKE ${name} AND e.order_id IS NOT NULL ORDER BY 1`)
      : [];
    out.push({ moveId: m.id, date: ymd(m.moveDate), item: itemName(m.item.name), qty: Number(m.qty), uom: m.item.uom, empCode: d.empCode, name: name ?? null, orders: orders.map((o) => worksOrderNo(o.order_id)) });
  }
  return out;
}

// ---------------------------------------------------------------- found within the premises at a production stage
/**
 * A piece found in the premises after cutting (Puja 05-12-2026: "kis production stage pr h wo mention hone se btr"):
 * stores item "WIP <section> x <length> mm – <stage> done (found)" (FINISHED = finished product), receipt with the
 * stage done and the stages left in store_move_details. No order is assigned here (assignment stays a proposal).
 */
export async function addFoundWip(
  input: { section: string; lengthMm: number; pcs: number; stage: string; location?: string | null; markNo?: string | null; note?: string | null; proposal?: string | null },
  user: AuthUser,
): Promise<string> {
  const kind: StoreItemKind = input.stage === 'FINISHED' ? 'FINISHED' : 'SEMI_FINISHED';
  const stageDone = kind === 'FINISHED' ? 'PACKING' : input.stage;
  if (kind === 'SEMI_FINISHED' && !WIP_STAGES.some((s) => s.key === stageDone)) throw new UserError('Choose the production stage.');
  const section = input.section.trim().toUpperCase().slice(0, 60);
  const left = stagesLeft(kind, stageDone, null);
  const stageTxt = kind === 'FINISHED' ? 'finished' : `${WIP_STAGES.find((s) => s.key === stageDone)!.label.toLowerCase()} done`;
  const name = `${kind === 'FINISHED' ? 'FG' : 'WIP'} ${section} x ${input.lengthMm} mm – ${stageTxt} (found)`.slice(0, 200);
  const key = itemKey(`FOUND|${kind}|${section}|${input.lengthMm}|${stageDone}`);
  const markNo = input.markNo?.trim().toUpperCase().slice(0, 40) || null;
  const remarks = [`Found in premises (${user.name})`, input.note?.trim(), markNo ? `mark ${markNo}` : null, input.proposal].filter(Boolean).join(' – ').slice(0, 300);
  await prisma
    .$transaction(async (tx) => {
      const item = await tx.storeItem.upsert({
        where: { itemKey: key },
        create: { itemKey: key, name, category: kind, uom: 'NOS', spec: section, location: input.location?.slice(0, 60) ?? null, source: 'FOUND_STOCK' },
        update: { active: true, updatedAt: new Date() },
      });
      const mv = await tx.storeMove.create({ data: { itemId: item.id, moveDate: new Date(`${todayIst()}T00:00:00Z`), direction: 'IN', qty: input.pcs, kind: kind === 'FINISHED' ? 'FG_IN' : 'WIP_IN', remarks, createdByName: user.name } });
      await tx.storeMoveDetail.create({ data: { moveId: mv.id, itemKind: kind, markNo, pcs: input.pcs, stageDone, stagesLeft: left, workLeft: `Found in premises – ${input.lengthMm} mm` } });
      await audit(tx, user, 'store_moves', mv.id, 'ALL_FIELDS', 'NONE (New Record)', { item: name, kind, pcs: input.pcs, stageDone, left, location: input.location ?? null, markNo, source: 'Found in premises' });
    })
    .catch((e) => {
      if (missing(e)) throw new UserError(MIGRATION);
      throw e;
    });
  return `Added ${input.pcs} pcs ${section} x ${input.lengthMm} mm – ${wipText(kind, stageDone, left, null)} (stores → Semi-finished / finished).`;
}
