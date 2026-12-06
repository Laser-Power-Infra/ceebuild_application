import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { archiveFile } from '@/lib/s3';
import { geminiJson, geminiMimeOf } from '@/lib/gemini';
import { itemsFromSheet, newItemsOnly, SHEET_EXT, type AnnexureItem } from '@/lib/enquiry/annexure';
import { createDocketItems } from '@/modules/dockets/server/createItems';
import { createDocketForIntake } from './intake';

// Enquiry annexure / BOQ upload and the enquiry logged by hand (user 05-12-2026: logged enquiries got no items; no
// provision to attach the annexure). Excel / CSV is read without AI; PDF / scans by one guarded AI call per file
// (cached per file, purpose enquiry_annexure). Items go onto the enquiry's docket (only lines not already there);
// an enquiry without a docket gets one – an Admin's upload / log creates it at once, anyone else's waits for the
// Admin's Approve (the docket no. is the Quotation No.). Every change is in edit_logs.

export type UpFile = { name: string; type: string; bytes: Buffer };

const MAX_FILE = 12 * 1024 * 1024;
const ANNEX_SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: { type: 'ARRAY', items: { type: 'OBJECT', properties: { description: { type: 'STRING' }, qty: { type: 'STRING', nullable: true }, unit: { type: 'STRING', nullable: true }, note: { type: 'STRING', nullable: true } }, required: ['description'] } },
  },
  required: ['items'],
};
const ANNEX_PROMPT = `This is the annexure / BOQ / schedule of quantities of an enquiry to CEEBUILD COMPANY (galvanised steel fabricated
structures for power distribution: cross arms, channels, clamps, earthing, fencing, stay sets ...). It may be scanned: read it by OCR.
Return every item line: description as printed (short form ok, keep sizes), qty as printed, unit as printed (Set, Nos, Kg, MT, Mtr, Sqm),
note = size / specification column or remark if any. Skip serial-number-only rows, section headings without qty, totals and taxes.
Do not invent lines. Return JSON matching the schema.`;

/** Items of one annexure file. */
export async function readAnnexure(f: UpFile): Promise<{ items: AnnexureItem[]; how: string }> {
  if (f.bytes.length > MAX_FILE) throw new UserError(`${f.name} is larger than 12 MB.`);
  if (SHEET_EXT.test(f.name)) {
    const wb = XLSX.read(f.bytes, { type: 'buffer' });
    const items: AnnexureItem[] = [];
    const notes: string[] = [];
    for (const name of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: false, blankrows: false });
      const r = itemsFromSheet(rows);
      if (r.headerRow !== null) notes.push(`${name}: ${r.items.length} line(s)`);
      items.push(...r.items);
    }
    return { items, how: notes.length ? `read from the sheet (${notes.join(', ')})` : 'no item table found (needs a header row with Description and Qty / Unit)' };
  }
  const mime = geminiMimeOf(f.name);
  if (!mime) throw new UserError(`${f.name}: attach Excel / CSV, PDF or a photo / scan of the annexure.`);
  const { data } = await geminiJson<{ items?: AnnexureItem[] }>({ files: [{ mimeType: mime, data: f.bytes, name: f.name }], prompt: ANNEX_PROMPT, schema: ANNEX_SCHEMA, purpose: 'enquiry_annexure', refTable: 'enquiry_intakes' });
  const items = (data.items ?? [])
    .map((i) => ({ description: String(i.description ?? '').trim().slice(0, 400), qty: i.qty ? String(i.qty).trim() : null, unit: i.unit ? String(i.unit).trim().slice(0, 30) : null, note: i.note ? String(i.note).trim().slice(0, 200) : null }))
    .filter((i) => i.description);
  return { items, how: 'read by AI from the PDF / scan' };
}

type FileNote = { name: string; kind: string; key: string | null; items: number; how: string; by: string; at: string };

async function readAll(intakeId: number | null, files: UpFile[], user: AuthUser) {
  const found: AnnexureItem[] = [];
  const notes: FileNote[] = [];
  for (const f of files) {
    const r = await readAnnexure(f);
    const key = await archiveFile(`enquiry/annexure/${intakeId ?? 'new'}`, f.name, f.bytes, f.type || 'application/octet-stream').catch(() => null);
    found.push(...r.items);
    notes.push({ name: f.name.slice(0, 200), kind: 'ANNEXURE', key, items: r.items.length, how: r.how, by: user.name, at: new Date().toISOString() });
  }
  return { found, notes };
}

const toRow = (i: AnnexureItem) => ({ itemNameParty: [i.description, i.note].filter(Boolean).join(' – ').slice(0, 600), qty: i.qty ?? '', uom: i.unit ?? '', ourItemName: '', size: '', finish: '' as const, finishTouched: false, hsn: '' });

/**
 * Attach annexure file(s) to an enquiry: items read and added to its docket (new lines only); no docket yet = the items
 * are kept on the enquiry and the docket is made (Admin) or waits for the Admin's Approve.
 */
export async function attachAnnexure(intakeId: number, files: UpFile[], user: AuthUser) {
  if (!files.length) throw new UserError('Choose the annexure file.');
  const intake = await prisma.enquiryIntake.findUnique({ where: { id: intakeId } });
  if (!intake) throw new UserError('Enquiry not found.');
  const { found, notes } = await readAll(intakeId, files, user);
  const filesJson = [...(Array.isArray(intake.files) ? (intake.files as unknown[]) : []), ...notes] as Prisma.InputJsonValue;
  let added = 0;
  let docketNo = intake.docketNo;
  let message: string;
  if (intake.docketNo) {
    const existing = await prisma.itemTable.findMany({ where: { docketNoQtnNo: intake.docketNo }, select: { itemNameParty: true, qty: true } });
    const fresh = newItemsOnly(found, existing.map((e) => ({ description: String(e.itemNameParty ?? '').split(' – ')[0], qty: e.qty === null || e.qty === undefined ? null : String(e.qty) })));
    if (fresh.length) {
      const r = await createDocketItems(intake.docketNo, fresh.map(toRow), user);
      added = r.items.length;
    }
    await prisma.enquiryIntake.update({ where: { id: intakeId }, data: { files: filesJson } });
    message = `${found.length} line(s) read, ${added} new item(s) added to ${intake.docketNo}${found.length - added ? ` (${found.length - added} already there)` : ''}.`;
  } else {
    const e = (intake.extracted ?? {}) as Record<string, unknown>;
    const had = Array.isArray(e.items) ? (e.items as { description?: string; qty?: string | null }[]) : [];
    const fresh = newItemsOnly(found, had.map((h) => ({ description: String(h.description ?? ''), qty: h.qty ?? null })));
    const items = [...had, ...fresh.map((i) => ({ description: i.description, qty: i.qty, unit: i.unit, note: i.note }))];
    await prisma.enquiryIntake.update({
      where: { id: intakeId },
      data: { files: filesJson, extracted: { ...e, mailClass: e.mailClass ?? 'ENQUIRY', items } as Prisma.InputJsonValue, ...(items.length && intake.error?.startsWith('No item list') ? { error: null } : {}) },
    });
    added = fresh.length;
    if (items.length && isAdminRole(user.role) && ['BACKLOG', 'ORDER_REQUEST', 'NOT_ENQUIRY', 'FAILED'].includes(intake.status)) {
      if (intake.status !== 'BACKLOG') await prisma.enquiryIntake.update({ where: { id: intakeId }, data: { status: 'BACKLOG', classification: 'ENQUIRY' } });
      const d = await createDocketForIntake(intakeId, user.name);
      docketNo = d.docketNo;
      message = `${found.length} line(s) read; docket ${d.docketNo} made with ${items.length} item(s).`;
    } else message = `${found.length} line(s) read, ${added} kept on the enquiry.${items.length ? ' An Admin gives the docket number (Approve) – the items go onto it.' : ''}`;
  }
  await prisma.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: intakeId, fieldName: 'annexure', oldValue: null, newValue: JSON.stringify({ files: notes.map((n) => `${n.name}: ${n.items} line(s), ${n.how}`), added, docketNo }).slice(0, 2000), userId: user.id, userName: user.name } });
  return { intakeId, docketNo, read: found.length, added, message, notes: notes.map((n) => `${n.name}: ${n.how}`) };
}

const dmyOf = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split('-').reverse().join('-') : null);

/**
 * Enquiry logged by hand (phone call, WhatsApp, a mail outside the read mailboxes): party, subject, enquiry no., due date,
 * delivery, typed / pasted items and annexure files. Same row as a mailed enquiry (thread "manual:…"), so the tracker,
 * reminders, costing and offer work the same. Admin: docket at once; others: waits for the Admin's Approve.
 */
export async function logEnquiry(i: Record<string, unknown>, files: UpFile[], user: AuthUser) {
  const s = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n) || null;
  const party = s(i.party, 300);
  if (!party) throw new UserError('Party name is required.');
  const typed = (Array.isArray(i.items) ? (i.items as Record<string, unknown>[]) : [])
    .map((x) => ({ description: s(x.itemNameParty ?? x.description, 400) ?? '', qty: s(x.qty, 30), unit: s(x.uom ?? x.unit, 30), note: s(x.size ?? x.note, 200) }))
    .filter((x) => x.description);
  if (!typed.length && !files.length) throw new UserError('Add the items or attach the annexure / BOQ.');
  const due = s(i.dueDate, 10);
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new UserError('Due date is not a date.');
  const recd = s(i.receivedOn, 10) ?? new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const row = await prisma.enquiryIntake.create({
    data: {
      threadRef: `manual:${Date.now().toString(36)}-${user.id}`,
      classification: 'ENQUIRY',
      status: 'BACKLOG',
      subject: s(i.subject, 500) ?? `Enquiry from ${party}`,
      sender: `${s(i.contact, 200) ?? party} (logged by ${user.name})`,
      mailDate: new Date(`${recd}T00:00:00+05:30`),
      partyName: party,
      enquiryNo: s(i.enquiryNo, 100),
      dueDate: due ? new Date(`${due}T00:00:00Z`) : null,
      files: [] as Prisma.InputJsonValue,
      extracted: {
        mailClass: 'ENQUIRY',
        source: 'MANUAL',
        party,
        partyAddress: s(i.partyAddress, 500),
        contactName: s(i.contact, 200),
        utility: s(i.utility, 100),
        billingState: s(i.billingState, 100),
        deliveryState: s(i.deliveryState, 100),
        deliveryLocation: s(i.deliveryLocation, 300),
        enquiryNo: s(i.enquiryNo, 100),
        dueDate: dmyOf(due),
        tender: i.tender === true || i.tender === 'true',
        terms: s(i.terms, 1000),
        items: typed,
        documents: [],
        notes: s(i.notes, 1000) ? [s(i.notes, 1000)] : [],
      } as Prisma.InputJsonValue,
    },
  });
  await prisma.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ source: 'Logged by hand', party, subject: row.subject, items: typed.length, files: files.map((f) => f.name) }).slice(0, 2000), userId: user.id, userName: user.name } });
  if (files.length) {
    const r = await attachAnnexure(row.id, files, user);
    if (r.docketNo) return { id: row.id, docketNo: r.docketNo, message: `Enquiry #${row.id} logged. ${r.message}` };
  }
  if (isAdminRole(user.role)) {
    const d = await createDocketForIntake(row.id, user.name);
    return { id: row.id, docketNo: d.docketNo, message: `Enquiry #${row.id} logged; docket ${d.docketNo} made with ${typed.length} item(s).` };
  }
  return { id: row.id, docketNo: null, message: `Enquiry #${row.id} logged. An Admin gives the docket number (Approve) – the items go onto it.` };
}
