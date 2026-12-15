// Welded marks by rules only (rule 221, Puja 10-12-2026: "Welding stage data – why not showing?"). Factory › Stage
// entry › Welding / assembly listed nothing because no released card line had WELDING in its route: the drawing steps
// had no WELD feature, the register route did not say it (or lost to the drawing route) and no route was edited.
// These pure functions say, per BOM mark, whether welding is known from a record (applied by the Maintenance job
// WELD_ROUTE_1012 through mark_route_override, the route editor's storage) or only suggested by wording ("to confirm",
// listed, never applied). Nothing is guessed. Tests: tests/weldRoute.test.ts.
//
// Firm sources (welding applied to the route):
//   DRAWING_FEATURE – a WELD feature on the mark's approved drawing / its quotation (item) BOM (drawing_features)
//   REGISTER_ROUTE  – planning register PROCESS ROUTE (INVOLVE PROCESS) has WELDING
//   REGISTER_DONE   – planning register shows welding done (process done WELDING nos > 0)
//   REGISTER_STAGE  – planning register final SFG / FG stage says welding
//   BOM_COLUMN      – a BOM column for weld / process / route / remarks says weld (never the description column)
//   BOM_FAB_CAT     – quotation BOM line fabrication category WELDED set by hand (item_bom_lines.fab_cat)
//   PIECE_ROUTING   – order › Production › Routing: weld joints per piece > 0 (piece_routings.welds)
// To confirm (listed only):
//   DESCRIPTION     – "weld / welded / fabricated assembly / frame" in a description (BOM or register)
//   ITEM_FAB_TYPE   – item BOM fabrication type WELDED (whole item, not this mark) with no own line category
//   FAB_CAT_AUTO    – costing category WELDED picked from wording / item type (tower, fencing) with no own category

import { CUT_STAGES, orderRoute, stageLabel, STAGE_ORDER } from './prodStages';
import { isOperation, type Operation } from './machines';
import { poNoKey } from '../orders/poNumber';

export type WeldSource = 'NAMED_BY_PUJA' | 'DRAWING_FEATURE' | 'REGISTER_ROUTE' | 'REGISTER_DONE' | 'REGISTER_STAGE' | 'BOM_COLUMN' | 'BOM_FAB_CAT' | 'PIECE_ROUTING' | 'DESCRIPTION' | 'ITEM_FAB_TYPE' | 'FAB_CAT_AUTO';

/** Sources that put welding on the route (the rest are "to confirm"). */
export const FIRM_WELD_SOURCES: readonly WeldSource[] = ['NAMED_BY_PUJA', 'DRAWING_FEATURE', 'REGISTER_ROUTE', 'REGISTER_DONE', 'REGISTER_STAGE', 'BOM_COLUMN', 'BOM_FAB_CAT', 'PIECE_ROUTING'];

export const WELD_SOURCE_LABEL: Record<WeldSource, string> = {
  NAMED_BY_PUJA: 'Named by Puja (job box)',
  DRAWING_FEATURE: 'Drawing feature WELD',
  REGISTER_ROUTE: 'Planning register PROCESS ROUTE',
  REGISTER_DONE: 'Planning register – welding done',
  REGISTER_STAGE: 'Planning register final stage',
  BOM_COLUMN: 'BOM column',
  BOM_FAB_CAT: 'Quotation BOM line category WELDED (set by hand)',
  PIECE_ROUTING: 'Order routing – weld joints',
  DESCRIPTION: 'Description wording – to confirm',
  ITEM_FAB_TYPE: 'Item BOM type WELDED (whole item) – to confirm',
  FAB_CAT_AUTO: 'Costing category WELDED from wording / item type – to confirm',
};

export interface WeldEvidence {
  source: WeldSource;
  /** Business reference: column + value, drawing no., register route text … */
  detail: string;
}

export const isFirm = (e: WeldEvidence) => FIRM_WELD_SOURCES.includes(e.source);
export const evidenceText = (es: WeldEvidence[]) => es.map((e) => `${WELD_SOURCE_LABEL[e.source]}: ${e.detail}`).join(' | ');

// ------------------------------------------------------------------ wording

const WELD_WORD = /\bweld(?:ed|ing|ment|ments|s)?\b/i;
const WELD_NEG = /\b(?:no|not|non|without|nil|w\/o)\b[\s-]*(?:to\s+be\s+|be\s+|any\s+|required\s+)?weld|\bweld(?:ed|ing)?\s*[:=-]?\s*(?:no|nil|not\s+(?:required|reqd|req)|n\/a|na)\b/i;

/** Weld wording in a text: YES (says weld), NO (says no / not / non-welded), null (no weld word). */
export function weldWording(text: unknown): 'YES' | 'NO' | null {
  if (typeof text !== 'string' && typeof text !== 'number') return null;
  const s = String(text);
  if (!WELD_WORD.test(s)) return null;
  return WELD_NEG.test(s) ? 'NO' : 'YES';
}

/** Words of a description that suggest welding ("to confirm" only): weld wording, fabricated assembly, frame. */
export function descriptionWeldWords(text: string | null | undefined): string[] {
  const s = String(text ?? '');
  const out: string[] = [];
  if (weldWording(s) === 'YES') out.push(s.match(WELD_WORD)![0].toLowerCase());
  if (/\bfabricated\s+assembl/i.test(s)) out.push('fabricated assembly');
  if (/\bframes?\b/i.test(s)) out.push('frame');
  return out;
}

// ------------------------------------------------------------------ BOM line (bom_pieces)

/** Keys the app writes into bom_pieces.raw (never a column of the client's BOM). */
const APP_KEY = /^(source|toConfirm|weightFlag|kg basis|fixDrawingNo|fixReason|fixRef|itemBomId|itemBomLineId|structure|approvedDrawingNo|drawingNo|Drawing|Typed kg\/pc \(not used\)|Standard kg\/pc)$/i;
/** Description / identity columns: their wording is "to confirm" like the description. */
const DESC_KEY = /desc|member|particular|^item$|item\s*name|^name$|^part\s*name$|material/i;
/** Columns that name a process, route, operation, type or remark: weld wording there is a record. */
const PROCESS_KEY = /process|route|operation|fabricat|activity|stage|remark|note|^type$|item\s*type|category|work/i;
const YES_VALUE = /^(y|yes|ok|req|reqd|required|true|✓|✔)$/i;
const NO_VALUE = /^(n|no|nil|na|n\/a|-|–|0|false|not\s+required|not\s+reqd)$/i;

/** Value of a weld column (header says weld): a mark is welded when the cell says yes / a number > 0 / weld text. */
function weldColumnSaysYes(v: unknown): boolean {
  if (typeof v === 'number') return v > 0;
  if (typeof v === 'boolean') return v;
  if (typeof v !== 'string') return false;
  const s = v.trim();
  if (!s || NO_VALUE.test(s)) return false;
  if (YES_VALUE.test(s)) return true;
  const n = Number(s.replace(/,/g, ''));
  if (s && Number.isFinite(n)) return n > 0;
  return weldWording(s) !== 'NO';
}

/**
 * Evidence from one BOM line: its raw spreadsheet columns (a weld column with a yes / value, or a process / route /
 * remarks / type column saying weld = firm) and its description (+ description-like columns: to confirm).
 */
export function bomLineEvidence(p: { description: string | null; raw: unknown }): WeldEvidence[] {
  const out: WeldEvidence[] = [];
  const raw = p.raw && typeof p.raw === 'object' && !Array.isArray(p.raw) ? (p.raw as Record<string, unknown>) : {};
  const desc = String(p.description ?? '').trim();
  for (const [k0, v] of Object.entries(raw)) {
    const k = k0.trim();
    if (!k || APP_KEY.test(k) || v === null || v === undefined || typeof v === 'object') continue;
    const val = String(v).trim();
    if (!val) continue;
    if (/weld/i.test(k)) {
      if (weldColumnSaysYes(v)) out.push({ source: 'BOM_COLUMN', detail: `"${k}" = ${val}` });
      continue;
    }
    if (val === desc) continue;
    if (!DESC_KEY.test(k) && PROCESS_KEY.test(k)) {
      if (weldWording(val) === 'YES') out.push({ source: 'BOM_COLUMN', detail: `"${k}" = ${val}` });
      continue;
    }
    const words = descriptionWeldWords(val);
    if (words.length) out.push({ source: 'DESCRIPTION', detail: `BOM column "${k}": ${words.join(', ')} (${val})` });
  }
  const words = descriptionWeldWords(desc);
  if (words.length) out.push({ source: 'DESCRIPTION', detail: `BOM description: ${words.join(', ')} (${desc})` });
  return out;
}

// ------------------------------------------------------------------ other records

/** Planning register line of the mark: PROCESS ROUTE, welding done, final stage (firm); descriptions (to confirm). */
export function registerEvidence(r: { route: readonly string[]; routeRaw?: string | null; processDone?: unknown; finalSfgStage?: string | null; finalFgStage?: string | null; memberDescription?: string | null; itemDescription?: string | null }): WeldEvidence[] {
  const out: WeldEvidence[] = [];
  if (r.route.some((x) => String(x).toUpperCase() === 'WELDING') || weldWording(r.routeRaw) === 'YES') out.push({ source: 'REGISTER_ROUTE', detail: `"${r.routeRaw ?? r.route.join(', ')}"` });
  const done = r.processDone && typeof r.processDone === 'object' ? (r.processDone as Record<string, { nos?: unknown } | undefined>).WELDING : undefined;
  const nos = done && typeof done === 'object' ? Number(done.nos) : NaN;
  if (Number.isFinite(nos) && nos > 0) out.push({ source: 'REGISTER_DONE', detail: `welding done ${nos} nos` });
  for (const [name, v] of [['final SFG stage', r.finalSfgStage], ['final FG stage', r.finalFgStage]] as const) if (weldWording(v) === 'YES') out.push({ source: 'REGISTER_STAGE', detail: `${name} "${v}"` });
  for (const [name, v] of [['member', r.memberDescription], ['item', r.itemDescription]] as const) {
    const words = descriptionWeldWords(v);
    if (words.length) out.push({ source: 'DESCRIPTION', detail: `register ${name} description: ${words.join(', ')} (${v})` });
  }
  return out;
}

/** Quotation (item) BOM line the piece was copied from: own category WELDED (firm); item type / auto category (to confirm). */
export function itemBomEvidence(x: { lineFabCat: string | null; bomFabType: string | null; autoFabCat: string | null; ref: string }): WeldEvidence[] {
  if (x.lineFabCat) return x.lineFabCat.toUpperCase() === 'WELDED' ? [{ source: 'BOM_FAB_CAT', detail: x.ref }] : [];
  const out: WeldEvidence[] = [];
  if (String(x.bomFabType ?? '').toUpperCase() === 'WELDED') out.push({ source: 'ITEM_FAB_TYPE', detail: x.ref });
  if (String(x.autoFabCat ?? '').toUpperCase() === 'WELDED') out.push({ source: 'FAB_CAT_AUTO', detail: x.ref });
  return out;
}

/** WELD features of the mark (approved drawing or item BOM). */
export function featureEvidence(features: readonly { kind: string }[], ref: string): WeldEvidence[] {
  const n = features.filter((f) => String(f.kind).toUpperCase() === 'WELD').length;
  return n ? [{ source: 'DRAWING_FEATURE', detail: `${n} WELD feature(s) – ${ref}` }] : [];
}

/** Order › Production › Routing of the mark: weld joints per piece. */
export const pieceRoutingEvidence = (welds: number | null | undefined): WeldEvidence[] => (welds && welds > 0 ? [{ source: 'PIECE_ROUTING', detail: `${welds} weld joint(s) per piece` }] : []);

export type WeldState = 'WELD' | 'TO_CONFIRM' | 'NONE';

/** Decision for a mark: any firm source = WELD; only wording = TO_CONFIRM; nothing = NONE. Duplicates dropped. */
export function weldDecision(evidence: WeldEvidence[]): { state: WeldState; firm: WeldEvidence[]; toConfirm: WeldEvidence[] } {
  const seen = new Set<string>();
  const uniq = evidence.filter((e) => {
    const k = `${e.source}|${e.detail}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const firm = uniq.filter(isFirm);
  const toConfirm = uniq.filter((e) => !isFirm(e));
  return { state: firm.length ? 'WELD' : toConfirm.length ? 'TO_CONFIRM' : 'NONE', firm, toConfirm };
}

// ------------------------------------------------------------------ route / card lines

/** Route with WELDING added in stage order (cutting -> punching / drilling -> notching -> bending -> welding -> …). */
export function withWelding(route: readonly string[], cutOp: Operation): Operation[] {
  const cut = (route.find((o) => CUT_STAGES.includes(o)) as Operation | undefined) ?? cutOp;
  return orderRoute([...route, 'WELDING'], cut);
}

export const routeText = (ops: readonly string[]) => ops.map(stageLabel).join(' → ');

export type CardLineWeldAction = 'ADD' | 'HAS' | 'CLOSED' | 'LATER_DONE';

/**
 * A released / draft card line of a welded mark: ADD = WELDING goes into its route (labels kept); HAS = already there;
 * CLOSED = line / card finished (left as it is); LATER_DONE = a stage after welding already has pieces entered (the
 * order of work on the shop floor is not rewritten – edit by hand).
 */
export function cardLineWeld(l: { route: readonly { op: string; label?: string | null }[]; made: Record<string, number>; closed: boolean }): { action: CardLineWeldAction; route: { op: string; label: string }[]; note: string } {
  const cur = l.route.map((r) => ({ op: r.op, label: r.label ?? stageLabel(r.op) }));
  if (cur.some((r) => r.op === 'WELDING')) return { action: 'HAS', route: cur, note: 'welding already on the card line' };
  if (l.closed) return { action: 'CLOSED', route: cur, note: 'line / card closed – not changed' };
  const cutOp = (cur.find((r) => CUT_STAGES.includes(r.op))?.op ?? 'CROPPING') as Operation;
  const labels = new Map(cur.map((r) => [r.op, r.label]));
  // This job adds only the WELDING card operation: marking (always on a planned route since 15-12-2026) stays as the line
  // has it – an old line gets marking with its card operation from MARKING_ROUTE_1512.
  const hadMark = cur.some((r) => r.op === 'NUMBERING');
  const ops = withWelding(cur.map((r) => r.op).filter(isOperation), cutOp).filter((op) => hadMark || op !== 'NUMBERING');
  const next = ops.map((op) => ({ op, label: labels.get(op) ?? stageLabel(op) }));
  const after = next.slice(next.findIndex((r) => r.op === 'WELDING') + 1).find((r) => (l.made[r.op] ?? 0) > 0);
  if (after) return { action: 'LATER_DONE', route: cur, note: `${after.label} already entered (${l.made[after.op]} pcs) – add welding by hand if it is still to be done` };
  return { action: 'ADD', route: next, note: 'welding added' };
}

/** Card operations in shop order (cutting first, then stage order) – sequence 1..n as card generation numbers them. */
export function opSequence(ops: readonly string[]): string[] {
  const rank = (o: string) => (CUT_STAGES.includes(o) ? -1 : STAGE_ORDER.indexOf(o as Operation) < 0 ? STAGE_ORDER.length : STAGE_ORDER.indexOf(o as Operation));
  return [...ops].sort((a, b) => rank(a) - rank(b));
}

// ------------------------------------------------------------------ job input

/**
 * Marks Puja confirmed from the "To confirm" list, typed in the job box: confirm=<PO>#<mark>|<PO>#<mark> (<PO>#* = every
 * to-confirm mark of that order). PO compared by its key (any spelling), mark upper case.
 */
export function parseWeldConfirm(v: unknown): { poKey: string; mark: string }[] {
  if (v === null || v === undefined || v === '' || v === true || v === false) return [];
  return String(v)
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const i = x.lastIndexOf('#');
      return i > 0 ? { poKey: poNoKey(x.slice(0, i)), mark: x.slice(i + 1).trim().toUpperCase() } : null;
    })
    .filter((x): x is { poKey: string; mark: string } => !!x && !!x.poKey && !!x.mark);
}

export const isConfirmed = (list: readonly { poKey: string; mark: string }[], po: string, mark: string) => {
  const k = poNoKey(po);
  const m = mark.trim().toUpperCase();
  return list.some((c) => c.poKey === k && (c.mark === '*' || c.mark === m));
};

/**
 * Marks Puja names for welding in the job box although no record says weld (Puja 10-12-2026 "V cross arms in order"):
 * name=<PO>#<mark>|<PO>#desc:<words> – <PO> may be * (every live order); desc = the BOM description STARTS with the words
 * (case, spaces, "-" ignored), so "desc:V CROSS ARM" takes "V-CROSS ARM" but never "BACK CLAMP FOR V CROSS ARM".
 */
export interface WeldName {
  poKey: string;
  mark: string | null;
  desc: string | null;
  text: string;
}
const normWords = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
export function parseWeldNames(v: unknown): WeldName[] {
  if (v === null || v === undefined || v === '' || v === true || v === false) return [];
  return String(v)
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x): WeldName | null => {
      const i = /#desc:/i.test(x) ? x.search(/#desc:/i) : x.lastIndexOf('#');
      if (i <= 0) return null;
      const po = x.slice(0, i).trim();
      const rest = x.slice(i + 1).trim();
      const poKey = po === '*' ? '*' : poNoKey(po);
      if (!poKey) return null;
      if (/^desc:/i.test(rest)) {
        const desc = normWords(rest.slice(5));
        return desc ? { poKey, mark: null, desc, text: x } : null;
      }
      return rest ? { poKey, mark: rest.toUpperCase(), desc: null, text: x } : null;
    })
    .filter((x): x is WeldName => !!x);
}
/** The job-box entry that names this mark (order + mark, or a description the mark's BOM line starts with), else null. */
export function weldNameMatch(list: readonly WeldName[], po: string, mark: string, descriptions: (string | null | undefined)[]): string | null {
  const k = poNoKey(po);
  const m = mark.trim().toUpperCase();
  const ds = descriptions.map(normWords).filter(Boolean);
  const hit = list.find((n) => (n.poKey === '*' || n.poKey === k) && (n.mark ? n.mark === m : !!n.desc && ds.some((d) => d === n.desc || d.startsWith(`${n.desc} `))));
  return hit ? hit.text : null;
}
