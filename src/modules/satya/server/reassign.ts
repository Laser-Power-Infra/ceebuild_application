import 'server-only';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { canReassign, CUT_OPS, markBuckets } from '@/lib/satya/stock';
import { createApprovalRequest } from '@/modules/approvalRequests/server';
import { loadOrderFacts } from './facts';
import { getSatyaSettings } from './settings';

// Reassignment (spec 7A): cut pieces to an order using the same common part code; marked pieces only to
// the same mark no. Every reassignment needs Puja's approval (approval_requests STOCK_REASSIGN); the
// material stays with the original order until approved; logged (edit_logs + both orders' execution plan).
// Pieces already sent to galvanising are not moved here (their challans are mark-wise per order).

const up = (s: unknown) => String(s ?? '').trim().toUpperCase();

async function check(fromOrderId: number, markNo: string, toOrderId: number, toMarkNo: string, pcs: number) {
  const [s, facts] = await Promise.all([getSatyaSettings(), loadOrderFacts([fromOrderId, toOrderId])]);
  const from = facts.find((f) => f.orderId === fromOrderId);
  const to = facts.find((f) => f.orderId === toOrderId);
  if (!from) throw new UserError('The giving order is not open / has no validated BOM.');
  if (!to) throw new UserError('The receiving order is not open / has no validated BOM.');
  const fm = from.marks.find((m) => m.markNo === up(markNo));
  const tm = to.marks.find((m) => m.markNo === up(toMarkNo));
  if (!fm) throw new UserError(`Mark ${markNo} is not in ${from.poNumber}.`);
  if (!tm) throw new UserError(`Mark ${toMarkNo} is not in ${to.poNumber}.`);
  const b = markBuckets(fm, s.readyDefinition);
  const movable = Math.max(0, b.cut - Math.max(fm.galvOut, b.ready) - b.forModification);
  if (pcs > movable) throw new UserError(`Only ${movable} piece(s) of ${fm.markNo} can move (cut, not at / back from galvanising).`);
  const unmarked = Math.max(0, b.cut - b.marked);
  const marked = pcs > unmarked;
  const rule = canReassign({ partCode: fm.partCode, targetPartCode: tm.partCode, marked, fromMark: fm.markNo, toMark: tm.markNo });
  if (!rule.ok) throw new UserError(`${rule.reason}: ${fm.markNo} (${fm.partCode ?? 'no part code'}) → ${to.poNumber} ${tm.markNo} (${tm.partCode ?? 'no part code'}).`);
  const open = Math.max(0, tm.bomQty - CUT_OPS.reduce((a, op) => a + (tm.made[op] ?? 0), 0));
  if (pcs > open) throw new UserError(`${to.poNumber} ${tm.markNo} needs only ${open} more piece(s).`);
  return { from, to, fm, tm, marked };
}

/** Satya requests a reassignment; Puja (Admin) approves it on Approval Requests. */
export async function requestReassign(input: Record<string, unknown>, user: AuthUser) {
  const fromOrderId = Number(input.fromOrderId);
  const toOrderId = Number(input.toOrderId);
  const pcs = Number(input.pcs);
  if (!Number.isInteger(pcs) || pcs <= 0) throw new UserError('Pieces must be a whole number above 0.');
  const c = await check(fromOrderId, String(input.markNo ?? ''), toOrderId, String(input.toMarkNo ?? ''), pcs);
  const r = await createApprovalRequest(
    {
      type: 'STOCK_REASSIGN',
      orderId: fromOrderId,
      reason: String(input.reason ?? ''),
      payload: { markNo: c.fm.markNo, partCode: c.fm.partCode, toOrderId, toPoNumber: c.to.poNumber, toMarkNo: c.tm.markNo, pcs, fromPoNumber: c.from.poNumber },
    },
    user,
  );
  for (const [oid, msg] of [
    [fromOrderId, `Reassign request #${r.id}: ${pcs} pcs ${c.fm.markNo} (${c.fm.partCode}) → ${c.to.poNumber} ${c.tm.markNo}; stays here until Puja approves`],
    [toOrderId, `Reassign request #${r.id}: ${pcs} pcs ${c.fm.markNo} from ${c.from.poNumber} → ${c.tm.markNo}`],
  ] as const)
    await prisma.execPlanLog.create({ data: { orderId: oid, kind: 'REASSIGN', status: 'REQUESTED', recipient: 'Puja', message: msg, refId: r.id, createdByName: user.name } });
  return r;
}

/** Applied on Puja's approval: pieces (with the stages they have done) move to the receiving order. */
export async function applyReassign(fromOrderId: number, p: Record<string, unknown>, remark: string, admin: AuthUser): Promise<string> {
  const toOrderId = Number(p.toOrderId);
  const pcs = Number(p.pcs);
  const c = await check(fromOrderId, String(p.markNo), toOrderId, String(p.toMarkNo), pcs);
  const sameMark = c.fm.markNo === c.tm.markNo;
  const moves: { op: string; n: number }[] = [];
  for (const [op, made] of Object.entries(c.fm.made)) {
    if (op === 'NUMBERING' && !sameMark) continue; // unmarked pieces move; marking stays with the giving mark
    const n = Math.min(pcs, Math.max(0, made));
    if (n > 0) moves.push({ op, n });
  }
  if (!moves.length) throw new UserError('Nothing cut to move.');
  await prisma.$transaction(async (tx) => {
    const today = new Date(new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10) + 'T00:00:00Z');
    for (const m of moves) {
      const src = await tx.productionEntry.findFirst({ where: { orderId: fromOrderId, markNo: c.fm.markNo, operation: m.op }, orderBy: { id: 'desc' } });
      if (!src) continue;
      const note = `Reassigned (approval, Puja): ${m.n} pcs ${c.fm.markNo} ${c.from.poNumber} → ${c.to.poNumber} ${c.tm.markNo}. ${remark}`.slice(0, 500);
      const out = await tx.productionEntry.create({ data: { orderId: fromOrderId, entryDate: today, shift: src.shift, machineId: src.machineId, operation: m.op, markNo: c.fm.markNo, pieces: -m.n, remarks: note, createdById: admin.id, createdByName: admin.name, sectionKey: src.sectionKey, lengthMm: src.lengthMm } });
      const inn = await tx.productionEntry.create({ data: { orderId: toOrderId, entryDate: today, shift: src.shift, machineId: src.machineId, operation: m.op, markNo: c.tm.markNo, pieces: m.n, remarks: note, createdById: admin.id, createdByName: admin.name, sectionKey: src.sectionKey, lengthMm: src.lengthMm } });
      await tx.editLog.createMany({
        data: [
          { tableName: 'production_entries', recordId: out.id, fieldName: 'REASSIGN_OUT', oldValue: null, newValue: note, ...auditUser(admin) },
          { tableName: 'production_entries', recordId: inn.id, fieldName: 'REASSIGN_IN', oldValue: null, newValue: note, ...auditUser(admin) },
        ],
      });
    }
    const msg = `Approved: ${pcs} pcs ${c.fm.markNo} (${c.fm.partCode}) ${c.from.poNumber} → ${c.to.poNumber} ${c.tm.markNo}; stages moved: ${moves.map((m) => `${m.op} ${m.n}`).join(', ')}`;
    await tx.execPlanLog.createMany({
      data: [
        { orderId: fromOrderId, kind: 'REASSIGN', status: 'APPROVED', recipient: FACTORY_OWNER_NAME, message: msg, reason: remark, createdByName: admin.name },
        { orderId: toOrderId, kind: 'REASSIGN', status: 'APPROVED', recipient: FACTORY_OWNER_NAME, message: msg, reason: remark, createdByName: admin.name },
      ],
    });
  });
  return `${pcs} pcs ${c.fm.markNo} moved to ${c.to.poNumber} ${c.tm.markNo}.`;
}
