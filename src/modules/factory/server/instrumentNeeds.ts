import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { isAdminRole } from '@/lib/auth/session';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { requestSummary } from '@/lib/approvalRequests';
import { AVAILABILITY, buildNeeds, needProblems, needsSummary, requiredSpecText, specCheck, type Availability, type NeedMasterRow } from '@/lib/factory/instrumentNeeds';
import type { CertCheck } from '@/lib/factory/instruments';
import { logEdit, obj, str } from '@/modules/registers/server/parse';
import { listInstrumentTypes, listLabInstruments, saveLabInstrument } from './lab';

// Required lab instruments (Fix 22, Puja 06-12-2026): the instruments the QA checks need (from qa_check_lines and the
// post-galvanising tests, master lab_instrument_needs with the required spec), Satya's marking (available + which
// instrument of the F-09 register), "To arrange" for missing / not matching, and Puja's approval of spec mismatches
// only (approval_requests INSTRUMENT_SPEC). New instruments / calibrations keep INSTRUMENT_ADD / INSTRUMENT_CALIBRATION.

const sql = Prisma.sql;
const MIGRATION = 'Required-instruments table missing – apply migration 20261211150000_lab_instrument_needs on the server (after a DB backup).';

interface DbNeed {
  id: number;
  code: string;
  label: string;
  instrument_type: string;
  check_codes: string;
  source: string;
  required_specs: unknown;
  required_text: string | null;
  sort_order: number;
  active: boolean;
  availability: string;
  instrument_id: number | null;
  spec_status: string | null;
  spec_notes: string | null;
  spec_approval: string | null;
  approval_request_id: number | null;
  remarks: string | null;
  marked_by_name: string | null;
  marked_at: Date | null;
}

const specMap = (v: unknown): Record<string, string> =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k.slice(0, 40), String(x ?? '').trim().slice(0, 60)]).filter(([, x]) => x !== '')) : {};

/** The master rows, or null when the migration is not applied yet. */
async function readMaster(): Promise<DbNeed[] | null> {
  return prisma.$queryRaw<DbNeed[]>(sql`SELECT * FROM lab_instrument_needs ORDER BY sort_order, code`).catch((e) => {
    if (/lab_instrument_needs/.test((e as Error)?.message ?? '')) return null;
    throw e;
  });
}

const toMaster = (r: DbNeed): NeedMasterRow => ({
  code: r.code,
  label: r.label,
  instrumentType: r.instrument_type,
  checkCodes: r.check_codes.split(',').map((x) => x.trim()).filter(Boolean),
  source: r.source === 'POST_GALV' ? 'POST_GALV' : 'CHECK_LINE',
  requiredSpecs: specMap(r.required_specs),
  requiredText: r.required_text,
  sortOrder: r.sort_order,
  active: r.active,
});

/** Required instruments with Satya's marking, the linked instrument, the live spec check and the "To arrange" reasons. */
export async function listInstrumentNeeds() {
  const [db, lines, instruments, types] = await Promise.all([
    readMaster(),
    prisma.qaCheckLine.findMany({ where: { active: true }, select: { code: true, label: true, unit: true, form: true, stage: true, active: true }, orderBy: { sortOrder: 'asc' } }).catch(() => []),
    listLabInstruments(),
    listInstrumentTypes(),
  ]);
  const byCode = new Map((db ?? []).map((r) => [r.code, r]));
  const inst = new Map(instruments.map((i) => [i.id, i]));
  const typeOf = new Map(types.map((t) => [t.code, t]));
  const needs = buildNeeds(lines, (db ?? []).map(toMaster));
  const rows = needs.map((n) => {
    const m = byCode.get(n.code);
    const fields = typeOf.get(n.instrumentType)?.specFields ?? [];
    const i = m?.instrument_id ? (inst.get(m.instrument_id) ?? null) : null;
    const availability = (AVAILABILITY as string[]).includes(m?.availability ?? '') ? (m!.availability as Availability) : 'TO_CHECK';
    // Live check: the instrument may have been edited after the marking.
    const check = i && !n.specToSet ? specCheck(fields, n.requiredSpecs, { specs: i.specs, rangeText: i.rangeText, leastCount: i.leastCount }) : null;
    // Puja's decision stands only for the instrument it was given on.
    const specApproval = m && m.instrument_id === i?.id && (m.spec_approval === 'PENDING' || m.spec_approval === 'APPROVED' || m.spec_approval === 'REJECTED') ? m.spec_approval : null;
    const problems = needProblems({
      availability,
      instrument: i ? { approvalStatus: i.approvalStatus, active: i.active, triggerState: i.trigger.state } : null,
      specStatus: check?.status ?? null,
      specApproval,
      specToSet: n.specToSet,
    });
    return {
      code: n.code,
      label: n.label,
      instrumentType: n.instrumentType,
      typeLabel: typeOf.get(n.instrumentType)?.label ?? n.instrumentType,
      source: n.source,
      checks: n.checks,
      checkCodes: n.checkCodes,
      requiredSpecs: n.requiredSpecs,
      requiredText: n.requiredText,
      required: requiredSpecText(fields, n.requiredSpecs, n.requiredText),
      specFields: fields,
      specToSet: n.specToSet,
      inferred: !m,
      availability,
      instrument: i ? { id: i.id, instrumentNo: i.instrumentNo, name: i.name, make: i.make, makerSerial: i.makerSerial, rangeText: i.rangeText, leastCount: i.leastCount, calibrationDate: i.calibrationDate, dueDate: i.dueDate, approvalStatus: i.approvalStatus } : null,
      specStatus: (check?.status ?? null) as CertCheck | null,
      specNotes: check?.notes ?? [],
      specApproval,
      problems,
      remarks: m?.remarks ?? null,
      markedBy: m?.marked_by_name ?? null,
      markedAt: m?.marked_at ? m.marked_at.toISOString() : null,
    };
  });
  return { setUp: db !== null, migration: db === null ? MIGRATION : null, rows, summary: needsSummary(rows) };
}
export type InstrumentNeedView = Awaited<ReturnType<typeof listInstrumentNeeds>>['rows'][number];

/**
 * Satya marks a required instrument: available (an instrument of the register, or a new one – which goes to Puja as
 * INSTRUMENT_ADD like any new instrument) or not available. A spec mismatch goes to Puja (INSTRUMENT_SPEC); Puja's
 * own marking (Admin) approves it at once. Logged in edit_logs.
 */
export async function markInstrumentNeed(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const code = str(i.code, 60);
  if (!code) throw new UserError('Which required instrument?');
  const availability = String(i.availability ?? '').toUpperCase() as Availability;
  if (!AVAILABILITY.includes(availability)) throw new UserError('Mark it available or not available.');
  const list = await listInstrumentNeeds();
  if (!list.setUp) throw new UserError(MIGRATION);
  const need = list.rows.find((r) => r.code === code);
  if (!need) throw new UserError('Required instrument not found.');
  let instrumentId: number | null = null;
  let newNote = '';
  if (availability === 'AVAILABLE') {
    const ni = i.newInstrument && typeof i.newInstrument === 'object' ? obj(i.newInstrument) : null;
    if (ni && (str(ni.name, 200) || str(ni.instrumentNo, 100))) {
      const r = await saveLabInstrument({ ...ni, id: null, instrumentType: need.instrumentType, reason: `Required instrument: ${need.label}` }, user);
      instrumentId = r.id;
      if (r.approvalStatus === 'PENDING') newNote = ' New instrument sent to Puja (it is in use once she approves).';
    } else {
      instrumentId = Number(i.instrumentId) > 0 ? Number(i.instrumentId) : null;
      if (!instrumentId) throw new UserError('Pick the instrument from the register, or enter the new instrument (name, ID no., make, serial, range, calibration).');
    }
  }
  const instrument = instrumentId ? await prisma.qaInstrument.findUnique({ where: { id: instrumentId } }) : null;
  if (instrumentId && !instrument) throw new UserError('Instrument not found in the register.');
  const check = instrument && !need.specToSet ? specCheck(need.specFields, need.requiredSpecs, { specs: specMap(instrument.specs), rangeText: instrument.rangeText, leastCount: instrument.leastCount }) : null;
  const mismatch = check?.status === 'MISMATCH';
  const isAdmin = isAdminRole(user.role);
  const remarks = str(i.remarks, 500);
  return prisma.$transaction(async (tx) => {
    const before = (await tx.$queryRaw<DbNeed[]>(sql`SELECT * FROM lab_instrument_needs WHERE code = ${code}`))[0] ?? null;
    const [row] = await tx.$queryRaw<{ id: number }[]>(sql`
      INSERT INTO lab_instrument_needs (code, label, instrument_type, check_codes, source, required_specs, availability, instrument_id, spec_status, spec_notes, spec_approval, approval_request_id, remarks, marked_by_name, marked_at, updated_by_name, updated_at)
      VALUES (${code}, ${need.label}, ${need.instrumentType}, ${need.inferred ? need.checkCodes.join(",") : ""}, ${need.source}, ${JSON.stringify(need.requiredSpecs)}::jsonb, ${availability}, ${instrumentId}, ${check?.status ?? null}, ${check ? check.notes.join('; ').slice(0, 1000) || null : null}, NULL, NULL, ${remarks}, ${user.name}, now(), ${user.name}, now())
      ON CONFLICT (code) DO UPDATE SET availability = EXCLUDED.availability, instrument_id = EXCLUDED.instrument_id, spec_status = EXCLUDED.spec_status, spec_notes = EXCLUDED.spec_notes,
        spec_approval = NULL, approval_request_id = NULL, remarks = EXCLUDED.remarks, marked_by_name = EXCLUDED.marked_by_name, marked_at = now(), updated_by_name = EXCLUDED.updated_by_name, updated_at = now()
      RETURNING id`);
    // An older spec request of this need is replaced by this marking.
    const old = await tx.approvalRequest.findMany({ where: { type: 'INSTRUMENT_SPEC', status: 'PENDING', refTable: 'lab_instrument_needs', refId: row.id }, select: { id: true } });
    for (const o of old) {
      await tx.approvalRequest.update({ where: { id: o.id }, data: { status: 'WITHDRAWN', remark: 'Replaced by a newer marking', decidedByName: user.name, decidedAt: new Date() } });
      await tx.editLog.create({ data: { tableName: 'approval_requests', recordId: o.id, fieldName: 'status', oldValue: 'PENDING', newValue: 'WITHDRAWN (replaced by a newer marking)', ...auditUser(user) } });
    }
    let approval: string | null = null;
    let reqId: number | null = null;
    if (mismatch && instrument) {
      if (isAdmin) approval = 'APPROVED';
      else {
        const payload = { needId: row.id, needCode: code, needLabel: need.label, instrumentId: instrument.id, instrumentNo: instrument.instrumentNo, name: instrument.name, required: need.required, notes: check!.notes.join('; ').slice(0, 500) };
        const req = await tx.approvalRequest.create({
          data: { type: 'INSTRUMENT_SPEC', refTable: 'lab_instrument_needs', refId: row.id, summary: requestSummary('INSTRUMENT_SPEC', payload), payload: payload as Prisma.InputJsonValue, reason: remarks && remarks.length >= 5 ? remarks : 'Instrument available, spec does not match the required spec', requestedById: user.id, requestedByName: user.name },
        });
        await tx.editLog.create({ data: { tableName: 'approval_requests', recordId: req.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ type: 'INSTRUMENT_SPEC', ...payload }), ...auditUser(user) } });
        approval = 'PENDING';
        reqId = req.id;
      }
      await tx.$executeRaw(sql`UPDATE lab_instrument_needs SET spec_approval = ${approval}, approval_request_id = ${reqId} WHERE id = ${row.id}`);
    }
    await logEdit(
      tx,
      user,
      'lab_instrument_needs',
      row.id,
      'marking',
      before ? { availability: before.availability, instrumentId: before.instrument_id, specStatus: before.spec_status, specApproval: before.spec_approval } : 'NONE (New Record)',
      { availability, instrumentId, specStatus: check?.status ?? null, specApproval: approval, remarks },
    );
    const msg =
      availability === 'NOT_AVAILABLE'
        ? `${need.label}: not available – to arrange.`
        : availability === 'TO_CHECK'
          ? `${need.label}: back to "to check".`
          : mismatch
            ? approval === 'APPROVED'
              ? `${need.label}: ${instrument!.instrumentNo} marked; spec mismatch accepted (Admin).`
              : `${need.label}: ${instrument!.instrumentNo} does not meet the required spec – sent to Puja.`
            : `${need.label}: ${instrument?.instrumentNo ?? ''} marked available.`;
    return msg + newNote;
  });
}

/** Puja's decision on a spec mismatch (approval request INSTRUMENT_SPEC); only for the instrument it was raised on. */
export async function decideInstrumentSpec(p: Record<string, unknown>, approve: boolean, user: AuthUser): Promise<string> {
  const needId = Number(p.needId);
  const instrumentId = Number(p.instrumentId);
  return prisma.$transaction(async (tx) => {
    const [n] = await tx.$queryRaw<DbNeed[]>(sql`SELECT * FROM lab_instrument_needs WHERE id = ${needId}`);
    if (!n) throw new UserError('Required instrument not found.');
    if (n.instrument_id !== instrumentId || n.spec_approval !== 'PENDING') return `${n.label}: the marking has changed since – nothing to apply.`;
    const next = approve ? 'APPROVED' : 'REJECTED';
    await tx.$executeRaw(sql`UPDATE lab_instrument_needs SET spec_approval = ${next}, updated_by_name = ${user.name}, updated_at = now() WHERE id = ${needId}`);
    await logEdit(tx, user, 'lab_instrument_needs', needId, 'spec_approval', 'PENDING', next);
    return approve ? `${n.label}: spec mismatch accepted – instrument ${String(p.instrumentNo ?? '')} counts as arranged.` : `${n.label}: spec mismatch rejected – still to arrange.`;
  });
}

/** Admin edits the required spec of a required instrument (editable master). Logged. */
export async function saveInstrumentNeedSpec(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const code = str(i.code, 60);
  if (!code) throw new UserError('Which required instrument?');
  const list = await listInstrumentNeeds();
  if (!list.setUp) throw new UserError(MIGRATION);
  const need = list.rows.find((r) => r.code === code);
  if (!need) throw new UserError('Required instrument not found.');
  const allowed = new Set(need.specFields.map((f) => f.key));
  const specs = Object.fromEntries(Object.entries(specMap(i.requiredSpecs)).filter(([k]) => allowed.has(k)));
  const text = str(i.requiredText, 300);
  const label = str(i.label, 200) ?? need.label;
  return prisma.$transaction(async (tx) => {
    const before = (await tx.$queryRaw<DbNeed[]>(sql`SELECT * FROM lab_instrument_needs WHERE code = ${code}`))[0] ?? null;
    const [row] = await tx.$queryRaw<{ id: number }[]>(sql`
      INSERT INTO lab_instrument_needs (code, label, instrument_type, check_codes, source, required_specs, required_text, updated_by_name, updated_at)
      VALUES (${code}, ${label}, ${need.instrumentType}, ${need.inferred ? need.checkCodes.join(",") : ""}, ${need.source}, ${JSON.stringify(specs)}::jsonb, ${text}, ${user.name}, now())
      ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, required_specs = EXCLUDED.required_specs, required_text = EXCLUDED.required_text, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()
      RETURNING id`);
    await logEdit(tx, user, 'lab_instrument_needs', row.id, 'required_spec', before ? { label: before.label, requiredSpecs: before.required_specs, requiredText: before.required_text } : 'NONE (New Record)', { label, requiredSpecs: specs, requiredText: text });
    return `${label}: required spec saved.`;
  });
}
