import 'server-only';
import { prisma } from '@/lib/prisma';
import { pickPoCopy, poKey } from '@/lib/orders/poCopyPick';

// PO copy finder (Puja 06-12-2026, rules in src/lib/orders/poCopyPick.ts): every live order without a PO copy is
// searched in the mailbox (info@, read-only) by its PO no. (and its Tally / order-ref aliases); the copy found by the
// rules is stored in S3 and attached as the order's PO document (source MAILBOX), logged in edit_logs. Runs from the
// in-app scheduler (job "po-copy-finder") and can be run by hand on /admin/scheduler. No AI.

const BY = 'PO copy finder (automatic)';

export async function runPoCopyFinder(opts: { max?: number } = {}) {
  const { mailboxConfigured, searchMailbox, downloadAttachmentByName } = await import('@/lib/mailbox');
  if (!mailboxConfigured()) return { skipped: 'Mailbox not connected (GMAIL_* settings missing)' };
  const { archiveFile } = await import('@/lib/s3');
  const max = opts.max ?? 60;
  const orders = await prisma.order.findMany({
    where: { cancelStatus: null, documents: { none: { kind: 'PO', s3Key: { not: null } } } },
    select: { id: true, poNumber: true },
    orderBy: { id: 'desc' },
  });
  const aliases = await prisma.$queryRaw<{ order_id: number; alias: string }[]>`SELECT order_id, alias FROM order_ref_aliases`.catch(() => [] as { order_id: number; alias: string }[]);
  const attached: { orderId: number; po: string; file: string; why: string }[] = [];
  const notFound: string[] = [];
  let searched = 0;
  // Up to `max` searches a run; the start moves every day so older orders get their turn too.
  const dayNo = Math.floor(Date.now() / 86400000);
  const start = orders.length ? (dayNo * max) % orders.length : 0;
  const queue = [...orders.slice(start), ...orders.slice(0, start)];
  for (const o of queue) {
    if (searched >= max) break;
    const nos = [...new Set([o.poNumber, ...aliases.filter((a) => a.order_id === o.id).map((a) => a.alias)].map((x) => String(x).replace(/\s+R\d+$/i, '').trim()).filter((x) => poKey(x).length >= 6))];
    if (!nos.length) continue;
    let done = false;
    for (const no of nos) {
      searched++;
      const mails = await searchMailbox(`"${no}"`).catch(() => []);
      const pick = pickPoCopy(no, mails.map((m) => ({ messageId: m.id, subject: m.subject, date: m.date, snippet: m.snippet, attachments: m.attachments.map((a) => ({ fileName: a.fileName, mimeType: a.mimeType })) })));
      if (!pick) continue;
      const file = await downloadAttachmentByName(pick.messageId, pick.fileName);
      const s3Key = await archiveFile(`orders/${o.id}/po`, file.fileName, file.data, file.mimeType);
      if (!s3Key) return { skipped: 'File storage (S3) not configured', attached };
      const doc = await prisma.orderDocument.create({
        data: { orderId: o.id, kind: 'PO', fileName: file.fileName, s3Key, mimeType: file.mimeType, sizeBytes: file.data.length, source: 'MAILBOX', gmailMessageId: pick.messageId, uploadedByName: BY },
      });
      await prisma.editLog.create({
        data: { tableName: 'order_documents', recordId: doc.id, fieldName: 'PO_COPY', oldValue: 'NONE (no PO copy on the order)', newValue: JSON.stringify({ order: o.poNumber, file: file.fileName, mail: file.subject, date: pick.date, why: pick.why }), userId: null, userName: BY },
      });
      attached.push({ orderId: o.id, po: o.poNumber, file: file.fileName, why: pick.why });
      done = true;
      break;
    }
    if (!done) notFound.push(o.poNumber);
  }
  return { ordersWithoutCopy: orders.length, searched, attached: attached.length, details: attached, notFoundSample: notFound.slice(0, 20) };
}
