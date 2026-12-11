// Draft indent from a draft BOM (rule 242; Puja 11-12-2026 "Draft indent from draft BOM"). A draft planned on the order's
// DRAFT BOM (read on arrival, RM Indent tab Generate, INDENT_ALL_OPEN_1112, BOM backfill) is flagged on the indent
// (settings.bomDraft – from the BOM it was planned on), refused on Issue (issueIndent) and, once the BOM is ✓ Correct,
// made again from it through the existing Generate (stock first) while the old draft is cancelled. One mechanism for every
// path: remakeDraftBomIndents runs after confirmBom (afterBomValidated) and from INDENT_ALL_OPEN_1112; the PO indent job
// and the read on arrival cancel their replaced drafts with cancelReplacedDrafts. Pure rules: src/lib/drawingCapture/autoRead.ts
// (isDraftBomIndent, remakeOnValidation). Tests: tests/draftBomIndent.test.ts.
import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { isAutoReadIndent, isDraftBomIndent, remakeOnValidation } from '@/lib/drawingCapture/autoRead';

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** edit_logs field on orders when the draft could not be made again (the reason; the old draft stays). */
export const REMAKE_LOG_FIELD = 'draft_indent_remake (BOM validated)';

/** Cancels replaced DRAFT indents (only drafts move): remarks "Replaced by <new> – why", one edit_logs line each. */
export async function cancelReplacedDrafts(drafts: { id: number; indentNo: string }[], byIndentNo: string, why: string, user: AuthUser): Promise<string[]> {
  const done: string[] = [];
  for (const d of drafts) {
    const r = await prisma.rmIndent.updateMany({ where: { id: d.id, status: 'DRAFT' }, data: { status: 'CANCELLED', remarks: `Replaced by ${byIndentNo} – ${why}`.slice(0, 1000) } });
    if (!r.count) continue;
    await prisma.editLog.create({ data: { tableName: 'rm_indents', recordId: d.id, fieldName: 'status', oldValue: 'DRAFT', newValue: `CANCELLED – replaced by ${byIndentNo} (${why})`.slice(0, 4000), ...auditUser(user) } });
    done.push(d.indentNo);
  }
  return done;
}

export interface RemakeResult {
  action: 'SKIP' | 'CANCEL_ONLY' | 'REMAKE';
  /** The new draft made from the ✓ Correct BOM (REMAKE). */
  indent: { id: number; indentNo: string } | null;
  cancelled: string[];
  note: string;
}

/**
 * BOM ✓ Correct -> the order's DRAFT primary indents planned on the draft BOM are made again from it with the RM Indent
 * tab's Generate (stock first, the old draft's plan strategy) and cancelled; a draft already made from the ✓ Correct BOM =
 * the stale ones are only cancelled; an issued primary = nothing changes (remakeOnValidation). Nothing generated (pending
 * stock allocation, every piece from stock, BOM reopened …) = the old drafts stay (never issued) and the note says why.
 * `afterGenerate` (default true): indent auto-approve + MC release re-try, as after the Generate button (the Maintenance
 * job runs them itself). Never throws.
 */
export async function remakeDraftBomIndents(orderId: number, user: AuthUser, opts: { why?: string; afterGenerate?: boolean } = {}): Promise<RemakeResult> {
  const why = opts.why ?? 'BOM validated';
  try {
    const [latest, issued, drafts] = await Promise.all([
      prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } }),
      prisma.rmIndent.findFirst({ where: { orderId, kind: 'PRIMARY', status: 'ISSUED' }, select: { indentNo: true } }),
      prisma.rmIndent.findMany({ where: { orderId, kind: 'PRIMARY', status: 'DRAFT' }, orderBy: { id: 'desc' }, select: { id: true, indentNo: true, bomUploadId: true, strategy: true, settings: true } }),
    ]);
    const d = remakeOnValidation({
      bomStatus: latest?.status ?? null,
      uploadId: latest?.id ?? null,
      issuedPrimary: issued?.indentNo ?? null,
      drafts: drafts.map((x) => ({ id: x.id, indentNo: x.indentNo, bomUploadId: x.bomUploadId, strategy: x.strategy, bomDraft: isDraftBomIndent(x.settings), autoRead: isAutoReadIndent(x.settings) })),
    });
    if (d.action === 'SKIP') return { action: 'SKIP', indent: null, cancelled: [], note: d.why };
    const reason = `planned on the draft BOM; BOM now ✓ Correct (${why})`;
    if (d.action === 'CANCEL_ONLY') {
      const cancelled = await cancelReplacedDrafts(d.stale, d.by, reason, user);
      return { action: 'CANCEL_ONLY', indent: null, cancelled, note: `${d.by} already made from the ✓ Correct BOM – ${cancelled.join(', ') || 'nothing'} cancelled` };
    }
    const stale = d.stale.map((s) => s.indentNo).join(', ');
    const { generateIndentStockFirst } = await import('./stockFirst');
    const x = await generateIndentStockFirst(orderId, d.strategy, `Made again from the ✓ Correct BOM (${why}) – replaces ${stale} planned on the draft BOM.`, user, d.autoRead ? { autoRead: true } : {}).catch((e: unknown) => ({ indent: null, message: msg(e) }));
    if (!x.indent) {
      const note = `not made again: ${x.message} – ${stale} kept (planned on the draft BOM, never issued); Generate again on the RM Indent tab`;
      await prisma.editLog.create({ data: { tableName: 'orders', recordId: orderId, fieldName: REMAKE_LOG_FIELD, oldValue: stale, newValue: note.slice(0, 4000), ...auditUser(user) } }).catch(() => null);
      return { action: 'REMAKE', indent: null, cancelled: [], note };
    }
    const cancelled = await cancelReplacedDrafts(d.stale, x.indent.indentNo, reason, user);
    if (opts.afterGenerate !== false) {
      // As after the Generate button: lines passing the rules accepted at once; an MC waiting for its indent re-tried.
      await (await import('@/modules/drawingmap/server/autoApprove')).runIndentAutoApprove({ orderIds: [orderId] }).catch(() => null);
      (await import('@/modules/orders/server/mcRelease')).retryMcReleaseLater({ orderIds: [orderId], why: 'indent made again after the BOM was validated' });
    }
    return { action: 'REMAKE', indent: x.indent, cancelled, note: `${x.message} ${cancelled.length ? `${cancelled.join(', ')} (planned on the draft BOM) cancelled.` : ''}`.trim() };
  } catch (e) {
    return { action: 'SKIP', indent: null, cancelled: [], note: `draft indent not made again: ${msg(e)}` };
  }
}
