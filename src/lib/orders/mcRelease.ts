/**
 * New MC → indent + production order released through the gates (rule 244, Puja 11-12-2026: "Whenever a new MC is
 * received, release the indent and the production order against the same."). Pure rules – no DB access
 * (tests/mcRelease.test.ts); the server side is src/modules/orders/server/mcRelease.ts.
 *  - which MCs are new after a write (MCs of the order before vs after – an MC already on the order is never new);
 *  - the MC's scope: its qty / unit against the order's quantity (cumulative with the order's earlier MCs; no qty or no
 *    known order qty = the whole order) and the piece cap of the production plan for that scope;
 *  - the indent step (already issued / generate / gate) and the production step outcomes, when the MC is done, when a
 *    re-try runs, the texts on the order page / My tasks / cockpit.
 * The app has no lot-wise indent (only PRIMARY + SUPPLEMENTARY from a re-plan): an MC covering part of the order issues
 * the primary indent for the whole order and says so; the production plan is capped to the MC quantity.
 */
import { dmy, mcKey, type McEntry } from './mfgClearance';

export const MC_RELEASE_RULE = 'rule 244';
/** edit_logs field on order_mfg_clearances rows: the release state (JSON), one row per change. */
export const MC_RELEASE_FIELD = 'MC_RELEASE';
export const MC_RELEASE_INDENT_FIELD = 'MC_RELEASE_INDENT';
export const MC_RELEASE_PROD_FIELD = 'MC_RELEASE_PRODUCTION';
/** admin_tasks sources (My tasks + cockpit action). */
export const MC_TASK_INDENT = 'MC_INDENT_RELEASE';
export const MC_TASK_PROD = 'MC_PROD_RELEASE';
export const MC_TASK_SOURCES = [MC_TASK_INDENT, MC_TASK_PROD] as const;
/** Marker of the MC in a task's details (one open task per MC and step). */
export const mcTaskMarker = (mcId: number) => `[MC#${mcId}]`;

// ------------------------------------------------------------------ new MCs after a write

/** One key per MC of the order: the MC no. (letters / digits) when known, else its source item. */
export const mcEntryKey = (e: Pick<McEntry, 'mcNo' | 'sourceKey'>) => (e.mcNo ? `MC:${mcKey(e.mcNo)}` : e.sourceKey);

/** Keys of the order's recorded MCs (the snapshot taken before a write that may bring an MC). */
export function recordedMcKeys(entries: McEntry[]): Set<string> {
  return new Set(entries.filter((e) => e.status === 'RECORDED').map(mcEntryKey));
}

/**
 * MCs received by a write: recorded after it and not recorded before (same MC no. from another source = not new).
 * `before` null = the snapshot could not be read – nothing is taken as new (an old MC is never released by mistake).
 */
export function newMcEntries(before: Set<string> | null, after: McEntry[]): McEntry[] {
  if (!before) return [];
  const seen = new Set<string>();
  return after.filter((e) => {
    if (e.status !== 'RECORDED') return false;
    const k = mcEntryKey(e);
    if (before.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ------------------------------------------------------------------ scope of the MC

export type QtyFamily = 'KG' | 'SETS' | 'NOS';
const FAMILY_LABEL: Record<QtyFamily, string> = { KG: 'kg', SETS: 'sets', NOS: 'nos' };

/** MT / KG = weight, SET(S) = sets, NO(S) / PC(S) = numbers; anything else = not known. */
export function qtyFamily(unit: string | null | undefined): QtyFamily | null {
  const u = String(unit ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  if (['MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES', 'KG', 'KGS'].includes(u)) return 'KG';
  if (['SET', 'SETS'].includes(u)) return 'SETS';
  if (['NO', 'NOS', 'NUMBER', 'NUMBERS', 'PC', 'PCS', 'PIECE', 'PIECES', 'EA', 'EACH'].includes(u)) return 'NOS';
  return null;
}

/** Qty in its family's base (MT → kg). */
export function familyQty(qty: number | null | undefined, unit: string | null | undefined): number | null {
  const f = qtyFamily(unit);
  if (!f || qty === null || qty === undefined || !Number.isFinite(qty) || qty <= 0) return null;
  const u = String(unit ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  return f === 'KG' && !u.startsWith('KG') ? qty * 1000 : qty;
}

export interface McQtyIn {
  id: number;
  qty: number | null;
  qtyUnit: string | null;
}
/** The order's quantity per family: BOM weight (kg), PO sets (else BOM sets), PO nos. */
export interface OrderQty {
  kg: number | null;
  sets: number | null;
  nos: number | null;
}
export interface McScope {
  /** The MC (with the order's earlier MCs) covers the whole order. */
  whole: boolean;
  /** Share of the order covered (cumulative), null = whole / not measurable. */
  fraction: number | null;
  text: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(r2(n)));

/**
 * What the MC covers: no qty = the whole order; qty in a unit the order's quantity is known in = cumulative share with
 * the order's other recorded MCs (an earlier MC without a qty cleared the whole order); unknown unit / order quantity =
 * the whole order (said so). ≥ 99.5 % = whole.
 */
export function mcScope(mc: McQtyIn, recorded: McQtyIn[], order: OrderQty): McScope {
  const whole = (text: string): McScope => ({ whole: true, fraction: null, text });
  if (mc.qty === null || !(mc.qty > 0)) return whole('the MC names no quantity – the whole order');
  const fam = qtyFamily(mc.qtyUnit);
  const asWritten = `${fmt(mc.qty)} ${mc.qtyUnit ?? ''}`.trim();
  if (!fam) return whole(`MC qty ${asWritten} – unit not known: the whole order`);
  const total = order[fam === 'KG' ? 'kg' : fam === 'SETS' ? 'sets' : 'nos'];
  if (!total || !(total > 0)) return whole(`MC covers ${asWritten}; the order quantity in ${FAMILY_LABEL[fam]} is not known – the whole order`);
  const all = [...recorded.filter((r) => r.id !== mc.id), mc];
  if (all.some((r) => r.id !== mc.id && !(r.qty && r.qty > 0))) return whole(`MC covers ${asWritten}; an earlier MC of the order has no quantity (whole order) – the whole order`);
  const cum = all.filter((r) => qtyFamily(r.qtyUnit) === fam).reduce((a, r) => a + (familyQty(r.qty, r.qtyUnit) ?? 0), 0);
  const fraction = cum / total;
  if (fraction >= 0.995) return whole(`MCs cover ${fmt(cum)} of ${fmt(total)} ${FAMILY_LABEL[fam]} – the whole order`);
  return { whole: false, fraction, text: `MC covers ${asWritten}; with the earlier MCs ${fmt(cum)} of ${fmt(total)} ${FAMILY_LABEL[fam]} (${Math.round(fraction * 1000) / 10} %)` };
}

/**
 * Pieces of a BOM line the production plan may take for the MC's scope: covered = BOM qty × share (rounded up), less the
 * pieces already cut or on open cards; never above the line's open qty. Whole order / no BOM qty = the open qty.
 */
export function mcPieceCap(line: { open: number; bomQty?: number; cut?: number; onCards?: number }, scope: McScope): number {
  if (scope.whole || scope.fraction === null || line.bomQty === undefined) return line.open;
  const covered = Math.ceil(line.bomQty * scope.fraction - 1e-9);
  const used = (line.cut ?? 0) + (line.onCards ?? 0);
  return Math.max(0, Math.min(line.open, covered - used));
}

/** The indent note for an MC covering part of the order (the app has no lot-wise indent). */
export const partIndentNote = (scope: McScope) =>
  scope.whole ? null : `the MC covers part of the order (${scope.text}) – the app has no lot-wise indent: the primary indent is issued for the whole order`;

// ------------------------------------------------------------------ the indent step

export type IndentStatus = 'ISSUED' | 'ALREADY_ISSUED' | 'NOT_NEEDED' | 'WAITING' | 'SKIPPED';
export interface IndentStep {
  status: IndentStatus;
  indentNo: string | null;
  /** yyyy-mm-dd the indent was issued. */
  at: string | null;
  reasons: string[];
  note: string | null;
}
export interface IndentFacts {
  /** orders.cancel_status (null = live). */
  cancelStatus: string | null;
  /** Hold reason when the order is on hold (BOM / drawing awaiting client confirmation). */
  hold: string | null;
  issued: { indentNo: string; issuedAt: string | null } | null;
  bom: { status: string } | null;
  /** Draft primary indent of the current BOM. */
  draft: { id: number; indentNo: string } | null;
}
export type IndentPlan = { do: 'DONE'; step: IndentStep } | { do: 'GENERATE' } | { do: 'GATE'; indentId: number; indentNo: string };

export const indentStep = (status: IndentStatus, x: Partial<Omit<IndentStep, 'status'>> = {}): IndentStep => ({ status, indentNo: x.indentNo ?? null, at: x.at ?? null, reasons: x.reasons ?? [], note: x.note ?? null });

/** What the indent step does for the order now (nothing is ever overridden). */
export function decideIndent(f: IndentFacts): IndentPlan {
  if (f.cancelStatus) return { do: 'DONE', step: indentStep('SKIPPED', { reasons: [`order not live (${f.cancelStatus.toLowerCase().replace(/_/g, ' ')})`] }) };
  if (f.issued) return { do: 'DONE', step: indentStep('ALREADY_ISSUED', { indentNo: f.issued.indentNo, at: f.issued.issuedAt }) };
  if (f.hold) return { do: 'DONE', step: indentStep('WAITING', { reasons: [`order on hold: ${f.hold}`] }) };
  if (!f.bom) return { do: 'DONE', step: indentStep('WAITING', { reasons: ['no BOM on the order yet'] }) };
  if (f.bom.status !== 'CORRECT') return { do: 'DONE', step: indentStep('WAITING', { reasons: ['BOM not ✓ Correct yet – validate the BOM'] }) };
  if (!f.draft) return { do: 'GENERATE' };
  return { do: 'GATE', indentId: f.draft.id, indentNo: f.draft.indentNo };
}

/** Indent step done: issued (now or before), nothing to buy, or the order is not live. */
export const indentDone = (s: IndentStep | null | undefined) => !!s && s.status !== 'WAITING';

// ------------------------------------------------------------------ the production step

export type ProdStatus = 'RELEASED' | 'WAITING' | 'NO_STOCK' | 'SKIPPED';
export interface ProdStep {
  status: ProdStatus;
  /** Released cards. */
  cards: string[];
  /** "card: reason" of the cards held Draft. */
  held: string[];
  reasons: string[];
  note: string | null;
}
/** What planMetFromStock reports (src/modules/production/server/metFromStock.ts MfsPlanReport). */
export interface PlanReportIn {
  cards: { card: string; status: string; reasons: string }[];
  heldMarks: string[];
  provisional: boolean;
  notes: string[];
}

/**
 * Production order outcome: every open card released = RELEASED; a card held Draft (Satya's validation, machine,
 * approved drawing, drawing validation), a Draft BOM (Provisional) or marks left off for drawing validation = WAITING
 * with the reasons; no card at all = NO_STOCK (nothing allocated to cut from stock yet – the cards come with the RM
 * receipt, Plan from received material); order not live = SKIPPED.
 */
export function prodOutcome(r: PlanReportIn): ProdStep {
  if (r.notes.some((n) => /^Order not (live|found)/.test(n))) return { status: 'SKIPPED', cards: [], held: [], reasons: [r.notes[0]], note: null };
  const released = r.cards.filter((c) => c.status === 'Released').map((c) => c.card);
  const held = r.cards.filter((c) => c.status.startsWith('Draft')).map((c) => `${c.card}: ${c.reasons || 'draft'}`);
  const reasons = [
    ...held,
    ...(r.provisional ? ['BOM not validated (Draft BOM) – no card until it is validated'] : []),
    ...(r.heldMarks.length ? [`drawing not validated – marks left off the cards: ${r.heldMarks.slice(0, 8).join(', ')}${r.heldMarks.length > 8 ? ' …' : ''}`] : []),
  ];
  if (reasons.length) return { status: 'WAITING', cards: released, held, reasons, note: null };
  if (released.length) return { status: 'RELEASED', cards: released, held: [], reasons: [], note: null };
  return { status: 'NO_STOCK', cards: [], held: [], reasons: [], note: 'nothing allocated to cut from stock yet – the cards come with the RM receipt (Plan from received material)' };
}

export const prodDone = (s: ProdStep | null | undefined) => !!s && s.status !== 'WAITING';

// ------------------------------------------------------------------ the MC's state, re-tries, texts

export interface McReleaseState {
  mcId: number;
  orderId: number;
  /** MC no. (else "dt dd-mm-yyyy"). */
  mc: string;
  po: string;
  scope: McScope;
  indent: IndentStep;
  prod: ProdStep;
  done: boolean;
  /** Who recorded the MC / what brought it. */
  by: string;
  why: string | null;
  attempts: number;
  firstAt: string;
  lastAt: string;
}

export const mcLabel = (mc: { id?: number | null; mcNo: string | null; mcDate: string | null }) => mc.mcNo ?? (mc.mcDate ? `dt ${dmy(mc.mcDate)}` : `#${mc.id ?? '–'}`);

export type RunMode = 'NEW' | 'RETRY';
/**
 * Once per MC: a new MC runs once (a re-save of a released MC never releases twice); a re-try runs only for an MC
 * this rule started and not done yet (old / backfilled MCs never had a first run, so they are never re-tried).
 */
export function shouldRun(prev: McReleaseState | null, mode: RunMode): { run: boolean; why: string } {
  if (prev?.done) return { run: false, why: `already released (${prev.lastAt.slice(0, 10)})` };
  if (mode === 'RETRY' && !prev) return { run: false, why: 'not started by rule 244 (old MC)' };
  return { run: true, why: prev ? 're-try – waiting before' : 'new MC' };
}

/** The production step runs on a new MC, after the indent was issued in this run, or while it was waiting. */
export function runProdStep(prev: McReleaseState | null, issuedNow: boolean): boolean {
  return !prev || issuedNow || !prev.prod || prev.prod.status === 'WAITING';
}

export const releaseDone = (indent: IndentStep, prod: ProdStep) => indentDone(indent) && prodDone(prod);

/** Same outcome as before (a re-try that changed nothing is not logged again). */
export function sameOutcome(a: McReleaseState | null, b: McReleaseState): boolean {
  if (!a) return false;
  const sig = (s: McReleaseState) => JSON.stringify([s.indent.status, s.indent.indentNo, s.indent.reasons, s.prod.status, s.prod.cards, s.prod.reasons, s.done]);
  return sig(a) === sig(b);
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Compact state for edit_logs (strings / lists clipped, always valid JSON under 4000 chars). */
export function stateJson(s: McReleaseState): string {
  const c = (xs: string[], n = 6, len = 240) => xs.slice(0, n).map((x) => clip(x, len));
  const small: McReleaseState = {
    ...s,
    scope: { ...s.scope, text: clip(s.scope.text, 240) },
    indent: { ...s.indent, reasons: c(s.indent.reasons), note: s.indent.note ? clip(s.indent.note, 300) : null },
    prod: { ...s.prod, cards: c(s.prod.cards, 20, 40), held: c(s.prod.held), reasons: c(s.prod.reasons), note: s.prod.note ? clip(s.prod.note, 300) : null },
    why: s.why ? clip(s.why, 120) : null,
  };
  let out = JSON.stringify(small);
  if (out.length > 3900) out = JSON.stringify({ ...small, indent: { ...small.indent, reasons: c(s.indent.reasons, 2, 120) }, prod: { ...small.prod, held: c(s.prod.held, 2, 120), reasons: c(s.prod.reasons, 2, 120), cards: c(s.prod.cards, 8, 30) } });
  return out;
}

export function parseState(v: string | null | undefined): McReleaseState | null {
  try {
    const s = JSON.parse(String(v ?? '')) as McReleaseState;
    return s && typeof s === 'object' && s.indent && s.prod ? s : null;
  } catch {
    return null;
  }
}

/** The two lines on the order page (MC register row). */
export function mcReleaseLines(s: McReleaseState): { indent: string; prod: string; tone: 'ok' | 'wait' } {
  const i = s.indent;
  const indent =
    i.status === 'ISSUED'
      ? `Indent released ${i.indentNo ?? ''} on ${dmy(i.at) ?? '–'}${i.note ? ` (${i.note})` : ''}`
      : i.status === 'ALREADY_ISSUED'
        ? `Indent ${i.indentNo ?? ''} already released${i.at ? ` on ${dmy(i.at)}` : ''}`
        : i.status === 'NOT_NEEDED'
          ? `No indent to buy – ${i.note ?? 'every piece from stock / already cut'}`
          : i.status === 'SKIPPED'
            ? `Indent not released – ${i.reasons.join('; ')}`
            : `Indent waiting: ${i.reasons.join('; ') || '–'}`;
  const p = s.prod;
  const prod =
    p.status === 'RELEASED'
      ? `Production order released (cards ${p.cards.join(', ')})`
      : p.status === 'NO_STOCK'
        ? `Production order: ${p.note ?? 'nothing to cut from stock yet'}`
        : p.status === 'SKIPPED'
          ? `Production order not made – ${p.reasons.join('; ')}`
          : `Production order waiting: ${p.reasons.join('; ') || '–'}${p.cards.length ? ` (released: ${p.cards.join(', ')})` : ''}`;
  return { indent, prod, tone: s.done ? 'ok' : 'wait' };
}

/** My tasks / cockpit texts (title ≤ 200 chars; details carry the MC marker). */
export function indentTaskText(s: Pick<McReleaseState, 'mcId' | 'mc' | 'po' | 'indent'>): { title: string; details: string } {
  const why = s.indent.reasons.join(' ') || '–';
  return {
    title: clip(`MC ${s.mc} received for ${s.po} – indent not released: ${why}`, 200),
    details: clip(`MC ${s.mc} received for PO ${s.po}: the indent is not released – ${why}. Clear it on the order's RM Indent tab (approve / validate the lines); it is re-tried by itself when the blocker clears (${MC_RELEASE_RULE}). ${mcTaskMarker(s.mcId)}`, 2000),
  };
}
export function prodTaskText(s: Pick<McReleaseState, 'mcId' | 'mc' | 'po' | 'prod'>): { title: string; details: string } {
  const why = s.prod.reasons.join('; ') || '–';
  return {
    title: clip(`Validate / release cards of ${s.po} (MC ${s.mc})`, 200),
    details: clip(`MC ${s.mc} received for PO ${s.po}: production order waiting – ${why}. Validate the cards (Factory › Production plan & machines); they are released through the normal gates only, never overridden (${MC_RELEASE_RULE}). ${mcTaskMarker(s.mcId)}`, 2000),
  };
}
