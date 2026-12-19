/**
 * Drawings / approved drawings / GTP / BOM files read on arrival (rule 242, Puja 11-12-2026: "Same (as TCs) for
 * drawings / approved drawings: auto read and populate BOM and indent against any upload or attachment for the same";
 * "Run all BOMs by AI read and attach against the respective docket"). Pure rules – no DB, no AI – shared by the read
 * trigger (src/modules/drawingCapture/server/autoRead.ts), the catch-up job and the Maintenance job BOM_FILES_READ_1112.
 *
 * There is no on / off switch: a file is read as soon as it is stored (once per file hash – the reading is cached), and
 * the existing rules follow. What a file may change depends only on the order's BOM:
 *   - no BOM / the draft BOM this rule made earlier  -> draft BOM (DRAFT until Satya validates) + DRAFT indent;
 *   - a draft BOM from another source (quotation, register, client sheet …) -> kept; the drawing BOM waits on the
 *     Drawings › capture panel for Satya (validate + release replaces it);
 *   - a ✓ Correct BOM -> never changed: the file goes to the BOM revision check (bom_revision_checks, rule 232).
 */

export const AUTO_READ_RULE = 'rule 242';
/** bom_uploads.source of a DRAFT BOM made from a drawing read on arrival. */
export const DRAWING_READ_SOURCE = 'DRAWING_READ';
export const PENDING_AI = 'Pending – AI unavailable';
/** order_documents.kind values that are read. */
export const READ_DOC_KINDS = ['DRAWING', 'GTP', 'BOM', 'APPROVED_DRAWING'] as const;
/** drawing_files.kind values that are read (client drawings; our own production / GA drawings are made from the BOM). */
export const READ_FILE_KINDS = ['APPROVED', 'APPROVED_TO_CONFIRM', 'GTP'] as const;
/** Default AI readings per run of the catch-up job and of BOM_FILES_READ_1112 (cached readings are free). */
export const CATCHUP_AI_DEFAULT = 10;
export const BOM_FILES_AI_DEFAULT = 40;

export type ReadMode = 'VISION' | 'SHEET';

/** How a stored file can be read: drawing / scan by AI vision (PDF / image), BOM spreadsheet by columns; null = not read. */
export function readModeOf(fileName: string | null | undefined, mime?: string | null): ReadMode | null {
  const n = String(fileName ?? '').toLowerCase().trim();
  const m = String(mime ?? '').toLowerCase();
  if (/\.(xlsx|xlsm|xls|csv)$/.test(n) || /spreadsheetml|ms-excel|text\/csv/.test(m)) return 'SHEET';
  if (/\.(pdf|png|jpe?g|webp|heic|heif)$/.test(n) || /application\/pdf|image\/(png|jpe?g|webp|heic|heif)/.test(m)) return 'VISION';
  return null;
}

export const isReadDocKind = (kind: string | null | undefined) => (READ_DOC_KINDS as readonly string[]).includes(String(kind ?? '').toUpperCase());

/** A drawing file row that is read: a client drawing / GTP uploaded or filed (never one we generated). */
export function isReadDrawingFile(f: { kind: string; source?: string | null }): boolean {
  return (READ_FILE_KINDS as readonly string[]).includes(f.kind) && f.source !== 'GENERATED';
}

/** Looks like a BOM by its name (enquiry / docket attachments, Drive files). */
export function looksLikeBom(fileName: string | null | undefined): boolean {
  const n = String(fileName ?? '');
  return /(^|[^A-Z])(BOM|B\.O\.M)([^A-Z]|$)|BILL[\s_-]*OF[\s_-]*MATERIAL|CUTTING[\s_-]*LIST|MEMBER[\s_-]*LIST|PART[\s_-]*LIST/i.test(n);
}

export type BomState = 'NONE' | 'AUTO_DRAFT' | 'DRAFT' | 'CORRECT';

/** The order's latest BOM upload as this rule sees it. */
export function bomStateOf(latest: { status: string; source: string | null } | null | undefined): BomState {
  if (!latest) return 'NONE';
  if (latest.status === 'CORRECT') return 'CORRECT';
  return latest.source === DRAWING_READ_SOURCE ? 'AUTO_DRAFT' : 'DRAFT';
}

export interface ArrivalFacts {
  /** readModeOf the file. */
  mode: ReadMode | null;
  bom: BomState;
  /** The order exists and is not cancelled / superseded / closed. */
  orderLive: boolean;
  /** Capture (reading) of this same file on the order (document / stored file / hash), if any. */
  capture: { status: string } | null;
  /** The order has a capture validated / released by production (Satya) – never superseded automatically. */
  validatedCapture: boolean;
  /** An approved drawing (drawing_files APPROVED) – the BOM revision check needs one. */
  approvedDrawing: boolean;
  /** The file arrived before the ✓ Correct BOM was confirmed (nothing newer to compare). */
  arrivedBeforeConfirm: boolean;
  /** SHEET: this file is already loaded as a BOM upload of the order (same file name / hash). */
  sheetLoaded: boolean;
}

export interface ArrivalPlan {
  action: 'SKIP' | 'READ' | 'IMPORT_SHEET';
  /** Read the file now (AI once per file hash; a cached reading is reused). */
  read: boolean;
  /** Make the draft BOM + part / assembly drawings on the capture (existing autoBuild). */
  build: boolean;
  /** Order BOM upload made from the capture's draft BOM: new, a new version over the earlier auto draft, or none. */
  upload: 'CREATE' | 'REPLACE' | 'NONE';
  /** Draft indent from the (draft) BOM after the upload. */
  indent: boolean;
  /** Compare with the ✓ Correct BOM (rule 232). */
  revisionCheck: boolean;
  why: string;
}

const READ_DONE = ['CAPTURED', 'BOM_DRAFT', 'VALIDATED', 'RELEASED', 'SUPERSEDED'];
/** A capture that still needs its reading (stored, never read, or the AI failed). */
export const needsReading = (status: string | null | undefined) => !status || !READ_DONE.includes(status);

/** What arrival of one order file does. */
export function arrivalPlan(f: ArrivalFacts): ArrivalPlan {
  const none = { read: false, build: false, upload: 'NONE' as const, indent: false, revisionCheck: false };
  if (!f.orderLive) return { action: 'SKIP', ...none, why: 'order cancelled / closed – not read' };
  if (!f.mode) return { action: 'SKIP', ...none, why: 'not a PDF / image / spreadsheet – cannot be read' };
  const read = needsReading(f.capture?.status);
  if (f.bom === 'CORRECT') {
    if (f.mode === 'SHEET') return { action: 'SKIP', ...none, why: '✓ Correct BOM – a BOM sheet never changes it (rule 232: a revision is approved by Puja)' };
    if (f.arrivedBeforeConfirm) return { action: 'SKIP', ...none, why: '✓ Correct BOM confirmed after this file arrived – nothing newer to compare' };
    if (!f.approvedDrawing) return { action: 'READ', ...none, read, why: '✓ Correct BOM – never changed; not an approved drawing, read only (no BOM revision check)' };
    return { action: 'READ', ...none, read, revisionCheck: true, why: '✓ Correct BOM – never changed: read and compared (BOM revision check, rule 232)' };
  }
  if (f.mode === 'SHEET') {
    if (f.sheetLoaded) return { action: 'SKIP', ...none, why: 'BOM sheet already loaded on the order' };
    return { action: 'IMPORT_SHEET', ...none, indent: true, why: `BOM sheet read by its columns – new DRAFT BOM version${f.bom === 'NONE' ? '' : ' (the earlier draft is kept as history)'} + draft indent` };
  }
  if (f.validatedCapture) return { action: 'READ', ...none, read, why: 'a drawing BOM is validated by production – the file is read, never applied over it (validate / release on Drawings › capture)' };
  const upload = f.bom === 'NONE' ? 'CREATE' : f.bom === 'AUTO_DRAFT' ? 'REPLACE' : 'NONE';
  const why =
    upload === 'CREATE'
      ? 'no BOM yet – read, DRAFT BOM (until Satya validates) + draft indent'
      : upload === 'REPLACE'
        ? 'draft BOM made from an earlier drawing – read, new DRAFT version + draft indent'
        : 'the order has a draft BOM from another source – kept; the drawing BOM waits on Drawings › capture for Satya';
  return { action: 'READ', read, build: read || f.capture?.status === 'CAPTURED', upload, indent: upload !== 'NONE', revisionCheck: false, why };
}

/** The draft indent after a (draft) BOM upload. */
export function indentStep(f: { issuedPrimary: string | null; draftPrimary: { indentNo: string; bomUploadId: number | null; auto: boolean } | null; uploadId: number }): { action: 'GENERATE' | 'REPLACE' | 'SKIP'; why: string } {
  if (f.issuedPrimary) return { action: 'SKIP', why: `indent ${f.issuedPrimary} is issued – never changed (a BOM revision goes on a supplementary draft, rule 232)` };
  const d = f.draftPrimary;
  if (d && d.bomUploadId === f.uploadId) return { action: 'SKIP', why: `draft indent ${d.indentNo} is already made from this BOM` };
  if (d && d.auto) return { action: 'REPLACE', why: `new draft from BOM #${f.uploadId}; the earlier auto draft ${d.indentNo} is cancelled` };
  if (d) return { action: 'SKIP', why: `draft indent ${d.indentNo} (made by hand) kept – Generate again on the RM Indent tab` };
  return { action: 'GENERATE', why: `draft indent from BOM #${f.uploadId} (stock first, never issued from a draft BOM)` };
}

/** Indent settings snapshot of a draft made by this rule. */
export const isAutoReadIndent = (settings: unknown) => !!settings && typeof settings === 'object' && (settings as Record<string, unknown>).autoRead === true;

// ------------------------------------------------------------------ draft indent from a draft BOM (never issued)
// Puja 11-12-2026 "Draft indent from draft BOM": every Generate path (read on arrival, RM Indent tab, INDENT_ALL_OPEN_1112)
// may plan the draft from the order's DRAFT BOM; such a draft is marked, never issued, and made again from the BOM once it
// is ✓ Correct (remakeOnValidation, run after confirmBom). One flag, one guard, one re-make – for every path.

/** Note on a draft indent planned on the draft BOM (remarks + Generate window + messages). */
export const DRAFT_BOM_INDENT_NOTE = 'BOM not validated – draft indent from the draft BOM, not issuable';

/**
 * A draft indent planned on a DRAFT BOM – never issued. Keyed on the BOM the indent was planned from, as stored on the
 * indent when it was planned: `bomDraft` (generateIndent sets it from the status of the BOM it planned on, whoever
 * generated it) or a BOM_BACKFILL_0612 draft (bomStatus "Draft – not validated (backward mapping)").
 */
export function isDraftBomIndent(settings: unknown): boolean {
  if (!settings || typeof settings !== 'object') return false;
  const s = settings as Record<string, unknown>;
  return s.bomDraft === true || (typeof s.bomStatus === 'string' && /^draft\b/i.test(s.bomStatus.trim()));
}
export const DRAFT_BOM_INDENT_REFUSAL = (indentNo: string) =>
  `Indent ${indentNo} was planned on a DRAFT BOM (BOM not validated) – it is never issued. Once the BOM is marked ✓ Correct the draft is made again from it automatically (or Generate the indent again on the RM Indent tab).`;

/** Remarks of a draft planned on the draft BOM: the note first, then the caller's remarks (never twice). */
export function draftBomRemarks(remarks: string | null | undefined, planOnDraft: boolean): string | null {
  const r = String(remarks ?? '').trim();
  if (!planOnDraft || r.includes(DRAFT_BOM_INDENT_NOTE)) return r || null;
  return `${DRAFT_BOM_INDENT_NOTE}${r ? ` · ${r}` : ''}`;
}

export interface RemakeDraft {
  id: number;
  indentNo: string;
  bomUploadId: number | null;
  strategy: string;
  /** isDraftBomIndent(settings) */
  bomDraft: boolean;
  /** isAutoReadIndent(settings) */
  autoRead: boolean;
}

export type RemakeDecision =
  | { action: 'SKIP'; why: string; stale: RemakeDraft[] }
  | { action: 'CANCEL_ONLY'; why: string; stale: RemakeDraft[]; by: string }
  | { action: 'REMAKE'; why: string; stale: RemakeDraft[]; strategy: 'MIXED' | 'STANDARD' | 'COMMON'; autoRead: boolean };

/**
 * BOM marked ✓ Correct: the order's DRAFT primary indents planned on the draft BOM are made again from it (the existing
 * Generate, stock first) and cancelled. An issued primary is never touched (the drafts stay, never issued); a draft already
 * made from the ✓ Correct BOM (not on the draft) = the stale ones are only cancelled. `drafts` = the order's DRAFT primaries.
 */
export function remakeOnValidation(f: { bomStatus: string | null; uploadId: number | null; issuedPrimary: string | null; drafts: RemakeDraft[] }): RemakeDecision {
  const stale = f.drafts.filter((d) => d.bomDraft).sort((a, b) => b.id - a.id);
  const nos = stale.map((d) => d.indentNo).join(', ');
  if (!stale.length) return { action: 'SKIP', why: 'no draft indent planned on the draft BOM', stale: [] };
  if (f.bomStatus !== 'CORRECT') return { action: 'SKIP', why: `BOM not ✓ Correct – ${nos} (planned on the draft BOM) stays, not issuable`, stale: [] };
  if (f.issuedPrimary) return { action: 'SKIP', why: `indent ${f.issuedPrimary} is issued – never changed; ${nos} (planned on the draft BOM) left, never issued`, stale: [] };
  const fresh = f.drafts.filter((d) => !d.bomDraft && d.bomUploadId === f.uploadId).sort((a, b) => b.id - a.id)[0];
  if (fresh) return { action: 'CANCEL_ONLY', why: `${fresh.indentNo} is already made from the ✓ Correct BOM – ${nos} (planned on the draft BOM) cancelled`, stale, by: fresh.indentNo };
  return {
    action: 'REMAKE',
    why: `BOM now ✓ Correct – draft made again from it, ${nos} (planned on the draft BOM) cancelled`,
    stale,
    strategy: (stale[0].strategy === 'STANDARD' ? 'STANDARD' : stale[0].strategy === 'COMMON' ? 'COMMON' : 'MIXED'),
    autoRead: stale.some((d) => d.autoRead),
  };
}

// ------------------------------------------------------------------ Maintenance job BOM_FILES_READ_1112

export type BomFileSource = 'ORDER_DOCUMENT' | 'MAIL_FILE' | 'DOCKET_ATTACHMENT' | 'DRIVE_LINK' | 'BOM_UPLOAD';

export interface DocketFacts {
  source: BomFileSource;
  /** Order the file is stored on (order document, BOM upload, Drive link on the order). */
  order: { id: number; docketId: number | null } | null;
  /** Mail files: every order the mail thread is mapped to. */
  threadOrders?: { id: number; docketId: number | null }[];
  /** Enquiry / docket attachment: the docket it is attached to. */
  docketId?: number | null;
}

export type DocketResolution = { docketId: number; orderId: number | null; how: string } | { docketId: null; orderId: null; why: string };

/** The docket a BOM file belongs to – by rule only, never guessed. */
export function resolveDocket(f: DocketFacts): DocketResolution {
  if (f.source === 'DOCKET_ATTACHMENT') {
    if (f.docketId) return { docketId: f.docketId, orderId: null, how: 'enquiry attachment → its docket' };
    return { docketId: null, orderId: null, why: 'attachment without its docket' };
  }
  if (f.source === 'MAIL_FILE') {
    // The thread's orders (the file row's own order included): one docket between them, else listed – never guessed.
    const orders = [...new Map([...(f.threadOrders ?? []), ...(f.order ? [f.order] : [])].map((o) => [o.id, o])).values()];
    if (!orders.length) return { docketId: null, orderId: null, why: 'mail thread not mapped to an order' };
    const dockets = [...new Set(orders.map((o) => o.docketId))];
    if (dockets.some((d) => !d)) return { docketId: null, orderId: null, why: `order ${orders.find((o) => !o.docketId)!.id} of the thread has no docket` };
    if (dockets.length > 1) return { docketId: null, orderId: null, why: `mail thread mapped to ${orders.length} orders of ${dockets.length} dockets – say which` };
    const orderId = f.order?.id ?? (orders.length === 1 ? orders[0].id : null);
    if (!orderId) return { docketId: null, orderId: null, why: `mail thread mapped to ${orders.length} orders of one docket – say which order` };
    return { docketId: dockets[0]!, orderId, how: `mail thread mapped to the order${orders.length > 1 ? ` (${orders.length} orders, one docket)` : ''} → its docket` };
  }
  if (!f.order) return { docketId: null, orderId: null, why: 'no order / docket found for the file' };
  if (!f.order.docketId) return { docketId: null, orderId: null, why: `order ${f.order.id} has no docket` };
  return { docketId: f.order.docketId, orderId: f.order.id, how: f.source === 'BOM_UPLOAD' ? 'BOM upload of the order → its docket' : f.source === 'DRIVE_LINK' ? 'Drive link on the order → its docket' : "order document → the order's docket" };
}

/** Name of a file for the duplicate check: upper case, letters / digits only, without extension and copy suffix. */
export function fileStem(name: string | null | undefined): string {
  return String(name ?? '')
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/\s*-\s*copy$/i, '')
    .toUpperCase()
    .replace(/[^0-9A-Z]+/g, '');
}

/** Revision written in a file name ("Rev 2", "R1", "REV-A"); null when none. */
export function revOf(name: string | null | undefined): string | null {
  const s = String(name ?? '').replace(/\.[a-z0-9]{1,5}$/i, '');
  const m = /(?:^|[^A-Z0-9])REV(?:ISION)?[\s._-]*([0-9]{1,3}|[A-Z])(?![A-Z0-9])/i.exec(s) ?? /(?:^|[\s._-])R[\s._-]?([0-9]{1,2})(?![0-9A-Z])/i.exec(s);
  return m ? m[1].toUpperCase().replace(/^0+(?=\d)/, '') : null;
}

export interface DocFile {
  hash: string | null;
  name: string;
}

/** Already on the docket: same file (hash), or same name + same revision. */
export function duplicateOf(existing: DocFile[], f: DocFile): string | null {
  if (f.hash && existing.some((e) => e.hash && e.hash === f.hash)) return 'same file (hash) already on the docket';
  const stem = fileStem(f.name);
  const rev = revOf(f.name);
  if (stem && existing.some((e) => fileStem(e.name) === stem && revOf(e.name) === rev)) return `same name${rev ? ` + rev ${rev}` : ''} already on the docket`;
  return null;
}

/** AI readings per run from the box (`limit=<n>`), default `def`, at least 1 (reading is never switched off). */
export function parseLimit(input: Record<string, unknown> | null | undefined, def = BOM_FILES_AI_DEFAULT): number {
  const v = Number(String(input?.limit ?? '').trim());
  return Number.isFinite(v) && v >= 1 ? Math.min(Math.floor(v), 500) : def;
}

/** Files read in this run: everything that needs no new AI reading, AI readings up to `limit`; the rest waits. */
export function planReads<T extends { needsAi: boolean }>(items: T[], limit: number): { now: T[]; later: T[]; aiNow: number } {
  const now: T[] = [];
  const later: T[] = [];
  let ai = 0;
  for (const it of items) {
    if (!it.needsAi) now.push(it);
    else if (ai < limit) {
      ai++;
      now.push(it);
    } else later.push(it);
  }
  return { now, later, aiNow: ai };
}
