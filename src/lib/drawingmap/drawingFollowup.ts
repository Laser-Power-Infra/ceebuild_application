import { INTERNAL_ADDRESSES, GROUP_DOMAINS } from '@/lib/orders/mailThreads';
import { FIXED_CC } from '@/lib/inspection/core';

// Drawing follow-up mails to the client (Puja 10-12-2026). Pure: the server loads the rows, this decides.
//  NOT_AVAILABLE – the approved drawings needed to start production are not received (PO no., items / marks, drawing nos.).
//  TO_CONFIRM    – client files attached "to confirm": please confirm the drawing no. / revision and the PO items.
// One open row per order + kind. Reminders EVERY DAY at DRAWING_FOLLOWUP_SEND_TIME (default 10:00 IST, Sundays
// included – the app has no no-mail-on-Sunday rule), at most once per day, until the drawings are in the library /
// confirmed (row CLOSED by the daily job) or an Admin puts it on Hold with a reason. The app never mails: n8n picks up
// QUEUED rows due today (GET / POST /api/n8n/drawing-followups). DRAWING_FOLLOWUP_AUTO_SEND off (default) or the
// template not approved = DRAFT, "would send" logged, Send / Hold per row on the screen. Never prices.

export const FOLLOWUP_KINDS = ['NOT_AVAILABLE', 'TO_CONFIRM'] as const;
export type FollowupKind = (typeof FOLLOWUP_KINDS)[number];
export type FollowupStatus = 'DRAFT' | 'QUEUED' | 'SENT' | 'FAILED' | 'HELD' | 'CLOSED';
export const OPEN_FOLLOWUP: FollowupStatus[] = ['DRAFT', 'QUEUED', 'SENT', 'FAILED', 'HELD'];

/** Mail text approved by Puja? Until then every row stays DRAFT even with the switch on (as RM_ENQUIRY_TEMPLATE). */
// Rule 265 (Puja 18-12-2026: "ड्राइंग नहीं है तो इमीडिएटली मेल चला जाए उसको जिसके पास से ऑर्डर आया है"): approved, signed by Puja.
export const DRAWING_FOLLOWUP_TEMPLATE = { version: 'approved 18-12-2026', approved: true } as const;
/**
 * Kinds that go out by themselves (rule 265: drawings not available). Puja 24-12-2026 ("unse drawings aa chuki h, bhejne
 * se phle to khud verify kroge"): "to confirm" = the client HAS sent the drawing – we read it ourselves (two AI readers /
 * a person); it is never mailed by itself any more, only by Send on the screen.
 */
export const AUTO_KINDS: readonly FollowupKind[] = ['NOT_AVAILABLE'];
/** Cc of every follow-up: Puja and Soumitra (techsupport) – the inspection-call rule (FIXED_CC). */
export const FOLLOWUP_CC: readonly string[] = FIXED_CC;
export const DEFAULT_SEND_TIME = '10:00';
const IST_MS = 5.5 * 3600_000;

/** "10:00" / "9:30" -> minutes after midnight; anything else = the default 10:00. */
export function sendTimeMinutes(s: string | null | undefined): number {
  const m = String(s ?? '').trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 10 * 60;
}
/** A valid HH:MM (24 h) send time. */
export const isSendTime = (s: string) => /^([01]?\d|2[0-3]):([0-5]\d)$/.test(s.trim());

/** Today's date in India (YYYY-MM-DD). */
export const istDate = (now: Date) => new Date(now.getTime() + IST_MS).toISOString().slice(0, 10);

/** The moment `date` (IST calendar day) at the send time, as a UTC Date. */
export function dueAt(date: string, sendTime: string | null | undefined): Date {
  const min = sendTimeMinutes(sendTime);
  return new Date(Date.parse(`${date}T00:00:00Z`) + min * 60_000 - IST_MS);
}

/** Days a request is pending ("pending since 04-12-2026 (6 days)"). */
export const pendingDays = (since: string, today: string) => Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86400000));
const dmy = (d: string) => d.split('-').reverse().join('-');

export interface FollowupRowState {
  status: FollowupStatus;
  /** IST day of the last mail sent (n8n confirmed), null = never. */
  lastSentOn: string | null;
  /** IST day the row was queued (Send button or the job). */
  queuedOn: string | null;
}

/**
 * Due for n8n now: QUEUED, not sent today (IST) and the send time of today has passed. At most once per day per
 * order + kind (lastSentOn = today blocks a second send the same day).
 */
export function isDue(r: FollowupRowState, now: Date, sendTime: string | null | undefined): boolean {
  if (r.status !== 'QUEUED') return false;
  const today = istDate(now);
  if (r.lastSentOn === today) return false;
  // Rule 265: the first mail goes at once; the daily reminders at the send time.
  if (r.lastSentOn === null) return true;
  return now.getTime() >= dueAt(today, sendTime).getTime();
}

export type FollowupAction =
  | { action: 'CREATE'; status: 'DRAFT' | 'QUEUED'; wouldSend: boolean }
  | { action: 'REFRESH'; status: FollowupStatus; wouldSend: boolean }
  | { action: 'CLOSE'; reason: string }
  | { action: 'NONE'; why: string };

/**
 * Daily job decision per order + kind. `gaps` = something is still missing / to confirm. Auto = the switch on AND the
 * template approved AND a To address. A row sent / queued today stays as it is (once a day); a held row stays held.
 */
export function followupDecision(x: { gaps: boolean; current: FollowupRowState | null; autoSend: boolean; templateApproved: boolean; hasTo: boolean; today: string; kind?: FollowupKind }): FollowupAction {
  const auto = x.autoSend && x.templateApproved && x.hasTo && (!x.kind || AUTO_KINDS.includes(x.kind));
  const c = x.current;
  if (!x.gaps) return c && c.status !== 'CLOSED' ? { action: 'CLOSE', reason: 'Drawings in the library / confirmed – no more reminders' } : { action: 'NONE', why: 'nothing missing' };
  if (!c || c.status === 'CLOSED') return { action: 'CREATE', status: auto ? 'QUEUED' : 'DRAFT', wouldSend: !auto };
  if (c.status === 'HELD') return { action: 'NONE', why: 'on hold (Admin)' };
  if (c.lastSentOn === x.today) return { action: 'REFRESH', status: 'SENT', wouldSend: false };
  if (c.status === 'QUEUED' && c.queuedOn === x.today) return { action: 'REFRESH', status: 'QUEUED', wouldSend: false };
  return { action: 'REFRESH', status: auto ? 'QUEUED' : 'DRAFT', wouldSend: !auto };
}

// ---------------------------------------------------------------- recipients

/** Never a recipient: our enquiry-entry mailbox; Samrat and Souvik (Puja 23-12-2026). */
const NEVER_TO = ['laserentry.one@gmail.com', 'samrat.dey@laserpowerinfra.com', 'souvik@laserpowerinfra.com'];
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const emailsIn = (s: string | null | undefined) => [...String(s ?? '').matchAll(EMAIL)].map((m) => m[0].toLowerCase());
const domainOf = (e: string) => e.split('@')[1] ?? '';

export interface ThreadLite {
  category: string;
  lastSender: string | null;
  participants: string | null;
  lastDate: string | null;
}

/**
 * To = the client contact who sent the PO / drawings of the order: the order's PO / drawing mail threads (newest
 * first – the last sender, then the other participants), else the PO contact e-mail. Never Ceebuild, never the Cc
 * (Puja / techsupport), never our group mailboxes. Laser Power & Infra orders: the client contacts ARE at
 * laserpowerinfra.com, so a Laser sender is kept (the order-mail "ours" rule counts laserpowerinfra.com as our side –
 * not used here); for any other client a laserpowerinfra.com address is our side and left out. Max 3.
 */
export function pickFollowupRecipients(x: { laserOrder: boolean; threads: ThreadLite[]; contactEmail?: string | null }): { to: string[]; source: string } {
  const cc = new Set(FOLLOWUP_CC.map((e) => e.toLowerCase()));
  const ok = (e: string) => {
    const d = domainOf(e);
    if (cc.has(e) || NEVER_TO.includes(e) || INTERNAL_ADDRESSES.includes(e) || GROUP_DOMAINS.includes(d)) return false;
    if (d === 'ceebuildcompany.com' || d.endsWith('.ceebuildcompany.com')) return false;
    if (d === 'laserpowerinfra.com' && !x.laserOrder) return false;
    return true;
  };
  const rank = (c: string) => (/^PO/i.test(c) ? 0 : /^Drawings/i.test(c) ? 1 : 2);
  const ts = x.threads.filter((t) => rank(t.category) < 2).sort((a, b) => rank(a.category) - rank(b.category) || String(b.lastDate ?? '').localeCompare(String(a.lastDate ?? '')));
  const out: string[] = [];
  let source = 'none';
  for (const t of ts) {
    for (const e of [...emailsIn(t.lastSender), ...emailsIn(t.participants)]) {
      if (!ok(e) || out.includes(e)) continue;
      out.push(e);
      if (source === 'none') source = `order mail thread (${t.category})`;
    }
    if (out.length >= 3) break;
  }
  if (!out.length) for (const e of emailsIn(x.contactEmail)) if (ok(e) && !out.includes(e)) {
    out.push(e);
    source = 'PO contact e-mail';
  }
  return { to: out.slice(0, 3), source };
}

// ---------------------------------------------------------------- check before every send (Puja 24-12-2026)

const OUR_NAMES = /puja\.?\s*agarwal|techsupport|soumitra|ceebuild|gmdalui|laserentry/i;
/** The last mail of a thread is from our side (mail archive gives an address or only a display name). */
export function isOurSender(sender: string | null, laserOrder: boolean): boolean {
  const s = String(sender ?? '').trim();
  if (!s || OUR_NAMES.test(s)) return true;
  const e = emailsIn(s)[0];
  if (!e) return false; // a name we do not know = the client: rather no reminder than a wrong one
  if (INTERNAL_ADDRESSES.includes(e) || GROUP_DOMAINS.includes(domainOf(e))) return true;
  return domainOf(e) === 'laserpowerinfra.com' && !laserOrder;
}

export interface BeforeSend {
  /** Order client, PO no., To – searched for the clients that get no reminders. */
  words: string;
  /** exec_settings CLIENT_REMIND_SKIP. */
  skip: string;
  laserOrder: boolean;
  /** Mails of the order (its threads + threads carrying the reminder's tag). */
  mails: { subject: string | null; lastSender: string | null; lastDate: string | null }[];
  /** Replies after this moment count: the row was opened, or an Admin last held it (what came before was seen). */
  since: string;
}
/** Why the reminder must not go (null = may go): a client without reminders, or the client has written since we asked. */
export function holdBeforeSend(x: BeforeSend): string | null {
  const w = x.skip.split(/[,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean).find((s) => x.words.toLowerCase().includes(s));
  if (w) return `No reminders to this client (setting CLIENT_REMIND_SKIP: ${w})`;
  const m = x.mails
    .filter((t) => t.lastDate && Date.parse(t.lastDate) > Date.parse(x.since) && !isOurSender(t.lastSender, x.laserOrder))
    .sort((a, b) => String(b.lastDate).localeCompare(String(a.lastDate)))[0];
  return m ? `Client has replied (${m.lastSender}, ${dmy(istDate(new Date(m.lastDate!)))}, "${String(m.subject ?? '').slice(0, 120)}") – check the mail / drawing first, no reminder` : null;
}

// ---------------------------------------------------------------- mail text

export interface FollowupItem {
  /** Drawing no. missing / to confirm, or null (no drawing no. known for these marks). */
  drawingNo: string | null;
  /** Item / structure the marks belong to. */
  item: string | null;
  marks: string[];
  /** Puja 25-12-2026 (complete set): APPROVAL = no approved drawing (our drawing goes for approval), REVALIDATE = the
   * approved drawing we hold, sent again for re-validation. Missing = APPROVAL (older rows). */
  purpose?: 'APPROVAL' | 'REVALIDATE';
  /** Our fabrication / part drawing nos. made for these marks (sent for approval). */
  ourDrawings?: string[];
}
export interface FollowupFile {
  fileId: number;
  fileName: string;
  sizeBytes: number | null;
  /** Marks the file was attached to (empty = order-level). */
  marks: string[];
}

export const followupTag = (id: number) => `[CB-DRG-${id}]`;
/** Follow-up id from a reply subject ("Re: [CB-DRG-12] …"). */
export function followupIdOf(subject: string | null | undefined): number | null {
  const m = String(subject ?? '').match(/\[CB-DRG-(\d+)\]/i);
  return m ? Number(m[1]) : null;
}

const markList = (ms: string[]) => (ms.length > 12 ? `${ms.slice(0, 12).join(', ')} … (${ms.length} marks)` : ms.join(', '));

/** Subject + body of a follow-up. No prices, no rates – drawings only. */
export function followupMail(x: { id: number; kind: FollowupKind; poNumber: string; client: string | null; items: FollowupItem[]; files: FollowupFile[]; pendingSince: string; today: string; reminderNo: number }): { subject: string; body: string } {
  const days = pendingDays(x.pendingSince, x.today);
  const pend = `pending since ${dmy(x.pendingSince)} (${days} day${days === 1 ? '' : 's'})`;
  const rem = x.reminderNo > 1 ? `Reminder ${x.reminderNo - 1} – ` : '';
  if (x.kind === 'NOT_AVAILABLE') {
    const need = x.items.filter((it) => it.purpose !== 'REVALIDATE');
    const reval = x.items.filter((it) => it.purpose === 'REVALIDATE');
    const lines = need.map((it, i) => `${i + 1}. ${it.drawingNo ? `Approved drawing ${it.drawingNo}` : `Approved drawing / GA for ${it.item ?? 'the structures of this PO'}`}${it.item && it.drawingNo ? ` (${it.item})` : ''}${it.marks.length ? ` – marks ${markList(it.marks)}` : ''}${it.ourDrawings?.length ? ` – our drawing ${it.ourDrawings.join(', ')} for your approval` : ''}`);
    // Puja 25-12-2026: the COMPLETE set of the order goes – the approved drawings we hold are sent for re-validation.
    const rlines = reval.map((it, i) => `${i + 1}. ${it.drawingNo ?? 'Approved drawing'}${it.marks.length ? ` – marks ${markList(it.marks)}` : ''}`);
    if (rlines.length) lines.push('', 'Drawings we hold for the other marks of this PO (attached) – kindly re-validate that they are current:', ...rlines);
    return {
      subject: `${followupTag(x.id)} ${rem}Approved drawings required to start production – PO ${x.poNumber}`,
      body: [
        'Dear Sir / Madam,',
        '',
        `Against your PO ${x.poNumber}${x.client ? ` (${x.client})` : ''}, we need the following approved drawings to start production (${pend}):`,
        '',
        ...lines,
        '',
        'Kindly share the approved drawings (with the approval letter, if any) in reply to this mail.',
        '',
        'Regards,',
        'Puja Agarwal',
        'GM – R&D and Operations',
        'Laser Power & Infra Limited',
      ].join('\n'),
    };
  }
  const lines = x.files.map((f, i) => `${i + 1}. ${f.fileName}${f.marks.length ? ` – for marks ${markList(f.marks)}` : ''}`);
  return {
    subject: `${followupTag(x.id)} ${rem}Please confirm drawing no. / revision – PO ${x.poNumber}`,
    body: [
      'Dear Sir / Madam,',
      '',
      `Against your PO ${x.poNumber}${x.client ? ` (${x.client})` : ''}, we received the drawing(s) below (attached). Their drawing no. / revision is not clear to us (${pend}). Kindly confirm for each: the approved drawing no., its revision and the PO items it applies to.`,
      '',
      ...lines,
      '',
      'Regards,',
      'Puja Agarwal',
      'GM – R&D and Operations',
      'Laser Power & Infra Limited',
    ].join('\n'),
  };
}

/** Raw bytes attached in one mail (n8n webhook / Gmail limits, as the job-card mail): the rest are named only. */
export const FOLLOWUP_ATTACH_MAX_BYTES = 10 * 1024 * 1024;
export function attachPlan(files: FollowupFile[]): { attach: FollowupFile[]; named: FollowupFile[] } {
  const attach: FollowupFile[] = [];
  const named: FollowupFile[] = [];
  let total = 0;
  for (const f of files) {
    const n = f.sizeBytes ?? 0;
    if (f.sizeBytes !== null && total + n <= FOLLOWUP_ATTACH_MAX_BYTES) {
      attach.push(f);
      total += n;
    } else named.push(f);
  }
  return { attach, named };
}
