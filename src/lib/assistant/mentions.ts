/**
 * @record mentions in Ask Ceebuild (BOT-01 inputs "@record", UI templates rev 1). Pure (tested).
 *
 *   @PO 4500012345        @PO:4500012345        order by PO no.
 *   @docket 531           @CEE-000531           docket (dockets / its orders)
 *   @mark SC-1            mark no. (order BOM / registers)
 *   @lot G-12             @G-12                 galvanising lot (G-nn series or OUT challan no.)
 *   @vendor Aanchal       @vendor "Aanchal Steel"   vendor / party master
 *   @card PC-104          production card
 *   @indent CIND123       RM indent
 *
 * A mention is resolved server-side into a read-only record card (role and money rules apply); the rest
 * of the text is the question.
 */

export const MENTION_KINDS = ['po', 'docket', 'mark', 'lot', 'vendor', 'card', 'indent'] as const;
export type MentionKind = (typeof MENTION_KINDS)[number];

export interface Mention {
  kind: MentionKind;
  term: string;
  /** The text as typed ("@PO 4500…"). */
  raw: string;
}

const KIND_ALIAS: Record<string, MentionKind> = {
  po: 'po',
  order: 'po',
  docket: 'docket',
  dkt: 'docket',
  mark: 'mark',
  lot: 'lot',
  galv: 'lot',
  vendor: 'vendor',
  supplier: 'vendor',
  party: 'vendor',
  card: 'card',
  pc: 'card',
  indent: 'indent',
};

export const MENTION_LABEL: Record<MentionKind, string> = { po: 'PO', docket: 'Docket', mark: 'Mark', lot: 'Galvanising lot', vendor: 'Vendor', card: 'Production card', indent: 'Indent' };

const clean = (s: string) => s.replace(/^["'“”]+|["'“”.,;:!?)]+$/g, '').trim();

/** All @mentions of a text (max 5, duplicates removed) and the question without them. */
export function parseMentions(text: string): { mentions: Mention[]; rest: string } {
  const out: Mention[] = [];
  // @kind "multi word" | @kind:term | @kind term | @CEE-000531 | @G-12
  const re = /@([A-Za-z]+)(?:\s*:\s*|\s+)("[^"]{1,80}"|[^\s@]{1,60})|@(CEE-\d{3,})|@(G-\d{1,5})\b/gi;
  let rest = text;
  for (const m of text.matchAll(re)) {
    let kind: MentionKind | undefined;
    let term = '';
    if (m[3]) {
      kind = 'docket';
      term = m[3].toUpperCase();
    } else if (m[4]) {
      kind = 'lot';
      term = m[4].toUpperCase();
    } else {
      kind = KIND_ALIAS[m[1].toLowerCase()];
      term = clean(m[2] ?? '');
    }
    if (!kind || !term) continue;
    rest = rest.replace(m[0], ' ');
    if (out.some((x) => x.kind === kind && x.term.toUpperCase() === term.toUpperCase())) continue;
    out.push({ kind, term, raw: m[0] });
    if (out.length >= 5) break;
  }
  return { mentions: out, rest: rest.replace(/\s+/g, ' ').trim() };
}

/** The @word being typed at the caret (for suggestions): "@PO 45" -> { kind: 'po', term: '45' }. */
export function mentionAtCaret(text: string, caret: number): { kind: MentionKind | null; term: string; start: number } | null {
  const before = text.slice(0, caret);
  const m = /@([A-Za-z]*)(?:(?:\s*:\s*|\s+)([^\s@]*))?$/.exec(before);
  if (!m) return null;
  const kind = m[1] ? (KIND_ALIAS[m[1].toLowerCase()] ?? null) : null;
  if (m[1] && !kind && m[2] === undefined) return { kind: null, term: m[1], start: before.length - m[0].length };
  return { kind, term: m[2] ?? '', start: before.length - m[0].length };
}

/** Text inserted for a picked suggestion. */
export const mentionText = (kind: MentionKind, term: string) => `@${kind} ${/\s/.test(term) ? `"${term}"` : term} `;
