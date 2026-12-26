// Offer follow-up + order acknowledgement (Puja 25-12-2026, voice) – pure logic (tests/offerFollowups.test.ts).
// Per sent offer: buyer WhatsApp right after the mail; next working day 11:00 IST mail "have you received…"; same day
// 16:00 IST mail "by when / delivery / payment terms"; the working day after, Arpan follows up by phone (one daily list);
// on the validity end day Arpan answers keep open (revised offer at today's rates) or close (Lost – no response).

export type FuStep = 'BUYER_WA' | 'MAIL_11' | 'MAIL_16' | 'ARPAN_WA' | 'VALIDITY_END';
export const FU_STEPS: FuStep[] = ['BUYER_WA', 'MAIL_11', 'MAIL_16', 'ARPAN_WA', 'VALIDITY_END'];

const IST = 5.5 * 3600000;
export function istParts(d: Date): { ymd: string; hour: number; dow: number } {
  const x = new Date(d.getTime() + IST);
  return { ymd: x.toISOString().slice(0, 10), hour: x.getUTCHours(), dow: x.getUTCDay() };
}
/** Next working day after `ymd` (Sunday off). */
export function nextWorkingDay(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  do d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() === 0);
  return d.toISOString().slice(0, 10);
}

/** Steps due now for one sent offer (not yet done), in order. */
export function dueSteps(sentAt: Date, now: Date, validTill: string, done: ReadonlySet<string>): FuStep[] {
  const t = istParts(now);
  const d1 = nextWorkingDay(istParts(sentAt).ymd);
  const d2 = nextWorkingDay(d1);
  const out: FuStep[] = [];
  if (!done.has('BUYER_WA')) out.push('BUYER_WA');
  const atOrAfter = (day: string, hour: number) => t.ymd > day || (t.ymd === day && t.hour >= hour);
  if (!done.has('MAIL_11') && atOrAfter(d1, 11)) out.push('MAIL_11');
  // The 16:00 mail only after the 11:00 one went (never two mails to the party in one run).
  if (!done.has('MAIL_16') && done.has('MAIL_11') && atOrAfter(d1, 16)) out.push('MAIL_16');
  if (!done.has('ARPAN_WA') && atOrAfter(d2, 9)) out.push('ARPAN_WA');
  if (!done.has('VALIDITY_END') && t.ymd >= validTill) out.push('VALIDITY_END');
  return out;
}

/** Fill {placeholders}; unknown / empty ones collapse with their line when the line has nothing else. */
export function fillText(tpl: string, v: Record<string, string | null | undefined>): string {
  return tpl
    .replace(/\\n/g, '\n')
    .split('\n')
    .map((line) => {
      let missing = false;
      const out = line.replace(/\{(\w+)\}/g, (_, k: string) => {
        const val = v[k];
        if (val === null || val === undefined || val === '') {
          missing = true;
          return '';
        }
        return val;
      });
      return missing && /\{\w+\}/.test(line) && !out.replace(/[\s:,.\-–]/g, '') ? null : out.replace(/ {2,}/g, ' ').trimEnd();
    })
    .filter((l): l is string => l !== null)
    .join('\n');
}

export const salutation = (name: string | null | undefined) => (name && name.trim() ? `Dear ${name.trim()},` : 'Dear Sir / Madam,');
