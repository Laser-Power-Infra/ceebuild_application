export {};
// Order -> Mail threads: run the matcher over the mail archive for every open order (PO no., docket
// no., project in the subject, then client domains learnt from those threads). Saves the mappings
// (threads removed by hand stay removed, hand-set categories stay).
//   node --env-file=.env --conditions=react-server --import tsx scripts/map_order_mail_threads.ts [--dry]
import { prisma } from '../src/lib/prisma';
import { mapThreads, openOrderKeys, type ArchiveThreadInput } from '../src/modules/orderMails/server';
import { loadMatchOrders } from '../src/modules/orderMails/server/sync';
import { poPhrases, projectPhrase, addressesOf, type OrderKeys } from '../src/lib/orders/mailThreads';
import { scoreThread } from '../src/lib/orders/mailSync';
import { archiveConnection, queryThreads } from './mailArchive';

const dry = process.argv.includes('--dry');
const like = (s: string) => `%${s.replace(/[\\%_]/g, (m) => '\\' + m)}%`;

/** Raw search strings for SQL LIKE (the matcher then checks whole words). */
function terms(k: OrderKeys) {
  const out = new Set<string>([k.poNumber.trim()]);
  const last = k.poNumber.split(/[/\\]/).pop()?.trim() ?? '';
  if (poPhrases(k.poNumber).length > 1 && last) out.add(last);
  if (k.docketNo) out.add(k.docketNo.trim());
  return [...out].filter((s) => s.length >= 5);
}

async function run(keys: OrderKeys[], fetch: (k: OrderKeys) => Promise<ArchiveThreadInput[]>) {
  const all = new Map<string, ArchiveThreadInput>();
  for (const k of keys) for (const t of await fetch(k)) all.set(t.threadId, t);
  const threads = [...all.values()];
  if (dry) {
    // Rule 230 scoring: one clear order (PO / MC / docket no.) = would link; else would go to "Mails to confirm".
    const orders = await loadMatchOrders();
    const out = { threads: threads.length, wouldLink: {} as Record<number, number>, toConfirm: 0, none: 0 };
    for (const t of threads) {
      const m = scoreThread({ threadId: t.threadId, subject: t.subject ?? null, text: String(t.text ?? ''), fileNames: [], participants: addressesOf(t.sender, t.to, t.cc), lastDate: t.date ? new Date(String(t.date)) : null }, orders);
      if (m.kind === 'AUTO') out.wouldLink[m.link.orderId] = (out.wouldLink[m.link.orderId] ?? 0) + 1;
      else if (m.kind === 'CONFIRM') out.toConfirm++;
      else out.none++;
    }
    return out;
  }
  return mapThreads(threads, { source: 'AUTO', by: 'map_order_mail_threads' });
}

(async () => {
  const c = await archiveConnection();
  const keys1 = await openOrderKeys();
  console.log(`Open orders: ${keys1.length}`);
  // Pass 1: PO no. / docket no. anywhere, project words in the subject.
  const p1 = await run(keys1, async (k) => {
    const out: ArchiveThreadInput[] = [];
    for (const s of terms(k)) out.push(...(await queryThreads(c, `(subject LIKE ? OR attach_names LIKE ? OR body LIKE ?) LIMIT 300`, [like(s), like(s), like(s)])));
    const pp = projectPhrase(k.project)?.trim();
    if (pp) out.push(...(await queryThreads(c, `subject LIKE ? LIMIT 300`, [like(pp)])));
    return out;
  });
  console.log('Pass 1 (PO / docket / project):', JSON.stringify(p1));
  // Pass 2: client domains (contact e-mail + external domains of the threads mapped so far).
  const keys2 = dry ? keys1 : await openOrderKeys();
  const p2 = await run(keys2, async (k) => {
    const out: ArchiveThreadInput[] = [];
    for (const d of k.domains)
      out.push(...(await queryThreads(c, `(sender LIKE ? OR to_details LIKE ? OR cc_details LIKE ?) AND date >= ? LIMIT 300`, [like('@' + d), like('@' + d), like('@' + d), k.since ?? new Date(0)])));
    return out;
  });
  console.log('Pass 2 (client domains):', JSON.stringify(p2), 'domains:', JSON.stringify(Object.fromEntries(keys2.filter((k) => k.domains.length).map((k) => [k.orderId, k.domains]))));
  await c.end();
  const total = await prisma.orderMailThread.groupBy({ by: ['orderId'], where: { removed: false }, _count: true, orderBy: { orderId: 'asc' } });
  console.log('Threads per order now:', total.map((t) => `#${t.orderId}: ${t._count}`).join(', '));
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
