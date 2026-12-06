// PO lifecycle checks (Puja 06-12-2026, LCC 42008150 booked twice / Lanarsy PO rejected but left open).
// Pure rules: they only RAISE a check for Puja; the order is cancelled / superseded only when she confirms.
//  - a PO mail / thread that says the PO is rejected, cancelled or withdrawn  -> "cancel this order?"
//  - a PO read from a Draft copy (e.g. "PO Status: Draft")                   -> "wait for the approved copy"
//  - the same PO no. received again, or "revised / amended / corrected PO"   -> "book as revision R1, supersede"
//  - same party + same project / site, PO dates within N days (60)            -> "does the later PO replace it?"
// The later order supersedes the earlier one; both stay in the repository.

export type PoSignalKind = 'REJECTED' | 'CANCELLED' | 'DRAFT' | 'REVISION';

export const PO_SIGNAL_LABEL: Record<PoSignalKind, string> = {
  REJECTED: 'PO rejected / not accepted',
  CANCELLED: 'PO cancelled / withdrawn',
  DRAFT: 'PO is a draft copy',
  REVISION: 'Revised / amended PO',
};

const PO = String.raw`(?:p\.?\s?o\.?|purchase\s+order|work\s+order|order|w\.?\s?o\.?)`;
const NEG = /\b(?:not|never|no longer)\s+(?:be\s+)?$/i;

const RULES: [PoSignalKind, RegExp[]][] = [
  [
    'CANCELLED',
    [
      new RegExp(String.raw`\b${PO}\b[^\n]{0,40}?\b(?:stands?\s+|is\s+(?:hereby\s+)?|has\s+been\s+|being\s+)?(cancel+ed|cancel+ation|withdrawn|revoked|annul+ed|terminated)\b`, 'i'),
      new RegExp(String.raw`\b(cancel+ation|withdrawal|termination|cancel)\s+(?:of\s+)?(?:the\s+|our\s+|your\s+)?${PO}\b`, 'i'),
      /\bpo\s*status\s*[:\-]?\s*(cancel+ed|withdrawn)\b/i,
    ],
  ],
  [
    'REJECTED',
    [
      new RegExp(String.raw`\b${PO}\b[^\n]{0,40}?\b(?:is\s+|has\s+been\s+|stands?\s+)?(rejected|not\s+approved|not\s+accepted|disapproved|declined)\b`, 'i'),
      new RegExp(String.raw`\b(rejection)\s+of\s+(?:the\s+|our\s+|your\s+)?${PO}\b`, 'i'),
      /\bpo\s*status\s*[:\-]?\s*(rejected|declined)\b/i,
    ],
  ],
  ['DRAFT', [/\bpo\s*status\s*[:\-]?\s*(draft)\b/i, new RegExp(String.raw`\b(draft)\s+${PO}\b`, 'i')]],
  [
    'REVISION',
    [
      new RegExp(String.raw`\b(revised|amended|corrected|modified|rectified)\s+${PO}\b`, 'i'),
      new RegExp(String.raw`\b${PO}\b[^\n]{0,30}?\b(amendment|revision|rev\.?\s*[-:]?\s*[1-9]|revised|amended)\b`, 'i'),
      /\b(amendment|revision)\s+(?:no\.?\s*)?[1-9]\b/i,
    ],
  ],
];

/** First PO-lifecycle signal in a text (mail subject, AI document type / warnings / latest position). */
export function detectPoSignal(text: string | null | undefined): { kind: PoSignalKind; phrase: string } | null {
  const s = String(text ?? '').replace(/\s+/g, ' ');
  if (!s.trim()) return null;
  for (const [kind, res] of RULES)
    for (const re of res) {
      const m = re.exec(s);
      if (!m) continue;
      // "PO is not cancelled" / "will not be rejected" is not a cancellation.
      const before = s.slice(Math.max(0, m.index), m.index + m[0].length - (m[1]?.length ?? 0));
      if (kind !== 'REVISION' && kind !== 'DRAFT' && NEG.test(before)) continue;
      return { kind, phrase: m[0].trim().slice(0, 120) };
    }
  return null;
}

/** Every signal kind found in several texts, strongest first (cancel / reject before draft before revision). */
export function detectPoSignals(texts: (string | null | undefined)[]): { kind: PoSignalKind; phrase: string }[] {
  const out = new Map<PoSignalKind, string>();
  for (const t of texts) {
    const s = detectPoSignal(t);
    if (s && !out.has(s.kind)) out.set(s.kind, s.phrase);
  }
  return (['CANCELLED', 'REJECTED', 'DRAFT', 'REVISION'] as PoSignalKind[]).filter((k) => out.has(k)).map((k) => ({ kind: k, phrase: out.get(k)! }));
}

const digits = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, '');

/** PO no. for the later copy of an existing PO: "42008150 R1", then R2 … (orders.po_number is unique). */
export function revisionPoNumber(base: string, existing: string[]): string {
  const root = base.trim().replace(/\s*R\d+$/i, '');
  const taken = new Set(existing.map(digits));
  for (let n = 1; n < 100; n++) {
    const cand = `${root} R${n}`;
    if (!taken.has(digits(cand))) return cand;
  }
  return `${root} R${Date.now() % 1000}`;
}

const GENERIC = new Set(
  'THE AND FOR OF TO IN AT ON PVT PRIVATE LTD LIMITED LLP CO COMPANY INFRA INFRASTRUCTURE POWER PROJECT PROJECTS WORK WORKS SITE SUPPLY STRUCTURE STRUCTURES GI MS FABRICATED PO ORDER PACKAGE PKG LOT PHASE SCHEME RDSS DISTRICT DIST VILLAGE NEAR ROAD STATE INDIA'.split(
    ' ',
  ),
);

/** Significant words of a party / project / site name (4+ letters, not generic). */
export function nameTokens(s: string | null | undefined): Set<string> {
  return new Set(
    String(s ?? '')
      .toUpperCase()
      .replace(/[^0-9A-Z]+/g, ' ')
      .split(' ')
      .filter((w) => w.length >= 4 && !GENERIC.has(w) && !/^\d+$/.test(w)),
  );
}

export interface OrderBrief {
  id: number;
  poNumber: string;
  party: string | null;
  /** Project, site, delivery location – any text that names where the material goes. */
  place: string | null;
  poDate: Date | null;
  /** PO lines (item text, unit, qty). Puja 06-12-2026: only POs with the same items and quantities are flagged. */
  lines?: { item: string | null; unit: string | null; qty: number | null }[];
}

const normItem = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^0-9A-Z.]+/g, ' ').replace(/s+/g, ' ').trim();
const UNIT_ALIAS: Record<string, string> = { NO: 'NOS', NOS: 'NOS', NUMBER: 'NOS', NUMBERS: 'NOS', PCS: 'NOS', PC: 'NOS', SET: 'SETS', SETS: 'SETS', KG: 'KG', KGS: 'KG', MT: 'MT', MTS: 'MT', TON: 'MT', TONNE: 'MT', M: 'M', MTR: 'M', MTRS: 'M', METER: 'M', METRE: 'M' };
const normUnit = (s: string | null | undefined) => {
  const u = String(s ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  return UNIT_ALIAS[u] ?? u;
};
/** Line key: item words + unit + qty (3 decimals). */
const lineKey = (l: { item: string | null; unit: string | null; qty: number | null }) => `${normItem(l.item)}|${normUnit(l.unit)}|${l.qty == null || !Number.isFinite(l.qty) ? '' : (Math.round(l.qty * 1000) / 1000).toString()}`;

/** True when both POs list the same items with the same quantities (order of the lines ignored). No lines = never "same". */
export function sameItemsAndQty(a: OrderBrief, b: OrderBrief): boolean {
  const la = (a.lines ?? []).filter((l) => normItem(l.item) && l.qty != null);
  const lb = (b.lines ?? []).filter((l) => normItem(l.item) && l.qty != null);
  if (!la.length || la.length !== lb.length) return false;
  const ka = la.map(lineKey).sort();
  const kb = lb.map(lineKey).sort();
  return ka.every((k, i) => k === kb[i]);
}

/**
 * Pairs [earlier, later] of open orders of the same party with the same project / site, PO dates within `days`.
 * Different PO no. only (the same PO no. is the revision check). Party = at least one shared significant word;
 * project = at least two shared significant words (one when the project has only one). Puja 06-12-2026: Laser issues
 * separate POs per project / package, so a pair is flagged only when both POs have the same items and quantities.
 */
export function sameProjectPairs(orders: OrderBrief[], days = 60): { earlier: OrderBrief; later: OrderBrief; common: string[] }[] {
  const out: { earlier: OrderBrief; later: OrderBrief; common: string[] }[] = [];
  const list = orders.filter((o) => o.poDate).sort((a, b) => a.poDate!.getTime() - b.poDate!.getTime() || a.id - b.id);
  const tok = new Map(list.map((o) => [o.id, { p: nameTokens(o.party), w: nameTokens(o.place) }]));
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      if ((b.poDate!.getTime() - a.poDate!.getTime()) / 86_400_000 > days) break;
      if (digits(a.poNumber).replace(/R\d+$/, '') === digits(b.poNumber).replace(/R\d+$/, '')) continue;
      const ta = tok.get(a.id)!;
      const tb = tok.get(b.id)!;
      if (![...ta.p].some((w) => tb.p.has(w))) continue;
      const common = [...ta.w].filter((w) => tb.w.has(w));
      const need = Math.min(2, ta.w.size, tb.w.size);
      if (need > 0 && common.length >= need && sameItemsAndQty(a, b)) out.push({ earlier: a, later: b, common });
    }
  return out;
}

export type WatchKind = 'CANCEL_MAIL' | 'DRAFT_PO' | 'REVISION' | 'SAME_PROJECT';
export const WATCH_LABEL: Record<WatchKind, string> = {
  CANCEL_MAIL: 'Client mail says the PO is rejected / cancelled',
  DRAFT_PO: 'Order booked from a draft PO copy',
  REVISION: 'Same PO received again (revised / corrected copy)',
  SAME_PROJECT: 'Another PO for the same party and project with the same items and quantities',
};
/** What Puja can do with each check. */
export const WATCH_ACTIONS: Record<WatchKind, ('CANCEL' | 'SUPERSEDE' | 'BOOK_REVISION' | 'DISMISS')[]> = {
  CANCEL_MAIL: ['CANCEL', 'DISMISS'],
  DRAFT_PO: ['CANCEL', 'DISMISS'],
  REVISION: ['BOOK_REVISION', 'DISMISS'],
  SAME_PROJECT: ['SUPERSEDE', 'DISMISS'],
};
export const WATCH_ACTION_LABEL = {
  CANCEL: 'Cancel order (PO rejected / withdrawn)',
  SUPERSEDE: 'Later PO supersedes the earlier – move open work',
  BOOK_REVISION: 'Book as revision (R1) – supersede the earlier order, move open work',
  DISMISS: 'Not a problem – keep the order open',
} as const;
