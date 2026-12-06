import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import {
  bomSignature,
  compareBoms,
  findLikelyMatches,
  isBlocking,
  nameKey,
  nextItemCode,
  revisionRefusal,
  setWeight,
  type LikelyMatch,
  type MasterBomLine,
  type MasterItemLite,
} from '@/lib/itemMaster/rules';
import { orderClientLabel } from '@/lib/orders/clientRef';

// Item / BOM master (Puja's enquiries/admin mail 01-12-2026 §6): one BOM per item with an item code,
// duplicates blocked (likely matches shown), revisions only from approved drawings / approved revisions,
// running orders kept on their revision unless Puja (Admin) moves them.

const dec = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const t = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max) || null;

async function log(tx: Prisma.TransactionClient | typeof prisma, user: AuthUser, table: string, id: number, field: string, oldValue: unknown, newValue: unknown) {
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));
  await tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: s(oldValue), newValue: s(newValue), ...auditUser(user) } });
}

export interface ItemSettings {
  itemCodePrefix: string;
  itemCodeDigits: number;
  likelyMatchPct: number;
  likelyWtPct: number;
  optionWtDiffPct: number;
  enquiryDriveEnabled: boolean;
  enquiryDriveRoot: string;
  laserGroupName: string;
  laserEmailDomains: string;
}

/** enquiry_item_settings (seeded by the migration); the defaults below only when the row is missing. */
export async function itemSettings(): Promise<ItemSettings> {
  const s = await prisma.enquiryItemSettings.findUnique({ where: { id: 1 } }).catch(() => null);
  return {
    itemCodePrefix: s?.itemCodePrefix ?? 'ITM',
    itemCodeDigits: s?.itemCodeDigits ?? 5,
    likelyMatchPct: dec(s?.likelyMatchPct) ?? 60,
    likelyWtPct: dec(s?.likelyWtPct) ?? 3,
    optionWtDiffPct: dec(s?.optionWtDiffPct) ?? 5,
    enquiryDriveEnabled: s?.enquiryDriveEnabled ?? false,
    enquiryDriveRoot: s?.enquiryDriveRoot ?? 'Ceebuild Enquiries',
    laserGroupName: s?.laserGroupName ?? 'Laser',
    laserEmailDomains: s?.laserEmailDomains ?? '',
  };
}

const SETTING_FIELDS = {
  itemCodePrefix: 'text',
  itemCodeDigits: 'int',
  likelyMatchPct: 'num',
  likelyWtPct: 'num',
  optionWtDiffPct: 'num',
  enquiryDriveEnabled: 'bool',
  enquiryDriveRoot: 'text',
  laserGroupName: 'text',
  laserEmailDomains: 'text',
} as const;

export async function updateItemSetting(field: string, value: string, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin changes these settings.');
  const kind = SETTING_FIELDS[field as keyof typeof SETTING_FIELDS];
  if (!kind) throw new UserError('Unknown setting.');
  const v = value.trim();
  let data: unknown;
  if (kind === 'bool') data = v === 'true';
  else if (kind === 'int' || kind === 'num') {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || (kind === 'int' && !Number.isInteger(n))) throw new UserError('Enter a number.');
    data = n;
  } else data = v.slice(0, 500);
  if (kind === 'text' && field !== 'laserEmailDomains' && !v) throw new UserError('This setting cannot be blank.');
  const before = await itemSettings();
  await prisma.enquiryItemSettings.upsert({ where: { id: 1 }, create: { id: 1, [field]: data, updatedByName: user.name }, update: { [field]: data, updatedByName: user.name, updatedAt: new Date() } });
  await log(prisma, user, 'enquiry_item_settings', 1, field, before[field as keyof ItemSettings], data);
}

async function gtpMap() {
  const rows = await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } });
  return new Map(rows.map((r) => [r.sectionKey, r.kgPerM.toNumber()]));
}

type RawLine = { markNo: string | null; description: string | null; section: string | null; sectionKey: string | null; lengthMm: number | null; qtyPerSet: Prisma.Decimal | null; kgPerM: Prisma.Decimal | null; unitWtKg: Prisma.Decimal | null; category: string; rateKey: string | null };
export const toMasterLines = (lines: RawLine[]): MasterBomLine[] =>
  lines.map((l) => ({ markNo: l.markNo, description: l.description, section: l.section, sectionKey: l.sectionKey, lengthMm: l.lengthMm, qtyPerSet: dec(l.qtyPerSet), kgPerM: dec(l.kgPerM), unitWtKg: dec(l.unitWtKg), category: l.category, rateKey: l.rateKey }));

async function masterLite(): Promise<MasterItemLite[]> {
  const items = await prisma.bomItem.findMany({ where: { deletedAt: null }, select: { id: true, itemCode: true, name: true, nameKey: true, itemType: true, utility: true, bomSig: true, currentRevId: true } });
  const revs = await prisma.bomItemRevision.findMany({ where: { id: { in: items.map((i) => i.currentRevId).filter((x): x is number => !!x) } }, select: { id: true, setWtKg: true } });
  return items.map((i) => ({ ...i, setWtKg: dec(revs.find((r) => r.id === i.currentRevId)?.setWtKg) }));
}

// ---------------------------------------------------------------- lists

export async function listBomItems(q: string | null) {
  const where: Prisma.BomItemWhereInput = { deletedAt: null };
  if (q?.trim()) where.OR = [{ name: { contains: q.trim(), mode: 'insensitive' } }, { itemCode: { contains: q.trim(), mode: 'insensitive' } }, { utility: { contains: q.trim(), mode: 'insensitive' } }];
  const items = await prisma.bomItem.findMany({ where, orderBy: { itemCode: 'asc' }, include: { _count: { select: { revisions: true, uses: true } } } });
  const revs = await prisma.bomItemRevision.findMany({ where: { id: { in: items.map((i) => i.currentRevId).filter((x): x is number => !!x) } } });
  return items.map((i) => {
    const r = revs.find((x) => x.id === i.currentRevId);
    return {
      id: i.id,
      itemCode: i.itemCode,
      name: i.name,
      itemType: i.itemType,
      utility: i.utility,
      state: i.stateName,
      finish: i.finish,
      uom: i.uom,
      revNo: r?.revNo ?? null,
      drawingRef: r?.drawingRef ?? null,
      approvalRef: r?.approvalRef ?? null,
      setWtKg: dec(r?.setWtKg),
      lineCount: r?.lineCount ?? 0,
      revisions: i._count.revisions,
      uses: i._count.uses,
    };
  });
}

/** Confirmed docket BOMs not yet in the item master (newest first) – candidates to add. */
export async function candidateBoms() {
  const used = await prisma.bomItemUse.findMany({ where: { itemBomId: { not: null } }, select: { itemBomId: true } });
  const revFrom = await prisma.bomItemRevision.findMany({ where: { fromItemBomId: { not: null } }, select: { fromItemBomId: true } });
  const skip = [...used.map((u) => u.itemBomId!), ...revFrom.map((r) => r.fromItemBomId!)];
  const boms = await prisma.itemBom.findMany({
    where: { status: 'CONFIRMED', id: skip.length ? { notIn: skip } : undefined },
    orderBy: { id: 'desc' },
    take: 60,
    select: { id: true, itemId: true, docketId: true, structureType: true, drawingRef: true, galvanised: true, _count: { select: { lines: true } } },
  });
  const items = await prisma.itemTable.findMany({ where: { id: { in: boms.map((b) => b.itemId) } }, select: { id: true, itemNameParty: true, ourItemName: true, docketNoQtnNo: true, finish: true, uom: true } });
  return boms.map((b) => {
    const it = items.find((i) => i.id === b.itemId);
    return { bomId: b.id, itemId: b.itemId, docketNo: it?.docketNoQtnNo ?? null, name: it?.ourItemName || it?.itemNameParty || b.structureType || `Item ${b.itemId}`, partyName: it?.itemNameParty ?? null, structureType: b.structureType, drawingRef: b.drawingRef, finish: it?.finish ?? null, uom: it?.uom ?? null, lines: b._count.lines };
  });
}

async function bomLines(itemBomId: number) {
  const bom = await prisma.itemBom.findUnique({ where: { id: itemBomId }, include: { lines: { orderBy: { rowNo: 'asc' } } } });
  if (!bom) throw new UserError('BOM not found.');
  return { bom, lines: toMasterLines(bom.lines) };
}

/** Likely matches of a docket BOM before it enters the master (shown instead of creating a duplicate). */
export async function checkBomItem(itemBomId: number, input: Record<string, unknown>): Promise<{ matches: (LikelyMatch & { blocking: boolean })[]; setWtKg: number }> {
  const [{ bom, lines }, gtp, items, s] = await Promise.all([bomLines(itemBomId), gtpMap(), masterLite(), itemSettings()]);
  const setWtKg = setWeight(lines, gtp);
  const docket = bom.docketId ? await prisma.dockerPartyName.findUnique({ where: { id: bom.docketId }, select: { utility: true } }) : null;
  const matches = findLikelyMatches({ name: t(input.name) ?? bom.structureType ?? '', itemType: t(input.itemType) ?? bom.structureType, utility: t(input.utility) ?? docket?.utility ?? null, bomSig: bomSignature(lines), setWtKg }, items, s);
  return { matches: matches.map((m) => ({ ...m, blocking: isBlocking(m) })), setWtKg };
}

/**
 * A confirmed docket BOM enters the item master with an item code (Rev 0). Exact duplicates are refused;
 * similar items must be used instead or overridden with a reason. `useExistingId` links the BOM to an
 * existing master item instead (no new code, no new revision).
 */
export async function addBomItem(itemBomId: number, input: Record<string, unknown>, user: AuthUser) {
  const [{ bom, lines }, gtp, s] = await Promise.all([bomLines(itemBomId), gtpMap(), itemSettings()]);
  if (bom.status !== 'CONFIRMED') throw new UserError('Only a confirmed BOM enters the item master.');
  if (!lines.length) throw new UserError('The BOM has no lines.');
  const useExisting = Number(input.useExistingId) || null;
  if (useExisting) {
    const it = await prisma.bomItem.findUnique({ where: { id: useExisting } });
    if (!it || it.deletedAt || !it.currentRevId) throw new UserError('Item not found.');
    await prisma.bomItemUse.upsert({
      where: { bomItemId_itemId: { bomItemId: it.id, itemId: bom.itemId } },
      create: { bomItemId: it.id, revId: it.currentRevId, itemId: bom.itemId, docketId: bom.docketId, itemBomId: bom.id, source: 'MASTER_ADD', createdByName: user.name },
      update: { itemBomId: bom.id },
    });
    await log(prisma, user, 'bom_item_uses', it.id, 'item_id', null, bom.itemId);
    return { id: it.id, itemCode: it.itemCode, created: false };
  }
  const name = t(input.name) ?? bom.structureType;
  if (!name) throw new UserError('Item name is required.');
  const docket = bom.docketId ? await prisma.dockerPartyName.findUnique({ where: { id: bom.docketId }, select: { utility: true, state: true } }) : null;
  const item = await prisma.itemTable.findUnique({ where: { id: bom.itemId }, select: { finish: true, uom: true } });
  const itemType = t(input.itemType) ?? bom.structureType;
  const utility = t(input.utility) ?? docket?.utility ?? null;
  const setWtKg = setWeight(lines, gtp);
  const sig = bomSignature(lines);
  const matches = findLikelyMatches({ name, itemType, utility, bomSig: sig, setWtKg }, await masterLite(), s);
  const blocking = matches.filter(isBlocking);
  if (blocking.length) throw new UserError(`Duplicate – already in the item master: ${blocking.map((m) => `${m.item.itemCode} ${m.item.name}`).join('; ')}. Use the existing item.`);
  const reason = t(input.notDupReason, 500);
  if (matches.length && !reason) throw new UserError(`Likely matches: ${matches.slice(0, 5).map((m) => `${m.item.itemCode} ${m.item.name}`).join('; ')}. Use one of them, or give the reason why this is a different item.`);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('bom_items_code'))::text AS l`;
    const codes = (await tx.bomItem.findMany({ select: { itemCode: true } })).map((c) => c.itemCode);
    const itemCode = nextItemCode(s.itemCodePrefix, s.itemCodeDigits, codes);
    const it = await tx.bomItem.create({
      data: { itemCode, name: name.slice(0, 200), nameKey: nameKey(name), itemType, utility, stateName: t(input.state) ?? docket?.state ?? null, finish: t(input.finish) ?? item?.finish ?? null, uom: t(input.uom) ?? item?.uom ?? null, bomSig: sig, notDupReason: reason, createdById: user.id, createdByName: user.name },
    });
    const rev = await tx.bomItemRevision.create({
      data: { bomItemId: it.id, revNo: 0, source: 'FIRST_BOM', drawingId: bom.drawingId, drawingRef: bom.drawingRef, fromItemBomId: bom.id, setWtKg, lineCount: lines.length, lines: lines as unknown as Prisma.InputJsonValue, createdByName: user.name },
    });
    await tx.bomItem.update({ where: { id: it.id }, data: { currentRevId: rev.id } });
    await tx.bomItemUse.create({ data: { bomItemId: it.id, revId: rev.id, itemId: bom.itemId, docketId: bom.docketId, itemBomId: bom.id, source: 'MASTER_ADD', createdByName: user.name } });
    await log(tx, user, 'bom_items', it.id, 'ALL_FIELDS', 'NONE (New Record)', { itemCode, name, itemType, utility, fromItemBomId: bom.id, setWtKg, likelyMatches: matches.map((m) => m.item.itemCode), reason });
    return { id: it.id, itemCode, created: true };
  });
}

// ---------------------------------------------------------------- detail, revisions, running orders

export async function bomItemDetail(id: number) {
  const it = await prisma.bomItem.findUnique({ where: { id }, include: { revisions: { orderBy: { revNo: 'desc' } }, uses: true, orderRevs: true } });
  if (!it || it.deletedAt) return null;
  const docketIds = [...new Set(it.uses.map((u) => u.docketId).filter((x): x is number => !!x))];
  const orders = docketIds.length ? await prisma.order.findMany({ where: { docketId: { in: docketIds } }, select: { id: true, poNumber: true, docketId: true, docketNo: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, cancelStatus: true, docket: { select: { partyName: true } } } }) : [];
  const revNo = (rid: number | null | undefined) => it.revisions.find((r) => r.id === rid)?.revNo ?? null;
  const drawings = await prisma.approvedDrawing.findMany({ where: { status: 'APPROVED' }, select: { id: true, drawingNo: true, revision: true, utility: true, itemType: true }, orderBy: { drawingNo: 'asc' } });
  return {
    id: it.id,
    itemCode: it.itemCode,
    name: it.name,
    itemType: it.itemType,
    utility: it.utility,
    state: it.stateName,
    finish: it.finish,
    uom: it.uom,
    notDupReason: it.notDupReason,
    currentRevId: it.currentRevId,
    createdByName: it.createdByName,
    revisions: it.revisions.map((r) => ({
      id: r.id,
      revNo: r.revNo,
      source: r.source,
      drawingRef: r.drawingRef,
      approvalRef: r.approvalRef,
      approvalDate: ymd(r.approvalDate),
      setWtKg: dec(r.setWtKg),
      lineCount: r.lineCount,
      status: r.status,
      lines: r.lines as unknown as MasterBomLine[],
      changes: (r.changes ?? null) as ReturnType<typeof compareBoms> | null,
      createdByName: r.createdByName,
      createdAt: r.createdAt.toISOString(),
    })),
    orders: orders.map((o) => {
      const pin = it.orderRevs.find((p) => p.orderId === o.id);
      const use = it.uses.find((u) => u.docketId === o.docketId);
      const rid = pin?.revId ?? use?.revId ?? it.currentRevId;
      return { orderId: o.id, poNumber: o.poNumber, docketNo: o.docketNo, client: orderClientLabel(o), closed: !!o.cancelStatus, revId: rid, revNo: revNo(rid), pinned: !!pin, movedBy: pin?.movedByName ?? null };
    }),
    uses: it.uses.map((u) => ({ itemId: u.itemId, docketId: u.docketId, revNo: revNo(u.revId), source: u.source })),
    drawings: drawings.map((d) => ({ id: d.id, label: `${d.drawingNo} rev ${d.revision} · ${d.utility} · ${d.itemType}` })),
  };
}

/**
 * New master revision (Admin): from an APPROVED library drawing, or an approved revision = a confirmed BOM
 * with the client approval ref. Running orders are first pinned to the revision they are on.
 */
export async function reviseBomItem(id: number, input: Record<string, unknown>, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only Puja / an Admin revises the master BOM.');
  const source = String(input.source ?? '');
  const it = await prisma.bomItem.findUnique({ where: { id }, include: { revisions: { orderBy: { revNo: 'desc' } }, uses: true } });
  if (!it || it.deletedAt) throw new UserError('Item not found.');
  const cur = it.revisions.find((r) => r.id === it.currentRevId) ?? it.revisions[0] ?? null;
  const gtp = await gtpMap();
  let lines: MasterBomLine[];
  let drawingId: number | null = null;
  let drawingRef: string | null = null;
  let fromItemBomId: number | null = null;
  let approvalRef = t(input.approvalRef, 300);
  let approvalDate: Date | null = null;
  const date = t(input.approvalDate, 10);
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new UserError('Approval date must be a date.');
    approvalDate = new Date(`${date}T00:00:00Z`);
  }
  if (source === 'APPROVED_DRAWING') {
    const d = await prisma.approvedDrawing.findUnique({ where: { id: Number(input.drawingId) || 0 }, include: { lines: { orderBy: { rowNo: 'asc' } } } });
    const refusal = revisionRefusal({ source, drawingStatus: d?.status ?? null });
    if (!d || refusal) throw new UserError(refusal ?? 'Drawing not found.');
    lines = toMasterLines(d.lines);
    drawingId = d.id;
    drawingRef = `${d.drawingNo} rev ${d.revision}`;
    approvalRef = approvalRef ?? d.approvalLetterNo;
    approvalDate = approvalDate ?? d.approvalDate;
  } else if (source === 'APPROVED_REVISION') {
    const refusal = revisionRefusal({ source, approvalRef });
    if (refusal) throw new UserError(refusal);
    const { bom, lines: l } = await bomLines(Number(input.itemBomId) || 0);
    if (bom.status !== 'CONFIRMED') throw new UserError('The revised BOM must be confirmed first.');
    lines = l;
    fromItemBomId = bom.id;
    drawingId = bom.drawingId;
    drawingRef = bom.drawingRef;
  } else throw new UserError(revisionRefusal({ source }) ?? 'Pick the source.');
  if (!lines.length) throw new UserError('The new revision has no BOM lines.');
  const setWtKg = setWeight(lines, gtp);
  const prevLines = (cur?.lines ?? []) as unknown as MasterBomLine[];
  const changes = compareBoms(prevLines, lines, dec(cur?.setWtKg), setWtKg);
  if (cur && !changes.changes.length && changes.wtDeltaKg === 0) throw new UserError('No change against the current revision.');
  const docketIds = [...new Set(it.uses.map((u) => u.docketId).filter((x): x is number => !!x))];
  return prisma.$transaction(async (tx) => {
    // Running orders stay on their revision: pin every order not pinned yet to the revision it is on.
    if (docketIds.length) {
      const orders = await tx.order.findMany({ where: { docketId: { in: docketIds }, cancelStatus: null }, select: { id: true, docketId: true } });
      for (const o of orders) {
        const use = it.uses.find((u) => u.docketId === o.docketId);
        await tx.bomItemOrderRev.upsert({ where: { bomItemId_orderId: { bomItemId: it.id, orderId: o.id } }, create: { bomItemId: it.id, orderId: o.id, revId: use?.revId ?? cur?.id ?? 0 }, update: {} });
      }
    }
    const revNo = (it.revisions[0]?.revNo ?? -1) + 1;
    const rev = await tx.bomItemRevision.create({
      data: { bomItemId: it.id, revNo, source, drawingId, drawingRef, approvalRef, approvalDate, fromItemBomId, setWtKg, lineCount: lines.length, lines: lines as unknown as Prisma.InputJsonValue, changes: changes as unknown as Prisma.InputJsonValue, createdByName: user.name },
    });
    await tx.bomItemRevision.updateMany({ where: { bomItemId: it.id, id: { not: rev.id } }, data: { status: 'SUPERSEDED' } });
    await tx.bomItem.update({ where: { id: it.id }, data: { currentRevId: rev.id, bomSig: bomSignature(lines), updatedAt: new Date() } });
    await log(tx, user, 'bom_items', it.id, 'current_rev', cur ? `Rev ${cur.revNo}` : null, { rev: revNo, source, drawingRef, approvalRef, changes: changes.changes.length, wtDeltaKg: changes.wtDeltaKg });
    return { revNo };
  });
}

/** Puja (Admin) moves a running order to another revision of the item. */
export async function moveOrderRevision(bomItemId: number, orderId: number, revId: number, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only Puja / an Admin moves a running order to another revision.');
  const rev = await prisma.bomItemRevision.findUnique({ where: { id: revId } });
  if (!rev || rev.bomItemId !== bomItemId) throw new UserError('Revision not found for this item.');
  const old = await prisma.bomItemOrderRev.findUnique({ where: { bomItemId_orderId: { bomItemId, orderId } } });
  await prisma.bomItemOrderRev.upsert({
    where: { bomItemId_orderId: { bomItemId, orderId } },
    create: { bomItemId, orderId, revId, movedByName: user.name, movedAt: new Date() },
    update: { revId, movedByName: user.name, movedAt: new Date() },
  });
  await log(prisma, user, 'bom_item_order_revs', bomItemId, `order:${orderId}`, old?.revId ?? null, revId);
}

/** Soft delete (Admin). */
export async function deleteBomItem(id: number, reason: string, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin removes an item.');
  if (!reason.trim()) throw new UserError('Give the reason.');
  const it = await prisma.bomItem.findUnique({ where: { id } });
  if (!it || it.deletedAt) throw new UserError('Item not found.');
  await prisma.bomItem.update({ where: { id }, data: { deletedAt: new Date(), status: 'INACTIVE' } });
  await log(prisma, user, 'bom_items', id, 'DELETED', it.itemCode, reason.trim().slice(0, 500));
}

// ---------------------------------------------------------------- utility rules ("state-specific mandatory")

export async function listUtilityRules() {
  const rows = await prisma.utilityDrawingRule.findMany({ where: { deletedAt: null }, orderBy: { utility: 'asc' } });
  return rows.map((r) => ({ id: r.id, utility: r.utility, state: r.stateName, mandatory: r.mandatory, active: r.active, note: r.note, updatedByName: r.updatedByName }));
}

export async function saveUtilityRule(id: number | null, input: Record<string, unknown>, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin marks utilities state-specific mandatory.');
  const utility = t(input.utility, 200);
  if (!utility) throw new UserError('Utility is required.');
  const data = { utility, stateName: t(input.state, 100), mandatory: input.mandatory !== false && input.mandatory !== 'false', active: input.active !== false && input.active !== 'false', note: t(input.note, 500), updatedByName: user.name, updatedAt: new Date() };
  if (id) {
    const old = await prisma.utilityDrawingRule.findUnique({ where: { id } });
    if (!old || old.deletedAt) throw new UserError('Rule not found.');
    await prisma.utilityDrawingRule.update({ where: { id }, data });
    await log(prisma, user, 'utility_drawing_rules', id, 'ALL_FIELDS', { utility: old.utility, state: old.stateName, mandatory: old.mandatory, active: old.active }, data);
    return { id };
  }
  const r = await prisma.utilityDrawingRule.create({ data });
  await log(prisma, user, 'utility_drawing_rules', r.id, 'ALL_FIELDS', 'NONE (New Record)', data);
  return { id: r.id };
}

export async function deleteUtilityRule(id: number, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin removes a rule.');
  const r = await prisma.utilityDrawingRule.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('Rule not found.');
  await prisma.utilityDrawingRule.update({ where: { id }, data: { deletedAt: new Date(), updatedByName: user.name } });
  await log(prisma, user, 'utility_drawing_rules', id, 'DELETED', r.utility, null);
}

// ---------------------------------------------------------------- party group

/** Party master "Party group" (Laser etc.): clubbed in the party-wise enquiry summary. */
export async function setPartyGroup(partyId: number, group: string, user: AuthUser) {
  const p = await prisma.partyMaster.findUnique({ where: { id: partyId } });
  if (!p) throw new UserError('Party not found.');
  const v = group.trim().slice(0, 100) || null;
  await prisma.partyMaster.update({ where: { id: partyId }, data: { partyGroup: v } });
  await log(prisma, user, 'party_master', partyId, 'party_group', p.partyGroup, v);
}
