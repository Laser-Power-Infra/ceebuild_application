/**
 * Job cards + part drawings mail to Satya (Puja 09-12-2026, Maintenance job MAIL_JOBCARDS_33SETS_0912). Pure helpers:
 * recipient (one active Production / Factory login whose name starts with "Satya", else input to=), attachment list
 * (attach while the total stays under the n8n webhook limit, the rest go as app links), subject / body text and the
 * content hash that makes the send idempotent. Tests: tests/jobCardMail.test.ts.
 */
import { createHash } from 'node:crypto';

/** Sender asked by Puja. The app's "ceebuild-send-mail" sends from info@ceebuild only (from is ignored there). */
export const JOBCARD_MAIL_FROM = 'puja.agarwal@laserpowerinfra.com';
/** n8n webhook that sends from Puja's Laser mailbox (copy of "ceebuild-send-mail" with the Laser Gmail credential). */
export const JOBCARD_MAIL_WEBHOOK = 'ceebuild-send-mail-laser';
/**
 * Raw bytes attached in one mail. n8n cloud refuses a webhook body over 16 MB and base64 adds a third, Gmail allows
 * 25 MB: 10 MB raw keeps the request well inside both. Files beyond it are sent as links.
 */
export const ATTACH_MAX_TOTAL_BYTES = 10 * 1024 * 1024;

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i;
export const isEmail = (s: unknown) => EMAIL_RE.test(String(s ?? '').trim());
export const splitEmails = (s: unknown) =>
  String(s ?? '')
    .split(/[\s,;]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);

export interface UserRow {
  id: number;
  name: string;
  username: string;
  email: string | null;
  role: string;
  isActive: boolean;
}

/** Shop-floor roles (stored "Production"; "Factory" as shown in the menus). A login may hold several ("Production+QC"). */
const FACTORY_ROLES = new Set(['PRODUCTION', 'FACTORY']);
const rolePartsOf = (role: string) => role.split(/[+,/]/).map((r) => r.trim().toUpperCase()).filter(Boolean);
const mailOf = (u: UserRow) => (isEmail(u.email) ? u.email!.trim().toLowerCase() : isEmail(u.username) ? u.username.trim().toLowerCase() : null);

export interface RecipientPick {
  to: string | null;
  cc: string[];
  /** Why there is no To (asks for input to=<email>), or a bad input. */
  error: string | null;
  source: 'INPUT' | 'USERS' | null;
  candidates: { id: number; name: string; role: string; email: string | null }[];
}

/**
 * To = input to= (one address) when given, else the ONE active Production / Factory user whose name starts with
 * "Satya" and has a mail address. 0 or several = no To (input to= needed). Cc = only input cc=, never anything else.
 */
export function pickRecipient(users: UserRow[], input: Record<string, unknown> | null | undefined): RecipientPick {
  const candidates = users
    .filter((u) => u.isActive && /^\s*tanm[ao]y/i.test(u.name) && rolePartsOf(u.role).some((r) => FACTORY_ROLES.has(r)))
    .map((u) => ({ id: u.id, name: u.name, role: u.role, email: mailOf(u) }));
  const ccRaw = input?.cc;
  const cc = splitEmails(ccRaw);
  const badCc = cc.filter((x) => !isEmail(x));
  if (badCc.length) return { to: null, cc: [], error: `cc= is not a mail address: ${badCc.join(', ')}`, source: null, candidates };
  const toIn = input?.to;
  if (toIn != null && String(toIn).trim()) {
    const list = splitEmails(toIn);
    if (list.length !== 1 || !isEmail(list[0])) return { to: null, cc, error: 'to= must be exactly one mail address.', source: null, candidates };
    return { to: list[0], cc: cc.filter((x) => x !== list[0]), error: null, source: 'INPUT', candidates };
  }
  const withMail = candidates.filter((c) => c.email);
  if (withMail.length === 1) return { to: withMail[0].email, cc: cc.filter((x) => x !== withMail[0].email), error: null, source: 'USERS', candidates };
  const why = !candidates.length
    ? 'No active Production / Factory login named "Tanmay…" found'
    : !withMail.length
      ? `Tanmay's login (${candidates.map((c) => c.name).join(', ')}) has no mail address`
      : `${withMail.length} active Production / Factory logins named "Tanmay…" (${withMail.map((c) => `${c.name} <${c.email}>`).join(', ')})`;
  return { to: null, cc, error: `${why} – type to=<email> in the job box.`, source: null, candidates };
}

export interface FileIn {
  /** File name in the mail. */
  fileName: string;
  sizeBytes: number;
  /** What it is: job card PDF (with its part drawings appended) or a part drawing of a mark. */
  kind: 'JOB_CARD' | 'PART_DRAWING';
  /** App link used when the file is not attached. */
  link: string;
  /** Business reference shown in the body: card no. / mark + drawing no. */
  ref: string;
}

export interface AttachmentPlan {
  attach: FileIn[];
  linked: FileIn[];
  attachBytes: number;
}

/**
 * Attach in the given order (job cards first, then part drawings) while the running total stays within `maxTotal`;
 * a file that does not fit is sent as its link. Same file name twice = attached once.
 */
export function planAttachments(files: FileIn[], maxTotal = ATTACH_MAX_TOTAL_BYTES): AttachmentPlan {
  const seen = new Set<string>();
  const ordered = [...files.filter((f) => f.kind === 'JOB_CARD'), ...files.filter((f) => f.kind !== 'JOB_CARD')].filter((f) => {
    const k = f.fileName.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const attach: FileIn[] = [];
  const linked: FileIn[] = [];
  let total = 0;
  for (const f of ordered) {
    if (f.sizeBytes > 0 && total + f.sizeBytes <= maxTotal) {
      attach.push(f);
      total += f.sizeBytes;
    } else linked.push(f);
  }
  return { attach, linked, attachBytes: total };
}

export interface CardLine {
  cardNo: string;
  date: string;
  status: string;
  marks: string;
  pcs: number;
  machines: string;
}

export interface MarkLine {
  mark: string;
  drawing: string;
  approvedDrawing: string | null;
}

export interface MailText {
  poNumber: string;
  docketNo: string | null;
  orderNote: string;
  cards: CardLine[];
  marks: MarkLine[];
  noCardReason: string | null;
  plan: AttachmentPlan;
}

export const jobCardSubject = (t: Pick<MailText, 'poNumber' | 'docketNo' | 'cards'>) =>
  `${t.cards.length ? 'Production job cards with part drawings' : 'Part drawings (no job card yet)'} – ${t.poNumber}${t.docketNo ? ` – ${t.docketNo}` : ''}`;

const kb = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Plain-text body: short, business references only, signed by Puja. */
export function jobCardBody(t: MailText): string {
  const extra = [t.docketNo ? `docket ${t.docketNo}` : null, t.orderNote || null].filter(Boolean).join(', ');
  const ref = `order ${t.poNumber}${extra ? ` (${extra})` : ''}`;
  const out: string[] = ['Dear Tanmay,', ''];
  if (t.cards.length) {
    out.push(`Please find the production job cards of ${ref} with the part drawings of their marks.`, '', 'Job cards:');
    for (const c of t.cards) out.push(`- ${c.cardNo} dated ${c.date} (${c.status}): ${c.marks} – ${c.pcs} pcs${c.machines ? ` – machine ${c.machines}` : ''}`);
  } else {
    out.push(`No production job card has been made yet for ${ref}${t.noCardReason ? ` – ${t.noCardReason}` : ''}.`, 'Please find the part drawings of its marks for your planning.');
  }
  if (t.marks.length) {
    out.push('', 'Part drawings:');
    for (const m of t.marks) out.push(`- ${m.mark}: ${m.drawing}${m.approvedDrawing ? ` (approved drawing ${m.approvedDrawing})` : ''}`);
  }
  if (t.plan.attach.length) {
    out.push('', 'Attached:');
    for (const f of t.plan.attach) out.push(`- ${f.fileName} (${kb(f.sizeBytes)})`);
  }
  if (t.plan.linked.length) {
    out.push('', 'Too large to attach – open in the app:');
    for (const f of t.plan.linked) out.push(`- ${f.ref}: ${f.link}`);
  }
  out.push('', 'Regards,', 'Puja Agarwal');
  return out.join('\n');
}

/** Hash of what goes out (sender, recipients, subject, body, attachment names + sizes): the idempotency key. */
export function mailContentHash(m: { from: string; to: string; cc: string[]; subject: string; body: string; attach: { fileName: string; sizeBytes: number }[] }): string {
  const s = JSON.stringify([m.from.toLowerCase(), m.to.toLowerCase(), [...m.cc].map((x) => x.toLowerCase()).sort(), m.subject, m.body, m.attach.map((a) => [a.fileName, a.sizeBytes])]);
  return createHash('sha256').update(s).digest('hex').slice(0, 16);
}
