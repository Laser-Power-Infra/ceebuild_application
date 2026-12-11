import 'server-only';
import { UserError } from '@/lib/actionResult';

/**
 * Read-only access to the orders mailbox (info@ceebuildcompany.com) through the Gmail API, so a
 * PO can be picked straight from the mail instead of being downloaded and uploaded (M15).
 *
 * Server environment only:
 *   GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET  - Google OAuth client (Desktop app)
 *   GMAIL_REFRESH_TOKEN                    - from `npm run gmail-auth` signed in as the mailbox
 *   GMAIL_MAILBOX                          - shown in the UI, e.g. info@ceebuildcompany.com
 * Scope gmail.readonly: the dashboard can never send, delete or change mail.
 */

const env = (k: string) => (process.env[k] || '').replace(/^["']|["']$/g, '').trim();
export const mailboxConfigured = () => !!(env('GMAIL_CLIENT_ID') && env('GMAIL_CLIENT_SECRET') && env('GMAIL_REFRESH_TOKEN'));
export const mailboxName = () => env('GMAIL_MAILBOX') || 'info@ceebuildcompany.com';

let cached: { token: string; until: number } | null = null;

async function accessToken(): Promise<string> {
  if (!mailboxConfigured()) throw new UserError(`The ${mailboxName()} mailbox is not connected yet (GMAIL_* settings missing on the server). Upload the PO file instead.`);
  if (cached && cached.until > Date.now() + 60_000) return cached.token;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env('GMAIL_CLIENT_ID'),
      client_secret: env('GMAIL_CLIENT_SECRET'),
      refresh_token: env('GMAIL_REFRESH_TOKEN'),
      grant_type: 'refresh_token',
    }),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!res.ok || !j.access_token) throw new UserError(`Mailbox sign-in failed (${j.error_description || j.error || res.status}). Re-run "npm run gmail-auth".`);
  cached = { token: j.access_token, until: Date.now() + (j.expires_in ?? 3000) * 1000 };
  return cached.token;
}

/** Drive read access on the mailbox sign-in (`npm run gmail-auth -- --drive`, then GMAIL_DRIVE=on; scope drive.readonly). */
export const mailboxDriveEnabled = () => mailboxConfigured() && env('GMAIL_DRIVE') === 'on';
/** Short-lived access token of the mailbox sign-in for a Drive read (rule 245 sheet fallback); never logged. */
export async function mailboxDriveToken(): Promise<string> {
  if (!mailboxDriveEnabled()) throw new UserError(`Drive access on the ${mailboxName()} sign-in is not on (GMAIL_DRIVE=on after "npm run gmail-auth -- --drive").`);
  return accessToken();
}

async function gmail<T>(path: string): Promise<T> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
  if (!res.ok) throw new UserError(`Mailbox error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

interface GPart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { attachmentId?: string; size?: number; data?: string };
  parts?: GPart[];
}
interface GMessage {
  id: string;
  threadId: string;
  internalDate?: string;
  snippet?: string;
  payload?: GPart;
}

export interface MailAttachment {
  messageId: string;
  attachmentId: string;
  fileName: string;
  mimeType: string;
  size: number;
}
export interface MailItem {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  attachments: MailAttachment[];
  /** Plain text (paged search only). */
  text?: string;
}

const header = (p: GPart | undefined, name: string) => p?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? '';

function attachmentsOf(m: GMessage): MailAttachment[] {
  const out: MailAttachment[] = [];
  const walk = (p: GPart | undefined) => {
    if (!p) return;
    if (p.filename && p.body?.attachmentId) {
      out.push({ messageId: m.id, attachmentId: p.body.attachmentId, fileName: p.filename, mimeType: p.mimeType || 'application/octet-stream', size: p.body.size ?? 0 });
    }
    p.parts?.forEach(walk);
  };
  walk(m.payload);
  // Signature logos and inline images are noise.
  return out.filter((a) => !(/^image\//.test(a.mimeType) && a.size < 40_000));
}

function toItem(m: GMessage): MailItem {
  return {
    id: m.id,
    threadId: m.threadId,
    subject: header(m.payload, 'subject') || '(no subject)',
    from: header(m.payload, 'from'),
    date: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : '',
    snippet: m.snippet ?? '',
    attachments: attachmentsOf(m),
  };
}

/** Default search: mails with attachments that look like orders. */
export const DEFAULT_PO_QUERY = 'has:attachment (PO OR "purchase order" OR "work order" OR "order confirmation" OR LOA OR "revised purchase order") newer_than:180d';

/** Up to 25 matching mails, newest first, with their attachments. */
export async function searchMailbox(q: string): Promise<MailItem[]> {
  const query = q.trim() ? `has:attachment ${q.trim()}` : DEFAULT_PO_QUERY;
  const list = await gmail<{ messages?: { id: string }[] }>(`messages?maxResults=25&q=${encodeURIComponent(query)}`);
  const msgs = await Promise.all((list.messages ?? []).map((m) => gmail<GMessage>(`messages/${m.id}?format=full`)));
  return msgs.map(toItem).filter((m) => m.attachments.length > 0);
}

/** Every message of a thread (the BOM often comes a day after the PO in the same thread). */
export async function threadMails(threadId: string): Promise<MailItem[]> {
  const t = await gmail<{ messages?: GMessage[] }>(`threads/${encodeURIComponent(threadId)}?format=full`);
  return (t.messages ?? []).map(toItem);
}

export async function getMailMeta(messageId: string): Promise<MailItem> {
  return toItem(await gmail<GMessage>(`messages/${encodeURIComponent(messageId)}?format=full`));
}

/**
 * Attachment by file name. Gmail attachment ids are not stable between reads of the same message,
 * so the message is read again and the current id of the named file is used.
 */
export async function downloadAttachmentByName(messageId: string, fileName: string): Promise<{ data: Buffer; mimeType: string; fileName: string; subject: string }> {
  const m = await getMailMeta(messageId);
  const a = m.attachments.find((x) => x.fileName === fileName);
  if (!a) throw new UserError(`"${fileName}" is no longer in that mail.`);
  return { data: await downloadAttachment(messageId, a.attachmentId), mimeType: a.mimeType, fileName: a.fileName, subject: m.subject };
}

export async function downloadAttachment(messageId: string, attachmentId: string): Promise<Buffer> {
  const a = await gmail<{ data?: string; size?: number }>(`messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
  if (!a.data) throw new UserError('The attachment is empty.');
  return Buffer.from(a.data.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

/**
 * All matching mails (paged, up to `max`), newest first, with attachments – for the copy read-back (user 05-12-2026).
 * Mails without attachments are kept when their text may hold a Google Drive link.
 */
export async function searchMailboxPaged(q: string, max = 500): Promise<MailItem[]> {
  const ids: string[] = [];
  let page: string | undefined;
  do {
    const list = await gmail<{ messages?: { id: string }[]; nextPageToken?: string }>(`messages?maxResults=100&q=${encodeURIComponent(q)}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`);
    ids.push(...(list.messages ?? []).map((m) => m.id));
    page = list.nextPageToken;
  } while (page && ids.length < max);
  const out: MailItem[] = [];
  for (let i = 0; i < Math.min(ids.length, max); i += 10) {
    const batch = await Promise.all(ids.slice(i, i + 10).map((id) => gmail<GMessage>(`messages/${id}?format=full`)));
    out.push(...batch.map((m) => ({ ...toItem(m), text: textOf(m.payload) })));
  }
  return out;
}

/** Plain text of a message (text/plain parts, else text/html stripped) – for Drive links in the body. */
function textOf(p: GPart | undefined): string {
  if (!p) return '';
  const dec = (d?: string) => (d ? Buffer.from(d.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8') : '');
  if (p.mimeType === 'text/plain') return dec(p.body?.data);
  if (p.mimeType === 'text/html') return dec(p.body?.data).replace(/<a [^>]*href="([^"]+)"[^>]*>/gi, ' $1 ').replace(/<[^>]+>/g, ' ');
  return (p.parts ?? []).map(textOf).join('\n');
}

/**
 * A Google Drive file: with Drive read access on the mailbox sign-in (GMAIL_DRIVE=on after `npm run gmail-auth --
 * --drive`) through the Drive API, else the public download link. A private file without access = UserError
 * "Drive login required" (the record is then left for upload + scan).
 */
export async function driveDownload(fileId: string): Promise<{ data: Buffer; mimeType: string; fileName: string }> {
  const id = encodeURIComponent(fileId);
  if (env('GMAIL_DRIVE') === 'on') {
    const meta = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?fields=name,mimeType&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
    if (meta.ok) {
      const m = (await meta.json()) as { name?: string; mimeType?: string };
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
      if (res.ok) return { data: Buffer.from(await res.arrayBuffer()), mimeType: m.mimeType || res.headers.get('content-type') || 'application/octet-stream', fileName: m.name || `drive_${fileId}` };
    }
  }
  const res = await fetch(`https://drive.google.com/uc?export=download&id=${id}`, { redirect: 'follow' });
  const type = res.headers.get('content-type') || '';
  if (res.ok && !/text\/html/.test(type)) {
    const name = (res.headers.get('content-disposition') ?? '').match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)?.[1] ?? `drive_${fileId}`;
    return { data: Buffer.from(await res.arrayBuffer()), mimeType: type, fileName: decodeURIComponent(name) };
  }
  const html = res.ok ? await res.text() : '';
  const { parseDriveConfirm } = await import('@/lib/legacyFiles');
  const next = html ? parseDriveConfirm(html, fileId) : null;
  if (next) {
    const r2 = await fetch(next, { redirect: 'follow' });
    if (r2.ok && !/text\/html/.test(r2.headers.get('content-type') || '')) return { data: Buffer.from(await r2.arrayBuffer()), mimeType: r2.headers.get('content-type') || 'application/octet-stream', fileName: `drive_${fileId}` };
  }
  throw new UserError('Drive login required');
}
