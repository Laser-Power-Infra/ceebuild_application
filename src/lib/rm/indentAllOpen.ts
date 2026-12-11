// INDENT_ALL_OPEN_1112 (Puja 11-12-2026: "populate indent against all open orders") – the pure rules of the Maintenance
// job src/modules/maintenance/server/jobIndentAllOpen1112.ts: which orders are open, what the job does per order and
// when a draft counts as worked on by hand. The indent itself is always made by the order's RM Indent tab "Generate"
// (generateIndentStockFirst – stock first rule 224 / 237, already cut rule 233, supply hold / scope removed / client
// supply left out); never issued. Tests: tests/indentAllOpen1112.test.ts.
//
// Per order, first match wins:
//   NOT_OPEN       not live – cancelled / superseded / short-closed / closed / supply history, balance moved to another
//                  PO, closed / fully supplied by its derived status (orderEligibility, the open-need rule) – or LEGACY
//                  only (its primary indents are old-cycle records: LEGACY, no draft / issued one)
//   NO_BOM         no BOM upload – "No BOM – BOM needed" (no indent)
//   KEEP_ISSUED    an ISSUED primary indent – never changed (listed)
//   REMAKE_VALIDATED the latest draft was planned on the draft BOM and the BOM is ✓ Correct now – made again from it
//                  and the old draft cancelled (remakeDraftBomIndents, the hook run when the BOM is validated; Undo
//                  restores the old draft) – whatever refresh says: such a draft is never issued
//   KEEP_DRAFT     a DRAFT primary indent – unchanged (listed "draft exists IND-…, n lines")
//   REFRESH_DRAFT  refresh=yes and nobody worked on the latest draft by hand – generated again with the same function,
//                  the old draft deleted (kept in the run's copy for Undo)
//   DRAFT_EDITED   refresh=yes but the draft was worked on by hand – "draft edited – not refreshed" + the reasons
//   GENERATE       no primary indent (cancelled ones do not count), ✓ Correct BOM – the DRAFT primary indent is generated
//   GENERATE_DRAFT_BOM no primary indent, BOM not validated (Puja 11-12-2026 "Draft indent from draft BOM") – the draft is
//                  generated from the draft BOM: marked "BOM not validated – draft indent from the draft BOM, not
//                  issuable", refused on Issue, made again when the BOM is ✓ Correct
import { orderEligibility } from '@/lib/satya/openNeed';
import { poNoKey } from '@/lib/orders/poNumber';
import { RULE_ORDERED_BY } from '@/lib/rm/stockToIndents';
import { DRAFT_BOM_INDENT_NOTE } from '@/lib/drawingCapture/autoRead';

export const INDENT_ALL_OPEN_JOB = 'INDENT_ALL_OPEN_1112';

export type IndentAllOpenAction = 'NOT_OPEN' | 'NO_BOM' | 'KEEP_ISSUED' | 'REMAKE_VALIDATED' | 'KEEP_DRAFT' | 'REFRESH_DRAFT' | 'DRAFT_EDITED' | 'GENERATE' | 'GENERATE_DRAFT_BOM';

export const ACTION_LABEL: Record<IndentAllOpenAction, string> = {
  NOT_OPEN: 'Not open – left out',
  NO_BOM: 'No BOM – BOM needed',
  KEEP_ISSUED: 'Issued indent – unchanged',
  REMAKE_VALIDATED: 'Draft from the draft BOM – made again (BOM now ✓ Correct)',
  KEEP_DRAFT: 'Draft exists – unchanged',
  REFRESH_DRAFT: 'Draft generated again (refresh)',
  DRAFT_EDITED: 'Draft edited – not refreshed',
  GENERATE: 'Generate draft indent',
  GENERATE_DRAFT_BOM: 'Generate (draft BOM)',
};

/** Actions that run the Generate (dry run: its plan). */
export const GENERATING_ACTIONS: readonly IndentAllOpenAction[] = ['GENERATE', 'GENERATE_DRAFT_BOM', 'REFRESH_DRAFT', 'REMAKE_VALIDATED'];

/** BOM state of the order's latest BOM upload. */
export type BomState = 'NONE' | 'DRAFT' | 'CORRECT';
export const bomStateOf = (status: string | null | undefined): BomState => (status == null ? 'NONE' : String(status).toUpperCase() === 'CORRECT' ? 'CORRECT' : 'DRAFT');
export const BOM_STATE_LABEL: Record<BomState, string> = { NONE: 'No BOM', DRAFT: 'Draft (not validated)', CORRECT: '✓ Correct' };

export interface PrimaryIndentIn {
  id: number;
  indentNo: string;
  /** DRAFT | ISSUED | CANCELLED | LEGACY */
  status: string;
  lines: number;
  /** Planned on a DRAFT BOM (isDraftBomIndent of its settings) – never issued. */
  bomDraft?: boolean;
}

export interface IndentAllOpenOrderIn {
  id: number;
  poNumber: string;
  cancelStatus: string | null;
  /** Derived order status (orders STATUS_SQL). */
  status: string | null;
  replacedByPo?: string | null;
  bomState: BomState;
  /** The order's PRIMARY indents, any status. */
  primaries: PrimaryIndentIn[];
}

export interface IndentAllOpenDecision {
  action: IndentAllOpenAction;
  why: string;
  /** The issued primary (KEEP_ISSUED) or the latest draft (draft actions). */
  indent: PrimaryIndentIn | null;
  /** Older drafts of the order (never touched). */
  olderDrafts: string[];
}

const latest = (xs: PrimaryIndentIn[]) => [...xs].sort((a, b) => b.id - a.id)[0] ?? null;
const lineWord = (n: number) => `${n} line${n === 1 ? '' : 's'}`;

/** "Draft IND-5-2 (12 lines) · Issued IND-5-1 (8 lines)" – the order's primary indents now (cancelled / legacy named too). */
export function indentNowText(primaries: PrimaryIndentIn[]): string {
  if (!primaries.length) return 'None';
  const word: Record<string, string> = { DRAFT: 'Draft', ISSUED: 'Issued', CANCELLED: 'Cancelled', LEGACY: 'Legacy' };
  return [...primaries]
    .sort((a, b) => b.id - a.id)
    .map((p) => `${word[p.status] ?? p.status} ${p.indentNo} (${lineWord(p.lines)}${p.bomDraft && p.status === 'DRAFT' ? ', draft BOM – not issuable' : ''})`)
    .join(' · ');
}

/**
 * What the job does with one order. `draftEdits` = the reasons the latest draft counts as worked on by hand
 * (draftEditReasons); only read with refresh. `closed` = CLOSED_STATUSES of src/modules/orders/columns.ts.
 */
export function decideIndentAllOpen(o: IndentAllOpenOrderIn, opts: { refresh: boolean; draftEdits?: string[] }, closed: readonly string[]): IndentAllOpenDecision {
  const none = { indent: null, olderDrafts: [] as string[] };
  const el = orderEligibility({ cancelStatus: o.cancelStatus, status: o.status, replacedByPo: o.replacedByPo ?? null }, closed);
  if (!el.ok) return { action: 'NOT_OPEN', why: el.why ?? 'Order not open', ...none };
  const live = o.primaries.filter((p) => p.status === 'DRAFT' || p.status === 'ISSUED');
  const legacy = o.primaries.filter((p) => p.status === 'LEGACY');
  if (!live.length && legacy.length) return { action: 'NOT_OPEN', why: `LEGACY indent only (${legacy.map((p) => p.indentNo).join(', ')} – old cycle record, never indented again)`, ...none };
  if (o.bomState === 'NONE') return { action: 'NO_BOM', why: 'No BOM – BOM needed', ...none };
  const issued = latest(o.primaries.filter((p) => p.status === 'ISSUED'));
  if (issued) return { action: 'KEEP_ISSUED', why: `issued ${issued.indentNo} (${lineWord(issued.lines)}) – never changed`, indent: issued, olderDrafts: [] };
  const drafts = o.primaries.filter((p) => p.status === 'DRAFT').sort((a, b) => b.id - a.id);
  if (drafts.length) {
    const d = drafts[0];
    const olderDrafts = drafts.slice(1).map((x) => x.indentNo);
    const older = olderDrafts.length ? ` (older draft${olderDrafts.length === 1 ? '' : 's'} ${olderDrafts.join(', ')} kept)` : '';
    const onDraft = d.bomDraft ? ' – planned on the draft BOM, not issuable' : '';
    // Never issued, BOM validated since: made again from the ✓ Correct BOM (the validation hook's function), refresh or not.
    if (d.bomDraft && o.bomState === 'CORRECT')
      return { action: 'REMAKE_VALIDATED', why: `draft ${d.indentNo} was planned on the draft BOM and the BOM is ✓ Correct now – made again from it, the old draft cancelled${older}`, indent: d, olderDrafts };
    if (!opts.refresh) return { action: 'KEEP_DRAFT', why: `draft exists ${d.indentNo}, ${lineWord(d.lines)}${onDraft}${older}`, indent: d, olderDrafts };
    const edits = opts.draftEdits ?? [];
    if (edits.length) return { action: 'DRAFT_EDITED', why: `draft edited – not refreshed: ${edits.join('; ')}${older}`, indent: d, olderDrafts };
    return {
      action: 'REFRESH_DRAFT',
      why: `draft ${d.indentNo} (${lineWord(d.lines)}) not edited by hand – generated again${o.bomState === 'DRAFT' ? ' from the draft BOM (not issuable)' : ''}, the old draft is deleted${older}`,
      indent: d,
      olderDrafts,
    };
  }
  if (o.bomState === 'DRAFT') return { action: 'GENERATE_DRAFT_BOM', why: `no primary indent – ${DRAFT_BOM_INDENT_NOTE}; made again when the BOM is ✓ Correct`, ...none };
  return { action: 'GENERATE', why: 'no primary indent – draft generated from the ✓ Correct BOM', ...none };
}

// ------------------------------------------------------------------ draft worked on by hand

/** Fields the generation itself writes on a new indent (rm_indents edit_logs) – not hand work. */
export function isGenerationLog(field: string): boolean {
  const f = String(field ?? '').trim();
  return f === 'ALL_FIELDS' || f === 'lines ordered_to (supplier routing rule)' || f.startsWith('lines ordered_to (purchase split released');
}

export interface DraftFacts {
  /** edit_logs of the draft (rm_indents) and of its lines (rm_indent_lines). */
  logs: { table: string; field: string; user: string | null }[];
  /** The draft's lines: "Ordered to" and who set it. */
  lines: { orderedToKind: string; orderedByName: string | null }[];
  /** BOM lines of the draft's BOM accepted / corrected by a person (part_validations, not the auto-approve rule). */
  handValidations: { status: string; byName: string | null }[];
  /** BOM line fixes (Fix line, BOM row scope) of the order since the draft was made. */
  fixes: { kind: string; byName: string | null }[];
  /** Receipts / receipt lots booked against the draft or its lines, purchase proposals naming it. */
  receipts: number;
  lots: number;
  proposals: number;
}

const names = (xs: (string | null | undefined)[]) => {
  const u = [...new Set(xs.map((x) => String(x ?? '').trim()).filter(Boolean))];
  return u.length ? ` (${u.slice(0, 3).join(', ')}${u.length > 3 ? ` +${u.length - 3}` : ''})` : '';
};

/**
 * Why a draft counts as worked on by hand (empty = untouched – a refresh may replace it): changed after it was made
 * (Fix line marks / extra lines, any line edit – Ordered to, delivery date, plan reduction, balance), lines ordered to a
 * supplier by a person (the routing / purchase split rules do not count), BOM lines accepted / corrected by hand, BOM
 * line fixes since the draft was made, RM received / proposals against it.
 */
export function draftEditReasons(f: DraftFacts): string[] {
  const out: string[] = [];
  const head = f.logs.filter((l) => l.table === 'rm_indents' && !isGenerationLog(l.field));
  if (head.length) out.push(`changed after it was made – ${[...new Set(head.map((l) => l.field))].slice(0, 4).join(', ')}${names(head.map((l) => l.user))}`);
  const line = f.logs.filter((l) => l.table === 'rm_indent_lines');
  if (line.length) out.push(`${line.length} line change(s) – ${[...new Set(line.map((l) => l.field))].slice(0, 4).join(', ')}${names(line.map((l) => l.user))}`);
  const ordered = f.lines.filter((l) => l.orderedToKind !== 'NOT_ORDERED' && !RULE_ORDERED_BY.includes(String(l.orderedByName ?? '').trim()));
  if (ordered.length) out.push(`${ordered.length} line(s) ordered by a person${names(ordered.map((l) => l.orderedByName))}`);
  const acc = f.handValidations.filter((v) => v.status !== 'CORRECTION');
  const cor = f.handValidations.filter((v) => v.status === 'CORRECTION');
  if (acc.length) out.push(`${acc.length} line(s) accepted by hand${names(acc.map((v) => v.byName))}`);
  if (cor.length) out.push(`${cor.length} line(s) corrected by hand${names(cor.map((v) => v.byName))}`);
  if (f.fixes.length) out.push(`${f.fixes.length} BOM line fix(es) since the draft was made${names(f.fixes.map((x) => x.byName))}`);
  if (f.receipts || f.lots) out.push(`RM received against this draft (${f.receipts} receipt(s), ${f.lots} lot(s))`);
  if (f.proposals) out.push(`${f.proposals} purchase proposal(s) name this draft`);
  return out;
}

// ------------------------------------------------------------------ box input

export interface IndentAllOpenInput {
  /** PO nos. to limit the run to (empty = every order). */
  pos: string[];
  refresh: boolean;
}

/** Box: orders=<PO no>|<PO no> (also po= / pos=), refresh=yes. */
export function parseIndentAllOpenInput(input: Record<string, unknown> | null | undefined): IndentAllOpenInput {
  const raw = input?.orders ?? input?.order ?? input?.pos ?? input?.po ?? null;
  const pos = (Array.isArray(raw) ? raw.map(String) : raw == null ? [] : String(raw).split('|'))
    .map((s) => s.trim())
    .filter(Boolean);
  const r = input?.refresh;
  return { pos, refresh: r === true || /^(true|yes|y|1)$/i.test(String(r ?? '').trim()) };
}

/** The orders the box names (by PO key: "PO NO-" label, spaces / symbols, case ignored) and the PO nos. not found. */
export function pickOrders<O extends { poNumber: string }>(orders: O[], pos: string[]): { picked: O[]; notFound: string[] } {
  if (!pos.length) return { picked: orders, notFound: [] };
  const want = new Set(pos.map(poNoKey).filter(Boolean));
  const picked = orders.filter((o) => want.has(poNoKey(o.poNumber)));
  const have = new Set(picked.map((o) => poNoKey(o.poNumber)));
  return { picked, notFound: pos.filter((p) => !have.has(poNoKey(p))) };
}

// ------------------------------------------------------------------ report lines

export interface PlanLineIn {
  sectionKey: string;
  sectionLabel: string | null;
  barLengthMm: number;
  lineType: string;
  forMark: string | null;
  bars: number;
  bufferBars: number;
  wtKg: number;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Bars to buy (store-stock lines apart): bars incl. buffer and kg. */
export function buyTotals(lines: PlanLineIn[]): { bars: number; kg: number; storeBars: number; storeKg: number } {
  const buy = lines.filter((l) => l.lineType !== 'STOCK');
  const stock = lines.filter((l) => l.lineType === 'STOCK');
  return {
    bars: buy.reduce((s, l) => s + l.bars + l.bufferBars, 0),
    kg: r3(buy.reduce((s, l) => s + (Number(l.wtKg) || 0), 0)),
    storeBars: stock.reduce((s, l) => s + l.bars + l.bufferBars, 0),
    storeKg: r3(stock.reduce((s, l) => s + (Number(l.wtKg) || 0), 0)),
  };
}
