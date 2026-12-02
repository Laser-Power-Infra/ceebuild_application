import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { gradeLot, matchPurchaseRefs, stockTakeSummary, type Grade } from '@/lib/stores/trace';
import { audit, num, optInt, optNum, reqDate, reqStr, str, todayIst, ymd } from './common';
import { storeItems } from './storesMaster';

/** Current RM stock (store stock rows with qty) with grade A / B / C and the physical-verification flag. */
export async function gradedStock() {
  const stock = await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 } }, orderBy: [{ sectionKey: 'asc' }, { lengthMm: 'desc' }] });
  const grades = await prisma.stockLotGrade.findMany({ where: { lotType: 'STORE', lotId: { in: stock.map((s) => s.id) } } });
  const gm = new Map(grades.map((g) => [g.lotId, g]));
  const refs = await prisma.rmPurchaseRef.findMany({ where: { id: { in: grades.map((g) => g.purchaseRefId).filter((x): x is number => !!x) } } });
  const rm = new Map(refs.map((r) => [r.id, r]));
  const kg = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(stock.map((s) => s.sectionKey))] } }, select: { sectionKey: true, kgPerM: true } })).map((s) => [s.sectionKey, Number(s.kgPerM)]));
  return stock.map((s) => {
    const g = gm.get(s.id);
    const ref = g?.purchaseRefId ? rm.get(g.purchaseRefId) ?? null : null;
    // Old stock has no mill TC on file: a purchase reference alone makes it B at best until a TC is attached.
    const auto = gradeLot({ hasPurchaseRef: !!ref, hasTc: false, heatsClear: false, physicallyVerified: g ? !g.physicalVerificationPending : false });
    const grade = (g?.manualGrade as Grade | null) ?? auto.grade;
    return { ...s, kg: Math.round(((s.lengthMm / 1000) * s.qty * (kg.get(s.sectionKey) ?? 0)) * 10) / 10, grade, auto, manual: g?.manualGrade ?? null, manualReason: g?.manualReason ?? null, pvPending: g ? g.physicalVerificationPending : true, ref };
  });
}

/** Grade / purchase ref / verification of one stock row (manual grade needs a reason). */
export async function setStockGrade(lotId: number, input: Record<string, unknown>, user: AuthUser) {
  const manualGrade = ['A', 'B', 'C'].includes(String(input.manualGrade)) ? String(input.manualGrade) : null;
  const manualReason = str(input.manualReason, 300);
  if (manualGrade && !manualReason) throw new UserError('Give the reason for a manual grade.');
  const purchaseRefId = optInt(input.purchaseRefId, 'Purchase ref', 1);
  const data = { manualGrade, manualReason, purchaseRefId, physicalVerificationPending: input.verified !== 'on', updatedByName: user.name, updatedAt: new Date() };
  await prisma.$transaction(async (tx) => {
    const prev = await tx.stockLotGrade.findUnique({ where: { lotType_lotId: { lotType: 'STORE', lotId } } });
    await tx.stockLotGrade.upsert({ where: { lotType_lotId: { lotType: 'STORE', lotId } }, create: { lotType: 'STORE', lotId, ...data }, update: data });
    await audit(tx, user, 'stock_lot_grades', lotId, 'grade', prev, data);
  });
}

// ---------------------------------------------------------------- purchase reference (old indent sheet x PO)

export async function purchaseRefs(filter: { unmatched?: boolean } = {}) {
  return prisma.rmPurchaseRef.findMany({ where: filter.unmatched ? { poNo: null } : {}, orderBy: { oldIndentRef: 'asc' }, take: 600 });
}
export async function addPurchaseRef(input: Record<string, unknown>, user: AuthUser) {
  const row = await prisma.rmPurchaseRef.create({
    data: {
      oldIndentRef: reqStr(input.oldIndentRef, 'Old indent ref', 60),
      sectionKey: reqStr(input.sectionKey, 'Section', 40).toUpperCase().replace(/\s+/g, ''),
      lengthMm: optInt(input.lengthMm, 'Length', 1, 20000),
      qty: optNum(input.qty, 'Qty', 0, 1e7),
      poNo: str(input.poNo, 60),
      poDate: String(input.poDate ?? '') ? reqDate(input.poDate, 'PO date') : null,
      vendorName: str(input.vendorName, 120),
      matchHow: str(input.poNo, 60) ? 'MANUAL' : 'NONE',
      confirmed: !!str(input.poNo, 60),
      source: 'MANUAL',
      updatedByName: user.name,
    },
  });
  await audit(prisma, user, 'rm_purchase_refs', row.id, 'ALL_FIELDS', 'NONE (New Record)', input);
}

/** Proposes a PO for every unmatched old indent line from the issued indent lines' "Ordered to" refs (not confirmed). */
export async function autoMatchPurchaseRefs(user: AuthUser) {
  const refs = await prisma.rmPurchaseRef.findMany({ where: { poNo: null } });
  const po = await prisma.rmIndentLine.findMany({ where: { orderRef: { not: null } }, select: { orderRef: true, sectionKey: true, barLengthMm: true, bars: true, orderedToName: true, orderDate: true } });
  const m = matchPurchaseRefs(
    refs.map((r) => ({ ref: r.oldIndentRef, sectionKey: r.sectionKey, lengthMm: r.lengthMm, qty: num(r.qty) })),
    po.map((p) => ({ poNo: p.orderRef!, sectionKey: p.sectionKey, lengthMm: p.barLengthMm, qty: p.bars, vendor: p.orderedToName, poDate: ymd(p.orderDate) })),
  );
  let n = 0;
  for (const x of m) {
    if (!x.po) continue;
    const r = refs.find((y) => y.oldIndentRef === x.ref)!;
    await prisma.rmPurchaseRef.update({ where: { id: r.id }, data: { poNo: x.po.poNo, vendorName: x.po.vendor, poDate: x.po.poDate ? new Date(x.po.poDate + 'T00:00:00Z') : null, matchHow: x.how, confirmed: false, updatedByName: user.name, updatedAt: new Date() } });
    await audit(prisma, user, 'rm_purchase_refs', r.id, 'po_no (auto match)', null, { poNo: x.po.poNo, how: x.how });
    n++;
  }
  return { matched: n, unmatched: refs.length - n };
}
export async function confirmPurchaseRef(id: number, user: AuthUser) {
  await prisma.rmPurchaseRef.update({ where: { id }, data: { confirmed: true, updatedByName: user.name, updatedAt: new Date() } });
  await audit(prisma, user, 'rm_purchase_refs', id, 'confirmed', false, true);
}

// ---------------------------------------------------------------- full stock take

export async function stockTakes() {
  const takes = await prisma.stockTake.findMany({ orderBy: { id: 'desc' }, take: 20, include: { lines: true } });
  return takes.map((t) => ({ ...t, summary: stockTakeSummary(t.lines.map((l) => ({ bookQty: Number(l.bookQty), countedQty: num(l.countedQty), kgPerPiece: num(l.kgPerPiece) }))) }));
}

/** Start a full stock take: every RM stock row (RM) or every stores item (STORES) with its book qty. */
export async function startStockTake(scope: 'RM' | 'STORES', user: AuthUser) {
  const open = await prisma.stockTake.findFirst({ where: { scope, status: 'OPEN' } });
  if (open) throw new UserError(`Stock take ${open.takeNo} is still open.`);
  const n = await prisma.stockTake.count();
  const takeNo = `ST-${String(n + 1).padStart(3, '0')}`;
  let lines: { refType: string; refId: number; label: string; bookQty: number; kgPerPiece: number | null }[];
  if (scope === 'RM') {
    const st = await gradedStock();
    lines = st.map((s) => ({ refType: 'STORE', refId: s.id, label: `${s.section} × ${s.lengthMm} mm (${s.kind})${s.location ? ` @ ${s.location}` : ''}`, bookQty: s.qty, kgPerPiece: s.qty ? s.kg / s.qty : null }));
  } else {
    const it = await storeItems();
    lines = it.map((i) => ({ refType: 'ITEM', refId: i.id, label: `${i.name} (${i.uom})`, bookQty: i.balance, kgPerPiece: null }));
  }
  const t = await prisma.stockTake.create({ data: { takeNo, takeDate: new Date(todayIst() + 'T00:00:00Z'), scope, createdByName: user.name, lines: { create: lines } } });
  await audit(prisma, user, 'stock_takes', t.id, 'ALL_FIELDS', 'NONE (New Record)', { takeNo, scope, lines: lines.length });
  return t.id;
}

export async function countLines(takeId: number, input: Record<string, unknown>, user: AuthUser) {
  const t = await prisma.stockTake.findUnique({ where: { id: takeId }, include: { lines: true } });
  if (!t || t.status !== 'OPEN') throw new UserError('Stock take is not open.');
  await prisma.$transaction(async (tx) => {
    for (const l of t.lines) {
      const raw = input[`c_${l.id}`];
      if (raw === undefined || String(raw).trim() === '') continue;
      const v = optNum(raw, l.label, 0, 1e9);
      if (v === num(l.countedQty)) continue;
      await tx.stockTakeLine.update({ where: { id: l.id }, data: { countedQty: v, remark: str(input[`r_${l.id}`], 200), countedByName: user.name } });
      await audit(tx, user, 'stock_take_lines', l.id, 'counted_qty', num(l.countedQty), v);
    }
  });
}

/** Close: counted RM rows lose "physical verification pending"; stores items get an ADJ move for the difference. */
export async function closeStockTake(takeId: number, user: AuthUser) {
  const t = await prisma.stockTake.findUnique({ where: { id: takeId }, include: { lines: true } });
  if (!t || t.status !== 'OPEN') throw new UserError('Stock take is not open.');
  await prisma.$transaction(async (tx) => {
    for (const l of t.lines) {
      if (l.countedQty === null) continue;
      if (l.refType === 'STORE') {
        await tx.stockLotGrade.upsert({ where: { lotType_lotId: { lotType: 'STORE', lotId: l.refId } }, create: { lotType: 'STORE', lotId: l.refId, physicalVerificationPending: false, verifiedTakeId: t.id, updatedByName: user.name }, update: { physicalVerificationPending: false, verifiedTakeId: t.id, updatedByName: user.name, updatedAt: new Date() } });
      } else {
        const d = Number(l.countedQty) - Number(l.bookQty);
        if (d !== 0) {
          const mv = await tx.storeMove.create({ data: { itemId: l.refId, moveDate: t.takeDate, direction: 'ADJ', qty: d, kind: 'STOCK_TAKE', remarks: `Stock take ${t.takeNo}`, createdByName: user.name } });
          await audit(tx, user, 'store_moves', mv.id, 'ALL_FIELDS', 'NONE (New Record)', { stockTake: t.takeNo, itemId: l.refId, diff: d });
        }
      }
    }
    await tx.stockTake.update({ where: { id: takeId }, data: { status: 'CLOSED', closedByName: user.name, closedAt: new Date() } });
    await audit(tx, user, 'stock_takes', takeId, 'status', 'OPEN', 'CLOSED');
  });
}
