import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';

// Puja 26-12-2026 ("cutting / annealing entry factory wale nahi kar pa rahe – doosra tarika"): the printed production card is
// filled by hand (date, stage, pcs per mark); a phone photo of it is uploaded; one AI read (cached per file hash) turns it
// into entry rows matched to the card's lines by rules (card no. → line by mark + cut length, stage words → operation,
// machine = the card's machine for that stage); the supervisor confirms once and the entries are booked through the normal
// stage entry (same checks: released card, never more than the previous stage, no duplicate). Nothing is booked unconfirmed.

const sql = Prisma.sql;
const PURPOSE = 'card_photo_read';
const GUARD = 'factory_photo_read';

const PROMPT = `This is a photo of a handwritten factory production card (job card). Read the printed card number (e.g. "PC-…", "CARD …", "JC-…").
The card's table has one row per WO / mark and step, with hand-filled columns "Done qty", "Date / shift", "Operator". Then read every handwritten entry: for each mark / line, the stage (cutting, punching, drilling, holing, notching, marking / numbering, annealing, bending, welding), the date written and the number of pieces done.
Return one row per (mark, stage, date). Dates as written (dd-mm or dd-mm-yyyy). Pieces as integers. Skip rows that are blank. Do not guess numbers you cannot read – set "unclear": true instead.`;

const SCHEMA = {
  type: 'object',
  properties: {
    cardNo: { type: 'string' },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        properties: { mark: { type: 'string' }, cutLengthMm: { type: 'number' }, stage: { type: 'string' }, date: { type: 'string' }, pcs: { type: 'integer' }, unclear: { type: 'boolean' } },
        required: ['stage', 'pcs'],
      },
    },
  },
  required: ['rows'],
};

interface Raw { cardNo?: string; rows: { mark?: string; cutLengthMm?: number; stage: string; date?: string; pcs: number; unclear?: boolean }[] }

import { stageOp, cardDate, parseCutReport } from './cardPhoto.pure';
export { stageOp, cardDate, parseCutReport };

const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const norm = (x: string | null | undefined) => String(x ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export async function readCardPhoto(f: { name: string; buf: Buffer; mime: string; hash: string }, user: AuthUser): Promise<{ readId: number; card: string | null; lines: number; note: string }> {
  const { storeFactoryFile } = await import('./photos');
  const { accountsAiJson } = await import('@/lib/accounts/ai');
  const s3Key = await storeFactoryFile('card-photos', f).catch(() => null);
  const { data } = await accountsAiJson<Raw>({ purpose: PURPOSE, hash: f.hash, files: [{ name: f.name, mimeType: f.mime, data: f.buf }], prompt: PROMPT, schema: SCHEMA, lite: true, guardPurpose: GUARD, timeoutMs: 90_000 });
  const cardNo = String(data.cardNo ?? '').trim() || null;
  const card = cardNo
    ? await prisma.planCard.findFirst({ where: { cardNo: { equals: cardNo, mode: 'insensitive' } }, include: { ops: true, lines: { select: { id: true, markNo: true, cutLengthMm: true, processRoute: true } } } }).catch(() => null)
    : null;
  const [r] = await prisma.$queryRaw<{ id: number }[]>(sql`INSERT INTO card_photo_reads (file_name, s3_key, file_hash, card_no, raw, created_by, note) VALUES (${f.name}, ${s3Key}, ${f.hash}, ${card?.cardNo ?? cardNo}, ${JSON.stringify(data)}::jsonb, ${user.name}, ${card ? null : `Card ${cardNo ?? '(no. not readable)'} not found – pick the card`}) RETURNING id`);
  const today = istToday();
  let n = 0;
  for (const row of data.rows ?? []) {
    let op = stageOp(row.stage);
    const notes: string[] = [];
    let line: { id: number; markNo: string; processRoute: unknown } | undefined;
    if (card) {
      const cands = card.lines.filter((l) => !row.mark || norm(l.markNo) === norm(row.mark));
      line = cands.length === 1 ? cands[0] : cands.find((l) => row.cutLengthMm && Math.abs(Number(l.cutLengthMm) - row.cutLengthMm) <= 2);
      if (!line) notes.push(cands.length ? 'several lines match – pick one' : `mark ${row.mark ?? '?'} not on the card`);
    }
    if (op === 'CUT') op = card?.ops.find((o) => o.operation === 'CROPPING' || o.operation === 'SHEARING')?.operation ?? 'CROPPING';
    if (!op) notes.push(`stage "${row.stage}" not understood`);
    if (line && op && Array.isArray(line.processRoute) && !(line.processRoute as { op: string }[]).some((x) => x.op === op)) notes.push(`${op} is not on this mark's route`);
    const machineId = card?.ops.find((o) => o.operation === op)?.machineId ?? (op ? (await prisma.machine.findFirst({ where: { operation: op, active: true }, orderBy: { sortOrder: 'asc' }, select: { id: true } }))?.id : null) ?? null;
    if (op && !machineId) notes.push('no machine for this stage');
    const date = cardDate(row.date, today);
    if (!date) notes.push(`date "${row.date}" not readable`);
    if (row.unclear || !(row.pcs > 0)) notes.push('pieces not clear');
    await prisma.$executeRaw(sql`INSERT INTO card_photo_lines (read_id, card_line_id, mark_no, operation, machine_id, entry_date, qty, status, note)
      VALUES (${r.id}, ${line?.id ?? null}, ${line?.markNo ?? row.mark ?? null}, ${op}, ${machineId}, ${date}::date, ${row.pcs > 0 ? Math.round(row.pcs) : null}, ${notes.length ? 'CHECK' : 'PENDING'}, ${notes.join('; ') || null})`);
    n++;
  }
  await prisma.editLog.create({ data: { tableName: 'card_photo_reads', recordId: r.id, fieldName: 'read', oldValue: null, newValue: `${card?.cardNo ?? cardNo ?? '?'}: ${n} row(s) read from the card photo – waiting for the supervisor`, userName: user.name } });
  return { readId: r.id, card: card?.cardNo ?? cardNo, lines: n, note: card ? '' : 'card not found' };
}

export interface PhotoLineRow { id: number; read_id: number; card_no: string | null; mark_no: string | null; operation: string | null; entry_date: Date | null; qty: number | null; status: string; note: string | null; created_by: string | null }

export async function pendingCardPhotoLines(): Promise<PhotoLineRow[]> {
  return prisma.$queryRaw<PhotoLineRow[]>(sql`SELECT l.id, l.read_id, r.card_no, l.mark_no, l.operation, l.entry_date, l.qty, l.status, l.note, r.created_by
    FROM card_photo_lines l JOIN card_photo_reads r ON r.id = l.read_id WHERE l.status IN ('PENDING', 'CHECK') ORDER BY l.read_id DESC, l.id LIMIT 300`).catch(() => []);
}

/** Supervisor's one tap: every PENDING row of the read is booked through the normal stage entry. */
export async function confirmCardPhoto(readId: number, user: AuthUser, onlyLineIds?: number[]) {
  const rows = await prisma.$queryRaw<{ id: number; card_line_id: number | null; operation: string | null; machine_id: number | null; entry_date: Date | null; qty: number | null; status: string }[]>(sql`SELECT id, card_line_id, operation, machine_id, entry_date, qty, status FROM card_photo_lines WHERE read_id = ${readId} AND status = 'PENDING'`);
  const { saveEntry } = await import('@/modules/production/server/dailyPlan');
  const out: string[] = [];
  for (const l of rows) {
    if (onlyLineIds && !onlyLineIds.includes(l.id)) continue;
    if (!l.card_line_id || !l.operation || !l.machine_id || !l.qty || !l.entry_date) continue;
    const date = l.entry_date.toISOString().slice(0, 10);
    const dup = await prisma.cardEntry.count({ where: { cardLineId: l.card_line_id, operation: l.operation, qtyMade: l.qty, entryDate: new Date(date) } }).catch(() => 0);
    if (dup) {
      await prisma.$executeRaw(sql`UPDATE card_photo_lines SET status = 'SKIPPED', note = 'already entered (same line, stage, date, pcs)' WHERE id = ${l.id}`);
      out.push(`#${l.id} already entered`);
      continue;
    }
    try {
      const r = await saveEntry({ cardLineId: l.card_line_id, machineId: l.machine_id, operation: l.operation, qty: l.qty, date, shift: 'A', remark: `from card photo #${readId} (confirmed by ${user.name})`, device: 'card-photo', confirmRepeat: true }, user);
      await prisma.$executeRaw(sql`UPDATE card_photo_lines SET status = 'BOOKED', entry_id = ${(r as { entryId?: number }).entryId ?? null} WHERE id = ${l.id}`);
      out.push(`#${l.id} booked`);
    } catch (e) {
      await prisma.$executeRaw(sql`UPDATE card_photo_lines SET status = 'FAILED', note = ${(e as Error).message.slice(0, 300)} WHERE id = ${l.id}`);
      out.push(`#${l.id}: ${(e as Error).message}`);
    }
  }
  const left = await prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM card_photo_lines WHERE read_id = ${readId} AND status IN ('PENDING', 'CHECK')`);
  if (!left[0]?.n) await prisma.$executeRaw(sql`UPDATE card_photo_reads SET status = 'DONE', decided_by = ${user.name}, decided_at = now() WHERE id = ${readId}`);
  await prisma.editLog.create({ data: { tableName: 'card_photo_reads', recordId: readId, fieldName: 'confirm', oldValue: null, newValue: out.join('; ').slice(0, 4000) || 'nothing to book', userName: user.name } });
  return out;
}

export async function rejectCardPhotoLine(lineId: number, user: AuthUser, why: string) {
  if (!why.trim()) throw new UserError('Reason needed.');
  await prisma.$executeRaw(sql`UPDATE card_photo_lines SET status = 'REJECTED', note = ${`rejected by ${user.name}: ${why.slice(0, 200)}`} WHERE id = ${lineId}`);
}

/**
 * Puja 26-12-2026 ("check karke update kar lo"): a factory report on WhatsApp ("Following Mark no's cutting completed…")
 * is booked like a card photo: each mark is matched to its open card line (cards of the report date first, then older open
 * cards with balance); cutting op = the card's cut stage; a mark already entered for that date / qty is skipped; marks not
 * on any open card are listed, never booked.
 */
export async function bookCutReport(text: string, date: string, user: AuthUser, source: string) {
  const rows = parseCutReport(text);
  const [r] = await prisma.$queryRaw<{ id: number }[]>(sql`INSERT INTO card_photo_reads (file_name, card_no, raw, created_by, note) VALUES (${source.slice(0, 200)}, 'WhatsApp report', ${JSON.stringify({ text, date })}::jsonb, ${user.name}, 'cutting report from WhatsApp') RETURNING id`);
  const notFound: string[] = [];
  for (const row of rows) {
    const lines = await openLinesForMark(row.mark, date);
    const line = lines.find((l) => l.card.cardDate.toISOString().slice(0, 10) === date) ?? lines[0];
    if (!line) { notFound.push(`${row.mark} (${row.qty})`); continue; }
    const cutOp = line.card.ops.find((o) => o.operation === 'CROPPING' || o.operation === 'SHEARING');
    const op = cutOp?.operation ?? 'CROPPING';
    const machineId = cutOp?.machineId ?? (await prisma.machine.findFirst({ where: { operation: op, active: true }, orderBy: { sortOrder: 'asc' }, select: { id: true } }))?.id ?? null;
    // the report may be of an earlier day: a line already cut in full, or with an entry of this same qty, is not booked again
    const made = await prisma.cardEntry.findMany({ where: { cardLineId: line.id, operation: op }, select: { qtyMade: true } });
    const sum = made.reduce((t, m) => t + Number(m.qtyMade ?? 0), 0);
    if (sum >= line.plannedPcs || made.some((m) => Number(m.qtyMade) === row.qty)) {
      await prisma.$executeRaw(sql`INSERT INTO card_photo_lines (read_id, card_line_id, mark_no, operation, machine_id, entry_date, qty, status, note) VALUES (${r.id}, ${line.id}, ${line.markNo}, ${op}, ${machineId}, ${date}::date, ${row.qty}, 'SKIPPED', ${`card ${line.cardNo}: already entered (${sum} of ${line.plannedPcs} cut)`})`);
      continue;
    }
    await prisma.$executeRaw(sql`INSERT INTO card_photo_lines (read_id, card_line_id, mark_no, operation, machine_id, entry_date, qty, status, note)
      VALUES (${r.id}, ${line.id}, ${line.markNo}, ${op}, ${machineId}, ${date}::date, ${row.qty}, ${machineId ? 'PENDING' : 'CHECK'}, ${`card ${line.cardNo}${machineId ? '' : ' – no cutting machine'}`})`);
  }
  const booked = await confirmCardPhoto(r.id, user);
  if (notFound.length) {
    await prisma.$executeRaw(sql`UPDATE card_photo_reads SET note = ${`not on any open card: ${notFound.join(', ')}`.slice(0, 1000)} WHERE id = ${r.id}`);
    await raiseCutQuery(notFound, date, source, r.id);
  }
  return { readId: r.id, parsed: rows.length, booked, notFound };
}

/**
 * Puja 26-12-2026 ("aise aaye to query mein daal do"): marks of a factory report that are on no open card are not booked;
 * they become a query – one message in the factory WhatsApp group asking which order / mark / length they are, and an open
 * task (My tasks) until answered. Booking follows the answer.
 */
async function raiseCutQuery(marks: string[], date: string, source: string, readId: number) {
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const ex = (await execSettings().catch(() => ({}))) as Record<string, string>;
  const group = ex.WA_GROUP_FACTORY?.trim() || 'CEEBUILD FACTORY';
  const body = `Query – cutting report ${date} (${source.slice(0, 80)}): ye marks kisi khule card par nahi hain, isliye app mein book nahi hue:\n${marks.map((m, i) => `${i + 1}. ${m}`).join('\n')}\nKripya har ek ka order (PO), mark no. aur cut length batayein – jawab aate hi entry ho jayegi. (Query #CP${readId})`;
  await prisma.waOutbox.create({ data: { kind: 'CUT_REPORT_QUERY', toNumber: null, toName: group, groupName: group, body: body.slice(0, 3800), lang: 'en', refTable: 'card_photo_reads', refId: readId, status: 'QUEUED', createdByName: 'system: cut report' } });
  await prisma.adminTask.create({ data: { title: `Cutting report ${date}: ${marks.length} mark(s) not on a card – which order?`, details: `${marks.join(', ')} – query #CP${readId} sent to ${group}. Book once the order / mark / length is known.`.slice(0, 1000), source: 'CUT_REPORT_QUERY', refTable: 'card_photo_reads', refId: readId, createdByName: 'system: cut report', assignedToName: 'Satya' } });
}

/** Query for marks that are already known (e.g. a report booked before this rule). */
export async function raiseCutQueryFor(marks: string[], date: string, source: string, readId: number) {
  await raiseCutQuery(marks, date, source, readId);
}

/**
 * Open card lines for a mark as the factory writes it (Puja 26-12-2026: "mark number adhoora likha ho to last ka match
 * karo"): exact mark first; else the full mark ending with what was written ("022/905" → EPC-PD-2023-HT-022/905-1476,
 * "011/R01" → …-HT-011/R01) when it points to one mark only; else one mark within two letters of it ("BLACK CLAMP BELT" →
 * BACK-CLAMP-BELT). Several different marks fitting = none (goes to the query).
 */
async function openLinesForMark(written: string, date: string) {
  const base = { status: { not: 'CLOSED' as const }, card: { status: { not: 'CLOSED' as const }, cardDate: { lte: new Date(`${date}T23:59:59Z`) } } };
  const inc = { card: { include: { ops: true } } } as const;
  const order = [{ card: { cardDate: 'desc' as const } }];
  const exact = await prisma.planCardLine.findMany({ where: { ...base, markNo: { equals: written, mode: 'insensitive' } }, include: inc, orderBy: order });
  if (exact.length) return exact;
  const n = normMark(written);
  if (n.length < 3) return [];
  const open = await prisma.planCardLine.findMany({ where: base, include: inc, orderBy: order, take: 5000 });
  const pick = (f: (m: string) => boolean) => {
    const hit = open.filter((l) => f(normMark(l.markNo)));
    return new Set(hit.map((l) => normMark(l.markNo))).size === 1 ? hit : [];
  };
  const suffix = pick((m) => m.endsWith(n) || m.includes(n));
  if (suffix.length) return suffix;
  return n.length >= 6 ? pick((m) => editDistance(m, n) <= 2) : [];
}

const normMark = (m: string | null | undefined) => String(m ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
