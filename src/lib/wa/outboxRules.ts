// One WhatsApp outbox for every trigger of the app (Puja 20-12-2026: "WhatsApp triggers sab app me hi inbuilt rakho").
// Pure rules (tests/waOutboxRules.test.ts):
// - staff messages only Mon–Sat 9 am – 7 pm IST and not on a company holiday (exec_settings CUTTING_REVIEW_HOLIDAYS);
//   Puja's own number and urgent alerts (machine stopped, sync failed) go at any time;
// - never to the sending number ("never message yourself") – such a row is BLOCKED_SELF;
// - one message per person: everything queued for a number goes together, with the earlier items still not done
//   ("still pending from earlier") so the latest list is always in the last message.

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
  o: { now: Date; holidays: string; fromNumbers: string[]; bossNumbers: string[]; maxItems?: number },
): Decision[] {
  const staffOk = inStaffHours(o.now, o.holidays);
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
