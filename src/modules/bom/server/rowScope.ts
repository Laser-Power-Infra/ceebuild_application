import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { cutsFromPatterns } from '@/lib/rm/indentCheck';
import {
  fabOverrideOf,
  FAB_OVERRIDE_KEY,
  planScopeAction,
  rowActionRight,
  rowIsBoughtOut,
  rowMenu,
  scopeBlockers,
  SCOPE_ACTION_LABEL,
  SCOPE_ACTIONS,
  type BlockerFacts,
  type ScopeAction,
  type ScopeBlocker,
} from '@/lib/bom/scope';

import { scopeCheckUpload } from '@/lib/bom/scopeDb';

// Scope check + carry-over when a BOM is read in (no server-only: the register importer script uses it too).
export { afterBomRead, carryOverScope, loadBoq, scopeCheckUpload } from '@/lib/bom/scopeDb';

// BOM row scope (rule 228, Puja 11-12-2026): Remove – not in PO scope / Restore, Bought-out <-> Fabricated, Client /
// other party supply on single rows of an order's current BOM – a ✓ Correct BOM stays ✓ Correct (status, confirmed by /
// at untouched; the flag re-check never changes the status). Rules in src/lib/bom/scope.ts. Every action: bom_line_fixes
// (the BOM history, kind = the action) + edit_logs; afterwards the RM lots of the order are re-mapped / re-allocated and
// the uncut plan re-reserved (afterBomCorrect, as after "✓ Correct BOM"), and a row switched to fabricated gets its part
// drawing through the automatic part-drawing run (never with invented dimensions).

type Db = Prisma.TransactionClient | typeof prisma;
const sql = Prisma.sql;
const dec = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toNumber());

/** Who may act: Admin, or the BOM owner (uploader) with BOM edit rights. */
export function rowScopeRight(user: AuthUser, upload: { uploadedById: number | null }): string | null {
  return rowActionRight({ admin: isAdminRole(user.role), canEdit: can(user.role, 'bom.edit'), userId: user.id }, upload);
}

/** The BOM tab: may this login use the row actions on this BOM? */
export async function rowScopeRightOf(uploadId: number, user: AuthUser): Promise<{ canAct: boolean; why: string | null; owner: string | null }> {
  const up = await prisma.bomUpload.findUnique({ where: { id: uploadId }, select: { uploadedById: true, uploadedByName: true } });
  if (!up) throw new UserError('BOM not found.');
  const why = rowScopeRight(user, up);
  return { canAct: !why, why, owner: up.uploadedByName };
}

/** Issued indents, open card lines and open cutting-job lines of an order (where its marks are in use). */
export async function loadBlockerFacts(db: Db, orderId: number): Promise<BlockerFacts> {
  const [indents, cards, jobs] = await Promise.all([
    db.rmIndent.findMany({ where: { orderId, status: 'ISSUED' }, select: { indentNo: true, plan: true, lines: { select: { forMark: true } } } }),
    db.planCardLine.findMany({
      where: { orderId, status: { not: 'CLOSED' }, card: { status: { not: 'CLOSED' }, plan: { status: { not: 'CLOSED' } } } },
      select: { cardNo: true, markNo: true, bomLineId: true, plannedPcs: true },
    }),
    db.productionJobLine.findMany({ where: { job: { orderId } }, select: { markNo: true, piecesPlanned: true, job: { select: { jobNo: true } }, bookings: { select: { piecesCut: true } } } }),
  ]);
  return {
    issuedIndents: indents.map((i) => {
      const plan = (i.plan ?? {}) as { patterns?: Parameters<typeof cutsFromPatterns>[0] };
      return { indentNo: i.indentNo, lineMarks: i.lines.map((l) => l.forMark), cutMarks: cutsFromPatterns(plan.patterns ?? []).map((c) => c.markNo) };
    }),
    cardLines: cards.map((c) => ({ cardNo: c.cardNo, markNo: c.markNo, bomLineId: c.bomLineId, pcs: c.plannedPcs })),
    jobLines: jobs.map((j) => ({ jobNo: j.job.jobNo, markNo: j.markNo, open: Math.max(0, j.piecesPlanned - j.bookings.reduce((s, b) => s + (b.piecesCut ?? 0), 0)) })),
  };
}

async function lock(tx: Prisma.TransactionClient, orderId: number, uploadId: number) {
  // Same lock order as importBom / confirmBom: order, then upload.
  await tx.$queryRaw(sql`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`);
  await tx.$queryRaw(sql`SELECT id FROM bom_uploads WHERE id = ${uploadId} FOR UPDATE`);
}

export interface RowScopeResult {
  message: string;
  pieceId: number;
  orderId: number;
  action: ScopeAction;
  /** Follow-up notes (lots re-mapped, part drawing run). */
  notes: string[];
}

export interface RowScopeOpts {
  /** Maintenance job (Admin run, system:maint#… name): right already checked by the Maintenance page. */
  system?: boolean;
  /** Reference document / job named in the history. */
  via?: string | null;
  /** Skip the follow-ups (the job runs them once per order). */
  noFollowUp?: boolean;
}

/**
 * One row action (see the header). Refused: unknown action, no reason, not the order's current BOM, no right, row in use
 * (issued indent / open card / cutting job – named), already in that state. The BOM's status is never changed.
 */
export async function rowScopeAct(pieceId: number, actionIn: string, reasonIn: string, user: AuthUser, opts: RowScopeOpts = {}): Promise<RowScopeResult> {
  const action = actionIn as ScopeAction;
  if (!SCOPE_ACTIONS.includes(action)) throw new UserError('Unknown BOM row action.');
  const reason = String(reasonIn ?? '').trim().slice(0, 1000);
  const ref = await prisma.bomPiece.findUnique({ where: { id: pieceId }, select: { orderId: true, uploadId: true } });
  if (!ref) throw new UserError('BOM row not found.');

  const done = await prisma.$transaction(
    async (tx) => {
      await lock(tx, ref.orderId, ref.uploadId);
      const p = await tx.bomPiece.findUnique({ where: { id: pieceId }, include: { upload: { select: { id: true, status: true, uploadedById: true } } } });
      if (!p) throw new UserError('BOM row not found.');
      const latest = await tx.bomUpload.findFirst({ where: { orderId: p.orderId }, orderBy: { id: 'desc' }, select: { id: true } });
      if (latest?.id !== p.uploadId) throw new UserError('This row is on an earlier BOM of the order – act on the current BOM.');
      if (!opts.system) {
        const why = rowScopeRight(user, p.upload);
        if (why) throw new UserError(why);
      }
      const blockers: ScopeBlocker[] = action === 'SCOPE_REMOVE' || action === 'CLIENT_SUPPLY' || action === 'FAB_SWITCH' ? scopeBlockers({ id: p.id, markNo: p.markNo }, await loadBlockerFacts(tx, p.orderId)) : [];
      const state = { markNo: p.markNo, partNo: p.partNo, section: p.section, totalWtKg: dec(p.totalWtKg), scopeRemoved: p.scopeRemoved, clientSupply: p.clientSupply, raw: p.raw };
      const plan = planScopeAction(state, action, reason, blockers);
      if (!plan.ok) throw new UserError(plan.error ?? 'Refused.');
      const why = `${reason}${opts.via ? ` · ${opts.via}` : ''}`.slice(0, 1000);
      const now = new Date();
      const data: Prisma.BomPieceUpdateInput = { scopeRemoved: plan.after.scopeRemoved, clientSupply: plan.after.clientSupply, scopeNote: why, scopeByName: user.name, scopeAt: now };
      if (plan.fab) data.raw = plan.after.raw as Prisma.InputJsonValue;
      await tx.bomPiece.update({ where: { id: p.id }, data });
      const before = { scopeRemoved: p.scopeRemoved, clientSupply: p.clientSupply, fabOverride: fabOverrideOf(p.raw), boughtOut: rowIsBoughtOut(state), bomStatus: p.upload.status };
      const after = { scopeRemoved: plan.after.scopeRemoved, clientSupply: plan.after.clientSupply, fabOverride: plan.fab ?? fabOverrideOf(p.raw), boughtOut: plan.fab ? plan.fab === 'BOUGHT_OUT' : before.boughtOut, bomStatus: p.upload.status };
      await tx.bomLineFix.create({
        data: { orderId: p.orderId, bomPieceId: p.id, kind: action, before: before as Prisma.InputJsonValue, after: after as Prisma.InputJsonValue, reason: why, byId: user.id > 0 ? user.id : null, byName: user.name },
      });
      const field = action === 'FAB_SWITCH' ? `raw.${FAB_OVERRIDE_KEY}` : action === 'CLIENT_SUPPLY' || action === 'CLIENT_SUPPLY_OFF' ? 'client_supply' : 'scope_removed';
      const oldVal = action === 'FAB_SWITCH' ? (before.boughtOut ? 'BOUGHT_OUT' : 'FABRICATED') : String(field === 'client_supply' ? p.clientSupply : p.scopeRemoved);
      const newVal = action === 'FAB_SWITCH' ? String(plan.fab) : String(field === 'client_supply' ? plan.after.clientSupply : plan.after.scopeRemoved);
      await tx.editLog.create({
        data: { tableName: 'bom_pieces', recordId: p.id, fieldName: field, oldValue: oldVal, newValue: `${newVal} (${SCOPE_ACTION_LABEL[action]}: ${plan.text}${opts.via ? ` · ${opts.via}` : ''}; BOM #${p.uploadId} stays ${p.upload.status === 'CORRECT' ? '✓ Correct' : 'Draft'})`.slice(0, 2000), ...auditUser(user) },
      });
      // Flags follow (a switched line is checked as fabricated / bought-out, a removed row's length no longer clashes, a
      // restored row is checked again) – the flags only, never the BOM's status.
      const { recheckUpload } = await import('./mutations');
      await recheckUpload(tx, p.uploadId);
      return { orderId: p.orderId, status: p.upload.status, text: plan.text, fab: plan.fab };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );

  const notes: string[] = [];
  // The scope check follows the row's new kind (a post switched to fabricated is a structure member, no longer a
  // bought-out the PO has to name).
  await scopeCheckUpload(prisma, ref.uploadId).catch((e) => console.warn(`[bom] scope check after row action: ${(e as Error).message}`));
  if (!opts.noFollowUp) notes.push(...(await rowScopeFollowUp(done.orderId, user, { fabricated: done.fab === 'FABRICATED', confirmed: done.status === 'CORRECT' })));
  return { message: `${SCOPE_ACTION_LABEL[action]} – ${done.text}`, pieceId, orderId: done.orderId, action, notes };
}

/**
 * After row actions on an order: RM lots re-mapped / re-allocated and the uncut plan re-reserved (as after "✓ Correct
 * BOM"; nothing when the order has no lots), and the part-drawing run in the background when a row became fabricated.
 */
export async function rowScopeFollowUp(orderId: number, user: AuthUser, o: { fabricated: boolean; confirmed: boolean }): Promise<string[]> {
  const notes: string[] = [];
  if (o.confirmed) {
    try {
      const { afterBomCorrect } = await import('@/modules/rm/server/receipts');
      const n = await afterBomCorrect(orderId, user);
      if (n) notes.push(n);
    } catch (e) {
      notes.push(`RM lots not re-mapped: ${(e as Error).message}`);
    }
  }
  if (o.fabricated) {
    const { autoPartDrawingsOnEvent } = await import('@/modules/drawingmap/server/autoPartDrawingsHook');
    autoPartDrawingsOnEvent({ kind: 'BOM_CONFIRMED', orderId, status: 'CORRECT' });
    notes.push('part drawing: the automatic part-drawing run makes it from the BOM / approved drawing (Drawings & mapping shows what is missing)');
  }
  return notes;
}

// ------------------------------------------------------------------ history

export interface ScopeHistoryRow {
  id: number;
  at: string;
  byName: string;
  kind: string;
  kindLabel: string;
  mark: string;
  reason: string;
  before: unknown;
  after: unknown;
}
const KIND_LABEL: Record<string, string> = { ...SCOPE_ACTION_LABEL, SCOPE_CARRY: 'Carried to the new BOM version', FIX: 'Fix line', BOM_RIGHT: 'BOM is right – drawing record updated', DRAWING_RIGHT: 'Drawing is right – BOM updated' };

/** The order's BOM history: row actions (rule 228) + Fix line changes, newest first. */
export async function bomHistory(orderId: number, limit = 300): Promise<ScopeHistoryRow[]> {
  const rows = await prisma.bomLineFix.findMany({ where: { orderId }, orderBy: { id: 'desc' }, take: limit });
  const pieces = await prisma.bomPiece.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.bomPieceId))] } }, select: { id: true, markNo: true, partNo: true, uploadId: true } });
  const by = new Map(pieces.map((p) => [p.id, p]));
  return rows.map((r) => {
    const p = by.get(r.bomPieceId);
    return {
      id: r.id,
      at: r.createdAt.toISOString(),
      byName: r.byName,
      kind: r.kind,
      kindLabel: KIND_LABEL[r.kind] ?? r.kind,
      mark: p ? `${[p.partNo, p.markNo].filter((x, i, a) => x && a.indexOf(x) === i).join(' / ') || `row #${p.id}`} (BOM #${p.uploadId})` : `row #${r.bomPieceId}`,
      reason: r.reason,
      before: r.before,
      after: r.after,
    };
  });
}

/** Row menu of one row for the BOM tab (actions it offers, right to use them). */
export async function rowScopeMenu(pieceId: number, user: AuthUser) {
  const p = await prisma.bomPiece.findUnique({ where: { id: pieceId }, include: { upload: { select: { uploadedById: true, uploadedByName: true } } } });
  if (!p) throw new UserError('BOM row not found.');
  const state = { markNo: p.markNo, section: p.section, totalWtKg: dec(p.totalWtKg), scopeRemoved: p.scopeRemoved, clientSupply: p.clientSupply, raw: p.raw };
  const blockers = scopeBlockers({ id: p.id, markNo: p.markNo }, await loadBlockerFacts(prisma, p.orderId));
  return { right: rowScopeRight(user, p.upload), owner: p.upload.uploadedByName, items: rowMenu(state), blockers: blockers.map((b) => `${b.kind === 'INDENT' ? 'Issued indent' : b.kind === 'CARD' ? 'Production card' : 'Cutting job'} ${b.ref} (${b.detail})`), boughtOut: rowIsBoughtOut(state), note: p.scopeNote, check: p.scopeCheck };
}

