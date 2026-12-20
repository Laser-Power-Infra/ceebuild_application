import 'server-only';

// Puja 20-12-2026: "lanarsy ka PO ... ref no se ... info k mail pr" (n8n / app mailbox = info@ceebuildcompany.com).
// Search the info@ mailbox (read-only) for Lanarsy PO 72 (LIL/SBPDCL/RDSS/GI Fabrication Material/2025-26/072),
// list the mails and keep the PO copies in S3 (prefix legacy-po/lanarsy-072). Nothing booked.

export async function lanarsy072(): Promise<string[]> {
  const out: string[] = [];
  // The info@ mails are in the company mail archive (email portal API, the same source n8n reads).
  const { mailDbConfigured, searchMailThreads } = await import('@/lib/mailDb');
  if (mailDbConfigured()) {
    for (const q of ['2025-26/072', 'PO.72', 'PO-72', 'Lanarsy PO 72', 'GI Fabrication-CeeBuild-28.03.26']) {
      const th = await searchMailThreads(q, 20).catch((e: Error) => { out.push(`archive ${q}: ${e.message}`); return []; });
      out.push(`archive "${q}": ${th.length}`);
      for (const t of th.slice(0, 8)) out.push(`THREAD ${t.date ?? ''} | ${(t.sender ?? '').slice(0, 40)} | ${(t.subject ?? '').slice(0, 80)} | files: ${t.files.map((f) => `${f.name} ${f.link ?? ''}`).join(', ').slice(0, 300) || '–'}`);
    }
  } else out.push('mail archive not configured');
  const { mailboxConfigured, searchMailbox, downloadAttachment } = await import('@/lib/mailbox');
  if (!mailboxConfigured()) { out.push('Gmail API mailbox not connected'); return out; }
  const { archiveFile } = await import('@/lib/s3');
  const qs = ['"2025-26/072"', 'lanarsy "PO.72"', 'lanarsy "PO-72"', 'lanarsy "PO No. 72"', 'lanarsy "purchase order" before:2026/05/01 has:attachment', 'from:lanarsy has:attachment before:2026/05/01'];
  const seen = new Map<string, Awaited<ReturnType<typeof searchMailbox>>[number]>();
  for (const q of qs) {
    const r = await searchMailbox(q).catch((e: Error) => { out.push(`search ${q}: ${e.message}`); return []; });
    out.push(`search ${q}: ${r.length}`);
    for (const m of r) seen.set(m.id, m);
  }
  const list = [...seen.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const m of list.slice(0, 15)) {
    out.push(`MAIL ${m.date} | ${m.from.slice(0, 50)} | ${m.subject.slice(0, 90)} | att: ${m.attachments.map((a) => a.fileName).join(', ') || '–'}`);
  }
  let kept = 0;
  for (const m of list) {
    if (!/72|072/.test(m.subject + ' ' + m.attachments.map((a) => a.fileName).join(' '))) continue;
    for (const a of m.attachments) {
      if (!/pdf|sheet|excel/i.test(a.mimeType + a.fileName)) continue;
      const buf = await downloadAttachment(a.messageId, a.attachmentId).catch(() => null);
      if (!buf) continue;
      const key = await archiveFile('legacy-po/lanarsy-072', a.fileName, buf, a.mimeType).catch(() => null);
      if (key) { kept++; out.push(`KEPT ${a.fileName} (${Math.round(buf.length / 1024)} kB) -> s3 ${key}`); }
    }
  }
  out.push(`PO copies kept: ${kept}`);
  return out;
}
