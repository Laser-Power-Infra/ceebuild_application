import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { can } from '@/lib/auth/permissions';
import { approvalBlockers, APPROVAL_PENDING_STATUSES, issueBlockers } from '@/lib/drawingmap/mapping';
import { canApproveLine, draftToApprove } from '@/lib/drawingmap/approvalScope';
import { loadMapping } from './load';
import type { ValidationQueueRow } from '../types';
import { CLIENT_LABEL_SQL } from '@/modules/orders/server/query';

// Validation before issue (MD review 28-11, point 5): production (Satya) confirms the part list of the
// order line by line – Accepted, or Correction with remark (the BOM line's length / qty is changed and
// logged). A draft indent stays "Unvalidated" until every line is confirmed; only then can it be issued.

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const dec = (d: Prisma.Decimal | null) => (d === null ? null : d.toNumber());

async function issuedIndentOn(uploadId: number) {
  return prisma.rmIndent.findFirst({ where: { bomUploadId: uploadId, status: 'ISSUED', kind: 'PRIMARY' }, select: { indentNo: true } });
}

/** Accept BOM lines (one or many). Lines with drawing flags must be resolved first. */
export async function acceptLines(orderId: number, pieceIdsIn: unknown, user: AuthUser) {
  const ids = [...new Set((Array.isArray(pieceIdsIn) ? pieceIdsIn : [pieceIdsIn]).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (ids.length === 0) throw new UserError('Choose the lines to accept.');
  const m = await loadMapping(orderId);
  if (!m.bomUploadId) throw new UserError('This order has no BOM.');
  const rows = m.rows.filter((r) => ids.includes(r.pieceId));
  if (rows.length !== ids.length) throw new UserError('Some lines are not on the current BOM of this order: reload.');
  // Rule 265 (Puja 18-12-2026): a drawing flag never holds – the line is accepted with its flag written in the remark
  // (the client is mailed for the drawing by the drawing follow-ups).
  const flagNote = (r: (typeof rows)[number]) => (r.blocking ? `Accepted with drawing flag (rule 265): ${r.flags.filter((f) => f.blocking).map((f) => f.text).join('; ')}`.slice(0, 1000) : null);
  const issued = await issuedIndentOn(m.bomUploadId);
  if (issued) {
    // Fix 22-12-2026 (AKS PO 14(A)): confirming a client approved drawing's no. / rev after the indent changes only the
    // drawing refs, which puts already validated lines on "Re-check (changed)". Re-accepting such a line changes nothing
    // the indent was made from (section, length, qty stay the same), so it is allowed; any other line still needs a
    // cancellation / new indent.
    const onlyRefsChanged = (r: (typeof rows)[number]) =>
      !!r.validation &&
      r.validation.lengthMm === r.lengthMm &&
      (r.validation.totalQty ?? null) === (r.totalQty ?? null) &&
      (r.validation.sectionKey ?? null) === (r.sectionKey ?? null);
    const blocked = rows.filter((r) => !onlyRefsChanged(r));
    if (blocked.length) throw new UserError(`Indent ${issued.indentNo} is already issued on this BOM (${blocked.map((r) => r.markNo).join(', ')}).`);
  }
  // Bulk accept (fix 05-12-2026 "bulk accept hangs without saving"): two writes per line, one after another, inside
  // one transaction ran past the 5 s transaction limit on a large BOM. Now new validations go in one insert, the
  // edit_logs in one insert; only lines accepted before (re-accept) are updated one by one. Same records, same logs.
  const existing = new Map(
    (await prisma.partValidation.findMany({ where: { bomPieceId: { in: rows.map((r) => r.pieceId) } }, select: { id: true, bomPieceId: true, status: true } })).map((v) => [v.bomPieceId, v]),
  );
  const now = new Date();
  const dataOf = (r: (typeof rows)[number]) => ({
    orderId,
    bomUploadId: m.bomUploadId!,
    markNo: r.markNo,
    sectionKey: r.sectionKey,
    lengthMm: r.lengthMm,
    totalQty: r.totalQty,
    status: 'ACCEPTED',
    remark: flagNote(r),
    drawingRefs: r.drawingRefs,
    validatedById: user.id,
    validatedByName: user.name,
    validatedAt: now,
  });
  await prisma.$transaction(
    async (tx) => {
      const fresh = rows.filter((r) => !existing.has(r.pieceId));
      const created = fresh.length
        ? await tx.partValidation.createManyAndReturn({ data: fresh.map((r) => ({ ...dataOf(r), bomPieceId: r.pieceId })), select: { id: true, bomPieceId: true } })
        : [];
      const idOf = new Map(created.map((c) => [c.bomPieceId, c.id]));
      for (const r of rows) {
        const v = existing.get(r.pieceId);
        if (!v) continue;
        await tx.partValidation.update({ where: { id: v.id }, data: { ...dataOf(r), before: Prisma.JsonNull } });
        idOf.set(r.pieceId, v.id);
      }
      await tx.editLog.createMany({
        data: rows.map((r) => ({
          tableName: 'part_validations',
          recordId: idOf.get(r.pieceId)!,
          fieldName: 'status',
          oldValue: existing.get(r.pieceId)?.status ?? 'PENDING',
          newValue: `ACCEPTED ${r.markNo} (${r.drawingRefs})`,
          ...auditUser(user),
        })),
      });
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
  // Rule 244: an MC of the order waiting for these lines – indent / production order re-tried (background).
  (await import('@/modules/orders/server/mcRelease')).retryMcReleaseLater({ orderIds: [orderId], why: 'BOM lines approved' });
  return { accepted: rows.length };
}

/**
 * Correction with remark: production changes the BOM line's length and / or total qty. The BOM
 * piece is updated (weights recalculated) and every change is logged; the line counts as validated
 * with the new values. A draft indent made before the correction must be generated again.
 */
export async function correctLine(orderId: number, pieceId: number, input: { lengthMm?: unknown; totalQty?: unknown; remark?: unknown }, user: AuthUser) {
  const remark = String(input.remark ?? '').trim().slice(0, 1000);
  if (!remark) throw new UserError('Write the remark: what is wrong and what it should be.');
  const len = input.lengthMm === '' || input.lengthMm === null || input.lengthMm === undefined ? null : Number(input.lengthMm);
  const qty = input.totalQty === '' || input.totalQty === null || input.totalQty === undefined ? null : Number(input.totalQty);
  if (len !== null && (!Number.isInteger(len) || len <= 0 || len > 30000)) throw new UserError('Length must be whole mm (1-30000).');
  if (qty !== null && (!Number.isInteger(qty) || qty < 0)) throw new UserError('Total qty must be a whole number.');
  const piece = await prisma.bomPiece.findUnique({ where: { id: pieceId } });
  if (!piece || piece.orderId !== orderId) throw new UserError('BOM line not found on this order.');
  const latest = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (latest?.id !== piece.uploadId) throw new UserError('This line is not on the current BOM of the order.');
  const issued = await issuedIndentOn(piece.uploadId);
  if (issued) throw new UserError(`Indent ${issued.indentNo} is already issued on this BOM: corrections go through a cancellation / new indent.`);

  const newLen = len ?? piece.lengthMm;
  const oldQty = dec(piece.totalQty);
  const newQty = qty ?? oldQty;
  const sets = dec(piece.sets);
  const kgm = dec(piece.kgPerM);
  const changes: [string, unknown, unknown][] = [];
  const data: Prisma.BomPieceUpdateInput = {};
  if (newLen !== piece.lengthMm) {
    data.lengthMm = newLen;
    changes.push(['length_mm', piece.lengthMm, newLen]);
  }
  if (newQty !== oldQty) {
    data.totalQty = newQty;
    changes.push(['total_qty', oldQty, newQty]);
    if (sets && newQty !== null) {
      data.qtyPerSet = r3(newQty / sets);
      changes.push(['qty_per_set', dec(piece.qtyPerSet), r3(newQty / sets)]);
    }
  }
  if (changes.length && kgm && newLen) {
    data.unitWtKg = r3((kgm * newLen) / 1000);
    if (newQty !== null) data.totalWtKg = r3((kgm * newLen * newQty) / 1000);
  }

  return prisma.$transaction(async (tx) => {
    if (changes.length) {
      await tx.bomPiece.update({ where: { id: pieceId }, data });
      for (const [field, o, n] of changes) {
        await tx.editLog.create({
          data: { tableName: 'bom_pieces', recordId: pieceId, fieldName: field, oldValue: o === null ? null : String(o), newValue: `${n} (correction by production: ${remark})`, ...auditUser(user) },
        });
      }
    }
    // Drawing references as they are now (the correction itself does not change the drawings).
    const m = await loadMapping(orderId, { sync: false, db: tx });
    const row = m.rows.find((r) => r.pieceId === pieceId);
    const vdata = {
      orderId,
      bomUploadId: piece.uploadId,
      markNo: piece.markNo,
      sectionKey: piece.sectionKey,
      lengthMm: newLen,
      totalQty: newQty,
      status: 'CORRECTION',
      remark,
      before: { lengthMm: piece.lengthMm, totalQty: oldQty } as Prisma.InputJsonValue,
      drawingRefs: row?.drawingRefs ?? null,
      validatedById: user.id,
      validatedByName: user.name,
      validatedAt: new Date(),
    };
    const v = await tx.partValidation.upsert({ where: { bomPieceId: pieceId }, create: { ...vdata, bomPieceId: pieceId }, update: vdata });
    await tx.editLog.create({
      data: {
        tableName: 'part_validations',
        recordId: v.id,
        fieldName: 'status',
        oldValue: 'PENDING',
        newValue: `CORRECTION ${piece.markNo ?? ''}: ${changes.length ? changes.map(([f, o, n]) => `${f} ${o} -> ${n}`).join(', ') : 'no value change'} – ${remark}`,
        ...auditUser(user),
      },
    });
    return { id: v.id, changed: changes.length };
  }, { timeout: 30_000 });
}

/** Withdraw a line's validation (back to pending). */
export async function resetLine(orderId: number, pieceId: number, user: AuthUser) {
  const v = await prisma.partValidation.findUnique({ where: { bomPieceId: pieceId } });
  if (!v || v.orderId !== orderId) throw new UserError('This line has no validation.');
  if (await issuedIndentOn(v.bomUploadId)) throw new UserError('The indent on this BOM is already issued.');
  await prisma.$transaction([
    prisma.partValidation.delete({ where: { id: v.id } }),
    prisma.editLog.create({ data: { tableName: 'part_validations', recordId: v.id, fieldName: 'DELETED', oldValue: JSON.stringify({ ...v, totalQty: dec(v.totalQty) }), newValue: 'PENDING (validation withdrawn)', ...auditUser(user) } }),
  ]);
  return { id: v.id };
}

// ------------------------------------------------------------------ issue gate

/**
 * Before a primary indent is issued: no BOM line flagged "Drawing mapping missing" / mismatched /
 * revised (Admin may override with a remark, audited), and the indent validated by production
 * (no override). Returns the audit to write once the issue went through.
 */
export async function checkIndentGate(indentId: number, overrideIn: unknown, user: AuthUser) {
  const ind = await prisma.rmIndent.findUnique({ where: { id: indentId }, select: { id: true, orderId: true, kind: true, status: true, indentNo: true } });
  if (!ind) throw new UserError('Indent not found.');
  const none = { log: async () => undefined };
  if (ind.kind !== 'PRIMARY' || ind.status !== 'DRAFT') return none;
  const override = String(overrideIn ?? '').trim().slice(0, 500);
  if (override && !can(user.role, 'indent.gateOverride')) throw new UserError('Only an Admin can override the drawing mapping gate.');
  const m = await loadMapping(ind.orderId, { indentId, sync: false });
  if (!m.indent) throw new UserError('Indent not found.');
  const blockers = [...issueBlockers(m.rows, m.indent.validation, !!override), ...(await drawingApprovalBlockers(ind.orderId, m.rows, !!override))];
  if (blockers.length) throw new UserError(`${ind.indentNo} cannot be issued: ${blockers.join(' ')}${!override && m.totals.blocking && can(user.role, 'indent.gateOverride') ? ' (Admin: issue with override remark from the Drawing check panel.)' : ''}`);
  const flagged = m.rows.filter((r) => r.blocking);
  if (flagged.length === 0 && !override) return none;
  // Rule 265: issued with its drawing flags (never held) – the flagged lines are written on the issue.
  if (!override)
    return {
      log: async () => {
        await prisma.editLog.create({
          data: {
            tableName: 'rm_indents',
            recordId: indentId,
            fieldName: 'DRAWING_FLAGS_ON_ISSUE',
            oldValue: `${flagged.length} flagged BOM line(s): ${flagged.slice(0, 40).map((r) => `${r.markNo} [${r.flags.filter((f) => f.blocking).map((f) => f.code).join('/')}]`).join(', ')}`.slice(0, 4000),
            newValue: 'Issued – drawing approval in (Puja 25-12-2026: indent after the drawing approval); the remaining drawing flags are listed here.',
            ...auditUser(user),
          },
        });
      },
    };
  return {
    log: async () => {
      await prisma.editLog.create({
        data: {
          tableName: 'rm_indents',
          recordId: indentId,
          fieldName: 'GATE_OVERRIDE',
          oldValue: `${flagged.length} flagged BOM line(s): ${flagged
            .slice(0, 40)
            .map((r) => `${r.markNo} [${r.flags.filter((f) => f.blocking).map((f) => f.code).join('/')}]`)
            .join(', ')}`,
          newValue: `Issued with Admin override: ${override}`,
          ...auditUser(user),
        },
      });
    },
  };
}

/** Puja 25-12-2026: drawing approval gate on the indent issue (approvalBlockers) – settings + approval register read here. */
export async function drawingApprovalBlockers(orderId: number, rows: Parameters<typeof approvalBlockers>[0], override: boolean): Promise<string[]> {
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const on = String((await execSettings()).INDENT_AFTER_DRAWING_APPROVAL ?? 'true').toLowerCase() !== 'false';
  if (!on || override) return [];
  const pending = await prisma.approvalRegister.findMany({ where: { orderId, docType: { in: ['DRAWING', 'AD'] }, status: { in: [...APPROVAL_PENDING_STATUSES] } }, select: { docNo: true, rev: true } }).catch(() => []);
  return approvalBlockers(rows, pending.map((p) => `${p.docNo} R${p.rev}`), on, override);
}

// ------------------------------------------------------------------ Satya's queue

/** Orders with a draft primary indent whose part list is not fully validated (the "Validation" view). */
export async function validationQueue(): Promise<ValidationQueueRow[]> {
  const rows = await prisma.$queryRaw<{ orderId: number; poNumber: string; client: string | null; indentNo: string; lines: number; done: number; since: Date }[]>(Prisma.sql`
    SELECT o.id AS "orderId", o.po_number AS "poNumber", ${CLIENT_LABEL_SQL} AS client, r.indent_no AS "indentNo",
           count(p.id)::int AS lines, count(v.id)::int AS done, r.created_at AS since
    FROM rm_indents r
    JOIN orders o ON o.id = r.order_id AND o.cancel_status IS NULL
    JOIN "docket-party-name" d ON d.id = o.docket_id
    JOIN bom_pieces p ON p.upload_id = r.bom_upload_id AND NOT p.scope_removed AND NOT p.client_supply
    LEFT JOIN part_validations v ON v.bom_piece_id = p.id
    WHERE r.id = (SELECT max(x.id) FROM rm_indents x WHERE x.order_id = r.order_id AND x.status = 'DRAFT' AND x.kind = 'PRIMARY')
    GROUP BY o.id, o.po_number, o.client, d.party_name, r.indent_no, r.created_at
    ORDER BY r.created_at`);
  // Validations that no longer stand (line / drawing revised) count as re-check.
  const out: ValidationQueueRow[] = [];
  for (const r of rows) {
    const m = await loadMapping(r.orderId, { sync: false }).catch(() => null);
    const recheck = m ? m.rows.filter((x) => x.validationState === 'RECHECK').length : 0;
    const done = m ? m.totals.validated : r.done;
    if (done >= r.lines && recheck === 0) continue;
    out.push({ orderId: r.orderId, poNumber: r.poNumber, client: r.client, indentNo: r.indentNo, lines: r.lines, done, recheck, since: r.since.toISOString() });
  }
  return out;
}

/** Indent state of a live order for Satya's Daily plan: no indent yet, draft (to validate) or issued. */
export interface OrderIndentRow {
  orderId: number;
  poNumber: string;
  client: string | null;
  indentNo: string | null;
  state: 'NONE' | 'DRAFT' | 'ISSUED';
  lines: number;
  done: number;
}

/**
 * Every live order with its latest primary indent (user 04-12: Satya saw only the 2 orders with a draft
 * indent). Draft = part lines validated / total; issued = ready; none = indent not made yet. Read-only.
 */
export async function orderIndentStatus(): Promise<OrderIndentRow[]> {
  const rows = await prisma.$queryRaw<{ orderId: number; poNumber: string; client: string | null; indentNo: string | null; status: string | null; lines: number; done: number; due: Date | null }[]>(Prisma.sql`
    SELECT o.id AS "orderId", o.po_number AS "poNumber", ${CLIENT_LABEL_SQL} AS client,
           r.indent_no AS "indentNo", r.status,
           (SELECT count(*)::int FROM bom_pieces p WHERE p.upload_id = r.bom_upload_id AND NOT p.scope_removed AND NOT p.client_supply) AS lines,
           (SELECT count(*)::int FROM bom_pieces p JOIN part_validations v ON v.bom_piece_id = p.id WHERE p.upload_id = r.bom_upload_id AND NOT p.scope_removed AND NOT p.client_supply) AS done,
           o.delivery_due AS due
    FROM orders o
    LEFT JOIN "docket-party-name" d ON d.id = o.docket_id
    LEFT JOIN LATERAL (
      SELECT x.indent_no, x.status, x.bom_upload_id FROM rm_indents x
      WHERE x.order_id = o.id AND x.status <> 'CANCELLED'
      ORDER BY (x.status = 'ISSUED') DESC, (x.kind = 'PRIMARY') DESC, x.id DESC LIMIT 1
    ) r ON true
    WHERE o.cancel_status IS NULL
    ORDER BY CASE WHEN r.status = 'DRAFT' THEN 0 WHEN r.status IS NULL THEN 1 ELSE 2 END, o.delivery_due NULLS LAST, o.id`);
  return rows.map((r) => ({
    orderId: r.orderId,
    poNumber: r.poNumber,
    client: r.client,
    indentNo: r.indentNo,
    state: r.status === 'ISSUED' ? 'ISSUED' : r.status === 'DRAFT' ? 'DRAFT' : 'NONE',
    lines: r.lines ?? 0,
    done: r.done ?? 0,
  }));
}

export interface ApprovalLine {
  orderId: number;
  poNumber: string;
  client: string | null;
  indentNo: string;
  deliveryDue: string | null;
  pieceId: number;
  markNo: string;
  partCode: string | null;
  item: string;
  section: string;
  sectionKey: string | null;
  lengthMm: number | null;
  totalQty: number | null;
  totalWtKg: number | null;
  state: 'PENDING' | 'RECHECK';
  flags: string[];
  blocking: boolean;
  approvedNo: string | null;
  /** Free store bars of the section long enough for the piece (pcs) – lines with stock are approved first. */
  stockBars: number;
  /** Why the line was not auto-approved (Puja 05-12-2026 item 1); empty = passes, approved on the next run. */
  autoReasons: string[];
}

/**
 * Lines to approve of ONE order's draft primary indent (Puja 11-12-2026, rule 230): a draft is not on "Indent lines to
 * approve" any more – its lines are approved on the order's own RM Indent tab before the issue (the issue needs every
 * line approved; an issued indent is never changed, so that page lists issued indents only and has no line to approve).
 * Same lines, drawing flags, free stock of the section and auto-approve reasons as the old cross-order queue (user
 * 05-12-2026, R97); sections with stock first. Read only – the draft is never changed or issued here.
 */
export async function orderApprovalLines(orderId: number): Promise<{ indentId: number | null; indentNo: string | null; lines: ApprovalLine[] }> {
  const [order, indents] = await Promise.all([
    prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true, deliveryDue: true, cancelStatus: true } }),
    prisma.rmIndent.findMany({ where: { orderId, kind: 'PRIMARY' }, select: { id: true, kind: true, status: true, bomUploadId: true, indentNo: true } }),
  ]);
  const draft = order ? draftToApprove(indents, { cancelled: !!order.cancelStatus }) : null;
  if (!order || !draft) return { indentId: null, indentNo: null, lines: [] };
  const { autoContext, checkRows } = await import('./autoApprove');
  const [m, stock, actx] = await Promise.all([
    loadMapping(orderId, { sync: false }),
    prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, reservedIndentNo: null, notToCut: null }, select: { sectionKey: true, lengthMm: true, qty: true } }),
    autoContext().catch(() => null),
  ]);
  const due = order.deliveryDue ? order.deliveryDue.toISOString().slice(0, 10) : null;
  const auto: Map<number, { reasons: string[] }> = actx ? checkRows(m.rows, order.poNumber, actx) : new Map();
  const lines: ApprovalLine[] = m.rows
    .filter((r) => canApproveLine(draft, r.validationState))
    .map((r) => ({
      orderId,
      poNumber: order.poNumber,
      client: null,
      indentNo: draft.indentNo,
      deliveryDue: due,
      pieceId: r.pieceId,
      markNo: r.markNo,
      partCode: r.partCode ?? null,
      item: r.itemLabel,
      section: r.section ?? r.sectionKey ?? '–',
      sectionKey: r.sectionKey,
      lengthMm: r.lengthMm,
      totalQty: r.totalQty,
      totalWtKg: r.totalWtKg,
      state: r.validationState === 'RECHECK' ? 'RECHECK' : 'PENDING',
      flags: r.flags.map((f) => f.text),
      blocking: r.blocking,
      approvedNo: r.approvedNo,
      stockBars: r.sectionKey ? stock.filter((s) => s.sectionKey.toUpperCase() === r.sectionKey!.toUpperCase() && (!r.lengthMm || s.lengthMm >= r.lengthMm)).reduce((t, s) => t + s.qty, 0) : 0,
      autoReasons: auto.get(r.pieceId)?.reasons ?? (actx ? [] : ['Auto-approve rules could not be read']),
    }));
  lines.sort((a, b) => Number(b.stockBars > 0) - Number(a.stockBars > 0) || a.markNo.localeCompare(b.markNo, undefined, { numeric: true }));
  return { indentId: draft.id, indentNo: draft.indentNo, lines };
}
