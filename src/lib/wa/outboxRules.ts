// One WhatsApp outbox for every trigger of the app (Puja 20-12-2026: "WhatsApp triggers sab app me hi inbuilt rakho").
// Pure rules (tests/waOutboxRules.test.ts):
// - staff messages only Mon–Sat 9 am – 7 pm IST and not on a company holiday (exec_settings CUTTING_REVIEW_HOLIDAYS);
//   Puja's own number and urgent alerts (machine stopped, sync failed) go at any time;
// - never to the sending number ("never message yourself") – such a row is BLOCKED_SELF;
// - Puja 20-12-2026 (21:34): a SEPARATE message for each item, numbered, tagged (@person) in the group the person is
//   in, with that person's pending items listed under it (itemText).

export const digits = (s: string | null | undefined) => {
  const d = String(s ?? '').replace(/\D/g, '');
  return d.length > 10 ? d.slice(-10) : d;
};

export function istParts(now: Date): { date: string; hour: number; dow: number } {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  return { date: ist.toISOString().slice(0, 10), hour: ist.getUTCHours(), dow: ist.getUTCDay() };
}

/** Staff hours: Mon–Sat 09:00–19:00 IST, not a listed company holiday (yyyy-mm-dd list). */
export function inStaffHours(now: Date, holidays: string): boolean {
  const p = istParts(now);
  if (p.dow === 0 || p.hour < 9 || p.hour >= 19) return false;
  return !String(holidays ?? '')
    .split(/[\s,;]+/)
    .includes(p.date);
}

export interface OutRow { id: number; kind: string; toNumber: string | null; toName: string | null; body: string; urgent: boolean }

export type Decision = { send: OutRow[]; to: string; text: string } | { hold: OutRow[]; to: string; why: string } | { block: OutRow[]; to: string; why: string };

/**
 * What to do with the queued rows now: grouped by number; earlier = items already sent to that number and not done
 * (shown once, under "Still pending from earlier"). `bossNumbers` (Puja) are not bound to staff hours.
 */
export function planFlush(
  rows: OutRow[],
  earlier: Map<string, string[]>,
  o: { now: Date; holidays: string; fromNumbers: string[]; bossNumbers: string[]; maxItems?: number; anyTime?: boolean },
): Decision[] {
  // Puja 23-12-2026: the app's (AI Team) number sends only in the set slot; anyTime only when WA_STAFF_HOURS_ONLY = false.
  const staffOk = o.anyTime ? true : inStaffHours(o.now, o.holidays);
  const from = new Set(o.fromNumbers.map(digits).filter(Boolean));
  const boss = new Set(o.bossNumbers.map(digits).filter(Boolean));
  const groups = new Map<string, OutRow[]>();
  for (const r of rows) {
    const k = digits(r.toNumber);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out: Decision[] = [];
  for (const [to, g] of groups) {
    if (!to || to.length < 10) {
      out.push({ block: g, to, why: 'no mobile number' });
      continue;
    }
    if (from.has(to)) {
      out.push({ block: g, to, why: 'sending number – never message yourself' });
      continue;
    }
    const urgent = g.filter((r) => r.urgent);
    const normal = g.filter((r) => !r.urgent);
    const canNormal = staffOk || boss.has(to);
    const send = canNormal ? g : urgent;
    if (!canNormal && normal.length) out.push({ hold: normal, to, why: 'Pending – office hours (Mon–Sat 9 am – 7 pm, not holidays)' });
    if (!send.length) continue;
    out.push({ send, to, text: combinedText(send, canNormal ? earlier.get(to) ?? [] : [], o.maxItems ?? 25) });
  }
  return out;
}

/** One message: a single new item as it is; several = numbered list; then the earlier items still open. */
export function combinedText(rows: OutRow[], earlier: string[], maxItems = 25): string {
  const items = rows.map((r) => r.body.trim());
  const old = earlier.filter((e) => !items.includes(e.trim()));
  if (items.length === 1 && !old.length) return items[0];
  const list = (xs: string[]) => xs.slice(0, maxItems).map((x, i) => `${i + 1}. ${x.replace(/\n+/g, '\n   ')}`).concat(xs.length > maxItems ? [`… and ${xs.length - maxItems} more in the Ceebuild app`] : []);
  const parts = [`Ceebuild app – ${items.length} new item(s)${old.length ? ` + ${old.length} still pending` : ''}:`, ...list(items)];
  if (old.length) parts.push('', 'Still pending from earlier:', ...list(old));
  return parts.join('\n');
}

/** One group message per item: "#id · @9198…(Name)", the item, then the person's other open items. */
export interface RoutePerson { name: string; mobile: string }

/** "Abhijit:98xxxxxxxx | Pandeyji:97xxxxxxxx" -> doer + via (Puja 20-12-2026: stock check by Abhijit via Pandeyji). */
export function parseRoute(v: string | null | undefined): RoutePerson[] {
  return String(v ?? '')
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const [name, mob] = x.split(':');
      return { name: (name ?? '').trim(), mobile: digits(mob) };
    })
    .filter((p) => p.name);
}

const at = (mobile: string) => (mobile.length === 10 ? `91${mobile}` : mobile);

const REMINDER_HEAD = 'Reminder – still open: ';

/**
 * Kinds that get no "Reminder – still open" from the outbox (exec_settings WA_NO_REMIND_KINDS): they remind by their own
 * rule (the person got both) or are information nothing closes (re-sent every day for ever). SCRAP_VOICE is sent by
 * its own job, so it is never re-queued whatever the setting.
 */
export const noRemindKinds = (v: string | null | undefined) => [...new Set(['SCRAP_VOICE', ...String(v ?? '').split(/[\s,;]+/).filter(Boolean)])];

/** Group message without a person ("#id", tags, text): a re-send says "Reminder" – it went as an unmarked second copy. */
export const groupItemText = (r: { id: number; body: string }, tagLine: string, reminder: boolean) => `${reminder ? REMINDER_HEAD : ''}#${r.id}\n${tagLine}${r.body.trim()}`;

export function itemText(
  r: { id: number; body: string; toNumber: string | null; toName: string | null },
  pending: { id: number; body: string }[],
  tag: boolean,
  o: { route?: RoutePerson[]; reminder?: boolean; info?: boolean } = {},
): string {
  const n = String(r.toNumber ?? '').replace(/\D/g, '');
  const tagOf = (p: RoutePerson) => (tag && p.mobile.length >= 10 ? `@${at(p.mobile)} (${p.name})` : p.name);
  const who = o.route?.length
    ? o.route.map(tagOf).join(' via ')
    : tag && n
      ? `@${n.length === 10 ? `91${n}` : n}${r.toName ? ` (${r.toName})` : ''}`
      : (r.toName ?? '');
  const others = o.info ? [] : pending.filter((p) => p.id !== r.id);
  const head = `${o.reminder ? REMINDER_HEAD : ''}#${r.id}${who ? ` · ${who}` : ''}`;
  const tail = others.length
    ? ['', `Pending with you (${others.length}):`, ...others.slice(0, 15).map((p) => `#${p.id} ${p.body.split('\n')[0].slice(0, 90)}`), ...(others.length > 15 ? [`… and ${others.length - 15} more`] : [])]
    : [];
  // Information (AI alert, digest …): nothing to do, so no pending list and no "reply when done" (Puja 25-12-2026).
  if (o.info) return [head, r.body.trim()].join('\n');
  return [head, r.body.trim(), ...tail, '', `Reply to this message or with #${r.id} when done.`].join('\n');
}

/** A WhatsApp reply closes the item it quotes, or the "#id" it names. */
export function replyTargets(text: string): number[] {
  return [...String(text ?? '').matchAll(/#(\d{1,9})\b/g)].map((m) => Number(m[1]));
}

/** Which group an item goes to (factory work → factory group, the rest → office group); null = personal message. */
export function groupFor(kind: string, groups: { factory: string; office: string }, personalKinds: string[]): string | null {
  if (personalKinds.includes(kind)) return null;
  const factory = /FACTORY|MACHINE|HOURLY|CALIBRATION|STOCK_CHECK|YARD|SCRAP|STAGE|QC|PART_DRAWING/i.test(kind);
  return (factory ? groups.factory : groups.office) || null;
}
