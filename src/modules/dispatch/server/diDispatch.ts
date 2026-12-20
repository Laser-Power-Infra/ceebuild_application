import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { checkDiSheet, clientQtyOf, diBalances, suggestMark, type TruckIn } from '@/lib/dispatch/diGrid';
import { markBalances } from './dispatchLines';

// Dispatch by DI (rule 277, Puja 20-12-2026): pick the DI → its lines with the DI balance → pieces per vehicle →
// one dispatch + delivery challan per vehicle, all in one go. Each vehicle is saved through the normal dispatch entry
// (same checks: BOM balance, supply hold, challan no.), then its lines carry the DI line no. and qty in the DI unit.

/** Open DIs (with lines) of live orders, newest first. */
export async function diChoices() {
  const rows = await prisma.dispatchInstruction.findMany({
    where: { lines: { some: {} }, order: { OR: [{ cancelStatus: null }, { cancelStatus: { notIn: ['CANCELLED', 'SUPERSEDED', 'SHORT_CLOSED', 'SUPPLY_HISTORY'] } }] } },
    orderBy: [{ diDate: 'desc' }, { id: 'desc' }],
    take: 300,
    select: { id: true, diNo: true, clientDiNo: true, diDate: true, order: { select: { id: true, poNumber: true, client: true, state: true } } },
  });
  return rows.map((r) => ({ id: r.id, label: `${r.diNo}${r.clientDiNo ? ` (client ${r.clientDiNo})` : ''} · ${r.order.poNumber} · ${r.order.client}${r.order.state ? ` (${r.order.state})` : ''} · ${r.diDate.toISOString().slice(0, 10).split('-').reverse().join('-')}` }));
}

/** The sheet of one DI: lines with sent / balance, the order's marks, and a suggested mark per line. */
export async function diSheet(diId: number) {
  const di = await prisma.dispatchInstruction.findUnique({
    where: { id: diId },
    include: { lines: { orderBy: { lineNo: 'asc' } }, order: { select: { id: true, poNumber: true, client: true, state: true } }, dispatches: { select: { lines: { select: { diLineNo: true, clientQty: true, markNo: true, section: true } } } } },
  });
  if (!di) throw new UserError('DI not found.');
  const sent = di.dispatches.flatMap((d) => d.lines.map((l) => ({ diLineNo: l.diLineNo, clientQty: l.clientQty?.toNumber() ?? null, markNo: l.markNo, section: l.section })));
  const marks = (await markBalances(di.orderId)).map((m) => ({ key: m.key, markNo: m.markNo, item: m.item, section: m.section, lengthMm: m.lengthMm, unitWtKg: m.unitWtKg, balance: m.balance, ready: m.ready, hold: m.hold }));
  const lines = diBalances(
    di.lines.map((l) => ({ lineNo: l.lineNo, description: l.description, uom: l.uom, qty: l.qty.toNumber() })),
    sent,
  ).map((l) => {
    const before = sent.filter((s) => s.diLineNo === l.lineNo).map((s) => marks.find((m) => m.markNo.toUpperCase() === s.markNo.toUpperCase() && (!m.section || !s.section || m.section === s.section))?.key ?? null).find(Boolean) ?? null;
    return { ...l, suggested: suggestMark(l, marks, before) };
  });
  return { di: { id: di.id, diNo: di.diNo, clientDiNo: di.clientDiNo, orderId: di.orderId, po: di.order.poNumber, client: di.order.client, state: di.order.state }, lines, marks };
}

/** Saves the sheet: one dispatch + challan per vehicle that has pieces. Returns the saved dispatches (for the challans). */
export async function saveDiDispatch(diId: number, raw: unknown, user: AuthUser) {
  const trucks = (Array.isArray(raw) ? raw : []) as TruckIn[];
  const sheet = await diSheet(diId);
  const markOf = new Map(sheet.marks.map((m) => [m.key, m]));
  const uomOf = new Map(sheet.lines.map((l) => [l.lineNo, l.uom]));
  // The qty in the DI unit: typed, else worked out from the pieces and the mark.
  const clean: TruckIn[] = trucks.map((t) => ({
    vehicleNo: String(t.vehicleNo ?? '').trim().toUpperCase(),
    date: String(t.date ?? '').slice(0, 10),
    transporter: String(t.transporter ?? '').trim() || null,
    lrNo: String(t.lrNo ?? '').trim() || null,
    driverMobile: String(t.driverMobile ?? '').trim() || null,
    cells: (Array.isArray(t.cells) ? t.cells : [])
      .map((c) => {
        const pieces = Number(c.pieces) || 0;
        const typed = c.clientQty === null || c.clientQty === undefined || String(c.clientQty).trim() === '' ? null : Number(c.clientQty);
        return { lineNo: Number(c.lineNo), markKey: String(c.markKey ?? ''), pieces, clientQty: typed ?? clientQtyOf(pieces, uomOf.get(Number(c.lineNo)) ?? null, markOf.get(String(c.markKey ?? '')) ?? null) };
      })
      .filter((c) => c.pieces > 0),
  }));
  const err = checkDiSheet(clean, sheet.lines);
  if (err) throw new UserError(err);
  // One entry no. per save (Puja 20-12-2026: "entry jo generate ho uska ek entry no generate ho"): DE/<FY>/<nnnn>,
  // written on every dispatch of the save (remarks + edit_logs).
  const { fyOf } = await import('@/lib/dispatch/markLines');
  const fy = fyOf(new Date(`${clean.find((t) => t.cells.length)?.date ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`));
  const prefix = `DE/${fy}/`;
  const last = await prisma.$queryRaw<{ n: number | null }[]>`SELECT max((regexp_match(remarks, ${`${prefix}([0-9]{4})`}))[1]::int) AS n FROM dispatches WHERE remarks LIKE ${`%${prefix}%`}`;
  const entryNo = `${prefix}${String((last[0]?.n ?? 0) + 1).padStart(4, '0')}`;
  const { addRegisterEntry } = await import('@/modules/registers/server/mutations');
  const out: { id: number; challanNo: string | null; vehicleNo: string; warning: string | null }[] = [];
  for (const t of clean.filter((x) => x.cells.length)) {
    const byMark = new Map<string, { pieces: number; lineNo: number; clientQty: number | null }>();
    for (const c of t.cells) {
      const p = byMark.get(c.markKey);
      byMark.set(c.markKey, { pieces: (p?.pieces ?? 0) + c.pieces, lineNo: c.lineNo, clientQty: c.clientQty == null && p?.clientQty == null ? null : (p?.clientQty ?? 0) + (c.clientQty ?? 0) });
    }
    const r = await addRegisterEntry('dispatch', sheet.di.orderId, { diId, date: t.date, vehicleNo: t.vehicleNo, lrNo: t.lrNo, remarks: `Entry ${entryNo} · Dispatch by DI ${sheet.di.diNo} (rule 277)`, lines: [...byMark].map(([markNo, v]) => ({ markNo, pieces: v.pieces })) }, user);
    const id = (r as { id: number }).id;
    await prisma.dispatch.update({ where: { id }, data: { transporter: t.transporter, driverMobile: t.driverMobile } });
    const saved = await prisma.dispatchLine.findMany({ where: { dispatchId: id }, select: { id: true, markNo: true, section: true } });
    for (const [key, v] of byMark) {
      const m = markOf.get(key);
      const row = saved.find((s) => s.markNo.toUpperCase() === (m?.markNo ?? key).toUpperCase() && (!m?.section || !s.section || s.section === m.section));
      if (row) await prisma.dispatchLine.update({ where: { id: row.id }, data: { diLineNo: v.lineNo, clientQty: v.clientQty, clientUom: uomOf.get(v.lineNo) ?? null } });
    }
    await prisma.editLog.create({ data: { tableName: 'dispatches', recordId: id, fieldName: 'DI_LINES', oldValue: null, newValue: `Entry ${entryNo} · Dispatch by DI ${sheet.di.diNo}: ${[...byMark].map(([k, v]) => `${k} ${v.pieces} pcs → DI line ${v.lineNo}${v.clientQty != null ? ` (${v.clientQty} ${uomOf.get(v.lineNo) ?? ''})` : ''}`).join('; ')}${t.transporter ? ` · ${t.transporter}` : ''}`.slice(0, 5000), userName: user.name } });
    out.push({ id, challanNo: (r as { challanNo?: string | null }).challanNo ?? null, vehicleNo: t.vehicleNo, warning: (r as { warning?: string | null }).warning ?? null });
  }
  return { entryNo, dispatches: out };
}
