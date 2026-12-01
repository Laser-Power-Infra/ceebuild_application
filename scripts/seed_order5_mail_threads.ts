export {};
// Order #5 (PO 42008150, LCC Chheligada): the mail threads Puja listed on 01-12-2026 (M14 mail 9).
// Details (subject, people, dates) are read from the mail archive. Re-runnable; categories set here
// count as hand-set (the matcher does not change them).
//   node --env-file=.env --conditions=react-server --import tsx scripts/seed_order5_mail_threads.ts
import { prisma } from '../src/lib/prisma';
import { addKnownThread } from '../src/modules/orderMails/server';
import type { ThreadCategory } from '../src/lib/orders/mailThreads';
import { archiveConnection, queryThreads } from './mailArchive';

const PO = '42008150';
const KNOWN: { threadId: string; category: ThreadCategory; note: string }[] = [
  { threadId: '1a21121d78f1b023', category: 'PO/Order', note: 'Main client thread (order confirmation, QAP Rev 2/Rev 3, item-wise drawings)' },
  { threadId: '19fefb73e59dc74d', category: 'Enquiry/Offer', note: 'Enquiry and quotation' },
  { threadId: '1a05826d2395240d', category: 'Drawings', note: 'BOM in our format' },
  { threadId: '1a0f64e8931020b5', category: 'PO/Order', note: 'Order confirmation, forwarded to Satya' },
  { threadId: '1a21c9ed05a580c4', category: 'Inspection', note: 'Pending QAP / inspection date, forwarded to Satya' },
  { threadId: '1a2215149c7b782c', category: 'QAP', note: 'QAP review with Satya' },
  { threadId: '1a231954365eafb2', category: 'QAP', note: 'Signed and stamped QAP (Arpan)' },
];

(async () => {
  const order = await prisma.order.findUnique({ where: { poNumber: PO }, select: { id: true } });
  if (!order) throw new Error(`Order with PO ${PO} not found`);
  const c = await archiveConnection();
  const found = await queryThreads(c, `thread_id IN (${KNOWN.map(() => '?').join(',')})`, KNOWN.map((k) => k.threadId));
  await c.end();
  for (const k of KNOWN) {
    const t = found.find((f) => f.threadId === k.threadId) ?? { threadId: k.threadId };
    const r = await addKnownThread(order.id, t, { category: k.category, note: k.note, source: 'SEED', by: 'Puja Agarwal (mail 01-12-2026)' });
    console.log(k.threadId, r, t.subject ?? '(not in archive)');
  }
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
