// Accounts daily mailer (Puja 06-12-2026): ONE combined mail a day with every accounts item, e.g. "material received
// at the factory (Aanchal) – collect the bill and book it in Tally", repeated every day until it is booked (the list
// is rebuilt from the data each day, so a booked item drops out by itself). Pure: sections -> subject / html / text.

export interface MailItem {
  date: string | null;
  title: string;
  detail?: string | null;
  /** Days pending (from the document date). */
  days?: number | null;
  href?: string | null;
}
export interface MailSection {
  key: string;
  title: string;
  /** What Accounts has to do, in plain words. */
  action: string;
  items: MailItem[];
  /** One-line summary instead of rows (cash alert). */
  summary?: string | null;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dmy = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');

export const daysSince = (date: string | null, today: string) => (date ? Math.max(0, Math.round((Date.parse(today) - Date.parse(date.slice(0, 10))) / 86_400_000)) : null);

export function renderDailyMail(today: string, sections: MailSection[], maxRows = 40): { subject: string; html: string; text: string; count: number } {
  const live = sections.filter((s) => s.items.length || s.summary);
  const count = live.reduce((t, s) => t + (s.items.length || (s.summary ? 1 : 0)), 0);
  const subject = live.length
    ? `Accounts – daily list ${dmy(today)}: ${live.map((s) => `${s.items.length || 1} ${s.title.toLowerCase()}`).join(' · ')}`.slice(0, 250)
    : `Accounts – daily list ${dmy(today)}: nothing pending`;
  const rows = (s: MailSection) =>
    s.items
      .slice(0, maxRows)
      .map(
        (i) =>
          `<tr><td style="padding:3px 8px;border-bottom:1px solid #eee">${esc(dmy(i.date))}</td><td style="padding:3px 8px;border-bottom:1px solid #eee">${i.href ? `<a href="${esc(i.href)}">${esc(i.title)}</a>` : esc(i.title)}${i.detail ? `<br><span style="color:#666">${esc(i.detail)}</span>` : ''}</td><td style="padding:3px 8px;border-bottom:1px solid #eee;text-align:right;${(i.days ?? 0) > 7 ? 'color:#b91c1c;font-weight:bold' : ''}">${i.days != null ? `${i.days} d` : ''}</td></tr>`,
      )
      .join('');
  const html = [
    `<div style="font-family:Arial,sans-serif;font-size:13px">`,
    `<p>Daily accounts list – ${esc(dmy(today))}. Every item stays on this mail each day until it is done (booked in Tally / entered in the app).</p>`,
    ...live.map(
      (s) =>
        `<h3 style="margin:16px 0 4px">${esc(s.title)} (${s.items.length || 1})</h3><p style="margin:0 0 6px;color:#444">${esc(s.action)}</p>` +
        (s.summary ? `<p>${esc(s.summary)}</p>` : '') +
        (s.items.length ? `<table style="border-collapse:collapse;width:100%"><tr style="background:#f3f4f6"><th align="left" style="padding:3px 8px">Date</th><th align="left" style="padding:3px 8px">Item</th><th align="right" style="padding:3px 8px">Pending</th></tr>${rows(s)}</table>${s.items.length > maxRows ? `<p style="color:#666">… and ${s.items.length - maxRows} more in the app.</p>` : ''}` : ''),
    ),
    live.length ? '' : '<p>Nothing pending today.</p>',
    `</div>`,
  ].join('');
  const text = [
    `Daily accounts list – ${dmy(today)}`,
    ...live.map((s) => [`\n${s.title} (${s.items.length || 1}) – ${s.action}`, s.summary ?? '', ...s.items.slice(0, maxRows).map((i) => `- ${dmy(i.date)} ${i.title}${i.detail ? ` – ${i.detail}` : ''}${i.days != null ? ` (${i.days} d)` : ''}`)].filter(Boolean).join('\n')),
  ].join('\n');
  return { subject, html, text, count };
}
