// Client query follow-ups (Puja 21-12-2026, LCC PO 42008150): pure rules + message text. The app's WhatsApp number
// re-sends the points still pending to the client's group every interval (staff hours only) until all are answered.

export type FollowupItem = { key: string; text: string; askedOn?: string | null; askedTo?: string | null; answeredOn?: string | null; answer?: string | null };
export type FollowupRow = {
  title: string;
  greeting: string | null;
  closingNote: string | null;
  items: FollowupItem[];
  intervalHours: number;
  status: string;
  lastSentAt: Date | null;
  sendCount: number;
};

/** Items from the stored JSON; anything malformed is dropped, keys filled a, b, c … when missing. */
export function parseItems(raw: unknown): FollowupItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as { text?: unknown }).text === 'string' && !!String((x as { text: string }).text).trim())
    .map((x, i) => ({
      key: String(x.key ?? '').trim() || String.fromCharCode(97 + (i % 26)),
      text: String(x.text).trim(),
      askedOn: (x.askedOn as string) ?? null,
      askedTo: (x.askedTo as string) ?? null,
      answeredOn: (x.answeredOn as string) ?? null,
      answer: (x.answer as string) ?? null,
    }));
}

export const pendingItems = (items: FollowupItem[]) => items.filter((i) => !i.answeredOn);

/** Due = OPEN, something pending, and at least intervalHours since the last send (5 min early allowed for the hourly tick). */
export function isDue(row: Pick<FollowupRow, 'status' | 'items' | 'intervalHours' | 'lastSentAt'>, now: Date): boolean {
  if (row.status !== 'OPEN' || !pendingItems(row.items).length) return false;
  if (!row.lastSentAt) return true;
  const hrs = Math.max(1, row.intervalHours || 1);
  return now.getTime() - row.lastSentAt.getTime() >= hrs * 3600_000 - 5 * 60_000;
}

const dm = (ymd: string | null | undefined) => {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}/.test(ymd)) return null;
  const d = new Date(`${ymd.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

/** Days since the earliest pending point was asked (IST date of now). */
export function daysWaiting(items: FollowupItem[], now: Date): number | null {
  const asked = pendingItems(items).map((i) => i.askedOn).filter((d): d is string => !!d && /^\d{4}-\d{2}-\d{2}/.test(d)).sort()[0];
  if (!asked) return null;
  const today = new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${asked.slice(0, 10)}T00:00:00Z`)) / 86_400_000));
}

/** The reminder text; null when nothing is pending. Tags go as "@91…" so WhatsApp highlights them. */
export function followupText(row: FollowupRow, mentions: string[], now: Date): string | null {
  const pend = pendingItems(row.items);
  if (!pend.length) return null;
  const n = row.sendCount + 1;
  const waited = daysWaiting(row.items, now);
  const done = row.items.length - pend.length;
  const lines = pend.map((i) => {
    const asked = [dm(i.askedOn) ? `asked ${dm(i.askedOn)}` : null, i.askedTo || null].filter(Boolean).join(' – ');
    return `(${i.key}) ${i.text}${asked ? `\n     _${asked}_` : ''}`;
  });
  return [
    `*Reminder ${n} – ${row.title}*`,
    mentions.length ? mentions.map((m) => `@${m}`).join(' ') : null,
    `${row.greeting ? `${row.greeting}, ` : ''}the following point${pend.length > 1 ? 's are' : ' is'} still awaiting your reply${waited ? ` (${waited} day${waited > 1 ? 's' : ''})` : ''}:`,
    ...lines,
    done ? `_${done} of ${row.items.length} answered – thank you._` : null,
    row.closingNote || null,
    `_Auto reminder from Ceebuild every ${row.intervalHours} h till answered._`,
  ]
    .filter((x): x is string => !!x)
    .join('\n');
}

/** Mobile numbers from the comma / space list, digits only, 10-digit Indian numbers get 91. */
export function mentionList(raw: string | null | undefined): string[] {
  return String(raw ?? '')
    .split(/[,;\n]+/)
    .map((x) => x.replace(/\D/g, ''))
    .filter((x) => x.length >= 10)
    .map((x) => (x.length === 10 ? `91${x}` : x));
}

/** Items typed one per line ("text | asked on | asked to"), for a new follow-up. */
export function itemsFromLines(text: string, askedOn: string, askedTo: string): FollowupItem[] {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l, i) => {
      const [t, on, to] = l.split('|').map((s) => s.trim());
      return { key: String.fromCharCode(97 + (i % 26)), text: t.replace(/^\(?[a-z0-9]{1,2}[).]\s*/i, ''), askedOn: on || askedOn || null, askedTo: to || askedTo || null, answeredOn: null, answer: null };
    })
    .filter((i) => i.text);
}

export interface GroupMsg { fromMe: boolean; senderName: string | null; body: string | null; kind: string; sentAt: Date | null }

/**
 * Has the client written in the group since our last reminder (Puja 25-12-2026: no reminder once they have answered)? Any
 * message that is not ours, not from our own people (names) and not a reaction / deletion counts; the latest is returned.
 */
export function clientReply(msgs: GroupMsg[], since: Date, ourPeople: string[]): GroupMsg | null {
  const ours = ourPeople.map((n) => n.trim().toLowerCase()).filter((n) => n.length >= 4);
  const hit = msgs.filter((m) => {
    if (m.fromMe || !m.sentAt || m.sentAt <= since || ['reaction', 'deleted', 'other'].includes(m.kind)) return false;
    const n = (m.senderName ?? '').trim().toLowerCase();
    return !(n && ours.some((o) => n === o || n.startsWith(`${o} `) || o.startsWith(`${n} `)));
  });
  return hit.sort((a, b) => b.sentAt!.getTime() - a.sentAt!.getTime())[0] ?? null;
}
