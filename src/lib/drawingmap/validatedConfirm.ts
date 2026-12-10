import { drawingKey, norm } from './mapping';
import { fileLink } from './links';
import { isApprovedForProduction, type ApprovedRef } from './approvedRef';
import { validationConfirmText, type ValidationConfirm } from './toConfirm';

// Grandfather of rule 210 (fix 10-12-2026, LCC PO 42008150 – 109 fabricated marks validated against the client sheet
// "CIP Approved MSDSS Supporting Structures Drawings.pdf", then all shown "Approved drawing (to confirm)" and new cards
// held). Rule 210 keeps a client file whose drawing no. is not clear "to confirm" until a person confirms it. A person
// already did, mark by mark, when validating the part drawing against that file:
//   1. VALIDATION   a mark whose CURRENT part drawing is VALIDATED (the newest validation of that drawing) against the
//                   file – drawing_validations.approved_file_id = the file, else approved_drawing_no = the file's stored
//                   no. / file name – has the file confirmed: approved for production, "confirmed by validation:
//                   <validator> <date>". A person's validation, or an auto-approval whose basis is a person's
//                   validation of the same order against the same file (never another order's file of the same name).
//   2. RELEASED     a card line of a plan released before rule 210 keeps the file named on it as its approved drawing
//                   (no new hold / red on released work).
// Marks with no such validation stay "to confirm" (as designed). Pure: the server loads the rows, this decides.

/** Rule 210 went live with commit 5c2a9798 (10-12-2026 09:04:55 IST); cards released before it are grandfathered. */
export const RULE_210_FROM = '2026-12-10T03:34:55.000Z';

/** drawing_files rows of the order that may be an approved reference (kind APPROVED / APPROVED_TO_CONFIRM, CURRENT). */
export interface ConfirmFileRow {
  id: number;
  kind: string;
  drawingNo: string;
  revision: string | null;
  fileName: string;
}

/** drawing_validations row (unit PART) of the order. */
export interface ValidationRow {
  id: number;
  markNo: string | null;
  drawingRef: string;
  status: string;
  approvedDrawingNo: string | null;
  approvedFileId: number | null;
  validatedById: number | null;
  validatedByName: string | null;
  validatedAt: Date | string | null;
  remarks: string | null;
}

const baseName = (fileName: string) => fileName.replace(/\.[a-z0-9]+$/i, '');
const ymd = (d: Date | string | null) => (d ? (typeof d === 'string' ? d : d.toISOString()).slice(0, 10) : null);

/** The drawing no. as written names the file: its stored drawing no. or its file name (spacing / punctuation ignored). */
export function namesFile(no: string | null | undefined, f: Pick<ConfirmFileRow, 'drawingNo' | 'fileName'>): boolean {
  const k = drawingKey(no);
  return !!k && (k === drawingKey(f.drawingNo) || k === drawingKey(baseName(f.fileName)));
}

/** The file a validation was made against: its approved_file_id, else by the approved drawing no. it recorded. */
export function validatedFile<T extends ConfirmFileRow>(v: Pick<ValidationRow, 'approvedFileId' | 'approvedDrawingNo'>, files: T[]): T | null {
  if (v.approvedFileId !== null) {
    const byId = files.find((f) => f.id === v.approvedFileId);
    if (byId) return byId;
  }
  return files.find((f) => namesFile(v.approvedDrawingNo, f)) ?? null;
}

const AUTO_BASIS = /validation #(\d+)/;

/**
 * A validation that is a person's comparison with the file: made by a login, or an auto-approval ("Auto-approved: same
 * approved drawing … validation #N") whose basis N is a person's VALIDATED row of the same order against the same file.
 * A copy from another order (PART_DRG_COPY_1012) or an auto-approval resting on another order's file is not.
 */
export function personValidated(v: ValidationRow, file: ConfirmFileRow, byId: Map<number, ValidationRow>, files: ConfirmFileRow[]): boolean {
  if (v.validatedById !== null) return true;
  if (!/^Auto-approved/i.test(v.remarks ?? '')) return false;
  const basisId = Number((v.remarks ?? '').match(AUTO_BASIS)?.[1] ?? NaN);
  const b = Number.isFinite(basisId) ? byId.get(basisId) : undefined;
  return !!b && b.status === 'VALIDATED' && b.validatedById !== null && validatedFile(b, files)?.id === file.id;
}

/**
 * Marks (upper case) whose current part drawing is validated against one of the to-confirm files (rule 1 above).
 * `toConfirm` = the order's files still to confirm; `files` = every approved / to-confirm file of the order (for the
 * auto-approval basis); `vals` = the order's PART validations (any order); `currentRef` = mark -> ref of its current part
 * drawing ("DF:12" / "GD:3").
 */
export function validationConfirms(toConfirm: ConfirmFileRow[], vals: ValidationRow[], currentRef: Map<string, string>, files: ConfirmFileRow[] = toConfirm): Map<string, ValidationConfirm> {
  const out = new Map<string, ValidationConfirm>();
  if (!toConfirm.length || !vals.length) return out;
  const newest = [...vals].sort((a, b) => b.id - a.id);
  const byId = new Map(vals.map((v) => [v.id, v]));
  for (const [mk, ref] of currentRef) {
    const m = norm(mk);
    // The newest validation of the CURRENT part drawing decides (a new revision / a comment takes the confirmation away).
    const v = newest.find((x) => norm(x.markNo) === m && x.drawingRef === ref);
    if (!v || v.status !== 'VALIDATED') continue;
    const f = validatedFile(v, toConfirm);
    if (!f || !personValidated(v, f, byId, files)) continue;
    out.set(m, {
      fileId: f.id,
      fileName: f.fileName,
      href: fileLink(f.id),
      drawingNo: (v.approvedDrawingNo?.trim() || f.drawingNo || baseName(f.fileName)).trim(),
      revision: f.revision ?? null,
      by: v.validatedByName?.trim() || 'validator not recorded',
      at: ymd(v.validatedAt),
      validationId: v.id,
    });
  }
  return out;
}

/** The approved drawing of a mark confirmed by validation (state AVAILABLE, the validated file as the sheet). */
export function refFromValidation(c: ValidationConfirm, base: ApprovedRef | null = null): ApprovedRef {
  return {
    drawingNo: c.drawingNo,
    revision: c.revision,
    client: base?.client ?? null,
    letterNo: null,
    letterDate: null,
    href: c.href,
    fileId: c.fileId,
    state: 'AVAILABLE',
    ...(base?.source !== undefined ? { source: base.source } : {}),
    confirmed: validationConfirmText(c),
  };
}

/** A mark's approved drawing with the grandfather applied: an approved ref (sheet / letter) stays; else the validated file. */
export function withValidationConfirm(ref: ApprovedRef | null, c: ValidationConfirm | null | undefined): ApprovedRef | null {
  if (!c || isApprovedForProduction(ref)) return ref;
  return refFromValidation(c, ref);
}

/** Production card line with its plan (status / release time) – for rule 2 above. */
export interface CardLineRefIn {
  approvedDrawingNo: string | null;
  cardNo?: string | null;
  plan?: { status: string; releasedAt?: Date | string | null } | null;
}

/** Released before rule 210 (plan RELEASED / CLOSED with its release time before RULE_210_FROM). */
export function releasedBeforeRule(plan: CardLineRefIn['plan']): boolean {
  if (!plan || !['RELEASED', 'CLOSED'].includes(plan.status) || !plan.releasedAt) return false;
  const t = typeof plan.releasedAt === 'string' ? Date.parse(plan.releasedAt) : plan.releasedAt.getTime();
  return Number.isFinite(t) && t < Date.parse(RULE_210_FROM);
}

/**
 * Rule 2: the approved reference named on a card line of a plan released before rule 210 stays its approved drawing
 * (AVAILABLE, the file as the sheet) when that no. names one of the order's approved / to-confirm files. Null = not
 * grandfathered (a DRAFT card, released after the rule, no drawing no. on the line, or no such file).
 */
export function releasedLineRef(l: CardLineRefIn, files: ConfirmFileRow[], base: ApprovedRef | null = null): ApprovedRef | null {
  if (!l.approvedDrawingNo || !releasedBeforeRule(l.plan)) return null;
  const f = files.find((x) => namesFile(l.approvedDrawingNo, x));
  if (!f) return null;
  return {
    drawingNo: l.approvedDrawingNo,
    revision: f.revision ?? null,
    client: base?.client ?? null,
    letterNo: null,
    letterDate: null,
    href: fileLink(f.id),
    fileId: f.id,
    state: 'AVAILABLE',
    confirmed: `approved reference of released card${l.cardNo ? ` ${l.cardNo}` : ''} (released before rule 210)`,
  };
}

/**
 * Approved drawing of a production card line (release gate cardDrawingGaps, card views, stage entry): the line's
 * drawing no. by the normal rules; else the file the mark was validated against (rule 1); else the file named on a card
 * released before rule 210 (rule 2); else as it is (not available).
 */
export function cardLineRef(l: CardLineRefIn, ref: ApprovedRef | null, confirm: ValidationConfirm | null | undefined, files: ConfirmFileRow[]): ApprovedRef | null {
  if (isApprovedForProduction(ref)) return ref;
  if (confirm) return refFromValidation(confirm, ref);
  return releasedLineRef(l, files, ref) ?? ref;
}
