import { cmpRev, drawingKey } from './mapping';
import { fileLink, latestLink } from './links';

// Approved drawing behind a part drawing (Puja's mail 01-12-2026, message 7). Link key = the Drawing
// No. of the BOM line; nothing is linked by hand per part. The approved drawing master is
// approved_drawings (one row per drawing no. + revision, client, letter no. / date, status) and the
// file is the CURRENT drawing_files row of kind APPROVED. Only the latest approved revision is shown.

export interface MasterRow {
  id: number;
  drawingNo: string;
  revision: string;
  status: string;
  utility: string;
  approvalLetterNo: string | null;
  approvalDate: string | null;
  /** Approved via (item) (Puja 08-12-2026): drawing no. of the approved item drawing whose sheet is this row's approval. */
  approvedVia?: string | null;
  /** Fallback link (Drive copy of the approval) opened when the file store has no sheet. */
  fileLink?: string | null;
}

export interface ApprovedFileRow {
  id: number;
  drawingNo: string;
  revision: string;
  status: string;
  orderId: number | null;
}

/** AVAILABLE = approved sheet uploaded; AWAITING_FILE = in the master, no sheet yet; MISSING = not in the master, no sheet. */
export type ApprovedState = 'AVAILABLE' | 'AWAITING_FILE' | 'MISSING';

export interface ApprovedRef {
  drawingNo: string;
  revision: string | null;
  client: string | null;
  letterNo: string | null;
  letterDate: string | null;
  /** In-app link to the approved sheet (latest revision), null when not uploaded. */
  href: string | null;
  fileId: number | null;
  state: ApprovedState;
  /** Approved via (item): the item drawing whose sheet / approval link is shown (null = the drawing's own sheet). */
  via?: string | null;
  /** Older revisions of the same drawing on file, newest first – shown "Superseded" (Puja 10-12-2026). */
  superseded?: { revision: string; href: string }[];
  /** Client files attached to the mark while their drawing no. / revision is not clear (Puja 10-12-2026). */
  toConfirm?: import('./toConfirm').ToConfirmFile[];
  /** Which linking rule gave the drawing no. (line / assembly sheet / order's only set). */
  source?: import('./approvedLink').LinkSource | null;
  /**
   * Why a client file whose drawing no. is not clear counts as approved here (grandfather of rule 210, fix 10-12-2026):
   * "confirmed by validation: Satya 09-12-2026", or "approved reference of released card …". Null / absent = the
   * normal rules (library sheet / letter).
   */
  confirmed?: string | null;
}

/** Older revisions on file of the shown drawing (any status), newest first, one per revision. */
export function supersededFiles(drawingNo: string, shownRevision: string | null, files: (ApprovedFileRow & { status: string })[], orderId: number | null = null): { revision: string; href: string }[] {
  const k = drawingKey(drawingNo);
  const out = new Map<string, { revision: string; href: string; id: number }>();
  for (const f of files) {
    if (drawingKey(f.drawingNo) !== k || !(f.orderId === null || f.orderId === orderId)) continue;
    const older = shownRevision !== null ? cmpRev(f.revision, shownRevision) > 0 : f.status === 'SUPERSEDED';
    if (!older) continue;
    const cur = out.get(f.revision);
    if (!cur || f.id > cur.id) out.set(f.revision, { revision: f.revision, href: fileLink(f.id), id: f.id });
  }
  return [...out.values()].sort((a, b) => cmpRev(a.revision, b.revision)).slice(0, 4).map(({ revision, href }) => ({ revision, href }));
}

/** An outside fallback link (Drive) – only http(s), never a storage key. */
export const isOutsideLink = (s: string | null | undefined): s is string => !!s && /^https?:\/\//i.test(s.trim());

export const NOT_AVAILABLE = 'Approved drawing not available';

export const SHEET_NOT_UPLOADED = 'sheet not uploaded';

/**
 * Approved by the client's letter but the sheet is not uploaded yet (Puja 07-12-2026, Lanarsy / SBPDCL letter 2333):
 * a master row with its approval letter no. / date IS the approval – it is shown as approved (amber "sheet not
 * uploaded – upload"), never as red "Approved drawing not available", and does not hold the card release.
 */
export function approvedByLetter(r: { state: string; letterNo?: string | null; letterDate?: string | null; ref?: string | null } | null | undefined): boolean {
  return !!r && r.state === 'AWAITING_FILE' && !!(r.letterNo || r.letterDate || r.ref);
}

/** Approved for production: sheet uploaded, or approved by the client's letter (sheet still to upload). */
export const isApprovedForProduction = (r: Parameters<typeof approvedByLetter>[0]) => r?.state === 'AVAILABLE' || approvedByLetter(r);

/** Approval reference text: "SBPDCL letter 2333 dt 28-07-2025". */
export function approvalRefText(r: Pick<ApprovedRef, 'letterNo' | 'letterDate'>) {
  if (!r.letterNo && !r.letterDate) return null;
  const d = r.letterDate ? r.letterDate.split('-').reverse().join('-') : null;
  return [r.letterNo, d ? `dt ${d}` : null].filter(Boolean).join(' ');
}

/**
 * Latest approved revision of a drawing no. with its sheet. The master row is the highest APPROVED
 * revision; the file is the CURRENT approved file of the highest revision (library or this order).
 */
export function pickApprovedRef(drawingNo: string, masters: MasterRow[], files: ApprovedFileRow[], orderId: number | null = null): ApprovedRef {
  const k = drawingKey(drawingNo);
  const ms = masters.filter((m) => drawingKey(m.drawingNo) === k && m.status === 'APPROVED').sort((a, b) => cmpRev(a.revision, b.revision));
  const fs = files
    .filter((f) => drawingKey(f.drawingNo) === k && f.status === 'CURRENT' && (f.orderId === null || f.orderId === orderId))
    .sort((a, b) => cmpRev(a.revision, b.revision) || (a.orderId === null ? 1 : 0) - (b.orderId === null ? 1 : 0) || b.id - a.id);
  const m = ms[0] ?? null;
  // A sheet older than the approved master revision is not the approved drawing.
  const f = fs.find((x) => !m || cmpRev(x.revision, m.revision) <= 0) ?? null;
  // No own sheet: approved via (item) – the item drawing's sheet, else the approval's Drive copy (Puja 08-12-2026,
  // SBPDCL letter 2333 approves the items; the Lanarsy drawing nos. differ). Followed one step only.
  if (!f && m && (m.approvedVia || isOutsideLink(m.fileLink))) {
    const via = m.approvedVia?.trim() || null;
    const vk = via ? drawingKey(via) : null;
    const vm = vk ? (masters.filter((x) => drawingKey(x.drawingNo) === vk && x.status === 'APPROVED').sort((a, b) => cmpRev(a.revision, b.revision))[0] ?? null) : null;
    const vf = vk
      ? (files.filter((x) => drawingKey(x.drawingNo) === vk && x.status === 'CURRENT' && (x.orderId === null || x.orderId === orderId)).sort((a, b) => cmpRev(a.revision, b.revision) || b.id - a.id)[0] ?? null)
      : null;
    const outside = isOutsideLink(m.fileLink) || isOutsideLink(vm?.fileLink);
    if (vf || outside) {
      return {
        drawingNo: m.drawingNo,
        revision: m.revision,
        client: m.utility,
        letterNo: m.approvalLetterNo ?? vm?.approvalLetterNo ?? null,
        letterDate: m.approvalDate ?? vm?.approvalDate ?? null,
        href: vf ? fileLink(vf.id) : latestLink('APPROVED', m.drawingNo),
        fileId: vf?.id ?? null,
        state: 'AVAILABLE',
        via,
      };
    }
  }
  const revision = m?.revision ?? f?.revision ?? null;
  const superseded = supersededFiles(drawingNo, revision, files, orderId);
  return {
    drawingNo: m?.drawingNo ?? f?.drawingNo ?? drawingNo,
    revision,
    client: m?.utility ?? null,
    letterNo: m?.approvalLetterNo ?? null,
    letterDate: m?.approvalDate ?? null,
    href: f ? fileLink(f.id) : null,
    fileId: f?.id ?? null,
    state: f ? 'AVAILABLE' : m ? 'AWAITING_FILE' : 'MISSING',
    ...(superseded.length ? { superseded } : {}),
  };
}

// ---------------------------------------------------------------- first-off sample (forming items)

/**
 * Default of the per-mark "needs forming" flag: flats / strips, or a description that says bent,
 * bend, clamp, radius, forming or "U" bolt type shapes. Editable per mark.
 */
export function needsFormingDefault(sectionKey: string | null | undefined, section: string | null | undefined, description: string | null | undefined): boolean {
  const s = `${sectionKey ?? ''} ${section ?? ''}`.toUpperCase();
  if (/BOLT|NUT|WASHER/.test(s)) return false;
  if (/FLAT|STRIP/.test(s) || /^(F|FL|MSF)\d/.test(s.trim())) return true;
  return /\b(BEND|BENT|BENDING|CLAMP|RADIUS|FORM(ED|ING)?|CURVED|ROLLED)\b/i.test(description ?? '');
}

export interface FirstOffState {
  needsForming: boolean;
  verifiedBlankMm: number | null;
}

/** Cut length the cutting plan uses: the verified blank length once the first-off sample is done. */
export const planCutLength = (bomLengthMm: number, f: FirstOffState | undefined) => (f?.needsForming && f.verifiedBlankMm ? f.verifiedBlankMm : bomLengthMm);

/**
 * Pieces the plan may still put on cards for a mark. Forming item without a verified blank length:
 * one sample piece only (less anything already cut / on cards); the batch unlocks after verification.
 */
export function gatedOpen(open: number, f: FirstOffState | undefined, alreadyCutOrCarded: number): number {
  if (!f?.needsForming || f.verifiedBlankMm) return open;
  return Math.max(0, Math.min(open, 1 - alreadyCutOrCarded));
}

/** Angle / channel marks first (already cut ones on top), then the rest; mark order inside. */
export function sortForShop<T extends { sectionKey: string | null; cutPcs: number; markNo: string }>(rows: T[]): T[] {
  const ac = (k: string | null) => /^(ISA|ISMC|ISJC|ISLC|L\d|C\d|MC)/i.test(k ?? '');
  const rank = (r: T) => (ac(r.sectionKey) && r.cutPcs > 0 ? 0 : r.cutPcs > 0 ? 1 : ac(r.sectionKey) ? 2 : 3);
  return [...rows].sort((a, b) => rank(a) - rank(b) || a.markNo.localeCompare(b.markNo, undefined, { numeric: true }));
}
