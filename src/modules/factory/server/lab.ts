import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { requestSummary } from '@/lib/approvalRequests';
import { sendWhatsApp } from '@/lib/whatsapp';
import { istClock } from '@/lib/factory/hourly';
import { bulkDuplicateNos, bulkRowProblem, calibratedOn, calibrationChanged, calibrationTrigger, nextDueDate, parseSpecFields, validateCertificate } from '@/lib/factory/instruments';
import { d10, isoDate, logEdit, obj, optInt, str } from '@/modules/registers/server/parse';
import { getFactorySettings } from './settings';

// Lab & Instruments (spec 7B) – the F-09 register (qa_instruments) extended, not a second register:
// Ceebuild Sl. No., make, maker serial, type-specific specs (instrument_types), calibration certificate values
// validated against the specs, due-date trigger with lead time, add-instrument with Puja's approval
// (approval_requests INSTRUMENT_ADD), calibrated instrument list for every test report. Lab basics checklist.

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const today = () => istClock(new Date()).date;
const jsonObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const cleanMap = (v: unknown) => Object.fromEntries(Object.entries(jsonObj(v)).map(([k, x]) => [k.slice(0, 40), String(x ?? '').trim().slice(0, 60)]).filter(([, x]) => x !== ''));

export async function listInstrumentTypes() {
  const rows = await prisma.instrumentType.findMany({ where: { active: true }, orderBy: { label: 'asc' } });
  return rows.map((t) => ({ code: t.code, label: t.label, intervalMonths: t.intervalMonths, specFields: parseSpecFields(t.specFields) }));
}

/** Lab view of the F-09 register: type specs, certificate check, due trigger with lead time, approval. */
export async function listLabInstruments() {
  const [rows, types, s, calReqs] = await Promise.all([
    prisma.qaInstrument.findMany({ orderBy: [{ active: 'desc' }, { instrumentNo: 'asc' }] }),
    listInstrumentTypes(),
    getFactorySettings(),
    prisma.approvalRequest.findMany({ where: { type: 'INSTRUMENT_CALIBRATION', status: 'PENDING' }, select: { id: true, refId: true, payload: true, requestedByName: true }, orderBy: { id: 'desc' } }).catch(() => []),
  ]);
  const t = today();
  const typeLabel = new Map(types.map((x) => [x.code, x.label]));
  const calPending = new Map<number, { requestId: number; calibrationDate: string | null; dueDate: string | null; certName: string | null; by: string | null }>();
  for (const q of calReqs) {
    if (!q.refId || calPending.has(q.refId)) continue;
    const p = jsonObj(q.payload);
    calPending.set(q.refId, { requestId: q.id, calibrationDate: p.calibrationDate ? String(p.calibrationDate) : null, dueDate: p.dueDate ? String(p.dueDate) : null, certName: p.certName ? String(p.certName) : null, by: q.requestedByName });
  }
  return rows.map((r) => {
    const due = d10(r.dueDate);
    const lead = r.leadDays ?? s.calibrationLeadDays;
    return {
      calibrationPending: calPending.get(r.id) ?? null,
      id: r.id,
      ceebuildSlNo: r.ceebuildSlNo,
      name: r.name,
      instrumentNo: r.instrumentNo,
      instrumentType: r.instrumentType,
      typeLabel: r.instrumentType ? (typeLabel.get(r.instrumentType) ?? r.instrumentType) : null,
      make: r.make,
      makerSerial: r.makerSerial,
      rangeText: r.rangeText,
      leastCount: r.leastCount,
      specs: jsonObj(r.specs) as Record<string, string>,
      certValues: jsonObj(r.certValues) as Record<string, string>,
      certCheck: r.certCheck,
      certCheckNotes: r.certCheckNotes,
      calibrationDate: d10(r.calibrationDate),
      dueDate: due,
      leadDays: r.leadDays,
      agency: r.agency,
      certKey: r.certKey,
      certName: r.certName,
      location: r.location,
      remarks: r.remarks,
      active: r.active,
      approvalStatus: r.approvalStatus,
      trigger: calibrationTrigger(due, lead, t),
    };
  });
}
export type LabInstrumentView = Awaited<ReturnType<typeof listLabInstruments>>[number];

/**
 * Add / edit an instrument with the lab fields. A new instrument added by anyone but an Admin is PENDING (not
 * in use, not selectable on records) until Puja approves the INSTRUMENT_ADD request.
 */
export async function saveLabInstrument(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const id = i.id ? Number(i.id) : null;
  const name = str(i.name, 200);
  const instrumentNo = str(i.instrumentNo, 100);
  if (!name || !instrumentNo) throw new UserError('Instrument name and ID no. are required.');
  const instrumentType = str(i.instrumentType, 40);
  const types = await listInstrumentTypes();
  const type = instrumentType ? types.find((x) => x.code === instrumentType) : null;
  if (instrumentType && !type) throw new UserError('Unknown instrument type.');
  const calibrationDate = isoDate(i.calibrationDate);
  let dueDate = isoDate(i.dueDate);
  if (calibrationDate && !dueDate && type) dueDate = nextDueDate(calibrationDate, type.intervalMonths);
  if (calibrationDate && dueDate && dueDate < calibrationDate) throw new UserError('Due date is before the calibration date.');
  const specs = cleanMap(i.specs);
  const certValues = cleanMap(i.certValues);
  const check = type && Object.keys(certValues).length ? validateCertificate(type.specFields, specs, certValues) : null;
  const certKey = typeof i.certKey === 'string' && i.certKey.startsWith('qa-records/') ? i.certKey : null;
  const isAdmin = isAdminRole(user.role);
  const data = {
    name,
    instrumentNo,
    ceebuildSlNo: str(i.ceebuildSlNo, 40),
    instrumentType,
    make: str(i.make, 100),
    makerSerial: str(i.makerSerial, 100),
    rangeText: str(i.rangeText, 100),
    leastCount: str(i.leastCount, 100),
    specs: specs as Prisma.InputJsonValue,
    certValues: certValues as Prisma.InputJsonValue,
    certCheck: check?.status ?? null,
    certCheckNotes: check ? check.notes.join('; ').slice(0, 1000) || null : null,
    calibrationDate: calibrationDate ? day(calibrationDate) : null,
    dueDate: dueDate ? day(dueDate) : null,
    leadDays: optInt(i.leadDays, 'Lead days', 365),
    agency: str(i.agency, 200),
    location: str(i.location, 200),
    remarks: str(i.remarks, 1000),
    updatedByName: user.name,
    ...(certKey ? { certKey, certName: str(i.certName, 200) } : {}),
  };
  const wantActive = !(i.active === false || i.active === 'false');
  return prisma.$transaction(async (tx) => {
    const dup = await tx.qaInstrument.findUnique({ where: { instrumentNo } });
    if (dup && dup.id !== id) throw new UserError(`Instrument ${instrumentNo} is already in the register.`);
    if (data.ceebuildSlNo) {
      const dupSl = await tx.qaInstrument.findFirst({ where: { ceebuildSlNo: data.ceebuildSlNo, NOT: id ? { id } : undefined } });
      if (dupSl) throw new UserError(`Ceebuild Sl. No. ${data.ceebuildSlNo} is already used by ${dupSl.instrumentNo}.`);
    }
    if (id) {
      const before = await tx.qaInstrument.findUnique({ where: { id } });
      if (!before) throw new UserError('Instrument not found.');
      const active = before.approvalStatus === 'APPROVED' ? wantActive : false;
      // A new calibration of an approved instrument (QC, not Admin) waits for Puja: the other fields save now, the
      // calibration (date, due, agency, certificate) goes to approval_requests INSTRUMENT_CALIBRATION.
      const changed = calibrationChanged(
        { calibrationDate: d10(before.calibrationDate), dueDate: d10(before.dueDate), agency: before.agency, certKey: before.certKey, certValues: cleanMap(before.certValues) },
        { calibrationDate, dueDate, agency: data.agency, certKey, certValues },
      );
      if (!isAdmin && before.approvalStatus === 'APPROVED' && changed) {
        if (!calibrationDate || !dueDate) throw new UserError('A new calibration needs the calibration date and the due date (or an instrument type with its interval).');
        /* eslint-disable @typescript-eslint/no-unused-vars */
        const { calibrationDate: _c, dueDate: _d, agency: _a, certValues: _v, certCheck: _k, certCheckNotes: _n, certKey: _ck, certName: _cn, ...restNoCert } = data as typeof data & { certKey?: string; certName?: string | null };
        /* eslint-enable @typescript-eslint/no-unused-vars */
        await tx.qaInstrument.update({ where: { id }, data: { ...restNoCert, active } });
        await logEdit(tx, user, 'qa_instruments', id, 'ALL_FIELDS', { ...before, certKey: undefined }, { ...restNoCert, active, calibration: 'sent for approval' });
        const payload = {
          instrumentId: id,
          instrumentNo,
          name,
          calibrationDate,
          dueDate,
          agency: data.agency,
          certKey: certKey ?? before.certKey,
          certName: certKey ? str(i.certName, 200) : before.certName,
          certValues,
          certCheck: data.certCheck,
          certCheckNotes: data.certCheckNotes,
          previous: { calibrationDate: d10(before.calibrationDate), dueDate: d10(before.dueDate), certName: before.certName },
        };
        const old = await tx.approvalRequest.findMany({ where: { type: 'INSTRUMENT_CALIBRATION', status: 'PENDING', refTable: 'qa_instruments', refId: id }, select: { id: true } });
        for (const o of old) {
          await tx.approvalRequest.update({ where: { id: o.id }, data: { status: 'WITHDRAWN', remark: 'Replaced by a newer calibration entry', decidedByName: user.name, decidedAt: new Date() } });
          await tx.editLog.create({ data: { tableName: 'approval_requests', recordId: o.id, fieldName: 'status', oldValue: 'PENDING', newValue: 'WITHDRAWN (replaced by a newer calibration entry)', ...auditUser(user) } });
        }
        const reason = str(i.reason, 1000) ?? '';
        const req = await tx.approvalRequest.create({
          data: { type: 'INSTRUMENT_CALIBRATION', refTable: 'qa_instruments', refId: id, summary: requestSummary('INSTRUMENT_CALIBRATION', payload), payload: payload as Prisma.InputJsonValue, reason: reason.length >= 5 ? reason : 'New calibration certificate', requestedById: user.id, requestedByName: user.name },
        });
        await tx.editLog.create({ data: { tableName: 'approval_requests', recordId: req.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ type: 'INSTRUMENT_CALIBRATION', ...payload }), ...auditUser(user) } });
        return { id, approvalStatus: 'CALIBRATION_PENDING', certCheck: data.certCheck };
      }
      await tx.qaInstrument.update({ where: { id }, data: { ...data, active } });
      await logEdit(tx, user, 'qa_instruments', id, 'ALL_FIELDS', { ...before, certKey: undefined }, { ...data, active, certKey: undefined });
      return { id, approvalStatus: before.approvalStatus, certCheck: data.certCheck };
    }
    const row = await tx.qaInstrument.create({ data: { ...data, active: isAdmin ? wantActive : false, approvalStatus: isAdmin ? 'APPROVED' : 'PENDING' } });
    await logEdit(tx, user, 'qa_instruments', row.id, 'ALL_FIELDS', 'NONE (New Record)', { ...data, certKey: undefined });
    if (!isAdmin) {
      const payload = { instrumentId: row.id, instrumentNo, name, slNo: data.ceebuildSlNo };
      const reason = str(i.reason, 1000) ?? 'New instrument for the lab';
      const req = await tx.approvalRequest.create({
        data: { type: 'INSTRUMENT_ADD', refTable: 'qa_instruments', refId: row.id, summary: requestSummary('INSTRUMENT_ADD', payload), payload: payload as Prisma.InputJsonValue, reason: reason.length >= 5 ? reason : 'New instrument for the lab', requestedById: user.id, requestedByName: user.name },
      });
      await tx.qaInstrument.update({ where: { id: row.id }, data: { approvalRequestId: req.id } });
      await tx.editLog.create({ data: { tableName: 'approval_requests', recordId: req.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ type: 'INSTRUMENT_ADD', ...payload }), ...auditUser(user) } });
    }
    return { id: row.id, approvalStatus: isAdmin ? 'APPROVED' : 'PENDING', certCheck: data.certCheck };
  });
}

/** Applied by the approval request (Puja approves): instrument APPROVED and in use. */
export async function applyInstrumentAdd(instrumentId: number, admin: AuthUser): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const r = await tx.qaInstrument.findUnique({ where: { id: instrumentId } });
    if (!r) throw new UserError('Instrument not found.');
    if (r.approvalStatus === 'APPROVED') return `${r.instrumentNo} is already approved.`;
    await tx.qaInstrument.update({ where: { id: instrumentId }, data: { approvalStatus: 'APPROVED', active: true, updatedByName: admin.name } });
    await logEdit(tx, admin, 'qa_instruments', instrumentId, 'approval_status', r.approvalStatus, 'APPROVED');
    return `Instrument ${r.instrumentNo} approved and in use.`;
  });
}

/** Applied by the approval request (Puja approves a new calibration): dates, agency, certificate on the instrument, in use. */
export async function applyInstrumentCalibration(p: Record<string, unknown>, admin: AuthUser): Promise<string> {
  const instrumentId = Number(p.instrumentId);
  const calibrationDate = isoDate(p.calibrationDate);
  const dueDate = isoDate(p.dueDate);
  if (!calibrationDate || !dueDate) throw new UserError('Calibration date / due date missing on the request.');
  return prisma.$transaction(async (tx) => {
    const r = await tx.qaInstrument.findUnique({ where: { id: instrumentId } });
    if (!r) throw new UserError('Instrument not found.');
    const certKey = typeof p.certKey === 'string' && p.certKey.startsWith('qa-records/') ? p.certKey : r.certKey;
    const data = {
      calibrationDate: day(calibrationDate),
      dueDate: day(dueDate),
      agency: str(p.agency, 200),
      certKey,
      certName: certKey === r.certKey ? r.certName : str(p.certName, 200),
      certValues: cleanMap(p.certValues) as Prisma.InputJsonValue,
      certCheck: str(p.certCheck, 20),
      certCheckNotes: str(p.certCheckNotes, 1000),
      active: true,
      approvalStatus: 'APPROVED',
      dueAlertSentFor: null,
      updatedByName: admin.name,
    };
    await tx.qaInstrument.update({ where: { id: instrumentId }, data });
    await logEdit(
      tx,
      admin,
      'qa_instruments',
      instrumentId,
      'calibration',
      { calibrationDate: d10(r.calibrationDate), dueDate: d10(r.dueDate), agency: r.agency, certName: r.certName, active: r.active },
      { calibrationDate, dueDate, agency: data.agency, certName: data.certName, active: true },
    );
    return `Calibration of ${r.instrumentNo} approved: due ${dueDate}, in use.`;
  });
}

/**
 * Bulk entry (QC, a table of several instruments). Blank rows are skipped; each row is saved on its own (one bad row
 * does not stop the others) and – for QC – goes to Puja as its own INSTRUMENT_ADD request.
 */
export async function saveLabInstrumentsBulk(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const rows = (Array.isArray(i.rows) ? i.rows : []).slice(0, 100).map((x) => obj(x));
  const dups = bulkDuplicateNos(rows);
  if (dups.length) throw new UserError(`ID no. typed twice in the table: ${dups.join(', ')}.`);
  const reason = str(i.reason, 1000);
  const results: { row: number; instrumentNo: string; ok: boolean; status: string }[] = [];
  for (const [n, r] of rows.entries()) {
    const problem = bulkRowProblem(r);
    if (problem === 'BLANK') continue;
    const no = String(r.instrumentNo ?? '').trim();
    if (problem) {
      results.push({ row: n + 1, instrumentNo: no, ok: false, status: problem });
      continue;
    }
    try {
      const s = await saveLabInstrument({ ...r, id: null, reason: reason ?? r.reason }, user);
      results.push({ row: n + 1, instrumentNo: no, ok: true, status: s.approvalStatus === 'PENDING' ? 'Sent to Puja' : 'Saved – in use' });
    } catch (e) {
      results.push({ row: n + 1, instrumentNo: no, ok: false, status: e instanceof UserError ? e.message : 'Not saved' });
    }
  }
  if (!results.length) throw new UserError('The table is empty – fill at least one row (instrument and ID no.).');
  return { saved: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
}

export async function rejectInstrumentAdd(instrumentId: number, user: AuthUser) {
  await prisma.$transaction(async (tx) => {
    const r = await tx.qaInstrument.findUnique({ where: { id: instrumentId } });
    if (!r || r.approvalStatus !== 'PENDING') return;
    await tx.qaInstrument.update({ where: { id: instrumentId }, data: { approvalStatus: 'REJECTED', active: false } });
    await logEdit(tx, user, 'qa_instruments', instrumentId, 'approval_status', 'PENDING', 'REJECTED');
  });
}

/** Calibrated instrument list for a test report on `onDate` (approved, in use, due date not passed). */
export async function calibratedInstrumentList(onDate?: string) {
  const d = isoDate(onDate) ?? today();
  const rows = await prisma.qaInstrument.findMany({ where: { active: true, approvalStatus: 'APPROVED' }, orderBy: [{ ceebuildSlNo: 'asc' }, { instrumentNo: 'asc' }] });
  const view = rows.map((r) => ({ slNo: r.ceebuildSlNo, name: r.name, instrumentNo: r.instrumentNo, make: r.make, makerSerial: r.makerSerial, rangeText: r.rangeText, leastCount: r.leastCount, calibrationDate: d10(r.calibrationDate), dueDate: d10(r.dueDate), agency: r.agency, active: r.active, approvalStatus: r.approvalStatus }));
  return calibratedOn(view, d);
}

/**
 * Calibration due-date trigger (n8n daily, /api/n8n/hourly-check?calibration=1 or its own call): instruments
 * whose alert date (due − lead days) has come, alerted once per due date. Sends only when hourly auto-send
 * is ON and calibration recipients are set (else "would send").
 */
export async function calibrationDueAlerts() {
  const s = await getFactorySettings();
  const list = (await listLabInstruments()).filter((r) => r.active && (r.trigger.state === 'DUE_SOON' || r.trigger.state === 'OVERDUE'));
  const fresh = [];
  for (const r of list) {
    const row = await prisma.qaInstrument.findUnique({ where: { id: r.id }, select: { dueAlertSentFor: true } });
    if (row?.dueAlertSentFor && d10(row.dueAlertSentFor) === r.dueDate) continue;
    fresh.push(r);
  }
  if (!fresh.length) return { due: list.length, alerted: 0, sent: false, wouldSend: false, message: null as string | null };
  const message = [`Ceebuild – calibration due (${today()})`, ...fresh.map((r) => `${r.ceebuildSlNo ? `${r.ceebuildSlNo} · ` : ''}${r.instrumentNo} ${r.name}: due ${r.dueDate}${r.trigger.state === 'OVERDUE' ? ' – OVERDUE' : ` (${r.trigger.daysLeft} days)`}`)].join('\n');
  const canSend = s.hourlyAutoSend && s.calibrationRecipients.length > 0;
  let sent = false;
  if (canSend) {
    try {
      sent = (await sendWhatsApp(s.calibrationRecipients, message)).some((x) => x.ok);
    } catch {
      sent = false;
    }
  }
  if (sent || !canSend) {
    // "would send" is also marked, so the dev default does not repeat the same alert every hour.
    for (const r of fresh) if (r.dueDate) await prisma.qaInstrument.update({ where: { id: r.id }, data: { dueAlertSentFor: day(r.dueDate) } });
  }
  return { due: list.length, alerted: fresh.length, sent, wouldSend: !canSend, message };
}

// ---------------------------------------------------------------- lab basics checklist (31 items, editable)

export async function listLabChecklist() {
  const rows = await prisma.labChecklistItem.findMany({ orderBy: { slNo: 'asc' } });
  return rows.map((r) => ({ id: r.id, slNo: r.slNo, category: r.category, item: r.item, status: r.status, checkedOn: d10(r.checkedOn), remarks: r.remarks, active: r.active, updatedByName: r.updatedByName }));
}

const CHECK_STATUS = ['TO_CHECK', 'AVAILABLE', 'NOT_AVAILABLE', 'ORDERED', 'NA'];

/** Status of an item (QC / Satya) or the item text itself (edit / add – editable master). */
export async function saveLabChecklistItem(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const id = i.id ? Number(i.id) : null;
  const status = String(i.status ?? 'TO_CHECK').toUpperCase();
  if (!CHECK_STATUS.includes(status)) throw new UserError('Unknown status.');
  return prisma.$transaction(async (tx) => {
    if (id) {
      const before = await tx.labChecklistItem.findUnique({ where: { id } });
      if (!before) throw new UserError('Item not found.');
      const data = {
        status,
        checkedOn: status !== before.status ? day(today()) : before.checkedOn,
        remarks: 'remarks' in i ? str(i.remarks, 300) : before.remarks,
        item: str(i.item, 300) ?? before.item,
        category: 'category' in i ? str(i.category, 60) : before.category,
        active: 'active' in i ? !(i.active === false || i.active === 'false') : before.active,
        updatedByName: user.name,
      };
      await tx.labChecklistItem.update({ where: { id }, data });
      await logEdit(tx, user, 'lab_checklist_items', id, 'ALL_FIELDS', { status: before.status, item: before.item, remarks: before.remarks, active: before.active }, { status, item: data.item, remarks: data.remarks, active: data.active });
      return { id };
    }
    const item = str(i.item, 300);
    if (!item) throw new UserError('Item text is required.');
    const max = await tx.labChecklistItem.aggregate({ _max: { slNo: true } });
    const row = await tx.labChecklistItem.create({ data: { slNo: (max._max.slNo ?? 0) + 1, item, category: str(i.category, 60), updatedByName: user.name } });
    await logEdit(tx, user, 'lab_checklist_items', row.id, 'ALL_FIELDS', 'NONE (New Record)', { item, slNo: row.slNo });
    return { id: row.id };
  });
}

// ---------------------------------------------------------------- lot test manual (EN / BN / HI)

export async function listLotTestManual(all = false) {
  const rows = await prisma.lotTestManual.findMany({ where: all ? {} : { active: true }, orderBy: { slNo: 'asc' } });
  return rows.map((r) => ({ id: r.id, slNo: r.slNo, topic: r.topic, textEn: r.textEn, textBn: r.textBn, textHi: r.textHi, active: r.active, updatedByName: r.updatedByName }));
}

/** Admin edits the manual text (all three languages), or adds a step. */
export async function saveLotTestManual(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const id = i.id ? Number(i.id) : null;
  const topic = str(i.topic, 120);
  const textEn = String(i.textEn ?? '').trim().slice(0, 3000);
  if (!topic || !textEn) throw new UserError('Topic and English text are required.');
  const data = { topic, textEn, textBn: String(i.textBn ?? '').trim().slice(0, 3000) || null, textHi: String(i.textHi ?? '').trim().slice(0, 3000) || null, active: !(i.active === false || i.active === 'false'), updatedByName: user.name };
  return prisma.$transaction(async (tx) => {
    if (id) {
      const before = await tx.lotTestManual.findUnique({ where: { id } });
      if (!before) throw new UserError('Step not found.');
      await tx.lotTestManual.update({ where: { id }, data });
      await logEdit(tx, user, 'lot_test_manual', id, 'ALL_FIELDS', { topic: before.topic, textEn: before.textEn, textBn: before.textBn, textHi: before.textHi, active: before.active }, data);
      return { id };
    }
    const max = await tx.lotTestManual.aggregate({ _max: { slNo: true } });
    const row = await tx.lotTestManual.create({ data: { ...data, slNo: (max._max.slNo ?? 0) + 1 } });
    await logEdit(tx, user, 'lot_test_manual', row.id, 'ALL_FIELDS', 'NONE (New Record)', data);
    return { id: row.id };
  });
}
