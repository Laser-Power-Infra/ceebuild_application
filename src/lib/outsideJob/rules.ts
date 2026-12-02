// Outside job-work card (Puja 01-12-2026, mail "threading is not done at Ceebuild") and the square bar
// keyway bin (Puja 01-12-2026, "square bar cut pieces are not to be scrapped"). Pure rules, unit-tested
// in tests/outsideJob.test.ts.
//
// Threading: every mark that needs threading (foundation bolts, stay rods, eye bolts, any threaded part)
// goes out on an outside job-work card to the G.M. Dalui unit (Wasim) after cutting. Material goes out on
// a challan referring to the card; on return it is counted against the card and the thread fit is checked
// (nut runs freely). The stages after cutting are blocked for the mark until pieces are cleared.
//
// Square bar: every cut piece / short end of a square bar section goes to the "Square bar – keyway
// (G.M. Dalui)" bin, never to scrap or a scrap sale; it leaves the bin only on a challan to G.M. Dalui.

export const OUTSIDE_PROCESSES = ['THREADING', 'ANNEALING', 'OTHER'] as const;
export type OutsideProcess = (typeof OUTSIDE_PROCESSES)[number];
export const isOutsideProcess = (v: unknown): v is OutsideProcess => typeof v === 'string' && (OUTSIDE_PROCESSES as readonly string[]).includes(v);

/** Master code of the keyway bin (party / label in outside_processes). */
export const KEYWAY_BIN = 'KEYWAY_BIN';

// "thread", "threaded", "bolt" (not "bolt hole"), "stay rod", "eye bolt", "anchor / foundation / J / U bolt", "stud".
const THREAD_RX = /\bthread(?:ed|ing|s)?\b|\bstay\s*-?\s*rods?\b|\beye\s*-?\s*bolts?\b|\bstud(?:s)?\b|\bbolt(?:s)?\b(?!\s*holes?)|\b[JU]\s*-?\s*bolt/i;
// Mark prefixes used for bolts / stay rods on our drawings (FB-1, SR-2, EB-3, AB-1).
const MARK_RX = /^(?:FB|SR|EB|AB|JB|UB)[-_ ]?\d/i;

/** True when the BOM description or the mark no. says the part is threaded. */
export function detectThreading(description: string | null | undefined, markNo?: string | null): boolean {
  const d = String(description ?? '');
  // Bought-out fastener sets (bolt + nut + washers, "kit") are purchased, not threaded by us.
  if (/\bkit\b|\bnuts?\b.*\bwashers?\b/i.test(d)) return false;
  if (d && THREAD_RX.test(d)) return true;
  return MARK_RX.test(String(markNo ?? '').trim());
}

/** "M20" from "Foundation bolt M20 x 615", "M 16", "M-24"; null if none. */
export function parseThreadSize(text: string | null | undefined): string | null {
  const m = String(text ?? '').match(/\bM\s*-?\s*(\d{1,2}(?:\.\d)?)(?![\d.])/i);
  if (!m) return null;
  const d = Number(m[1]);
  return d >= 3 && d <= 64 ? `M${m[1]}` : null;
}

// ISO 261 coarse pitch (mm) by nominal diameter.
const COARSE: Record<string, number> = { '3': 0.5, '4': 0.7, '5': 0.8, '6': 1, '8': 1.25, '10': 1.5, '12': 1.75, '14': 2, '16': 2, '18': 2.5, '20': 2.5, '22': 2.5, '24': 3, '27': 3, '30': 3.5, '33': 3.5, '36': 4, '39': 4, '42': 4.5, '45': 4.5, '48': 5, '52': 5, '56': 5.5, '60': 5.5, '64': 6 };

/** ISO coarse pitch of "M20" -> 2.5; null when not a standard size. */
export function coarsePitch(size: string | null | undefined): number | null {
  const m = String(size ?? '').match(/^M(\d{1,2}(?:\.\d)?)$/i);
  return m ? (COARSE[m[1]] ?? null) : null;
}

/** Square bar section key (SQ10, SQ12, SQUAREBAR16 ...) or section master type SQUARE. */
export function isSquareBar(sectionKey: string | null | undefined, sectionType?: string | null): boolean {
  if (String(sectionType ?? '').toUpperCase() === 'SQUARE') return true;
  return /^(?:MS)?(?:SQ|SQUARE|SQBAR|SQUAREBAR)\d/i.test(String(sectionKey ?? '').replace(/[\s.]/g, ''));
}

/** Guard for any scrap sale / scrap write-off: square bar pieces are never scrap (Puja 01-12-2026). */
export function assertNotKeyway(sectionKey: string | null | undefined, sectionType?: string | null): void {
  if (isSquareBar(sectionKey, sectionType)) throw new Error('Square bar cut pieces are never scrap – they go to the "Square bar – keyway (G.M. Dalui)" bin and leave only on a challan to G.M. Dalui.');
}

export interface CardMoves {
  qty: number;
  /** Sum of OUT challan lines. */
  sent: number;
  /** Sum of IN challan lines (received back). */
  received: number;
  /** Received pieces whose check is done (ok + rejected). */
  checked: number;
  /** Pieces that failed the check. */
  rejected: number;
  closed?: boolean;
  cancelled?: boolean;
  requiredBy: string | null;
  today: string;
}

export interface CardState {
  /** At the party now = sent - received. */
  withParty: number;
  /** Still to send = qty + rejected (sent again for re-threading) - sent. */
  toSend: number;
  /** Received, check pending. */
  toCheck: number;
  /** Checked OK = may move to the next stage. */
  cleared: number;
  /** OPEN (nothing sent) | AT_PARTY | CHECK_PENDING | PART_SENT (balance / rejected to send) | CLEARED | CLOSED | CANCELLED */
  stage: string;
  overdue: boolean;
}

/** Balances, stage and overdue flag of one card. */
export function cardState(m: CardMoves): CardState {
  const withParty = Math.max(0, m.sent - m.received);
  const toSend = Math.max(0, m.qty + m.rejected - m.sent);
  const toCheck = Math.max(0, m.received - m.checked);
  const cleared = Math.max(0, m.checked - m.rejected);
  let stage: string;
  if (m.cancelled) stage = 'CANCELLED';
  else if (m.closed) stage = 'CLOSED';
  else if (cleared >= m.qty && m.qty > 0) stage = 'CLEARED';
  else if (toCheck > 0) stage = 'CHECK_PENDING';
  else if (withParty > 0) stage = 'AT_PARTY';
  else if (m.sent > 0) stage = 'PART_SENT';
  else stage = 'OPEN';
  const open = stage !== 'CANCELLED' && stage !== 'CLOSED' && stage !== 'CLEARED';
  const overdue = open && !!m.requiredBy && m.requiredBy < m.today;
  return { withParty, toSend, toCheck, cleared, stage, overdue };
}

/** OUT challan qty check: never more than still to send, nor more than cut so far (cut = null: not on a card line). */
export function checkSend(a: { qty: number; toSend: number; cut: number | null; sent: number }): string | null {
  if (!Number.isInteger(a.qty) || a.qty <= 0) return 'Quantity must be a whole number above 0.';
  if (a.qty > a.toSend) return `Only ${a.toSend} piece(s) left to send on this card.`;
  if (a.cut !== null && a.sent + a.qty > a.cut) return `Only ${a.cut} piece(s) cut so far (${a.sent} already sent) – cut first, then send.`;
  return null;
}

/** IN challan qty check: never more than with the party. */
export function checkReceive(qty: number, withParty: number): string | null {
  if (!Number.isInteger(qty) || qty <= 0) return 'Quantity must be a whole number above 0.';
  if (qty > withParty) return `Only ${withParty} piece(s) are with the party on this card.`;
  return null;
}

/**
 * Next-stage block: a mark with an outside card may make at most `cleared` pieces at any stage after
 * cutting. Returns the error, or null when the entry is allowed (negative corrections always allowed).
 */
export function checkNextStage(a: { madeAfter: number; qty: number; cleared: number; processLabel: string; checkLabel: string }): string | null {
  if (a.qty <= 0) return null;
  if (a.madeAfter <= a.cleared) return null;
  return `Blocked: ${a.processLabel} (outside job work) – only ${a.cleared} piece(s) back and "${a.checkLabel}" done; ${a.madeAfter} would be made at this stage.`;
}

/**
 * Same block for the old order-first daily entry (/production/daily/old), per order + mark: a mark
 * that goes to outside job work after cutting takes, at any later stage, only the pieces back from
 * the party and checked. No outside card at all = blocked. madeBefore = pieces already booked at this
 * stage since the mark's first outside card.
 */
export function checkOrderMarkStage(a: { markNo: string; process: string; hasCard: boolean; cleared: number; madeBefore: number; qty: number; processLabel: string; checkLabel: string }): string | null {
  if (a.qty <= 0) return null;
  if (!a.hasCard) return `Blocked: mark ${a.markNo} goes to outside job work (${a.processLabel}) after cutting – no outside job-work card yet. Raise / release it on Outside Job Work first.`;
  const err = checkNextStage({ madeAfter: a.madeBefore + a.qty, qty: a.qty, cleared: a.cleared, processLabel: `${a.processLabel} – mark ${a.markNo}`, checkLabel: a.checkLabel });
  return err;
}

/** Keyway bin balance per section from IN / OUT moves. */
export function binBalance(moves: { direction: string; sectionKey: string; pieces: number; weightKg: number | null }[]) {
  const out = new Map<string, { pieces: number; kg: number }>();
  for (const m of moves) {
    const b = out.get(m.sectionKey) ?? { pieces: 0, kg: 0 };
    const s = m.direction === 'OUT' ? -1 : 1;
    b.pieces += s * m.pieces;
    b.kg = Math.round((b.kg + s * (m.weightKg ?? 0)) * 1000) / 1000;
    out.set(m.sectionKey, b);
  }
  return out;
}

/** Card no. OJ-YYMMDD-NNN, challan OJC-YYMMDD-NNN (out) / OJR-YYMMDD-NNN (in) / KWC-YYMMDD-NNN (keyway). */
export const outsideNo = (prefix: string, date: string, n: number) => `${prefix}-${date.slice(2, 4)}${date.slice(5, 7)}${date.slice(8, 10)}-${String(n).padStart(3, '0')}`;

/** Default required-by date = card date + lead days (YYYY-MM-DD). */
export function requiredBy(date: string, leadDays: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Math.max(0, Math.round(leadDays)));
  return d.toISOString().slice(0, 10);
}
