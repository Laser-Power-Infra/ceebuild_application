// A plain RFC 822 (.eml) copy of one client mail, used as the rework order's basis document when the
// mail is linked from the archive (the archive keeps the text, not the original .eml). Pure.

const fold = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

export function basisEml(m: { from: string; to?: string | null; cc?: string | null; date: Date; subject: string; body: string; source?: string | null }): string {
  const head = [
    `From: ${fold(m.from)}`,
    ...(m.to ? [`To: ${fold(m.to)}`] : []),
    ...(m.cc ? [`Cc: ${fold(m.cc)}`] : []),
    `Date: ${m.date.toUTCString().replace('GMT', '+0000')}`,
    `Subject: ${fold(m.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    ...(m.source ? [`X-Ceebuild-Source: ${fold(m.source)}`] : []),
  ];
  return `${head.join('\r\n')}\r\n\r\n${m.body.replace(/\r?\n/g, '\r\n')}\r\n`;
}
