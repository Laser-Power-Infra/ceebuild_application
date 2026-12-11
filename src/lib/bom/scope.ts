// BOM row scope (rule 225, Puja 11-12-2026 – "Row 6, feature for all orders"; first use: LCC PO 42008150 / CEE-000523).
// Admin and the BOM owner act on single rows of a BOM – also a ✓ Correct one, which stays ✓ Correct (no reopen, no
// re-confirm, a re-check never flips it to DRAFT):
//   - Remove – not in PO scope (reason required; Restore puts it back);
//   - Bought-out <-> Fabricated switch (raw.fabOverride, read first by every bought-out test – src/lib/bom/fabOverride.ts);
//   - Client / other party supply (reason required; shown on the BOM / AD / packing list as "Client supply", never
//     indented, planned, cut, drawn or dispatched by us).
// A row on an ISSUED indent line or on an open production card / cutting job line can't be removed, flagged client
// supply or switched to bought-out – the refusal names the indent / card. Every action: bom_line_fixes (the BOM history)
// + edit_logs. Scope check when a BOM is read in: rows not found in the PO's bill of quantities get the amber flag
// "Scope check – not in PO BOQ" (never removed by itself, never a block on "✓ Correct BOM").
// Pure: the server (src/modules/bom/server/rowScope.ts) loads, writes and logs. Tests: tests/bomRowScope.test.ts.
import { fabOverrideOf, FAB_OVERRIDE_KEY, type FabOverride } from './fabOverride';
import { isBoughtOutPiece } from '@/lib/drawingmap/notMapped';
import { markKey, norm } from '@/lib/drawingmap/mapping';

export { FAB_OVERRIDE_KEY, fabOverrideOf, type FabOverride };

// ------------------------------------------------------------------ the one shared filter

/** Prisma where of rows on the BOM (removed rows out): BOM tab totals, assembly drawings, packing / inspection lists. */
export const IN_SCOPE_WHERE = { scopeRemoved: false } as const;
/** Prisma where of rows we supply (removed and client-supply rows out): indent, plan, cutting, part drawings, dispatch. */
export const OUR_SUPPLY_WHERE = { scopeRemoved: false, clientSupply: false } as const;

const alias = (a: string) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(a)) throw new Error(`bad SQL alias ${a}`);
  return a;
};
/** SQL predicate (for Prisma.raw / pg text) of rows on the BOM: `NOT p.scope_removed`. */
export const inScopeSql = (a = 'p') => `NOT ${alias(a)}.scope_removed`;
/** SQL predicate of rows we supply: `NOT p.scope_removed AND NOT p.client_supply`. */
export const ourSupplySql = (a = 'p') => `NOT ${alias(a)}.scope_removed AND NOT ${alias(a)}.client_supply`;

export interface ScopeFlags {
  scopeRemoved?: boolean | null;
  clientSupply?: boolean | null;
}
/** On the BOM (not removed – not in PO scope). */
export const isInScope = (p: ScopeFlags) => !p.scopeRemoved;
/** Supplied by us: on the BOM and not client / other party supply. */
export const isOurSupply = (p: ScopeFlags) => !p.scopeRemoved && !p.clientSupply;

// ------------------------------------------------------------------ actions

export type ScopeAction = 'SCOPE_REMOVE' | 'SCOPE_RESTORE' | 'FAB_SWITCH' | 'CLIENT_SUPPLY' | 'CLIENT_SUPPLY_OFF';
export const SCOPE_ACTIONS: ScopeAction[] = ['SCOPE_REMOVE', 'SCOPE_RESTORE', 'FAB_SWITCH', 'CLIENT_SUPPLY', 'CLIENT_SUPPLY_OFF'];
export const SCOPE_ACTION_LABEL: Record<ScopeAction, string> = {
  SCOPE_REMOVE: 'Removed – not in PO scope',
  SCOPE_RESTORE: 'Restored to the BOM',
  FAB_SWITCH: 'Bought-out ↔ Fabricated',
  CLIENT_SUPPLY: 'Client / other party supply',
  CLIENT_SUPPLY_OFF: 'Client supply taken off (we supply)',
};
/** Badge text of a row (BOM tab, AD, packing list). */
export const CLIENT_SUPPLY_TEXT = 'Client supply';
export const REMOVED_TEXT = 'Removed – not in PO scope';
export const SCOPE_CHECK_TEXT = 'Scope check – not in PO BOQ';

/** Admin, or the BOM owner (who uploaded it) with BOM edit rights – the "Fix line" rule (src/modules/drawingmap/server/fixLine.ts). */
export function rowActionRight(u: { admin: boolean; canEdit: boolean; userId: number }, upload: { uploadedById: number | null }): string | null {
  if (u.admin) return null;
  if (!u.canEdit) return 'View only – the BOM owner or an Admin changes BOM rows.';
  if (upload.uploadedById && upload.uploadedById === u.userId) return null;
  return 'Only the BOM owner (who uploaded it) or an Admin can remove / restore / switch BOM rows.';
}

export interface RowState {
  markNo: string | null;
  partNo?: string | null;
  section: string | null;
  totalWtKg: number | null;
  scopeRemoved: boolean;
  clientSupply: boolean;
  raw: unknown;
}

/** Bought-out today: the stored switch first, else the BOM's own wording / mark (same test as the drawing mapping). */
export const rowIsBoughtOut = (p: Pick<RowState, 'markNo' | 'section' | 'totalWtKg' | 'raw'>) =>
  isBoughtOutPiece({ markNo: p.markNo, section: p.section, totalWtKg: p.totalWtKg, raw: p.raw });

/** Where a row is in use (the refusal names them). */
export interface ScopeBlocker {
  kind: 'INDENT' | 'CARD' | 'JOB';
  ref: string;
  detail: string;
}
export const blockerText = (b: ScopeBlocker) =>
  b.kind === 'INDENT' ? `issued indent ${b.ref}${b.detail ? ` (${b.detail})` : ''}` : b.kind === 'CARD' ? `production card ${b.ref}${b.detail ? ` (${b.detail})` : ''}` : `cutting job ${b.ref}${b.detail ? ` (${b.detail})` : ''}`;

export interface ScopePlan {
  ok: boolean;
  error: string | null;
  /** New stored state (columns + raw). */
  after: { scopeRemoved: boolean; clientSupply: boolean; raw: Record<string, unknown> };
  /** One line for the history / edit_logs: "JB-1: Removed – not in PO scope". */
  text: string;
  /** FAB_SWITCH: the new kind. */
  fab: FabOverride | null;
}

const rawObj = (raw: unknown): Record<string, unknown> => (raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {});
const label = (p: { markNo: string | null; partNo?: string | null }) => [p.partNo, p.markNo].filter((x, i, a) => x && a.indexOf(x) === i).join(' / ') || 'row';

/**
 * What an action does to one row, or why it is refused. Reason required (Restore / Client supply off too – the history
 * says why). Remove / Client supply / switch to Bought-out are refused while the row is on an issued indent or an open
 * card / cutting job (blockers). A row can't be removed and client supply at the same time.
 */
export function planScopeAction(p: RowState, action: ScopeAction, reason: string, blockers: ScopeBlocker[]): ScopePlan {
  const raw = rawObj(p.raw);
  const why = reason.trim();
  const fail = (error: string): ScopePlan => ({ ok: false, error, after: { scopeRemoved: p.scopeRemoved, clientSupply: p.clientSupply, raw }, text: '', fab: null });
  if (!why) return fail('Write the reason (e.g. "LCC PO 42008150 scope correction: not in LCC PO scope").');
  const name = label(p);
  const stop = (what: string) => fail(`${name} can't be ${what}: it is on ${blockers.map(blockerText).join(', ')}. Cancel / close that first (or raise a change on the issued indent).`);
  switch (action) {
    case 'SCOPE_REMOVE':
      if (p.scopeRemoved) return fail(`${name} is already removed.`);
      if (blockers.length) return stop('removed');
      return { ok: true, error: null, after: { scopeRemoved: true, clientSupply: false, raw }, text: `${name}: ${REMOVED_TEXT} – ${why}`, fab: null };
    case 'SCOPE_RESTORE':
      if (!p.scopeRemoved) return fail(`${name} is not removed.`);
      return { ok: true, error: null, after: { scopeRemoved: false, clientSupply: false, raw }, text: `${name}: restored to the BOM – ${why}`, fab: null };
    case 'CLIENT_SUPPLY':
      if (p.scopeRemoved) return fail(`${name} is removed – restore it first.`);
      if (p.clientSupply) return fail(`${name} is already client supply.`);
      if (blockers.length) return stop('flagged client supply');
      return { ok: true, error: null, after: { scopeRemoved: false, clientSupply: true, raw }, text: `${name}: ${CLIENT_SUPPLY_TEXT} (client / other party) – ${why}`, fab: null };
    case 'CLIENT_SUPPLY_OFF':
      if (!p.clientSupply) return fail(`${name} is not client supply.`);
      return { ok: true, error: null, after: { scopeRemoved: false, clientSupply: false, raw }, text: `${name}: client supply taken off (we supply) – ${why}`, fab: null };
    case 'FAB_SWITCH': {
      if (p.scopeRemoved) return fail(`${name} is removed – restore it first.`);
      const nowBo = rowIsBoughtOut(p);
      const fab: FabOverride = nowBo ? 'FABRICATED' : 'BOUGHT_OUT';
      if (fab === 'BOUGHT_OUT' && blockers.length) return stop('switched to bought-out');
      return {
        ok: true,
        error: null,
        after: { scopeRemoved: false, clientSupply: p.clientSupply, raw: { ...raw, [FAB_OVERRIDE_KEY]: fab } },
        text: `${name}: ${nowBo ? 'bought-out → fabricated' : 'fabricated → bought-out'} – ${why}`,
        fab,
      };
    }
    default:
      return fail('Unknown action.');
  }
}

/** Actions offered on a row (the row menu): Remove / Restore, the switch, Client supply on / off. */
export function rowMenu(p: Pick<RowState, 'scopeRemoved' | 'clientSupply' | 'markNo' | 'section' | 'totalWtKg' | 'raw'>): { action: ScopeAction; label: string }[] {
  if (p.scopeRemoved) return [{ action: 'SCOPE_RESTORE', label: 'Restore to the BOM' }];
  return [
    { action: 'SCOPE_REMOVE', label: 'Remove – not in PO scope' },
    { action: 'FAB_SWITCH', label: rowIsBoughtOut(p) ? 'Bought-out → Fabricated' : 'Fabricated → Bought-out' },
    p.clientSupply ? { action: 'CLIENT_SUPPLY_OFF', label: 'Client supply – take off (we supply)' } : { action: 'CLIENT_SUPPLY', label: 'Client / other party supply' },
  ];
}

// ------------------------------------------------------------------ blockers

export interface BlockerFacts {
  /** ISSUED indents of the order: CUSTOM lines name the mark (forMark); nested lines carry the marks in the bar plan cuts. */
  issuedIndents: { indentNo: string; lineMarks: (string | null)[]; cutMarks: string[] }[];
  /** Open daily-plan card lines of the order (card or line not CLOSED). */
  cardLines: { cardNo: string; markNo: string; bomLineId: number | null; pcs: number }[];
  /** Cutting job lines of the order with pieces still to cut. */
  jobLines: { jobNo: string; markNo: string; open: number }[];
}

/** Where a row's mark is still in use: issued indent lines / bar plan, open card lines (by BOM line id or mark), open job lines. */
export function scopeBlockers(p: { id: number; markNo: string | null }, f: BlockerFacts): ScopeBlocker[] {
  const k = norm(p.markNo);
  const same = (m: string | null | undefined) => !!k && (norm(m) === k || (markKey(m) !== '' && markKey(m) === markKey(k)));
  const out: ScopeBlocker[] = [];
  for (const ind of f.issuedIndents) {
    const lines = ind.lineMarks.filter(same).length;
    const cuts = ind.cutMarks.filter(same).length;
    if (lines || cuts) out.push({ kind: 'INDENT', ref: ind.indentNo, detail: lines ? `${lines} line(s) for ${p.markNo}` : `${p.markNo} on the bar plan` });
  }
  const cards = new Map<string, number>();
  for (const c of f.cardLines) if (c.bomLineId === p.id || same(c.markNo)) cards.set(c.cardNo, (cards.get(c.cardNo) ?? 0) + c.pcs);
  for (const [cardNo, pcs] of cards) out.push({ kind: 'CARD', ref: cardNo, detail: `${pcs} pcs planned` });
  const jobs = new Map<string, number>();
  for (const j of f.jobLines) if (j.open > 0 && same(j.markNo)) jobs.set(j.jobNo, (jobs.get(j.jobNo) ?? 0) + j.open);
  for (const [jobNo, open] of jobs) out.push({ kind: 'JOB', ref: jobNo, detail: `${open} pcs to cut` });
  return out;
}

// ------------------------------------------------------------------ scope check vs the PO's bill of quantities

/** One line of the PO's BOQ: its text (description / item name) and the quoted items it maps to. */
export interface BoqLine {
  text: string;
  itemIds: number[];
}
export interface BoqRow {
  id: number;
  markNo: string | null;
  partNo?: string | null;
  description: string | null;
  section: string | null;
  totalWtKg: number | null;
  raw: unknown;
  /** Quoted item the row was copied from (raw.itemBomId -> item_boms.item_id), if any. */
  itemId?: number | null;
  /** Name of that item / structure (report text). */
  itemText?: string | null;
}

const GENERIC = new Set(
  'SUPPLY SUPPLYING OF AND WITH FOR THE TO IN ON AT BY AS PER COMPLETE COMPLETELY SET SETS NOS NO NUMBER NUMBERS PCS PC PIECE PIECES EACH TYPE ITEM ITEMS MS GI HDG BLACK PAINTED GALVANISED GALVANIZED HOT DIP DIPPED STEEL IS MM KG MT MTR METER METRE LOT LS LUMPSUM SIZE MAKE APPROVED DRAWING DRG AS REQUIRED ALL INCLUDING INCL ETC OTHER AND OR FABRICATED FABRICATION BOUGHT OUT BO STRUCTURE STRUCTURES MATERIAL MATERIALS ACCESSORIES ASSEMBLY KV LT HT'.split(
    ' ',
  ),
);
const singular = (w: string) => (/(XES|SES|CHES|SHES)$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('S') && !w.endsWith('SS') ? w.slice(0, -1) : w);
/** Significant words of a text: letters only (sizes, numbers and M8 / 16MM dropped), generic supply words out, singular. */
export function boqWords(s: string | null | undefined): string[] {
  return [
    ...new Set(
      String(s ?? '')
        .toUpperCase()
        .split(/[^A-Z0-9]+/)
        .filter((w) => w.length >= 2 && !/\d/.test(w))
        .map(singular)
        .filter((w) => !GENERIC.has(w)),
    ),
  ];
}

export interface ScopeCheckResult {
  /** False = no PO lines on file: nothing checked, nothing flagged. */
  checked: boolean;
  note: string;
  /** row id -> flag text (only rows not found). */
  flags: Map<number, string>;
}

/**
 * Rows not found in the PO's bill of quantities (Puja 11-12-2026). Rules only, never an AI call:
 *  - a row copied from a quoted item (itemId) is in the BOQ when a PO line maps to that item; when PO lines map items
 *    and none maps this one = flagged ("item … not on the PO");
 *  - a fabricated structure member without an item link is part of the PO's structure lines (not judged here – the AD
 *    weight check covers it);
 *  - a bought-out / sale item / junction box (BO-n, JB-n, Category bought-out) is in the BOQ only when a PO line names
 *    it (one of its significant words, e.g. BOLT, JUNCTION, BOX, WASHER) – else flagged.
 * Flags are amber, listed for Admin / the BOM owner with the Remove action; never removed by themselves; not a block.
 */
export function boqScopeCheck(rows: BoqRow[], boq: BoqLine[]): ScopeCheckResult {
  const flags = new Map<number, string>();
  const lines = boq.filter((l) => l.text.trim() || l.itemIds.length);
  if (!lines.length) return { checked: false, note: 'PO bill of quantities not on file – scope check skipped', flags };
  const words = new Set(lines.flatMap((l) => boqWords(l.text)));
  const items = new Set(lines.flatMap((l) => l.itemIds));
  for (const r of rows) {
    if (r.itemId) {
      if (items.has(r.itemId)) continue;
      if (items.size) {
        flags.set(r.id, `${SCOPE_CHECK_TEXT}: item ${r.itemText ? `"${r.itemText}" ` : ''}is not on any PO line`);
        continue;
      }
    }
    const bo = rowIsBoughtOut({ markNo: r.markNo, section: r.section, totalWtKg: r.totalWtKg, raw: r.raw });
    const sale = !!(r.raw && typeof r.raw === 'object' && (r.raw as Record<string, unknown>)['Sale item']);
    if (!bo && !sale) continue;
    const own = boqWords([r.description, fabOverrideOf(r.raw) ? null : (r.raw as Record<string, unknown> | null)?.Category, r.itemText].filter(Boolean).join(' '));
    if (own.some((w) => words.has(w))) continue;
    flags.set(r.id, `${SCOPE_CHECK_TEXT}: ${label(r)} "${String(r.description ?? r.section ?? '').trim() || '–'}" is not named on any PO line`);
  }
  return { checked: true, note: `${rows.length} row(s) checked against ${lines.length} PO line(s): ${flags.size} not found`, flags };
}

// ------------------------------------------------------------------ carry over to a new BOM version

export interface CarryRow {
  id: number;
  markNo: string | null;
  partNo?: string | null;
  scopeRemoved: boolean;
  clientSupply: boolean;
  scopeNote?: string | null;
  raw: unknown;
}
/** Decision key of a row: Part No. (JB-1) when set, else the mark. */
export const scopeKey = (p: { markNo: string | null; partNo?: string | null }) => norm(p.partNo) || norm(p.markNo);

/**
 * Decisions taken on the previous BOM of the order follow its new version (a re-upload never brings JB-1 back into the
 * supply): same Part No. / mark, exactly one row each side; the switch only when the new row has none of its own.
 */
export function carryOverPlan(prev: CarryRow[], next: CarryRow[]): { id: number; fromId: number; scopeRemoved: boolean; clientSupply: boolean; fab: FabOverride | null; note: string | null }[] {
  const decided = prev.filter((p) => p.scopeRemoved || p.clientSupply || fabOverrideOf(p.raw));
  if (!decided.length) return [];
  const count = (xs: CarryRow[]) => {
    const m = new Map<string, CarryRow[]>();
    for (const x of xs) {
      const k = scopeKey(x);
      if (k) m.set(k, [...(m.get(k) ?? []), x]);
    }
    return m;
  };
  const before = count(prev);
  const after = count(next);
  const out: ReturnType<typeof carryOverPlan> = [];
  for (const p of decided) {
    const k = scopeKey(p);
    const a = after.get(k);
    if (!k || before.get(k)?.length !== 1 || a?.length !== 1) continue;
    const n = a[0];
    const fab = fabOverrideOf(p.raw) && !fabOverrideOf(n.raw) ? fabOverrideOf(p.raw) : null;
    if (!p.scopeRemoved && !p.clientSupply && !fab) continue;
    out.push({ id: n.id, fromId: p.id, scopeRemoved: p.scopeRemoved, clientSupply: !p.scopeRemoved && p.clientSupply, fab, note: p.scopeNote ?? null });
  }
  return out;
}

// ------------------------------------------------------------------ Maintenance job input (BOM_SCOPE_1112)

export interface ScopeJobInput {
  po: string;
  remove: string[];
  fabricate: string[];
  boughtOut: string[];
  clientSupply: string[];
  restore: string[];
  reason: string;
  /** Text for the switch rows (defaults to the reason). */
  fabReason: string;
  /** Scope check of BOMs already read in: ['ALL'] = every live order, else PO nos. (empty = none). */
  check: string[];
}
const list = (v: unknown) =>
  (Array.isArray(v) ? v.map(String) : String(v ?? '').split(/[,|]/))
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * `po=42008150; remove=JB-1|JB-2|BO-17; fabricate=JB-3; reason=…; fabReason=…` (JSON with the same keys works too; in the
 * key=value box `,` separates keys, so lists use `|`). `check=all` (or `check=<PO>|<PO>`) = the scope check over BOMs
 * already read in, alone or with the row changes.
 */
export function parseScopeJobInput(input: Record<string, unknown> | null | undefined): { value: ScopeJobInput | null; error: string | null } {
  const g = (k: string) => {
    if (!input) return undefined;
    const hit = Object.keys(input).find((x) => x.toLowerCase().replace(/[^a-z]/g, '') === k.toLowerCase());
    return hit ? input[hit] : undefined;
  };
  const po = String(g('po') ?? '').trim();
  const check = list(g('check')).map((c) => (/^all$/i.test(c) ? 'ALL' : c));
  const v: ScopeJobInput = {
    po,
    remove: list(g('remove')),
    fabricate: list(g('fabricate')),
    boughtOut: list(g('boughtout')),
    clientSupply: list(g('clientsupply')),
    restore: list(g('restore')),
    reason: String(g('reason') ?? '').trim(),
    fabReason: String(g('fabreason') ?? '').trim(),
    check: check.includes('ALL') ? ['ALL'] : check,
  };
  const acts = v.remove.length + v.fabricate.length + v.boughtOut.length + v.clientSupply.length + v.restore.length;
  if (!acts && v.check.length) return { value: v, error: null };
  if (!po) return { value: null, error: 'Give the PO: po=42008150 (or check=all for the scope check only)' };
  if (!acts) return { value: null, error: 'Nothing to do: give remove= / fabricate= / boughtOut= / clientSupply= / restore= (marks or Part Nos. separated by |), or check=all.' };
  if (!v.reason) return { value: null, error: 'Give the reason: reason=…' };
  const all = [...v.remove, ...v.fabricate, ...v.boughtOut, ...v.clientSupply, ...v.restore].map(norm);
  const dup = all.find((x, i) => all.indexOf(x) !== i);
  if (dup) return { value: null, error: `${dup} is given twice.` };
  if (!v.fabReason) v.fabReason = v.reason;
  return { value: v, error: null };
}

/** Rows of a BOM a reference names: Part No. first (JB-1 / BO-17), else the mark (R01 = R1 when only one matches). */
export function rowsForRef<T extends { markNo: string | null; partNo?: string | null }>(rows: T[], ref: string): T[] {
  const k = norm(ref);
  const byPart = rows.filter((r) => norm(r.partNo) === k);
  if (byPart.length) return byPart;
  const byMark = rows.filter((r) => norm(r.markNo) === k);
  if (byMark.length) return byMark;
  const mk = markKey(ref);
  const loose = rows.filter((r) => (r.partNo && markKey(r.partNo) === mk) || markKey(r.markNo) === mk);
  return loose;
}
