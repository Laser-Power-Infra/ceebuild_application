/**
 * Guided-mode keyword search (no AI): typed or spoken words are matched only against the user's own
 * quick questions, how-to guides / SOP sections and FAQ. A match only in another department's questions
 * answers "Not available for your role"; no match at all offers "Ask admin". Pure (tested).
 */
import { QUESTIONS, NOT_FOR_ROLE, questionAllowed, type Dept, type ItemType, type QuickQuestion } from './questions';

const STOP = new Set(
  'a an the of for to in on at is are was were be me my i we our show tell give what which who how many much list all any with and or please about from by this that there it today'
    .split(' ')
    // HI / BN fillers (speech-to-text output)
    .concat(['क्या', 'है', 'का', 'की', 'के', 'में', 'और', 'मुझे', 'बताओ', 'দেখাও', 'কি', 'আমার', 'এর', 'ও']),
);
// "my" / "today" are stop words for the leftover search term but still count as keywords.
const KEEP_AS_KEYWORD = new Set(['my', 'today']);

/** Lower-case words of a text (any script), punctuation removed. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s,.;:!?()[\]{}"'`/\\|–—_+*=<>#@&^%~]+/)
    .map((w) => w.replace(/^-+|-+$/g, ''))
    .filter(Boolean);
}

const wordMatch = (word: string, kw: string) => word === kw || (word.length >= 4 && kw.length >= 4 && (kw.startsWith(word) || word.startsWith(kw)));

function score(words: string[], keywords: string[]): { score: number; used: Set<string> } {
  const used = new Set<string>();
  let s = 0;
  for (const w of words) {
    if (STOP.has(w) && !KEEP_AS_KEYWORD.has(w)) continue;
    if (keywords.some((k) => wordMatch(w, k))) {
      s += 1;
      used.add(w);
    }
  }
  return { score: s, used };
}

export interface SearchDoc {
  kind: 'GUIDE' | 'FAQ';
  id: number;
  dept: string;
  title: string;
  keywords: string | null;
  link?: string | null;
}

export type SearchResult =
  | { kind: 'QUESTION'; question: QuickQuestion; search: string; score: number }
  | { kind: 'GUIDE' | 'FAQ'; id: number; title: string; score: number }
  | { kind: 'NOT_FOR_ROLE'; message: string }
  | { kind: 'NONE' };

const docAllowed = (docDept: string, dept: Dept) => docDept === 'ALL' || dept === 'ADMIN' || docDept === dept;

/**
 * Leftover words that look like a search term (PO no., client, section, machine): not stop words and
 * not keywords of the matched question. "order status lanarsy" -> "lanarsy".
 */
export function leftoverTerm(words: string[], used: Set<string>): string {
  return words
    .filter((w) => !used.has(w) && !STOP.has(w) && w.length >= 2)
    .join(' ')
    .slice(0, 80);
}

/**
 * Best matches for a query, best first (at most `max`). Questions need >= 1 keyword hit; a guide / FAQ
 * needs >= 1 hit in title + keywords. Only the user's questions / guides / FAQ are searched.
 */
export function guidedSearch(query: string, dept: Dept, role: string | null | undefined, docs: SearchDoc[], max = 4): SearchResult[] {
  const words = tokenize(query);
  if (!words.length) return [{ kind: 'NONE' }];
  const out: SearchResult[] = [];
  for (const q of QUESTIONS) {
    if (!questionAllowed(q, dept, role)) continue;
    const { score: s, used } = score(words, [...q.keywords, ...tokenize(q.label)]);
    if (s > 0) out.push({ kind: 'QUESTION', question: q, search: q.takesSearch ? leftoverTerm(words, used) : '', score: s + 0.5 });
  }
  for (const d of docs) {
    if (!docAllowed(d.dept, dept)) continue;
    const { score: s } = score(words, [...tokenize(d.title), ...tokenize(d.keywords ?? '')]);
    if (s > 0) out.push({ kind: d.kind, id: d.id, title: d.title, score: s });
  }
  // A question of another department / a money question fits better than the user's own: refuse.
  const bestOwn = Math.max(0, ...out.filter((r) => r.kind === 'QUESTION').map((r) => ('score' in r ? r.score - 0.5 : 0)));
  const bestOther = Math.max(0, ...QUESTIONS.filter((q) => !questionAllowed(q, dept, role)).map((q) => score(words, [...q.keywords, ...tokenize(q.label)]).score));
  if (bestOther > bestOwn && bestOther >= 2) return [{ kind: 'NOT_FOR_ROLE', message: NOT_FOR_ROLE }];
  if (out.length) return out.sort((a, b) => ('score' in b ? b.score : 0) - ('score' in a ? a.score : 0)).slice(0, max);
  // Outside the role: the words match another department's question (or a money question).
  const elsewhere = QUESTIONS.some((q) => score(words, [...q.keywords, ...tokenize(q.label)]).score >= Math.min(2, words.filter((w) => !STOP.has(w)).length || 1));
  return elsewhere ? [{ kind: 'NOT_FOR_ROLE', message: NOT_FOR_ROLE }] : [{ kind: 'NONE' }];
}

/** What an "Ask about this" selection is about, from its visible text and page (most specific first). */
export function detectItemTypes(text: string, page = ''): ItemType[] {
  const t = `${text} ${page}`;
  const out: ItemType[] = [];
  const add = (k: ItemType, re: RegExp) => {
    if (re.test(t) && !out.includes(k)) out.push(k);
  };
  add('card', /\b(PC|CARD)[-/ ]?\d|production card|\/production\/(plan|daily)/i);
  add('indent', /\bCIND|\bindent\b|\/planning\/indent/i);
  add('invoice', /\binvoice|\bbill\b|receivable|payable|\/billing|\/finance/i);
  add('machine', /\bmachine|cropping|shearing|punching|notching|bending|\/admin\/machines/i);
  add('section', /\b(ISA|ISMC|ISMB|ISLB|ISJC|flat|angle|channel|plate|pipe|RB|SQ|round)\s*-?\s*\d|store stock|\/planning\/store-stock/i);
  add('vendor', /\bvendor|supplier|aanchal|avirup/i);
  add('approval', /approval|approve|request/i);
  add('order', /\bPO\b|\border|CEE-\d+|docket|\/orders/i);
  return out;
}

/** Role quick questions that fit a selection, for guided "Ask about this". Empty = not available. */
export function questionsForSelection(types: ItemType[], dept: Dept, role: string | null | undefined): QuickQuestion[] {
  return QUESTIONS.filter((q) => questionAllowed(q, dept, role) && q.itemTypes.some((t) => types.includes(t)));
}

/** Search term from a selection: a PO no. / docket / card / section / machine code if present. */
export function selectionTerm(text: string): string {
  const m =
    /\bCEE-\d{3,}\b/i.exec(text) ??
    /\b(?:PO|P\.O\.)\s*(?:No\.?|#)?\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-]{3,})/i.exec(text) ??
    /\b(?:PC|CARD)[-/]?\d[\w-]*/i.exec(text) ??
    /\b(?:ISA|ISMC|ISMB|FLAT|RB|SQ)\s*-?\s*\d[\dx×X.\s]*\d?/i.exec(text);
  if (!m) return '';
  return (m[1] ?? m[0]).trim().slice(0, 60);
}
