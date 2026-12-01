// Item-wise assembly drawings (AD) – pure rules (Puja Agarwal, mail 01-12-2026, message 8).
//
// The client's approved drawing shows all structures mixed on a few sheets. Once per approved sheet the
// user drags boxes and tags each with an assembly prefix (4P, 8P, LA, LS, FB … free text) or EXCLUDE
// (civil). One AD per prefix (CB/<docket>/AD-<prefix>) is generated from the tagged views + the BOM
// lines of that prefix; AD-00 is the index whose total must equal the BOM weight.
// Part no. = prefix + approved item no. (4P-5); bought-out BO-n, junction boxes JB-n.

export const EXCLUDE = 'EXCLUDE';
/** Prefixes that are not assemblies of their own: bought-out items and junction boxes. */
export const BOUGHT_OUT_PREFIXES = ['BO', 'JB'] as const;

const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();

/** Clean a user-typed prefix: upper case, letters / digits only ("4p" -> "4P"); EXCLUDE kept. */
export function cleanPrefix(s: string | null | undefined): string {
  const t = up(s).replace(/[^A-Z0-9]/g, '');
  return t.slice(0, 12);
}

export const adDrawingNo = (docketNo: string | null | undefined, prefix: string) => `CB/${(docketNo ?? 'NO-DOCKET').trim()}/AD-${prefix}`;
export const AD_INDEX = '00';

/** "4P-5" -> "4P"; "BO-12" -> "BO"; "17" -> null. */
export function prefixOfMark(mark: string | null | undefined): string | null {
  const m = up(mark).match(/^([A-Z0-9]{1,6})-[A-Z0-9]/);
  if (!m) return null;
  // A plain number before the dash ("12-3") is not a prefix.
  return /[A-Z]/.test(m[1]) ? m[1] : null;
}

/**
 * Part no. of a BOM line: the mark when it already carries a prefix (4P-5, BO-3), else prefix + mark
 * (prefix 4P, mark "5" -> "4P-5"). No prefix and no prefixed mark -> null.
 */
export function partNoOf(prefix: string | null | undefined, mark: string | null | undefined): string | null {
  const mk = up(mark).replace(/\s+/g, '');
  if (!mk) return null;
  if (prefixOfMark(mk)) return mk;
  const p = cleanPrefix(prefix);
  if (!p || p === EXCLUDE) return null;
  return `${p}-${mk}`;
}

/**
 * Assembly of a line when none is set: the mark's prefix for structural marks; bought-out lines from
 * their wording (foundation / anchor bolts -> FB), else null (the user picks it).
 */
export function suggestPrefix(mark: string | null | undefined, text: string | null | undefined): string | null {
  const p = prefixOfMark(mark);
  const t = String(text ?? '').toLowerCase();
  if (p && !(BOUGHT_OUT_PREFIXES as readonly string[]).includes(p)) return p;
  if (/foundation|anchor bolt/.test(t)) return 'FB';
  if (/four[- ]pole|4[- ]pole|iso box|isolator/.test(t)) return '4P';
  if (/eight[- ]pole|8[- ]pole|pt junction/.test(t)) return '8P';
  if (/lightning spike|\bspike\b/.test(t) && !/surge|\bla\b/.test(t)) return 'LS';
  if (/\bla\b|lightning arrester|surge/.test(t)) return 'LA';
  return null;
}

/**
 * Item list typed on a box: "1-5, 7, 9A, BO-3" -> ["4P-1" … "4P-5", "4P-7", "4P-9A", "BO-3"].
 * A bare number / number+letter takes the box's prefix; a token with its own prefix is kept.
 */
export function parseItemList(s: string | null | undefined, prefix: string): string[] {
  const p = cleanPrefix(prefix);
  const out: string[] = [];
  for (const raw of String(s ?? '').split(/[,;\s]+/)) {
    const tok = up(raw);
    if (!tok) continue;
    const range = tok.match(/^(\d+)\s*(?:-|TO|\.\.)\s*(\d+)$/);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      if (b >= a && b - a <= 200) for (let i = a; i <= b; i++) out.push(`${p}-${i}`);
      continue;
    }
    if (prefixOfMark(tok)) out.push(tok);
    else if (/^\d+[A-Z]?$/.test(tok) && p && p !== EXCLUDE) out.push(`${p}-${tok}`);
  }
  return [...new Set(out)];
}

export interface AdLine {
  pieceId: number;
  partNo: string;
  description: string | null;
  section: string | null;
  lengthMm: number | null;
  totalQty: number | null;
  unitWtKg: number | null;
  totalWtKg: number | null;
  /** Bought-out / junction box / fastener line. */
  boughtOut: boolean;
}

export interface Disclaimer {
  partNo: string;
  kind: 'VIEW_NOT_BOM' | 'BOM_NOT_VIEW';
  text: string;
  pieceId: number | null;
}

/**
 * Disclaimer engine: an item shown in the views but not in the BOM, or a structural BOM line of the
 * assembly not shown in any view, prints as a red DISCLAIMER and is excluded from supply until the
 * client confirms in writing. Bought-out lines are only checked when the views list bought-out items.
 * Views without an item list cannot be checked (returned in `unchecked`).
 */
export function disclaimersFor(
  prefix: string,
  views: { itemNos: string | null; title: string }[],
  lines: AdLine[],
): { disclaimers: Disclaimer[]; unchecked: string[]; viewItems: string[] } {
  const unchecked = views.filter((v) => !String(v.itemNos ?? '').trim()).map((v) => v.title);
  const viewItems = [...new Set(views.flatMap((v) => parseItemList(v.itemNos, prefix)))];
  if (!views.length || unchecked.length === views.length) return { disclaimers: [], unchecked, viewItems };
  const inView = new Set(viewItems);
  const listsBo = viewItems.some((x) => (BOUGHT_OUT_PREFIXES as readonly string[]).includes(prefixOfMark(x) ?? ''));
  const bom = new Map(lines.map((l) => [up(l.partNo), l]));
  const out: Disclaimer[] = [];
  for (const it of viewItems) {
    if (!bom.has(it)) out.push({ partNo: it, kind: 'VIEW_NOT_BOM', pieceId: null, text: `Item ${it} is shown in the view but is not in the BOM – not in our supply until the client confirms in writing.` });
  }
  // With some views unchecked a missing line may be in an unchecked view: only flag when all views are listed.
  if (!unchecked.length) {
    for (const l of lines) {
      if (l.boughtOut && !listsBo) continue;
      if (!inView.has(up(l.partNo))) out.push({ partNo: l.partNo, kind: 'BOM_NOT_VIEW', pieceId: l.pieceId, text: `Item ${l.partNo} is in the BOM but not shown in the views – excluded from supply until the client confirms in writing.` });
    }
  }
  return { disclaimers: out, unchecked, viewItems };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** AD-00 check: total of the ADs must equal the BOM weight (tolerance in kg, default 0.5 kg). */
export function weightCheck(adKg: number[], bomKg: number, tolKg = 0.5): { total: number; bomKg: number; diff: number; ok: boolean } {
  const total = r3(adKg.reduce((s, x) => s + x, 0));
  const diff = r3(total - bomKg);
  return { total, bomKg: r3(bomKg), diff, ok: Math.abs(diff) <= tolKg };
}

/** Next revision R0, R1 … from the existing ones. */
export function nextAdRevision(existing: (string | null | undefined)[]): string {
  const nums = existing.map((r) => Number(String(r ?? '').replace(/^R/i, ''))).filter((n) => Number.isFinite(n));
  return `R${nums.length ? Math.max(...nums) + 1 : 0}`;
}

/** Sort part nos naturally: 4P-2 < 4P-4A < 4P-10. */
export function comparePartNo(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}
