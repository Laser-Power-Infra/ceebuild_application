import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';

// Puja 26-12-2026 ("Satya, Abhijit, Tanmoy, Pandeyji, Souren ki WhatsApp ki tracking din mein do baar Evolution ke through
// kar do, jisse koi confusion ho to time se clear kar sako"): twice a day the app pulls the latest messages from the WhatsApp
// server (Evolution), takes those of the factory people named in exec setting STAFF_WA_TRACK (default these five) since the
// last run, books a cutting report the same way as a card photo (card lines, duplicates skipped, unknown marks → query),
// and sends Puja one digest: what was booked, the questions / problems they raised (to be answered), and the rest in short.

const sql = Prisma.sql;
const DEFAULT_PEOPLE = 'Satya,Abhijit,Tanmoy,Tanmay,Pandey,Souren';
const QUESTION = /\?|kaise|kya karna|kab tak|confirm|problem|nahi (ho|mil|chal|aa)|ruk|issue|kharab|break|kam nahi|samajh/i;

interface Msg { id: number; chat_name: string | null; sender: string | null; sender_name: string | null; body: string | null; at: Date }

export async function runStaffWaReview() {
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const ex = (await execSettings().catch(() => ({}))) as Record<string, string>;
  const names = (ex.STAFF_WA_TRACK?.trim() || DEFAULT_PEOPLE).split(',').map((s) => s.trim()).filter(Boolean);
  const { catchUpMessages } = await import('@/modules/stores/server/waLog');
  const pulled = await catchUpMessages(5).catch((e: Error) => ({ stored: 0, replies: 0, pages: 0, error: e.message }));
  // numbers of those people from the person master too (sender_name can be a saved contact name or a phone)
  const people = await prisma.person.findMany({ where: { OR: names.map((n) => ({ name: { contains: n, mode: 'insensitive' as const } })) }, select: { name: true, whatsapp: true, mobile: true } }).catch(() => []);
  const nums = people.flatMap((p) => [p.whatsapp, p.mobile]).map((x) => String(x ?? '').replace(/\D/g, '').slice(-10)).filter((x) => x.length === 10);
  const last = await prisma.editLog.findFirst({ where: { tableName: 'staff_wa_review', fieldName: 'run' }, orderBy: { id: 'desc' }, select: { createdAt: true } });
  const since = last?.createdAt ?? new Date(Date.now() - 24 * 3600_000);
  const nameOr = names.map((n) => sql`sender_name ILIKE ${`%${n}%`}`);
  const numOr = nums.map((n) => sql`sender LIKE ${`%${n}%`}`);
  const msgs = await prisma.$queryRaw<Msg[]>(sql`SELECT id, chat_name, sender, sender_name, body, COALESCE(sent_at, created_at) AS at FROM wa_messages
    WHERE from_me = false AND COALESCE(sent_at, created_at) > ${since} AND body IS NOT NULL AND (${Prisma.join([...nameOr, ...numOr], ' OR ')}) ORDER BY COALESCE(sent_at, created_at)`).catch(() => [] as Msg[]);
  const { parseCutReport, bookCutReport } = await import('./cardPhoto');
  const booked: string[] = [];
  const questions: string[] = [];
  const rest: string[] = [];
  const by = { id: 0, username: 'system', name: 'Staff WhatsApp review (system, for Puja)', role: 'Admin' } as AuthUser;
  for (const m of msgs) {
    const who = (m.sender_name || m.sender || '?').split(' - ')[0].slice(0, 30);
    const when = new Date(m.at.getTime() + 5.5 * 3600_000);
    const date = when.toISOString().slice(0, 10);
    const hhmm = when.toISOString().slice(11, 16);
    const body = String(m.body);
    const rows = parseCutReport(body);
    if (rows.length >= 1 && /cut|kat|kata|completed|done/i.test(body)) {
      const already = await prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM card_photo_reads WHERE file_name = ${`wa_messages #${m.id}`}`);
      if (already[0]?.n) continue;
      const r = await bookCutReport(body, date, { ...by, name: `${who} (WhatsApp ${date} ${hhmm}, booked by the app)` } as AuthUser, `wa_messages #${m.id}`).catch((e: Error) => ({ error: e.message }));
      booked.push('error' in r ? `${who} ${hhmm}: cutting report – ${r.error}` : `${who} ${hhmm}: cutting report ${r.parsed} marks – ${r.booked.filter((b) => b.endsWith('booked')).length} booked${r.notFound.length ? `, query for ${r.notFound.length}` : ''}`);
      continue;
    }
    const line = `${who} ${date.slice(8, 10)}-${date.slice(5, 7)} ${hhmm}${m.chat_name ? ` (${m.chat_name.slice(0, 25)})` : ''}: ${body.replace(/\s+/g, ' ').slice(0, 160)}`;
    (QUESTION.test(body) ? questions : rest).push(line);
  }
  const ist = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(11, 16);
  const text = [`Factory WhatsApp – ${names.slice(0, 5).join(', ')} (${ist}, since last check)`, booked.length ? `Booked from reports:\n${booked.join('\n')}` : '', questions.length ? `Sawal / problem – jawab chahiye (${questions.length}):\n${questions.slice(0, 15).join('\n')}` : 'Koi sawal / problem nahi.', rest.length ? `Baaki (${rest.length}):\n${rest.slice(0, 10).join('\n')}` : ''].filter(Boolean).join('\n\n');
  let sent = 'nothing new';
  if (msgs.length) {
    const { getSatyaSettings } = await import('@/modules/satya/server/settings');
    const mobile = (await getSatyaSettings().catch(() => null))?.pujaMobile?.trim();
    if (mobile) {
      const { waQueue } = await import('@/lib/wa/outbox');
      await waQueue([mobile], text.slice(0, 3800), { kind: 'STAFF_WA_REVIEW', toName: 'Puja', urgent: true });
      sent = 'digest queued to Puja';
    } else sent = 'Puja mobile not set';
  }
  if (questions.length) await prisma.adminTask.create({ data: { title: `Factory WhatsApp: ${questions.length} question(s) / problem(s) to answer`, details: questions.join('\n').slice(0, 1000), source: 'STAFF_WA_REVIEW', createdByName: by.name } }).catch(() => null);
  await prisma.editLog.create({ data: { tableName: 'staff_wa_review', recordId: 0, fieldName: 'run', oldValue: null, newValue: `${msgs.length} message(s); booked ${booked.length}; questions ${questions.length}; ${sent}; pulled ${JSON.stringify(pulled).slice(0, 120)}`, userName: by.name } });
  return { messages: msgs.length, booked: booked.length, questions: questions.length, sent };
}
