// MAIL_JOBCARDS_33SETS_0912 – Puja 09-12-2026: mail the production job cards of order "PO AWAITED – ADV-33SETS"
// (Assam DTR fencing, 33 sets, docket CEE-000542) WITH the part drawings to Satya, from puja.agarwal@laserpowerinfra.com.
//  Dry run (sends nothing): the order's job cards (daily-plan cards = what the app prints as the job card: card no.,
//  date, status, marks, pcs, machine; older production_jobs listed too), the part drawings of its marks (current
//  PRODUCTION drawing files – the same links the cards show) with the approved drawing ref, To / From / Cc, subject,
//  full body, attachment list (name, size) or links when too big, and the content hash. No card = said so; the part
//  drawings per mark are what goes. No card is ever created.
//  Apply = that exact mail once: the content hash must equal the latest dry run's (else run the dry run again), a
//  second send of the same content is refused unless resend=true, never from tests. Sent through the n8n webhook
//  "ceebuild-send-mail-laser" (Puja's Laser mailbox) – the app's "ceebuild-send-mail" sends from info@ceebuild only and
//  ignores `from`, so it is never used here. Logged in edit_logs (orders / mail_jobcards_33sets) + the order's mail
//  threads (Internal) when n8n returns the thread id. A sent mail cannot be undone.
//  Input box: to=<email> (when Satya's login is not found once), cc=<email>, resend=true.
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';
import {
  JOBCARD_MAIL_FROM,
  JOBCARD_MAIL_WEBHOOK,
  jobCardBody,
  jobCardSubject,
  mailContentHash,
  pickRecipient,
  planAttachments,
  type CardLine,
  type FileIn,
  type MarkLine,
  type UserRow,
} from '@/lib/mail/jobCardMail';

export const MAIL_JOBCARDS_33_LABEL =
  'Mail the job cards of "PO AWAITED – ADV-33SETS" (Assam DTR fencing, 33 sets, docket CEE-000542) with the part drawings to Satya, from puja.agarwal@laserpowerinfra.com (Puja 09-12-2026). Dry run = the mail as it would go (To / From / subject / body / attachments or links, content hash), nothing sent; no job card = said so and the part drawings per mark are sent instead (no card is created). Apply = that exact mail once through n8n "ceebuild-send-mail-laser" (Laser mailbox), logged; a second send needs resend=true. Box: to=<email>; cc=<email>; resend=true.';
export const MAIL_JOBCARDS_33_INPUT_HELP = 'to=<email> (only when Satya\'s login is not found once) ; cc=<email> (none by default) ; resend=true (send the same mail again). Empty = Satya from the users table.';

const NEW_PO = 'PO AWAITED – ADV-33SETS';
const EXPECT_DOCKET = 'CEE-000542';
const LOG_FIELD = 'mail_jobcards_33sets';
const ORDER_NOTE = 'Assam DTR fencing, 33 sets';

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();
const dmy = (d: unknown) => {
  if (!d) return '–';
  const iso = d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
  return iso.split('-').reverse().join('-');
};
const safeName = (s: string) => s.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/_+/g, '_');

export async function runMailJobCards33(ctx: JobCtx): Promise<JobReport> {
  const { prisma } = await import('@/lib/prisma');
  const { appBaseUrl } = await import('@/modules/production/server/dailyPlan');
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);
  const base = appBaseUrl();
  const flags: Row[] = [];

  // ---------------------------------------------------------------- order
  const [o] = await q(
    `SELECT id, po_number, docket_no, client, project, state FROM orders WHERE po_number = $1 OR (upper(po_number) LIKE 'PO AWAITED%' AND upper(po_number) LIKE '%ADV-33SETS%') ORDER BY id LIMIT 1`,
    NEW_PO,
  );
  if (!o) throw new Error(`Order "${NEW_PO}" not found – run OZ26826_SPLIT_0912 first.`);
  const orderId = Number(o.id);
  const poNumber = String(o.po_number);
  const docketNo = o.docket_no ? String(o.docket_no) : null;
  if (docketNo !== EXPECT_DOCKET) flags.push({ flag: 'Docket', detail: `Order shows docket ${docketNo ?? '–'}, brief says ${EXPECT_DOCKET} – the order's docket is used.` });

  // ---------------------------------------------------------------- BOM (latest upload = the order's BOM)
  const uploads = await q(`SELECT id, status, file_name, override_note, source, created_at FROM bom_uploads WHERE order_id = $1 ORDER BY id`, orderId);
  const bom = uploads[uploads.length - 1] ?? null;
  // "Rev 3 – …" is written in the file name by the revision jobs; else the upload count.
  const bomRev = bom ? (/\bRev\s*(\d+)/i.exec(`${bom.file_name ?? ''} ${bom.override_note ?? ''}`)?.[0] ?? `upload ${uploads.length}`) : null;
  const pieces = bom
    ? await q(
        `SELECT mark_no, section, length_mm, qty_per_set, total_qty, coalesce(raw->>'Drawing', raw->>'Drawing No', raw->>'DRAWING NO', raw->>'Drawing No.') AS drawing
           FROM bom_pieces WHERE upload_id = $1 AND coalesce(mark_no, '') <> '' ORDER BY row_no`,
        Number(bom.id),
      )
    : [];

  // ---------------------------------------------------------------- job cards (daily-plan cards with a line of this order)
  const cardLines = await q(
    `SELECT l.card_id, l.mark_no, l.planned_pcs, l.cut_length_mm, l.part_drawing_file_id, l.approved_drawing_no, l.part_code
       FROM production_card_line l WHERE l.order_id = $1 ORDER BY l.card_id, l.card_line_id`,
    orderId,
  );
  const cardIds = [...new Set(cardLines.map((l) => Number(l.card_id)))];
  const cards = cardIds.length
    ? await q(
        `SELECT c.card_id, c.card_no, c.card_date, c.status, c.section_label, c.section_key, c.bar_length_mm, c.validated_by, p.plan_no, p.status AS plan_status
           FROM production_card c JOIN daily_plan p ON p.plan_id = c.plan_id WHERE c.card_id = ANY($1::int[]) ORDER BY c.card_date, c.card_no`,
        cardIds,
      )
    : [];
  const ops = cardIds.length ? await q(`SELECT card_id, operation, machine_code, sequence FROM card_operation WHERE card_id = ANY($1::int[]) ORDER BY card_id, sequence`, cardIds) : [];
  const otherOrders = cardIds.length
    ? await q(`SELECT DISTINCT card_no, po_number FROM production_card_line WHERE card_id = ANY($1::int[]) AND order_id <> $2`, cardIds, orderId)
    : [];
  for (const x of otherOrders) flags.push({ flag: 'Combined card', detail: `Card ${x.card_no} also carries lines of ${x.po_number} – the printed card shows them too.` });
  // Older cutting jobs (production_jobs) – listed only, they are not the printed job card.
  const oldJobs = await q(
    `SELECT j.job_no, j.planned_date, j.section_label, j.bar_length_mm, j.bars, l.mark_no, l.pieces_planned
       FROM production_jobs j JOIN production_job_lines l ON l.job_id = j.id WHERE j.order_id = $1 ORDER BY j.job_no, l.mark_no`,
    orderId,
  ).catch(() => [] as Row[]);

  const cardRows: CardLine[] = cards.map((c) => {
    const ls = cardLines.filter((l) => Number(l.card_id) === Number(c.card_id));
    const marks = [...new Set(ls.map((l) => up(l.mark_no)))];
    const machines = [...new Set(ops.filter((p) => Number(p.card_id) === Number(c.card_id)).map((p) => `${p.machine_code ?? '–'} (${String(p.operation).toLowerCase()})`))];
    return {
      cardNo: String(c.card_no),
      date: dmy(c.card_date),
      status: `${String(c.plan_status)} plan ${c.plan_no}, card ${String(c.status)}${c.validated_by ? `, validated by ${c.validated_by}` : ', not validated'}`,
      marks: marks.map((m) => `${m} ${ls.filter((l) => up(l.mark_no) === m).reduce((s, l) => s + num(l.planned_pcs), 0)} pcs`).join(', '),
      pcs: ls.reduce((s, l) => s + num(l.planned_pcs), 0),
      machines: machines.join(', '),
    };
  });

  // ---------------------------------------------------------------- part drawings per mark
  const dfiles = await q(
    `SELECT id, drawing_no, revision, sheet, marks, file_name, size_bytes, s3_key, source, basis_drawing_no
       FROM drawing_files WHERE order_id = $1 AND kind = 'PRODUCTION' AND status = 'CURRENT' ORDER BY id DESC`,
    orderId,
  );
  const fileOfMark = new Map<string, Row>();
  for (const f of dfiles) for (const m of String(f.marks ?? '').split(',').map(up).filter(Boolean)) if (!fileOfMark.has(m)) fileOfMark.set(m, f);
  const cardFileOf = new Map<string, number>();
  for (const l of cardLines) if (l.part_drawing_file_id) cardFileOf.set(up(l.mark_no), Number(l.part_drawing_file_id));
  const markNos = [...new Set([...pieces.map((p) => up(p.mark_no)), ...cardLines.map((l) => up(l.mark_no))])];
  const onCard = new Set(cardLines.map((l) => up(l.mark_no)));
  const markRows: (MarkLine & { fileId: number | null; generated: boolean; fileName: string | null; s3Key: string | null; sizeBytes: number; section: string; lengthMm: number | null; qty: number })[] = [];
  for (const m of markNos) {
    const fid = cardFileOf.get(m) ?? (fileOfMark.get(m) ? Number(fileOfMark.get(m)!.id) : null);
    const f = fid ? (dfiles.find((x) => Number(x.id) === fid) ?? (await q(`SELECT id, drawing_no, revision, sheet, marks, file_name, size_bytes, s3_key, source, basis_drawing_no FROM drawing_files WHERE id = $1`, fid))[0]) : null;
    const p = pieces.find((x) => up(x.mark_no) === m);
    const cl = cardLines.find((x) => up(x.mark_no) === m);
    const approved = (cl?.approved_drawing_no as string | null) ?? (p?.drawing as string | null) ?? (f?.basis_drawing_no as string | null) ?? null;
    markRows.push({
      mark: m,
      drawing: f ? `${f.drawing_no} rev ${f.revision}${f.sheet ? ` sheet ${f.sheet}` : ''}` : 'NO PART DRAWING',
      approvedDrawing: approved,
      fileId: f ? Number(f.id) : null,
      generated: f ? String(f.source) === 'GENERATED' : false,
      fileName: f ? String(f.file_name) : null,
      s3Key: f ? String(f.s3_key) : null,
      sizeBytes: f ? num(f.size_bytes) : 0,
      section: String(p?.section ?? ''),
      lengthMm: p?.length_mm != null ? num(p.length_mm) : cl?.cut_length_mm != null ? num(cl.cut_length_mm) : null,
      qty: num(p?.total_qty),
    });
    if (!f) flags.push({ flag: 'No part drawing', detail: `Mark ${m}: no current part (production) drawing for this order – not in the mail (generate it from the order's drawings first).` });
  }

  // ---------------------------------------------------------------- files: card PDFs (part drawings appended), then part drawings of marks without a card
  const { s3Configured, getObject } = await import('@/lib/s3');
  const bytesOf = new Map<string, Uint8Array>();
  const files: FileIn[] = [];
  if (cards.length) {
    const { cardPdf } = await import('@/modules/production/server/cardPdf');
    for (const c of cards) {
      const fileName = `${safeName(String(c.card_no))}.pdf`;
      const link = `${base}/api/production/cards/pdf?card=${Number(c.card_id)}`;
      const pdf = await cardPdf({ cardId: Number(c.card_id) }).catch((e) => {
        flags.push({ flag: 'Card PDF', detail: `Card ${c.card_no}: PDF not made (${(e as Error).message.slice(0, 150)}) – sent as link.` });
        return null;
      });
      if (pdf) bytesOf.set(fileName, pdf.bytes);
      files.push({ fileName, sizeBytes: pdf ? pdf.bytes.length : 0, kind: 'JOB_CARD', link, ref: `Job card ${c.card_no}` });
    }
  }
  const { generatedPartPagePdf } = await import('@/modules/drawingValidation/server/service');
  for (const m of markRows) {
    if (onCard.has(m.mark) || !m.fileId) continue; // a card's PDF already carries its marks' part drawings
    const link = `${base}/api/drawings/open?id=${m.fileId}&mark=${encodeURIComponent(m.mark)}`;
    let bytes: Uint8Array | null = null;
    let fileName = m.fileName ?? `part-${m.mark}.pdf`;
    if (m.generated && /\.pdf$/i.test(fileName)) {
      bytes = await generatedPartPagePdf(m.fileId, null, m.mark).catch(() => null);
      if (bytes) fileName = `PartDrawing_${safeName(m.mark)}_${safeName(m.drawing.split(' rev ')[0])}.pdf`;
    }
    if (!bytes && s3Configured && m.s3Key) {
      const obj = await getObject(m.s3Key).catch(() => null);
      if (obj) bytes = obj.body;
    }
    if (bytes) bytesOf.set(fileName, bytes);
    else flags.push({ flag: 'File not read', detail: `Mark ${m.mark}: ${m.drawing} could not be read from the file store – sent as link.` });
    files.push({ fileName, sizeBytes: bytes ? bytes.length : 0, kind: 'PART_DRAWING', link, ref: `Mark ${m.mark} – ${m.drawing}` });
  }
  const plan = planAttachments(files);

  // ---------------------------------------------------------------- recipient
  const users = (await q(`SELECT id, name, username, email, role, is_active FROM users WHERE name ILIKE 'satya%'`)).map(
    (u): UserRow => ({ id: Number(u.id), name: String(u.name), username: String(u.username), email: (u.email as string | null) ?? null, role: String(u.role), isActive: !!u.is_active }),
  );
  const rcpt = pickRecipient(users, ctx.input ?? null);

  // ---------------------------------------------------------------- mail text
  const bomState = bom ? `BOM ${bomRev} ${String(bom.status)}` : 'no BOM';
  const noCardReason = cards.length ? null : bom && String(bom.status) !== 'CORRECT' ? `its BOM ${bomRev} is still ${String(bom.status)} (to be validated), so no indent / card yet` : 'no card generated on the daily plan';
  const text = { poNumber, docketNo, orderNote: ORDER_NOTE, cards: cardRows, marks: markRows.filter((m) => m.fileId).map(({ mark, drawing, approvedDrawing }) => ({ mark, drawing, approvedDrawing })), noCardReason, plan };
  const subject = jobCardSubject(text);
  const body = jobCardBody(text);
  const hash = rcpt.to ? mailContentHash({ from: JOBCARD_MAIL_FROM, to: rcpt.to, cc: rcpt.cc, subject, body, attach: plan.attach }) : null;

  const prior = await q(`SELECT id, new_value, created_at FROM "edit-logs" WHERE table_name = 'orders' AND record_id = $1 AND field_name = $2 ORDER BY id`, orderId, LOG_FIELD);
  const sentSame = hash ? prior.filter((r) => String(r.new_value ?? '').includes(`"hash":"${hash}"`)) : [];

  // ---------------------------------------------------------------- apply = send once
  let sendResult: Row | null = null;
  if (ctx.apply) {
    const user = needUser(ctx)!;
    if (process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test') throw new Error('Test run – mail blocked.');
    if (!rcpt.to || !hash) throw new Error(rcpt.error ?? 'No recipient.');
    if (!plan.attach.length && !plan.linked.length) throw new Error('Nothing to send: no job card and no part drawing for this order.');
    // The exact mail of the latest dry run only.
    const runId = Number(/maint#(\d+)/.exec(user.name)?.[1] ?? 0);
    const [dry] = await q(`SELECT id, summary FROM app_maintenance_runs WHERE job = 'MAIL_JOBCARDS_33SETS_0912' AND mode = 'DRY' AND status = 'OK' AND id < $1 ORDER BY id DESC LIMIT 1`, runId || 2147483647);
    if (!dry) throw new Error('Run the dry run first – Apply sends exactly the mail shown there.');
    if (!JSON.stringify(dry.summary ?? '').includes(hash)) throw new Error(`The mail changed since dry run #${dry.id} (content ${hash}) – run the dry run again, check it, then Apply.`);
    if (sentSame.length && ctx.input?.resend !== true) throw new Error(`This mail (content ${hash}) was already sent on ${dmy(sentSame[0].created_at)} – type resend=true to send it again.`);
    const { callN8n, n8nConfigured } = await import('@/lib/n8n');
    if (!n8nConfigured()) throw new Error('Mail is not set up on this server (n8n) – nothing sent.');
    const payload = {
      from: JOBCARD_MAIL_FROM,
      mailbox: 'laser',
      to: [rcpt.to],
      cc: rcpt.cc,
      subject,
      body,
      attachments: plan.attach.map((f) => ({ fileName: f.fileName, mimeType: 'application/pdf', base64: Buffer.from(bytesOf.get(f.fileName)!).toString('base64') })),
      ref: { kind: 'JOB_CARDS_MAIL', orderId, poNumber, hash },
    };
    const res = await callN8n<{ ok?: boolean; messageId?: string; threadId?: string; error?: string }>(JOBCARD_MAIL_WEBHOOK, payload, AbortSignal.timeout(120_000));
    if (!res || res.ok === false) throw new Error(`n8n did not send the mail${res?.error ? `: ${res.error}` : ''} – nothing logged as sent.`);
    sendResult = { messageId: res.messageId ?? null, threadId: res.threadId ?? null };
    await prisma.editLog.create({
      data: {
        tableName: 'orders',
        recordId: orderId,
        fieldName: LOG_FIELD,
        oldValue: sentSame.length ? `resend of ${sentSame.map((r) => r.id).join(', ')}` : null,
        newValue: JSON.stringify({ hash, from: JOBCARD_MAIL_FROM, to: rcpt.to, cc: rcpt.cc, subject, attachments: plan.attach.map((f) => f.fileName), links: plan.linked.map((f) => f.fileName), messageId: res.messageId ?? null, threadId: res.threadId ?? null }).slice(0, 4000),
        userId: user.id,
        userName: user.name,
      },
    });
    if (res.threadId) {
      await prisma
        .$executeRawUnsafe(
          `INSERT INTO order_mail_threads (order_id, thread_id, subject, participants, first_date, last_date, last_sender, msg_count, category, category_manual, source, match_reason, note, created_by_name, created_at, updated_at)
           VALUES ($1, $2, $3, $4, now(), now(), $5, 1, 'Internal', false, 'N8N', 'PO', $6, $7, now(), now()) ON CONFLICT (order_id, thread_id) DO NOTHING`,
          orderId,
          String(res.threadId),
          subject,
          [JOBCARD_MAIL_FROM, rcpt.to, ...rcpt.cc].join(', '),
          JOBCARD_MAIL_FROM,
          'Job cards / part drawings to Satya (Maintenance MAIL_JOBCARDS_33SETS_0912)',
          user.name,
        )
        .catch((e) => flags.push({ flag: 'Mail thread', detail: `Sent, but not added to the order's mail threads: ${(e as Error).message.slice(0, 150)}` }));
    }
  }

  // ---------------------------------------------------------------- report
  const summary: Row[] = [
    { item: 'Order', value: `${poNumber} (docket ${docketNo ?? '–'}, ${o.client ?? ''}${o.project ? ` – ${o.project}` : ''}${o.state ? `, ${o.state}` : ''})` },
    { item: 'BOM', value: bom ? `${bomState} – ${pieces.length} marks (upload #${bom.id}${bom.override_note ? `, ${bom.override_note}` : ''})` : 'no BOM' },
    { item: 'Job cards', value: cards.length ? `${cards.length}: ${cardRows.map((c) => c.cardNo).join(', ')}` : `NONE – ${noCardReason}. No card is created; the part drawings per mark are sent instead.` },
    { item: 'Older cutting jobs (production_jobs)', value: oldJobs.length ? `${new Set(oldJobs.map((j) => j.job_no)).size} job(s) – listed in sheet "Old jobs", not sent` : 'none' },
    { item: 'Part drawings', value: `${markRows.filter((m) => m.fileId).length} of ${markRows.length} marks have one` },
    { item: 'From', value: `${JOBCARD_MAIL_FROM} – through n8n webhook "${JOBCARD_MAIL_WEBHOOK}" (Laser mailbox). The app's "ceebuild-send-mail" always sends from info@ceebuild (from ignored) and is not used.` },
    { item: 'To', value: rcpt.to ? `${rcpt.to} (${rcpt.source === 'INPUT' ? 'input to=' : `users: ${rcpt.candidates.map((c) => c.name).join(', ')}`})` : `MISSING – ${rcpt.error}` },
    { item: 'Cc', value: rcpt.cc.length ? rcpt.cc.join(', ') : 'none' },
    { item: 'Subject', value: subject },
    { item: 'Attachments', value: plan.attach.length ? `${plan.attach.length} file(s), ${(plan.attachBytes / 1024 / 1024).toFixed(2)} MB` : 'none' },
    { item: 'Links (too big / not readable)', value: plan.linked.length ? plan.linked.map((f) => f.ref).join('; ') : 'none' },
    { item: 'Content hash', value: hash ?? '– (no To)' },
    { item: 'Already sent', value: sentSame.length ? `YES – ${sentSame.map((r) => `#${r.id} on ${dmy(r.created_at)}`).join(', ')} (Apply needs resend=true)` : prior.length ? `earlier mails with other content: ${prior.length}` : 'no' },
    { item: 'Result', value: ctx.apply ? `SENT – n8n message id ${sendResult?.messageId ?? '–'}${sendResult?.threadId ? `, thread ${sendResult.threadId}` : ''}` : 'Dry run – nothing sent' },
    ...(flags.length ? [{ item: 'Flags', value: `${flags.length} – see sheet Flags` }] : []),
  ];
  return {
    Summary: summary,
    Body: body.split('\n').map((line, i) => ({ line: i + 1, text: line })),
    Attachments: [...plan.attach.map((f) => ({ how: 'ATTACHED', file: f.fileName, kb: Math.round(f.sizeBytes / 1024), what: f.ref, link: f.link })), ...plan.linked.map((f) => ({ how: 'LINK', file: f.fileName, kb: Math.round(f.sizeBytes / 1024), what: f.ref, link: f.link }))],
    'Job cards': cards.map((c) => {
      const cr = cardRows.find((x) => x.cardNo === String(c.card_no))!;
      return { card: c.card_no, date: cr.date, plan: c.plan_no, plan_status: c.plan_status, card_status: c.status, section: c.section_label ?? c.section_key, bar_mm: c.bar_length_mm, marks: cr.marks, pcs: cr.pcs, machines: cr.machines, validated_by: c.validated_by ?? '' };
    }),
    'Part drawings': markRows.map((m) => ({ mark: m.mark, section: m.section, length_mm: m.lengthMm, qty: m.qty, part_drawing: m.drawing, approved_drawing: m.approvedDrawing ?? '', on_card: onCard.has(m.mark) ? 'yes (in the card PDF)' : 'no', link: m.fileId ? `${base}/api/drawings/open?id=${m.fileId}&mark=${encodeURIComponent(m.mark)}` : '' })),
    'Old jobs': oldJobs.map((j) => ({ job: j.job_no, date: dmy(j.planned_date), section: j.section_label, bar_mm: j.bar_length_mm, bars: j.bars, mark: j.mark_no, pcs: j.pieces_planned })),
    Recipients: rcpt.candidates.map((c) => ({ id: c.id, name: c.name, role: c.role, email: c.email ?? '–' })),
    Flags: flags,
  };
}
