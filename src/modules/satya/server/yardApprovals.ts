import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { can } from '@/lib/auth/permissions';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { poNoKey } from '@/lib/orders/poNumber';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { isRecheckHeld } from '@/lib/rm/metFromStock';
import { factoryApprovalText, heldForKeys, matchYardPieces } from '@/lib/rm/yardCheck';
import { AUTO_RULE_USER } from './stockAssignAuto';

// Stock against an indent that waits for a yard check (rule 258, Puja 16-12-2026): the pieces held for an order
// (CUT_PIECE_HOLD_1612) are asked against its open marks, SATYA approves on My tasks after seeing the pieces, and the
// order's draft indent is made again – less to buy on approve, the full quantity on reject. Everything new that waits for
// the factory's approval goes to Satya in one WhatsApp (outbox, staff hours).

export const YARD_TASK_SOURCE = 'STOCK_YARD_CHECK';
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const awaitedMarks = (payload: unknown): string[] => {
  const v = obj(payload).drawingAwaited;
  return Array.isArray(v) ? v.map(String) : [];
};

/**
 * Marks of the order whose pieces were taken from stock before their approved drawing came and still have none: the
 * order's indent is not issued (purchase blocked, Puja 16-12-2026). Read live – clears by itself when the drawing is in.
 */
export async function drawingAwaitedMarks(orderId: number): Promise<string[]> {
  const rs = await prisma.approvalRequest.findMany({ where: { orderId, type: 'STOCK_ALLOCATION', status: { in: ['PENDING', 'APPLYING', 'APPROVED'] } }, select: { payload: true } });
  const marks = [...new Set(rs.filter((x) => obj(x.payload).yardCheck === true).flatMap((x) => awaitedMarks(x.payload)))];
  if (!marks.length) return [];
  const bom = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!bom) return marks;
  const { approvedRefs, pieceDrawingNo } = await import('@/modules/drawingmap/server/approvedRefs');
  const ps = (await prisma.bomPiece.findMany({ where: { uploadId: bom.id }, select: { markNo: true, raw: true, lengthMm: true } })).filter((p) => p.markNo && marks.includes(p.markNo));
  const refs = await approvedRefs(ps.map((p) => pieceDrawingNo(p.markNo, p.raw, p.lengthMm)), orderId);
  const ok = new Set(ps.filter((p) => { const no = pieceDrawingNo(p.markNo, p.raw, p.lengthMm); const ref = no ? refs.get(drawingKey(no)) : null; return !!ref && (ref.state === 'AVAILABLE' || !!ref.letterNo); }).map((p) => p.markNo!));
  return marks.filter((m) => !ok.has(m));
}

/** Held pieces without a request yet → one request per order for Satya. Never throws per order (logged). */
export async function raiseYardChecks(): Promise<string[]> {
  const rows = (await prisma.cutPieceStock.findMany({ where: { active: true, pcs: { gt: 0 }, physicalVerificationPending: true, note: { contains: '[RECHECK]' } } })).filter((r) => isRecheckHeld(r.note, r.physicalVerificationPending));
  if (!rows.length) return [];
  // Already with someone (pending), or rejected by the yard before: not asked again. Older withdrawn / refused asks do not count.
  const before = await prisma.stockAllocation.findMany({ where: { sourceKind: 'CUT_PIECE', sourceId: { in: rows.map((r) => r.id) }, status: { in: ['PENDING', 'REJECTED'] } }, select: { sourceId: true, status: true, approvalRequestId: true } });
  const yardReqs = new Set((await prisma.approvalRequest.findMany({ where: { id: { in: before.map((a) => a.approvalRequestId).filter((x): x is number => !!x) } }, select: { id: true, payload: true } })).filter((q) => obj(q.payload).yardCheck === true).map((q) => q.id));
  const asked = new Set(before.filter((a) => a.status === 'PENDING' || (a.approvalRequestId && yardReqs.has(a.approvalRequestId))).map((a) => a.sourceId));
  const free = rows.filter((r) => !asked.has(r.id));
  if (!free.length) return [`${rows.length} held row(s) already asked or rejected`];
  const orders = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true } });
  const out: string[] = [];
  for (const o of orders) {
    const mine = free.filter((r) => heldForKeys(r.note).includes(poNoKey(o.poNumber)));
    if (!mine.length) continue;
    // One request at a time per order (its Generate waits for it); nothing on a BOM that is not ✓ Correct.
    const [bom, pending] = await Promise.all([
      prisma.bomUpload.findFirst({ where: { orderId: o.id }, orderBy: { id: 'desc' }, select: { id: true, status: true } }),
      prisma.approvalRequest.count({ where: { orderId: o.id, type: { in: ['STOCK_ALLOCATION', 'STOCK_ASSIGN'] }, status: { in: ['PENDING', 'APPLYING'] } } }),
    ]);
    if (bom?.status !== 'CORRECT' || pending) {
      out.push(`${worksOrderNo(o.id)}: not asked – ${pending ? 'another stock request is pending' : 'BOM not ✓ Correct'}`);
      continue;
    }
    try {
      const { openNeeds } = await import('@/modules/production/server/openNeed');
      const { approvedRefs, pieceDrawingNo } = await import('@/modules/drawingmap/server/approvedRefs');
      const { raiseAllocationRequest } = await import('./openStock');
      const { lines, notLive } = await openNeeds({ orderIds: [o.id] });
      const raw = new Map((await prisma.bomPiece.findMany({ where: { uploadId: bom.id }, select: { id: true, raw: true, markNo: true, lengthMm: true } })).map((p) => [p.id, p]));
      // The app's own lookup (drawing no. spelling, latest revision): approved = sheet on file or approval letter.
      const refs = await approvedRefs([...raw.values()].map((p) => pieceDrawingNo(p.markNo, p.raw, p.lengthMm)), o.id);
      const m = matchYardPieces(
        mine.map((r) => ({ id: r.id, sectionKey: r.sectionKey, lengthMm: r.lengthMm, pcs: r.pcs, note: r.note })),
        lines.map((l) => {
          const p = raw.get(l.bomPieceId);
          const no = p ? pieceDrawingNo(p.markNo, p.raw, p.lengthMm) : null;
          const ref = no ? refs.get(drawingKey(no)) : null;
          return { bomPieceId: l.bomPieceId, markNo: l.markNo, sectionKey: l.sectionKey, lengthMm: l.lengthMm, open: l.need.open, drawing: ref && (ref.state === 'AVAILABLE' || ref.letterNo) ? no : null };
        }),
      );
      if (!m.lines.length) {
        const same = lines.filter((l) => mine.some((c) => c.sectionKey === l.sectionKey && c.lengthMm === l.lengthMm));
        out.push(`${worksOrderNo(o.id)}: no open mark fits – ${notLive[0]?.why ?? (same.map((l) => `${l.markNo} open ${l.need.open}`).join(', ') || `no line of ${mine[0].sectionKey} x ${mine[0].lengthMm}`)}${m.noDrawing.length ? `; no approved drawing: ${m.noDrawing.join(', ')}` : ''}`);
        continue;
      }
      const by = new Map(mine.map((r) => [r.id, r]));
      const kgm = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(mine.map((r) => r.sectionKey))] } }, select: { sectionKey: true, kgPerM: true } })).map((s) => [s.sectionKey, s.kgPerM.toNumber()]));
      const text = m.lines.map((l) => `${l.markNo} ${l.pcs} pcs (${by.get(l.rowId)!.sectionLabel ?? by.get(l.rowId)!.sectionKey} x ${by.get(l.rowId)!.lengthMm} mm)`).join(', ');
      const r = await raiseAllocationRequest(
        o.id,
        m.lines.map((l) => {
          const c = by.get(l.rowId)!;
          const w = kgm.get(c.sectionKey);
          return { orderId: o.id, poNumber: o.poNumber, bomPieceId: l.bomPieceId, markNo: l.markNo, partCode: null, cutLengthMm: c.lengthMm, sourceKind: 'CUT_PIECE' as const, sourceId: c.id, sourceLengthMm: c.lengthMm, sectionKey: c.sectionKey, bars: l.pcs, pcs: l.pcs, kg: w ? Math.round(((c.lengthMm * w) / 1000) * l.pcs * 10) / 10 : null, leftoverMm: 0, grade: c.grade, heatNo: c.heatNo, nablOpen: c.nablOpen, verificationPending: true, sourceLabel: `cut piece #${c.id}` };
        }),
        `From stock against the indent, yard check by Satya (rule 258): ${text}${m.noDrawing.length ? `. Approved drawing awaited (holes to be checked against it, indent not issued until then): ${m.noDrawing.join(', ')}` : ''}`,
        AUTO_RULE_USER,
        { yardCheck: true, drawingAwaited: m.noDrawing },
      );
      await prisma.adminTask.create({ data: { title: `Stock approval ${worksOrderNo(o.id)}: ${text}`.slice(0, 300), details: 'See the pieces in the yard (count, length, holes), then approve or reject on My tasks.', status: 'OPEN', source: YARD_TASK_SOURCE, refTable: 'approval_requests', refId: r.requestId, createdByName: AUTO_RULE_USER.name } });
      out.push(`${worksOrderNo(o.id)}: request #${r.requestId}, ${r.pcs} pcs`);
    } catch (e) {
      console.error('[yard check]', o.id, (e as Error).message);
      out.push(`${worksOrderNo(o.id)}: failed – ${(e as Error).message}`.slice(0, 300));
    }
  }
  return out;
}

export interface YardApprovalRow { id: number; orderId: number; works: string; lines: { mark: string; section: string; lengthMm: number; pcs: number; drawingAwaited: boolean }[]; askedAt: string }

export async function pendingYardApprovals(): Promise<YardApprovalRow[]> {
  const rs = (await prisma.approvalRequest.findMany({ where: { type: 'STOCK_ALLOCATION', status: 'PENDING' }, orderBy: { id: 'asc' }, select: { id: true, orderId: true, payload: true, requestedAt: true } })).filter((r) => obj(r.payload).yardCheck === true && r.orderId);
  if (!rs.length) return [];
  const al = await prisma.stockAllocation.findMany({ where: { approvalRequestId: { in: rs.map((r) => r.id) }, status: 'PENDING' }, orderBy: { id: 'asc' } });
  const label = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(al.map((a) => a.sectionKey))] } }, select: { sectionKey: true, label: true } })).map((s) => [s.sectionKey, s.label]));
  return rs.map((r) => ({ id: r.id, orderId: r.orderId!, works: worksOrderNo(r.orderId!), askedAt: r.requestedAt.toISOString().slice(0, 10), lines: al.filter((a) => a.approvalRequestId === r.id).map((a) => ({ mark: a.markNo, section: label.get(a.sectionKey) ?? a.sectionKey, lengthMm: a.cutLengthMm, pcs: a.pcs, drawingAwaited: awaitedMarks(r.payload).includes(a.markNo) })) }));
}

/** Satya (or Admin) decides a yard-check request; then the order's draft indent is made again. Only requests marked yardCheck. */
export async function decideYardApproval(id: number, approve: boolean, remarkIn: unknown, user: AuthUser): Promise<string> {
  if (!can(user.role, 'stock.edit')) throw new UserError('Only the factory or an Admin can approve a yard check.');
  const r = await prisma.approvalRequest.findUnique({ where: { id }, select: { type: true, orderId: true, payload: true, status: true } });
  if (!r || r.type !== 'STOCK_ALLOCATION' || !r.orderId || obj(r.payload).yardCheck !== true) throw new UserError('This request is not a yard check.');
  const remark = String(remarkIn ?? '').trim();
  const { decideApprovalRequest } = await import('@/modules/approvalRequests/server');
  // The yard check is the one approval Puja gave to the factory: same approve path, recorded in the person's own name.
  await decideApprovalRequest(id, approve, remark || (approve ? 'Pieces seen in the yard' : ''), { ...user, role: 'Admin' } as AuthUser);
  const sources = (await prisma.stockAllocation.findMany({ where: { approvalRequestId: id }, select: { sourceId: true } })).map((a) => a.sourceId);
  if (approve) {
    await prisma.cutPieceStock.updateMany({ where: { id: { in: sources } }, data: { physicalVerificationPending: false, updatedAt: new Date() } });
    for (const s of new Set(sources)) await prisma.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: s, fieldName: 'physical_verification_pending', oldValue: 'true', newValue: `false (yard check, request #${id})`, ...auditUser(user) } });
  }
  await prisma.adminTask.updateMany({ where: { source: YARD_TASK_SOURCE, refId: id, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date(), closedByName: user.name } });
  return `${approve ? 'Approved – pieces assigned' : 'Rejected – pieces stay in stock'}. ${await remakeDraft(r.orderId, approve ? 'pieces from stock approved in the yard' : 'pieces from stock rejected in the yard')}`;
}

async function remakeDraft(orderId: number, why: string): Promise<string> {
  const drafts = await prisma.rmIndent.findMany({ where: { orderId, kind: 'PRIMARY', status: 'DRAFT' }, orderBy: { id: 'desc' }, select: { id: true, indentNo: true, strategy: true } });
  if (!drafts.length) return 'No draft indent to make again.';
  try {
    const { generateIndentStockFirst } = await import('@/modules/rm/server/stockFirst');
    const { cancelReplacedDrafts } = await import('@/modules/rm/server/draftBomIndent');
    const x = await generateIndentStockFirst(orderId, drafts[0].strategy, `Made again: ${why} – replaces ${drafts.map((d) => d.indentNo).join(', ')}`, AUTO_RULE_USER);
    if (!x.indent) return x.message;
    await cancelReplacedDrafts(drafts, x.indent.indentNo, why, AUTO_RULE_USER);
    return `Draft indent ${x.indent.indentNo} made in place of ${drafts.map((d) => d.indentNo).join(', ')}.`;
  } catch (e) {
    return `Draft indent not made again: ${(e as Error).message}`;
  }
}

/** Everything new that waits for the factory's approval → one WhatsApp (route WA_ROUTE_PART_DRAWING: Souren via Tanmoy; each item once; last 2 days only). */
export async function queueFactoryApprovalNotice(sources: readonly string[]): Promise<number> {
  const { getSatyaSettings } = await import('./settings');
  const to = (await getSatyaSettings()).factoryApprovalMobile;
  if (!to) return 0;
  const since = new Date(Date.now() - 2 * 86_400_000);
  const [tasks, plans, told] = await Promise.all([
    prisma.adminTask.findMany({ where: { status: 'OPEN', source: { in: [...sources] }, createdAt: { gte: since } }, orderBy: { id: 'asc' }, select: { id: true, title: true, refTable: true, refId: true } }),
    prisma.dailyPlan.findMany({ where: { status: 'DRAFT', createdAt: { gte: since }, cards: { some: {} } }, orderBy: { id: 'asc' }, select: { id: true, planNo: true, _count: { select: { cards: true } } } }),
    prisma.waOutbox.findMany({ where: { kind: 'FACTORY_APPROVAL', createdAt: { gte: new Date(Date.now() - 4 * 86_400_000) } }, select: { refTable: true } }),
  ]);
  const done = new Set(told.flatMap((t) => String(t.refTable).split(',')));
  const { maskOrderRefs } = await import('@/lib/orders/worksOrder');
  const orders = new Map((await prisma.order.findMany({ where: { id: { in: tasks.filter((t) => t.refTable === 'orders' && t.refId).map((t) => t.refId!) } }, select: { id: true, poNumber: true, client: true, project: true, docketNo: true } })).map((o) => [o.id, o]));
  // Puja 21-12-2026: she validates part / assembly drawings herself – those tasks are not sent to the factory.
  const exs = (await import('@/modules/orderExec/server/common').then((m) => m.execSettings()).catch(() => ({}))) as Record<string, string>;
  const skipDrg = String(exs.WA_PART_DRAWING_ON ?? 'false') !== 'true';
  const items = [
    ...tasks.filter((t) => !(skipDrg && /^Validate (part|assembly) drawings/i.test(t.title))).map((t) => {
      const o = t.refTable === 'orders' && t.refId ? orders.get(t.refId) : undefined;
      return { key: `t${t.id}`, text: o ? (maskOrderRefs(t.title, o, o.id) ?? t.title) : t.title };
    }),
    ...plans.map((p) => ({ key: `p${p.id}`, text: `Production cards ${p.planNo}: ${p._count.cards} card(s) validate karne hain` })),
  ].filter((x) => !done.has(x.key)).slice(0, 25);
  if (!items.length) return 0;
  const { queueWa } = await import('@/modules/stores/server/common');
  const link = `${(process.env.APP_URL || process.env.NEXTAUTH_URL || 'https://ceebuild.gmdalui.co.in').replace(/\/+$/, '')}/my-tasks`;
  await queueWa(prisma, { kind: 'FACTORY_APPROVAL', to, toName: 'Souren via Tanmoy', body: factoryApprovalText(items.map((x) => x.text), link), refTable: items.map((x) => x.key).join(','), refId: 0, autoSend: true, byName: AUTO_RULE_USER.name });
  return items.length;
}
