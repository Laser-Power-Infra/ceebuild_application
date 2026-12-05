// Copies read back from the mailbox (user 05-12-2026): outward invoices, e-way bills, LRs, galvanising and annealing
// ("ANIL") challans – mail attachments AND Google Drive links in the mail text – for the last 2 years by default.
// Each file is stored once (re-runs skip it), read once by OCR (cached per file hash), its weights checked by the
// rules, and linked to its record by invoice / challan no. (else to the order of the mail thread, listed to link by
// hand on Order trace). What cannot be read (Drive login required, not a PDF / photo) stays for upload + scan.
//
// DRY RUN (default) – downloads nothing, no AI call, lists what would be read: reports/mail-copies-<date>.xlsx
//   node --env-file=.env --conditions=react-server --import tsx scripts/read_mail_copies.ts [--from 2024-12-05] [--max 500]
// APPLY – after Puja approves the list (AI calls ≤ --limit):
//   ... --apply --by <admin username> [--limit 200]
// Mailbox: GMAIL_* (info@ceebuildcompany.com, read-only). Private Drive files need GMAIL_DRIVE=on (npm run gmail-auth -- --drive).
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import { MAIL_QUERIES, classifyCopy, driveLinksIn, matchRecord } from '../src/lib/registers/mailCopies';

const argv = process.argv.slice(2);
const arg = (k: string) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const apply = argv.includes('--apply');
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const from = arg('--from') ?? new Date(Date.now() - 2 * 365 * 86400_000).toISOString().slice(0, 10);
const max = Number(arg('--max') ?? 500);
const limit = Number(arg('--limit') ?? 200);

async function main() {
  const { prisma } = await import('../src/lib/prisma');
  const { mailboxConfigured, mailboxName, searchMailboxPaged, downloadAttachment, driveDownload } = await import('../src/lib/mailbox');
  const { copyStored, recordRefs, storeCopy, linkCopies } = await import('../src/modules/registers/server/dispatchDocs');
  if (!mailboxConfigured()) throw new Error('Mailbox not connected (GMAIL_* settings missing).');
  let user: { id: number; name: string } | null = null;
  if (apply) {
    const by = arg('--by');
    const u = by ? await prisma.user.findUnique({ where: { username: by } }) : null;
    if (!u || u.role !== 'Admin' || !u.isActive) throw new Error('--apply needs --by <active Admin username>.');
    user = { id: u.id, name: `system:mail-copies (${u.name})` };
  }
  const after = from.replace(/-/g, '/');
  // Mail thread → order (order_mail_threads, matched by PO / docket / project / domain).
  const threads = await prisma.orderMailThread.findMany({ where: { removed: false }, select: { threadId: true, orderId: true } });
  const T = new Map(threads.map((t) => [t.threadId, t.orderId]));

  type Item = { mail: string; thread: string; date: string; subject: string; file: string; kind: 'ATTACHMENT' | 'DRIVE'; attachmentId?: string; driveId?: string; driveUrl?: string; register: string; docType: string; orderId: number | null; sourceRef: string; result: string };
  const items: Item[] = [];
  const seenMail = new Set<string>();
  for (const q of MAIL_QUERIES) {
    const mails = await searchMailboxPaged(`${q.q} after:${after} (has:attachment OR drive.google.com)`, max);
    for (const m of mails) {
      if (seenMail.has(m.id)) continue;
      seenMail.add(m.id);
      const orderId = T.get(m.threadId) ?? null;
      for (const a of m.attachments) {
        const c = classifyCopy(m.subject, a.fileName);
        if (!c) continue;
        items.push({ mail: m.id, thread: m.threadId, date: m.date.slice(0, 10), subject: m.subject, file: a.fileName, kind: 'ATTACHMENT', attachmentId: a.attachmentId, register: c.register, docType: c.docType, orderId, sourceRef: `mail:${m.id}:${a.fileName}`, result: '' });
      }
      for (const d of driveLinksIn(m.text ?? '')) {
        const c = classifyCopy(m.subject, `DRIVE:${d.id}`);
        if (!c) continue;
        items.push({ mail: m.id, thread: m.threadId, date: m.date.slice(0, 10), subject: m.subject, file: `Drive ${d.id}`, kind: 'DRIVE', driveId: d.id, driveUrl: d.url, register: c.register, docType: c.docType, orderId, sourceRef: `drive:${d.id}`, result: '' });
      }
    }
  }
  for (const it of items) if (await copyStored(it.sourceRef)) it.result = 'ALREADY STORED – skipped';

  const write = (suffix: string) => {
    const wb = XLSX.utils.book_new();
    const n = (p: string) => items.filter((i) => i.result.startsWith(p)).length;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
      { Item: 'Mode', Value: apply ? 'APPLY' : 'DRY RUN – nothing downloaded, no AI call' },
      { Item: 'Mailbox', Value: mailboxName() },
      { Item: 'From', Value: from },
      { Item: 'Mails looked at', Value: seenMail.size },
      { Item: 'Files / Drive links found', Value: items.length },
      { Item: 'Already stored', Value: n('ALREADY') },
      { Item: 'Linked to a record', Value: n('LINKED') },
      { Item: 'Stored, to link by hand (Order trace)', Value: n('STORED') },
      { Item: 'Not read – upload + scan', Value: n('NOT READ') },
    ]), 'Summary');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(items.map((i) => ({ Date: i.date, Subject: i.subject, File: i.file, Source: i.kind === 'DRIVE' ? i.driveUrl : 'attachment', Register: i.register, Type: i.docType, 'Order (mail thread)': i.orderId ?? '', Result: i.result || (apply ? '' : 'WOULD READ') }))), 'Files');
    const f = arg('--out') ?? `reports/mail-copies-${today}${suffix}.xlsx`;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    XLSX.writeFile(wb, f);
    return f;
  };
  if (!apply) {
    console.log(`DRY RUN – ${items.length} files / Drive links in ${seenMail.size} mails (${items.filter((i) => !i.result).length} new). Report: ${write('')}`);
    return;
  }

  const recs = await recordRefs();
  let calls = 0;
  for (const it of items) {
    if (it.result) continue;
    if (calls >= limit) {
      it.result = `NOT READ – over --limit ${limit} (next run)`;
      continue;
    }
    try {
      let buf: Buffer;
      let name = it.file;
      if (it.kind === 'DRIVE') {
        const d = await driveDownload(it.driveId!);
        buf = d.data;
        name = /\.[a-z0-9]{2,5}$/i.test(d.fileName) ? d.fileName : `${d.fileName}.${/pdf/.test(d.mimeType) ? 'pdf' : /png/.test(d.mimeType) ? 'png' : 'jpg'}`;
      } else buf = await downloadAttachment(it.mail, it.attachmentId!);
      calls++;
      const up = await storeCopy({ orderId: it.orderId, register: it.register as never, docType: it.docType, name, buf, source: 'MAILBOX', gmailMessageId: it.mail, driveUrl: it.driveUrl ?? null, sourceRef: it.sourceRef }, user!);
      const m = matchRecord({ invoiceNo: up.extract?.invoiceNo, challanNo: up.extract?.challanNo, partyChallanNo: up.extract?.partyChallanNo }, it.register as never, it.orderId ? recs.filter((r) => r.orderId === it.orderId || r.orderId === null) : recs);
      if (m.rec) {
        await linkCopies(m.rec.register as never, m.rec.id, [up.docId], up.lines, user!);
        it.result = `LINKED – ${m.rec.register} #${m.rec.id} (${m.why})${up.cached ? ', OCR cached' : ''}`;
      } else it.result = `STORED – ${m.why}${up.note ? `; ${up.note}` : ''}`;
    } catch (e) {
      it.result = `NOT READ – ${(e as Error).message} (upload + scan on Order trace)`;
    }
  }
  console.log(`APPLIED – ${calls} file(s) read. Report: ${write('-apply')}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
