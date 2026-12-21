// WhatsApp Follow-up (Puja 21-12-2026): ONE query / message / suggestion = ONE number and ONE WhatsApp message, numbered
// `No. C-0001` (C = Ceebuild app; the Laser app uses L-, GMD uses G-). Pure rules, no database, no network
// (tests/waFollowup.test.ts). The server part is src/modules/waFollowup/server/service.ts.

export const PREFIX = 'C';

export type FollowupStatus = 'WAITING' | 'REPLIED' | 'SUPERSEDED';

/** What the app does with a record of this type that is still waiting for Puja's reply. */
export type ResendMode = 'DAILY' | 'DAILY_WORKING' | 'EVERY_N_DAYS' | 'NEVER';

export interface FollowupType {
  key: string;
  label: string;
  /** Puja's instruction for this type: what to do with her reply, whether it is re-sent, who to forward to. */
  instruction: string;
  resendMode: ResendMode;
  resendEveryDays: number;
  forwardTo: string | null;
  sourceTask: string | null;
  active: boolean;
}

export interface FollowupRec {
  id: number;
  no: number;
  typeKey: string;
  subject: string;
  body: string;
  status: FollowupStatus;
  sentAt: Date | null;
  createdAt: Date;
  providerId: string | null;
  replyText: string | null;
  repliedAt: Date | null;
  resendOf: number | null;
  supersededBy: number | null;
  refKey: string | null;
}

export const formatNo = (n: number): string => `${PREFIX}-${String(Math.max(0, Math.trunc(n))).padStart(4, '0')}`;

/** "C-0003" / "c3" / "C 0003" -> 3 (anywhere in the text, used for a stored label). */
export function parseNo(s: string): number | null {
  const m = String(s ?? '').match(new RegExp(`\\b${PREFIX}[-\\s]?0*(\\d{1,6})\\b`, 'i'));
  return m ? Number(m[1]) : null;
}

/**
 * The number Puja writes FIRST in her reply ("C-0003 approved", "No. C-3 ok"). Only the start of the text counts, so a
 * number mentioned in the middle of another sentence never closes a record. Returns the rest of the text as her reply.
 */
export function replyNumber(text: string): { no: number; reply: string } | null {
  const m = String(text ?? '').match(new RegExp(`^\\s*(?:no\\.?\\s*)?${PREFIX}[-\\s]?0*(\\d{1,6})\\b[\\s:,.\\-–]*([\\s\\S]*)$`, 'i'));
  if (!m) return null;
  return { no: Number(m[1]), reply: m[2].trim() };
}

/** The WhatsApp text of one record: its own number first, then the subject and the message. Never several items. */
export function messageText(r: { no: number; subject: string; body: string; reminderOfNo?: number | null; typeLabel?: string | null }): string {
  const lines = [`No. ${formatNo(r.no)}`];
  if (r.reminderOfNo) lines.push(`Reminder – still waiting (earlier No. ${formatNo(r.reminderOfNo)}, now closed as superseded)`);
  lines.push(r.subject.trim());
  if (r.body.trim()) lines.push('', r.body.trim());
  lines.push('', `Reply starting with ${formatNo(r.no)}, e.g. "${formatNo(r.no)} approved".`);
  return lines.join('\n');
}

// ---- dates (IST) ------------------------------------------------------------------------------------------------

export const istDate = (d: Date): string => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const istDow = (d: Date): number => new Date(d.getTime() + 5.5 * 3600_000).getUTCDay();

/** Mon–Sat and not on the company holiday list (yyyy-mm-dd, comma / space separated). */
export function isWorkingDay(d: Date, holidays: string): boolean {
  if (istDow(d) === 0) return false;
  return !String(holidays ?? '').split(/[\s,;]+/).includes(istDate(d));
}

const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Is a still-waiting, already-sent record due to be re-sent today under its type's instruction? */
export function resendDue(rec: Pick<FollowupRec, 'status' | 'sentAt' | 'supersededBy'>, type: Pick<FollowupType, 'resendMode' | 'resendEveryDays' | 'active'>, now: Date, holidays: string): boolean {
  if (rec.status !== 'WAITING' || rec.supersededBy || !rec.sentAt || !type.active) return false;
  if (type.resendMode === 'NEVER') return false;
  const today = istDate(now);
  const days = daysBetween(istDate(rec.sentAt), today);
  if (days < 1) return false;
  if (type.resendMode === 'DAILY') return true;
  if (type.resendMode === 'DAILY_WORKING') return isWorkingDay(now, holidays);
  return days >= Math.max(1, type.resendEveryDays || 1);
}

export interface ResendPlan { oldId: number; oldNo: number; typeKey: string; subject: string; body: string; refKey: string | null }

/** Records to supersede with a fresh message (new number) now. Oldest first, so numbers follow the original order. */
export function planResends(recs: FollowupRec[], types: Map<string, FollowupType>, now: Date, holidays: string): ResendPlan[] {
  return recs
    .filter((r) => {
      const t = types.get(r.typeKey);
      return !!t && resendDue(r, t, now, holidays);
    })
    .sort((a, b) => a.no - b.no)
    .map((r) => ({ oldId: r.id, oldNo: r.no, typeKey: r.typeKey, subject: r.subject, body: r.body, refKey: r.refKey }));
}

// ---- reply matching ----------------------------------------------------------------------------------------------

/**
 * Which record a reply belongs to: the number she writes first, else the message she quoted (provider id). A reply to an
 * older number of a re-sent item still answers the item: the whole chain (old -> new) is returned, newest last.
 */
export function replyChain(recs: FollowupRec[], text: string, quotedId: string | null): { answered: FollowupRec; chain: FollowupRec[]; reply: string } | null {
  const byNo = replyNumber(text);
  let answered: FollowupRec | undefined;
  let reply = String(text ?? '').trim();
  if (byNo) {
    answered = recs.find((r) => r.no === byNo.no);
    reply = byNo.reply || reply;
  }
  if (!answered && quotedId) answered = recs.find((r) => r.providerId === quotedId);
  if (!answered) return null;
  const chain: FollowupRec[] = [answered];
  const seen = new Set([answered.id]);
  for (let i = 0; i < 100; i++) {
    const last = chain[chain.length - 1];
    const next = last.supersededBy ? recs.find((r) => r.id === last.supersededBy) : undefined;
    if (!next || seen.has(next.id)) break;
    seen.add(next.id);
    chain.push(next);
  }
  return { answered, chain, reply };
}

// ---- generators (what the app itself raises) -------------------------------------------------------------------

export interface Candidate { typeKey: string; refKey: string; subject: string; body: string; originTask: string }

export interface RegisterRow { id: number; docType: string; docNo: string; rev: string; title: string | null; status: string; dateSent: string | null; supersededById: number | null }

const ISO = /^(\d{4})-(\d{2})-(\d{2})/;
const dmy = (s: string | null) => {
  const m = String(s ?? '').match(ISO);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '–';
};

/**
 * LCC Engineering, PO 42008150 (Chheligada Irrigation Project): ONE candidate per approval-register row (QAP / item-wise
 * assembly drawing) that is still "Sent" – never combined. A row LCC approved, rejected or that was superseded raises
 * nothing. The delivery-extension confirmation has no register in the app: it is raised by hand in the tab.
 */
export function lccCandidates(po: string, rows: RegisterRow[], project = 'Chheligada Irrigation Project'): Candidate[] {
  return rows
    .filter((r) => (r.docType === 'QAP' || r.docType === 'AD' || r.docType === 'DRAWING') && r.status === 'Sent' && !r.supersededById)
    .sort((a, b) => a.docType.localeCompare(b.docType) || a.docNo.localeCompare(b.docNo))
    .map((r) => {
      const what = r.docType === 'QAP' ? 'QAP' : 'Assembly drawing';
      return {
        typeKey: 'CLIENT_DOC_PENDING',
        refKey: `approval_register:${r.id}`,
        subject: `LCC Engineering has not yet approved ${what} ${r.docNo} Rev ${r.rev} (PO ${po}, ${project})`,
        body: [`${r.title ? `${r.title}.\n` : ''}Sent to LCC on ${dmy(r.dateSent)}; the approval register still shows "Sent".`, 'Reply to tell us what to do (for example: remind LCC today / LCC approved by phone / hold).'].join('\n'),
        originTask: 'LCC QAP & extension follow-up',
      };
    });
}

/** Keep only candidates that do not already have a record still waiting / replied for the same ref (one record per item). */
export function newCandidates(cands: Candidate[], existing: Pick<FollowupRec, 'typeKey' | 'refKey' | 'status'>[]): Candidate[] {
  const open = new Set(existing.filter((e) => e.status === 'WAITING').map((e) => `${e.typeKey}|${e.refKey ?? ''}`));
  return cands.filter((c) => !open.has(`${c.typeKey}|${c.refKey}`));
}
