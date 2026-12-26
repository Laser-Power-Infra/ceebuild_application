import 'server-only';
import { HOLD_NOTE } from '@/lib/assembly/partNo';
import { Prisma } from '@prisma/client';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { getPlanSettings, type PlanSettingsValues } from '@/modules/settings/server';
import type { CutSettings, PlanPiece, SectionInfo } from '@/lib/planning/cutting';
import { isNotFabricated } from '@/lib/bom/checks';
import { OUR_SUPPLY_WHERE } from '@/lib/bom/scope';
import { itemKey } from '@/lib/legacy/masters';

export type Tx = Prisma.TransactionClient;
const sql = Prisma.sql;

/** Lock the order row for the rest of the transaction (throws when it does not exist). */
export async function lockOrder(tx: Tx, orderId: number) {
  const rows = await tx.$queryRaw<{ id: number }[]>(sql`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`);
  if (rows.length === 0) throw new UserError('Order not found.');
}

export function audit(tx: Tx, user: AuthUser, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) {
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
  return tx.editLog.create({ data: { tableName, recordId, fieldName, oldValue: s(oldValue), newValue: s(newValue), ...auditUser(user) } });
}

/**
 * Legacy load step 5 (Puja 30-11): an item in the item master with status "To verify" (legacy weight
 * MISMATCH or only the placeholder weight 1.0) cannot go on a new indent until it is confirmed.
 * Matched on the item key mark + section + length.
 */
export async function assertItemsVerified(tx: Tx | typeof import('@/lib/prisma').prisma, pieces: Pick<PlanPiece, 'markNo' | 'sectionKey' | 'lengthMm'>[]) {
  const keys = [...new Set(pieces.map((p) => itemKey(p.markNo, p.sectionKey, p.lengthMm)))];
  if (!keys.length) return;
  // Puja 25-12-2026: items supplied before whose weight two sources agree on are confirmed by themselves first.
  if (await tx.itemMaster.count({ where: { itemKey: { in: keys }, status: 'TO_VERIFY' } })) await (await import('./itemAutoVerify')).autoVerifyItems(keys, undefined, { noContinue: true }).catch(() => null);
  const blocked = await tx.itemMaster.findMany({ where: { itemKey: { in: keys }, status: 'TO_VERIFY' }, select: { itemCode: true, markNo: true, sectionLabel: true, lengthMm: true }, orderBy: { itemCode: 'asc' } });
  if (!blocked.length) return;
  const list = blocked.slice(0, 10).map((b) => `${b.itemCode} ${b.markNo} ${b.sectionLabel ?? ''} ${b.lengthMm ?? ''} mm`.replace(/\s+/g, ' '));
  throw new UserError(
    `Item master "To verify" – confirm these items (legacy weight mismatch / placeholder 1.0) before indenting: ${list.join('; ')}${blocked.length > 10 ? ` and ${blocked.length - 10} more` : ''}.`,
  );
}

export function cutSettingsOf(s: PlanSettingsValues): CutSettings {
  return {
    stdBarMm: s.stdBarMm,
    maxCustomMm: s.maxCustomMm,
    endAllowanceMm: s.endAllowanceMm,
    kerfMm: s.kerfMm,
    tolPlusMm: s.tolPlusMm,
    bufferPct: s.bufferPct,
    minOffcutMm: s.minOffcutMm,
    customMinBars: s.customMinBars,
    // Rev 2 §10 (Puja's Rev 3 indent): custom bar per piece length; 0 keeps the per-mark rule.
    customMinMetres: s.customMinMetres > 0 ? s.customMinMetres : undefined,
    // Puja 09-12-2026: pieces per bar on ordered length + the plus supply allowance; store bars only at >= min yield.
    nestPlusMm: s.nestPlusMm,
    stockMinYieldPct: s.stockMinYieldPct,
  };
}

export interface PlanningInput {
  uploadId: number;
  pieces: PlanPiece[];
  sections: Record<string, SectionInfo>;
  settings: CutSettings;
  /** Plant has not signed the settings off yet. */
  settingsConfirmed: boolean;
  warnings: string[];
  /** Planned on a DRAFT BOM (opts.draftBom and the latest upload not ✓ Correct): the indent is flagged, never issued. */
  bomDraft?: boolean;
}

const toInt = (v: Prisma.Decimal | number | null) => (v === null ? null : typeof v === 'number' ? v : v.toNumber());

/**
 * Pieces of the order's current BOM (latest upload, must be "✓ Correct"), section kg/m (GTP section
 * master first, else the BOM's own kg/m) and the plant settings. Every gap is a UserError naming
 * the rows to fix, so a plan is never made on guessed data. `draftBom` (rule 242; Puja 11-12-2026 "Draft indent from
 * draft BOM"): the latest upload may still be a DRAFT – the draft indent of an order whose BOM is not validated yet (read
 * on arrival, RM Indent tab Generate, INDENT_ALL_OPEN_1112); `bomDraft` in the result = it was – that indent is never issued.
 */
export async function loadPlanningInput(tx: Tx | typeof import('@/lib/prisma').prisma, orderId: number, opts: { draftBom?: boolean } = {}): Promise<PlanningInput> {
  const upload = await tx.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
  if (!upload) throw new UserError('This order has no BOM yet. Upload the client BOM first.');
  if (upload.status !== 'CORRECT' && !opts.draftBom) throw new UserError('The BOM is still a draft. Clear its flags and mark it "✓ Correct BOM" before planning RM.');

  let rows = await tx.bomPiece.findMany({
    // Rule 228: rows removed (not in PO scope) or client / other party supply are never indented.
    where: { uploadId: upload.id, ...OUR_SUPPLY_WHERE },
    orderBy: { rowNo: 'asc' },
    select: { rowNo: true, markNo: true, partNo: true, section: true, sectionKey: true, lengthMm: true, totalQty: true, kgPerM: true, raw: true, supplyHold: true, supplyHoldReason: true },
  });
  if (rows.length === 0) throw new UserError('The BOM has no pieces.');
  // Supply hold (DISCLAIMER on the assembly drawings): excluded from supply, so no RM is planned for
  // these lines until the client confirms in writing.
  const held = rows.filter((r) => r.supplyHold);
  rows = rows.filter((r) => !r.supplyHold);
  // Bought-out lines (bolts, nuts, washers, anchor bolts, junction boxes) are not fabricated: no RM, no cutting.
  rows = rows.filter((r) => !isNotFabricated(r.raw));
  if (rows.length === 0) throw new UserError(held.length ? `Every fabricated BOM line is on hold (${HOLD_NOTE}): nothing to plan.` : 'The BOM has only bought-out lines: nothing to fabricate.');

  const keys = [...new Set(rows.map((r) => r.sectionKey).filter((k): k is string => !!k))];
  const masters = await tx.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, label: true, kgPerM: true, maxBarMm: true } });
  const master = new Map(masters.map((m) => [m.sectionKey, m]));

  const problems: string[] = [];
  const warnings: string[] = [];
  if (held.length) warnings.push(`${HOLD_NOTE}: ${held.length} BOM line(s) left out of the RM plan – ${held.slice(0, 8).map((r) => (r.partNo ? `${r.partNo} (${r.markNo ?? `row ${r.rowNo}`})` : (r.markNo ?? `row ${r.rowNo}`))).join(', ')}${held.length > 8 ? ' …' : ''}.`);
  const pieces: PlanPiece[] = [];
  const bomKgm = new Map<string, Set<number>>();
  const labels = new Map<string, string>();
  for (const r of rows) {
    const mark = r.markNo?.trim() || `ROW ${r.rowNo}`;
    const qty = toInt(r.totalQty);
    if (!r.sectionKey) problems.push(`row ${r.rowNo} (${mark}): no section`);
    else if (!r.lengthMm || r.lengthMm <= 0) problems.push(`row ${r.rowNo} (${mark}): no length`);
    else if (qty === null) problems.push(`row ${r.rowNo} (${mark}): no total qty`);
    else if (!Number.isInteger(qty)) problems.push(`row ${r.rowNo} (${mark}): total qty ${qty} is not a whole number`);
    else {
      if (qty > 0) pieces.push({ markNo: mark.toUpperCase(), sectionKey: r.sectionKey, lengthMm: r.lengthMm, qty });
      if (!labels.has(r.sectionKey)) labels.set(r.sectionKey, r.section?.trim() || r.sectionKey);
      const k = toInt(r.kgPerM);
      if (k !== null && k > 0) bomKgm.set(r.sectionKey, (bomKgm.get(r.sectionKey) ?? new Set()).add(k));
    }
  }
  if (problems.length) throw new UserError(`Fix these BOM rows first: ${problems.slice(0, 12).join('; ')}${problems.length > 12 ? ` and ${problems.length - 12} more` : ''}.`);
  if (pieces.length === 0) throw new UserError('Every BOM row has qty 0: nothing to plan.');

  const sections: Record<string, SectionInfo> = {};
  const noKgm: string[] = [];
  for (const key of new Set(pieces.map((p) => p.sectionKey))) {
    const m = master.get(key);
    if (m) {
      sections[key] = { label: m.label, kgPerM: m.kgPerM.toNumber(), maxBarMm: m.maxBarMm };
      continue;
    }
    const vals = [...(bomKgm.get(key) ?? [])];
    if (vals.length === 0) {
      noKgm.push(labels.get(key) ?? key);
      continue;
    }
    const kgm = Math.max(...vals);
    if (vals.length > 1) warnings.push(`${labels.get(key)}: BOM rows give different kg/m (${vals.join(', ')}); ${kgm} used. Add the section to the GTP list to fix it.`);
    else warnings.push(`${labels.get(key)}: not in the GTP section list; BOM kg/m ${kgm} used.`);
    sections[key] = { label: labels.get(key) ?? key, kgPerM: kgm, maxBarMm: null };
  }
  if (noKgm.length) throw new UserError(`No kg/m for ${noKgm.join(', ')}. Add them under GTP Sections or fill kg/m in the BOM.`);

  const settings = await getPlanSettings();
  return { uploadId: upload.id, pieces, sections, settings: cutSettingsOf(settings), settingsConfirmed: settings.confirmed, warnings, bomDraft: upload.status !== 'CORRECT' };
}

/** Next indent number for the order: IND-<orderId>-<n>, n = highest used + 1. */
export async function nextIndentNo(tx: Tx, orderId: number) {
  const rows = await tx.rmIndent.findMany({ where: { orderId }, select: { indentNo: true } });
  const prefix = `IND-${orderId}-`;
  const max = rows.reduce((m, r) => {
    const n = r.indentNo.startsWith(prefix) ? Number(r.indentNo.slice(prefix.length)) : 0;
    return Number.isInteger(n) && n > m ? n : m;
  }, 0);
  return `${prefix}${max + 1}`;
}
