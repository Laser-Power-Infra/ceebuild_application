// First rework order (Puja Agarwal 30-11-2026, correction: parent = UA25Y-00013, not UA25Y-00005).
// Parent: PO UA25Y-00013 dt 07-03-2026 (Stay sets and GI pipe earthing, RDSS Sasaram, MC M326Y-016),
// Laser Power & Infra Limited (Bihar – RDSS Sasaram / SBPDCL). Reason: thread mismatch (Durgapada
// Maity's mails 23-10, 19-11, 28-11-2026). Basis = the latest client message of the archive thread
// "Urgent: Thread Mismatch in Nut and Bolt Materials for Stay Sets at Adhaura Store" (read with
// scratch/mailq.ts into a JSON file, passed as --thread <file>); without it: "basis mail to be attached".
//
//   node --env-file=.env --conditions=react-server --import tsx scripts/rework_sasaram_3011.ts [--thread out.json] [--dry]
//
// Idempotent: does nothing when the parent already has a rework order with this reason.
import fs from 'fs';

const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const PARENT_PO = 'UA25Y-00013';
const REASON = 'Thread mismatch – the nuts do not fit the stay rods and eye bolts (Durgapada Maity, Laser, mails of 23-10, 19-11 and 28-11-2026, thread "Urgent: Thread Mismatch in Nut and Bolt Materials for Stay Sets at Adhaura Store"). Material returned from Adhaura Store against RDSS Sasaram.';

/** The latest message written by the client (laserpowerinfra.com) in the archive thread body. */
function latestClientMessage(row: { thread_id: string; subject: string; body: string }) {
  const parts = [...row.body.matchAll(/--- Message (\d+) From: (.*) ---/g)].map((m) => ({ n: Number(m[1]), from: m[2].trim(), at: m.index! }));
  const own = (f: string) => /laserpowerinfra\.com/i.test(f) && !/souvik@/i.test(f);
  const pick = [...parts].reverse().find((p) => own(p.from));
  if (!pick) return null;
  const next = parts.find((p) => p.at > pick.at);
  let text = row.body.slice(pick.at, next ? next.at : undefined).replace(/^--- Message .*---\s*/, '');
  text = text.split(/\nOn (Mon|Tue|Wed|Thu|Fri|Sat|Sun), /)[0].trim();
  return { from: pick.from, text };
}

async function main() {
  const { prisma } = await import('../src/lib/prisma');
  const { createRework } = await import('../src/modules/rework/server/service');
  const parent = await prisma.order.findUnique({ where: { poNumber: PARENT_PO } });
  if (!parent) {
    const lg = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM lg_order WHERE row_data::text ILIKE '%${PARENT_PO}%'`).catch(() => [{ n: -1 }]);
    console.log(`Parent ${PARENT_PO} is not in orders (legacy lg_order rows mentioning it: ${lg[0]?.n}). No fake parent is created.`);
    process.exit(1);
  }
  const done = await prisma.reworkOrder.findFirst({ where: { parentOrderId: parent.id, reason: REASON } });
  if (done) {
    console.log(`Already created: ${done.reworkNo} (order #${done.orderId}, rework #${done.id}).`);
    process.exit(0);
  }
  let mail = null;
  const tf = arg('--thread');
  if (tf && fs.existsSync(tf)) {
    const rows = JSON.parse(fs.readFileSync(tf, 'utf8')) as { thread_id: string; subject: string; body: string }[];
    const row = rows[0];
    const m = row ? latestClientMessage(row) : null;
    if (m) {
      // Durgapada Maity, Sat 28 Nov 2026 3:46 PM IST (message 4 of the thread; message 5 forwards it).
      const date = new Date('2026-11-28T15:46:00+05:30');
      mail = {
        threadId: row.thread_id,
        subject: 'Re: Urgent: Thread Mismatch in Nut and Bolt Materials for Stay Sets at Adhaura Store',
        from: m.from,
        to: 'Satya. Nayak <satya.nayak@ceebuildcompany.com>',
        cc: 'Ceebuild Info <info@ceebuildcompany.com>, Souvik Paul <souvik@laserpowerinfra.com>, Samrat Dey <samrat.dey@laserpowerinfra.com>, Ceebuild Factory <factory@ceebuildcompany.com>',
        date,
        body: m.text,
      };
    }
  }
  const u = (await prisma.user.findFirst({ where: { OR: [{ username: { contains: 'minmoy', mode: 'insensitive' } }, { name: { contains: 'minmoy', mode: 'insensitive' } }] } })) ?? (await prisma.user.findFirst({ where: { role: 'Admin' }, orderBy: { id: 'asc' } }));
  if (!u) throw new Error('no user to record the entry');
  const user = { id: u.id, username: u.username, name: `${u.name ?? u.username} (rework entry, Puja 30-11)`, role: 'Admin' } as import('../src/lib/auth/server').AuthUser;
  const input = {
    parentOrderId: parent.id,
    reason: REASON,
    items: [
      { markNo: 'SR', item: 'Stay rods', nos: 4000, kgEach: 2.848, note: 'with 3 nuts each' },
      { markNo: 'EB', item: 'Eye bolts', nos: 500, kgEach: 0.86, note: 'with 2 nuts each' },
    ],
    operation: 'Re-threading to M16 x 2 to match the nuts',
    whereDone: 'TO_CONFIRM',
    whereNote: 'Job work at Bhabua (trial with new 16 x 2 dies pending) or in-house – Satya to confirm',
    status: 'AWAITING_RETURN',
    statusNote: 'Awaiting return of material from Adhaura Store; die trial result (Bhabua) pending' + (mail ? '' : '; basis mail to be attached'),
    orderDate: '2026-11-28',
  };
  if (process.argv.includes('--dry')) {
    console.log(JSON.stringify({ parent: { id: parent.id, po: parent.poNumber }, input, basis: mail ? { ...mail, body: `${mail.body.slice(0, 300)}…` } : 'basis mail to be attached' }, null, 1));
    process.exit(0);
  }
  const r = await createRework(input, user, { mail });
  console.log(JSON.stringify({ ...r, basis: mail ? `archive thread ${mail.threadId}` : 'basis mail to be attached' }));
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
