import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { balanceOf, categoryOf, checkIssue, complaintAge, itemKey, minStockState, reorderList, STORE_CATEGORIES } from '@/lib/stores/storesMaster';
import { audit, factoryItemNamer, num, optInt, optNum, reqDate, reqNum, reqStr, str, todayIst, ymd } from './common';

/** Items with balance, monthly use (last 90 days of issues / 3) and min stock state. */
export async function storeItems(filter: { q?: string; category?: string } = {}) {
  const q = (filter.q ?? '').trim();
  const items = await prisma.storeItem.findMany({
    where: { active: true, ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}), ...(filter.category ? { category: filter.category } : {}) },
    orderBy: { name: 'asc' },
  });
  const moves = await prisma.storeMove.findMany({ where: { deletedAt: null, itemId: { in: items.map((i) => i.id) } }, select: { itemId: true, direction: true, qty: true, moveDate: true } });
  const since = new Date(Date.now() - 90 * 86400000);
  // Rule 241: old WIP / FG names "(PO …)" show the works order no. (stores are factory screens).
  const name = await factoryItemNamer(items.map((i) => i.name));
  return items.map((i) => {
    const mine = moves.filter((m) => m.itemId === i.id);
    const balance = balanceOf(mine.map((m) => ({ direction: m.direction, qty: Number(m.qty) })));
    const used = mine.filter((m) => m.direction === 'OUT' && m.moveDate >= since).reduce((t, m) => t + Number(m.qty), 0);
    return { ...i, name: name(i.name), balance, monthlyUse: Math.round((used / 3) * 1000) / 1000, min: minStockState({ minStock: num(i.minStock), proposedMin: num(i.proposedMin), proposalStatus: i.proposalStatus }) };
  });
}

export async function reorder() {
  const items = await storeItems();
  return reorderList(items.map((i) => ({ id: i.id, name: i.name, uom: i.uom, minStock: num(i.minStock), balance: i.balance, lastRate: num(i.lastRate), monthlyUse: i.monthlyUse })));
}

export async function saveStoreItem(input: Record<string, unknown>, user: AuthUser) {
  const name = reqStr(input.name, 'Item name', 200);
  const key = itemKey(name);
  const category = STORE_CATEGORIES.includes(String(input.category) as never) ? String(input.category) : categoryOf(name);
  const exists = await prisma.storeItem.findUnique({ where: { itemKey: key } });
  if (exists) throw new UserError(`"${exists.name}" is already in the stores master.`);
  const row = await prisma.storeItem.create({ data: { itemKey: key, name, category, uom: (str(input.uom, 10) ?? 'NOS').toUpperCase(), spec: str(input.spec, 200), location: str(input.location, 60), source: 'MANUAL' } });
  await audit(prisma, user, 'store_items', row.id, 'ALL_FIELDS', 'NONE (New Record)', { name, category });
}

/** Satya (Production) proposes a min stock; Puja (Admin) approves or rejects. */
export async function proposeMinStock(itemId: number, input: Record<string, unknown>, user: AuthUser) {
  const v = reqNum(input.proposedMin, 'Proposed min stock', 0, 1e7);
  const it = await prisma.storeItem.update({ where: { id: itemId }, data: { proposedMin: v, proposalStatus: 'PROPOSED', proposedByName: user.name, proposedAt: new Date(), updatedAt: new Date() } });
  await audit(prisma, user, 'store_items', itemId, 'proposed_min', null, { proposedMin: v, item: it.name });
}
export async function decideMinStock(itemId: number, approve: boolean, user: AuthUser) {
  const it = await prisma.storeItem.findUnique({ where: { id: itemId } });
  if (!it || it.proposalStatus !== 'PROPOSED') throw new UserError('No proposal awaiting approval.');
  await prisma.$transaction(async (tx) => {
    await tx.storeItem.update({ where: { id: itemId }, data: approve ? { minStock: it.proposedMin, proposalStatus: 'APPROVED', approvedByName: user.name, approvedAt: new Date(), updatedAt: new Date() } : { proposalStatus: 'REJECTED', approvedByName: user.name, approvedAt: new Date(), updatedAt: new Date() } });
    await audit(tx, user, 'store_items', itemId, 'min_stock', num(it.minStock), approve ? num(it.proposedMin) : `REJECTED ${num(it.proposedMin)}`);
  });
}

/** Issue against a machine / production card (never below zero). */
export async function issueItem(input: Record<string, unknown>, user: AuthUser) {
  const itemId = optInt(input.itemId, 'Item', 1)!;
  const qty = reqNum(input.qty, 'Qty', 0.001, 1e7);
  const machineId = optInt(input.machineId, 'Machine', 1);
  const cardNo = str(input.cardNo, 40)?.toUpperCase() ?? null;
  // Employee code (Puja 05-12-2026): issue against a person of the people master (emp code), recorded in store_move_details.
  const empCode = str(input.empCode, 30)?.toUpperCase() ?? null;
  const person = empCode ? await prisma.person.findFirst({ where: { empCode: { equals: empCode, mode: 'insensitive' } }, select: { id: true, name: true, empCode: true } }) : null;
  if (empCode && !person) throw new UserError(`Employee code ${empCode} is not in the people master.`);
  const items = await storeItems();
  const it = items.find((i) => i.id === itemId);
  if (!it) throw new UserError('Item not found.');
  const err = checkIssue(it.balance, qty, { machineId, cardNo, empCode });
  if (err) throw new UserError(err);
  const row = await prisma.storeMove.create({ data: { itemId, moveDate: reqDate(input.date ?? todayIst(), 'Date'), direction: 'OUT', qty, kind: 'ISSUE', machineId, cardNo, issuedTo: str(input.issuedTo, 80) ?? (person ? `${person.empCode} ${person.name}` : null), remarks: str(input.remarks, 300), createdByName: user.name } });
  if (person) {
    await prisma.storeMoveDetail
      .create({ data: { moveId: row.id, itemKind: 'ISSUE_EMPLOYEE', personId: person.id, empCode: person.empCode } })
      .catch(() => undefined); // table missing until migration 20261207130000: the name stays on issued_to
  }
  await audit(prisma, user, 'store_moves', row.id, 'ALL_FIELDS', 'NONE (New Record)', { item: it.name, qty, machineId, cardNo, empCode });
  return row.id;
}

/** Receipt into stores: purchase or fasteners inward (size / grade / lot / TC). */
export async function receiveItem(input: Record<string, unknown>, user: AuthUser, kind: 'PURCHASE' | 'FASTENER_INWARD' | 'OPENING') {
  const itemId = optInt(input.itemId, 'Item', 1)!;
  const it = await prisma.storeItem.findUnique({ where: { id: itemId } });
  if (!it) throw new UserError('Item not found.');
  const rate = optNum(input.rate, 'Rate', 0, 1e7);
  const data = {
    itemId,
    moveDate: reqDate(input.date, 'Date'),
    direction: 'IN',
    qty: reqNum(input.qty, 'Qty', 0.001, 1e7),
    kind,
    vendorName: str(input.vendorName, 120),
    invoiceNo: str(input.invoiceNo, 60),
    rate,
    fastenerSize: kind === 'FASTENER_INWARD' ? reqStr(input.fastenerSize, 'Fastener size (e.g. M16 x 60)', 40) : null,
    fastenerGrade: kind === 'FASTENER_INWARD' ? str(input.fastenerGrade, 20) : null,
    lotNo: str(input.lotNo, 40),
    orderId: optInt(input.orderId, 'Order', 1),
    remarks: str(input.remarks, 300),
    createdByName: user.name,
  };
  await prisma.$transaction(async (tx) => {
    const row = await tx.storeMove.create({ data });
    if (rate || data.vendorName) await tx.storeItem.update({ where: { id: itemId }, data: { ...(rate ? { lastRate: rate } : {}), ...(data.vendorName ? { lastVendor: data.vendorName } : {}), updatedAt: new Date() } });
    await audit(tx, user, 'store_moves', row.id, 'ALL_FIELDS', 'NONE (New Record)', { item: it.name, ...data });
  });
}

/**
 * Manual bought-out receipt (user 14-12-2026): item typed by hand (not a BOM bought-out line) – the store item is found by
 * name or made (category BOUGHT_OUT), then received like a purchase (store_moves IN, order / party / invoice kept).
 */
export async function receiveBoughtOutManual(input: Record<string, unknown>, user: AuthUser) {
  const name = reqStr(input.itemName, 'Item', 120);
  const uom = (str(input.uom, 10) ?? 'NOS').toUpperCase();
  const key = `BO-${name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '')}`.slice(0, 80);
  let it = await prisma.storeItem.findFirst({ where: { OR: [{ itemKey: key }, { name: { equals: name, mode: 'insensitive' } }] } });
  if (!it) {
    it = await prisma.storeItem.create({ data: { itemKey: key, name, category: 'BOUGHT_OUT', uom, spec: str(input.spec, 200), source: 'Manual bought-out entry' } });
    await audit(prisma, user, 'store_items', it.id, 'ALL_FIELDS', 'NONE (New Record)', { name, category: 'BOUGHT_OUT', uom, why: 'manual bought-out entry' });
  }
  await receiveItem({ ...input, itemId: it.id }, user, 'PURCHASE');
  return `Bought-out received: ${input.qty} ${it.uom} ${it.name}.`;
}

/**
 * Several bought-out items on one challan (user 15-12-2026): rows itemName_n / spec_n / qty_n / uom_n share the party,
 * invoice, WO, date and remarks. Every row is checked first (item + qty > 0), so a bad row saves nothing; then each row
 * goes through receiveBoughtOutManual. The old single-item fields (itemName / qty) still work.
 */
export async function receiveBoughtOutManualRows(input: Record<string, unknown>, user: AuthUser) {
  const idx = Object.keys(input).map((k) => /^itemName_(\d+)$/.exec(k)?.[1]).filter((n): n is string => !!n).sort((a, b) => Number(a) - Number(b));
  if (!idx.length) return receiveBoughtOutManual(input, user);
  const { itemName: _n, spec: _s, qty: _q, uom: _u, ...common } = input;
  const rows = idx
    .map((n) => ({ n, itemName: String(input[`itemName_${n}`] ?? '').trim(), spec: input[`spec_${n}`], qty: String(input[`qty_${n}`] ?? '').replace(/,/g, '').trim(), uom: input[`uom_${n}`] }))
    .filter((r) => r.itemName || r.qty);
  if (!rows.length) throw new UserError('Enter at least one item with its qty.');
  rows.forEach((r, i) => {
    if (!r.itemName) throw new UserError(`Item row ${i + 1}: item name is required.`);
    if (!(Number(r.qty) > 0)) throw new UserError(`Item row ${i + 1} (${r.itemName}): qty must be above 0.`);
  });
  const done: string[] = [];
  for (const r of rows) {
    await receiveBoughtOutManual({ ...common, itemName: r.itemName, spec: r.spec, qty: Number(r.qty), uom: r.uom }, user);
    done.push(`${r.qty} ${String(r.uom ?? 'NOS')} ${r.itemName}`);
  }
  return `Bought-out received (${done.length} item${done.length > 1 ? 's' : ''}): ${done.join(', ')}.`;
}

export async function deleteMove(id: number, user: AuthUser) {
  const m = await prisma.storeMove.update({ where: { id }, data: { deletedAt: new Date() } });
  await audit(prisma, user, 'store_moves', id, 'deleted_at', null, m.deletedAt);
}

export async function recentMoves(kind?: string) {
  // The 100 last ENTERED (a back-dated / imported entry still shows right after saving), listed newest date first.
  const rows = await prisma.storeMove.findMany({ where: { deletedAt: null, ...(kind ? { kind } : {}) }, orderBy: { id: 'desc' }, take: 100, include: { item: { select: { name: true, uom: true } } } });
  rows.sort((a, b) => b.moveDate.getTime() - a.moveDate.getTime() || b.id - a.id);
  const name = await factoryItemNamer(rows.map((r) => r.item.name)); // rule 241: "(PO …)" -> "(WO-29)"
  return rows.map((r) => ({ ...r, item: { ...r.item, name: name(r.item.name) }, qty: Number(r.qty), rate: num(r.rate), date: ymd(r.moveDate) }));
}

/** Open stage cards for the issue form's Card picker (UI template FAC-03: issue against machine / card). */
export async function openCardChoices() {
  return prisma.stageCard.findMany({ where: { status: 'OPEN', deletedAt: null }, select: { id: true, cardNo: true, machineCode: true, stage: true }, orderBy: { id: 'desc' }, take: 300 });
}

export async function machineChoices() {
  return prisma.machine.findMany({ where: { active: true }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } });
}

// ---------------------------------------------------------------- complaints register

export async function complaints(status?: string) {
  const rows = await prisma.complaint.findMany({ where: { deletedAt: null, ...(status && status !== 'ALL' ? { status } : {}) }, orderBy: { raisedDate: 'desc' }, take: 200 });
  const today = todayIst();
  return rows.map((r) => ({ ...r, age: complaintAge({ raisedDate: ymd(r.raisedDate)!, targetDate: ymd(r.targetDate), status: r.status, today }) }));
}
export async function addComplaint(input: Record<string, unknown>, user: AuthUser) {
  const n = await prisma.complaint.count();
  const no = `CMP-${String(n + 1).padStart(4, '0')}`;
  const row = await prisma.complaint.create({
    data: {
      complaintNo: no,
      raisedDate: reqDate(input.date, 'Date'),
      source: reqStr(input.source, 'Source', 20),
      partyName: str(input.partyName, 120),
      orderId: optInt(input.orderId, 'Order', 1),
      subject: reqStr(input.subject, 'Subject', 200),
      details: str(input.details, 2000),
      ownerName: str(input.ownerName, 80),
      targetDate: String(input.targetDate ?? '') ? reqDate(input.targetDate, 'Target date') : null,
      createdByName: user.name,
    },
  });
  await audit(prisma, user, 'complaints', row.id, 'ALL_FIELDS', 'NONE (New Record)', input);
}
export async function updateComplaint(id: number, input: Record<string, unknown>, user: AuthUser) {
  const prev = await prisma.complaint.findUnique({ where: { id } });
  if (!prev) throw new UserError('Complaint not found.');
  const status = ['OPEN', 'IN_PROGRESS', 'CLOSED'].includes(String(input.status)) ? String(input.status) : prev.status;
  const actionTaken = str(input.actionTaken, 2000) ?? prev.actionTaken;
  if (status === 'CLOSED' && !actionTaken) throw new UserError('Write the action taken before closing.');
  await prisma.$transaction(async (tx) => {
    await tx.complaint.update({ where: { id }, data: { status, actionTaken, closedDate: status === 'CLOSED' ? new Date(todayIst() + 'T00:00:00Z') : null, updatedAt: new Date() } });
    await audit(tx, user, 'complaints', id, 'status', { status: prev.status, actionTaken: prev.actionTaken }, { status, actionTaken });
  });
}
