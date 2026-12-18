import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { cleanFileName } from '@/lib/s3';
import { normaliseRead, readSummary, type PhotoRead, type PhotoReadRaw } from '@/lib/factory/photoRead';
import { SAVED_NOT_READ } from '@/lib/factory/uploadFile';
import { readFactoryFile, storeFactoryFile, uploadBuffer } from './photos';
import { isKantaStage, isMoveKey, isSlipKind, kantaBrief, movementNet, refKindTakesStage, slipFromRead, SLIP_REF_KINDS, SLIP_REF_TABLE, type KantaStage, type MovementNet, type SlipKind, type SlipRefKind } from '@/lib/factory/kantaSlip';

/**
 * Kanta slips (Puja 09-12-2026): one table for every stage where material moves by vehicle. The screen makes a movement
 * key ("mv:…") before the entry exists; the empty / loaded slips are filed under it, and when the entry is saved the
 * movement is linked to the record(s) (weighbridge_slip_refs). AI read = the factory photo read (one lite call per file,
 * cached by sha256 – the same slip is never read twice); it only pre-fills, the user confirms. Migration
 * 20261215090000; before it is applied the slip is read but not kept (the screen says so).
 */

const sql = Prisma.sql;

export interface SlipView {
  id: number;
  kind: SlipKind;
  /** Part-load weighment: what was loaded before it. */
  label: string | null;
  stage: string;
  fileName: string;
  url: string | null;
  slipNo: string | null;
  vehicleNo: string | null;
  weightKg: number | null;
  printedNetKg: number | null;
  slipTime: string | null;
  aiSummary: string;
  /** The AI read the slip (false = not read: typed by hand from the slip). */
  readOk: boolean;
  /** Typed by hand with no slip file (Puja 10-12-2026). */
  typed: boolean;
  confirmed: boolean;
  confirmedBy: string | null;
  confirmedAt: string | null;
  createdBy: string | null;
}
export interface MovementView {
  moveKey: string;
  slips: SlipView[];
  net: MovementNet;
}

export async function slipsReady(): Promise<boolean> {
  const r = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('weighbridge_slips') IS NOT NULL AS ok`.catch(() => [{ ok: false }]);
  return !!r[0]?.ok;
}
/** file_name of a slip typed by hand with no file (weighbridge_slips.file_name is NOT NULL – no migration). */
const MANUAL_FILE_NAME = '(typed by hand – no slip file)';
const MIGRATION = 'Kanta slips are not set up on the server yet (migration 20261215090000_kanta_slips_galv_tally) – set up by the app on its next start.';

type Row = { id: number; move_key: string; stage: string; kind: string; s3_key: string | null; file_name: string; slip_no: string | null; vehicle_no: string | null; weight_kg: number | null; printed_net_kg: number | null; slip_time: Date | null; ai_read: PhotoReadRaw | null; ai_note: string | null; confirmed_by: string | null; confirmed_at: Date | null; created_by: string | null; part_label?: string | null };
const view = (r: Row): SlipView => ({
  id: r.id,
  kind: isSlipKind(r.kind) ? r.kind : 'EMPTY',
  label: r.part_label ?? null,
  stage: r.stage,
  fileName: r.file_name,
  url: r.s3_key ? `/api/attachments/${encodeURIComponent(r.s3_key)}` : null,
  slipNo: r.slip_no,
  vehicleNo: r.vehicle_no,
  weightKg: r.weight_kg === null ? null : Number(r.weight_kg),
  printedNetKg: r.printed_net_kg === null ? null : Number(r.printed_net_kg),
  slipTime: r.slip_time ? new Date(r.slip_time).toISOString() : null,
  aiSummary: r.ai_read ? readSummary(normaliseRead(r.ai_read)) : (r.ai_note ?? '–'),
  readOk: !!r.ai_read,
  typed: !r.s3_key && r.file_name === MANUAL_FILE_NAME,
  confirmed: !!r.confirmed_at,
  confirmedBy: r.confirmed_by,
  confirmedAt: r.confirmed_at ? new Date(r.confirmed_at).toISOString() : null,
  createdBy: r.created_by,
});
// part_label comes with migration 20261225120000 (to_jsonb keeps the query working on a server before it is applied).
const COLS = sql`id, move_key, stage, kind, s3_key, file_name, slip_no, vehicle_no, weight_kg::float AS weight_kg, printed_net_kg::float AS printed_net_kg, slip_time, ai_read, ai_note, confirmed_by, confirmed_at, created_by, to_jsonb(weighbridge_slips) ->> 'part_label' AS part_label`;

/** Current slips (latest of each kind, superseded ones left out) + the net of one movement. */
export async function movementView(moveKey: string): Promise<MovementView> {
  if (!isMoveKey(moveKey) || !(await slipsReady())) return { moveKey, slips: [], net: movementNet([]) };
  const rows = await prisma.$queryRaw<Row[]>(sql`SELECT ${COLS} FROM weighbridge_slips WHERE move_key = ${moveKey} AND superseded_at IS NULL ORDER BY id DESC`).catch(() => []);
  const slips = rows.map(view);
  return { moveKey, slips, net: movementNet(slips.map((s) => ({ kind: s.kind, label: s.label, weightKg: s.weightKg, printedNetKg: s.printedNetKg, slipNo: s.slipNo, vehicleNo: s.vehicleNo, confirmed: s.confirmed }))) };
}

/** Movements linked to a record (e.g. a dispatch, a galvanising OUT lot). */
export async function movementsOf(refKind: SlipRefKind, refIds: number[]): Promise<Map<number, MovementView[]>> {
  const out = new Map<number, MovementView[]>();
  if (!refIds.length || !(await slipsReady())) return out;
  const refs = await prisma.$queryRaw<{ move_key: string; ref_id: number }[]>(sql`SELECT move_key, ref_id FROM weighbridge_slip_refs WHERE ref_kind = ${refKind} AND ref_id IN (${Prisma.join(refIds)})`).catch(() => []);
  const cache = new Map<string, MovementView>();
  for (const r of refs) {
    const mv = cache.get(r.move_key) ?? (await movementView(r.move_key));
    cache.set(r.move_key, mv);
    out.set(r.ref_id, [...(out.get(r.ref_id) ?? []), mv]);
  }
  return out;
}

/** Upload one slip (EMPTY / LOADED): S3 + one cached AI read; kept unconfirmed – the read values come back to confirm. */
export async function addSlip(moveKey: string, stage: string, kind: string, file: File, user: AuthUser): Promise<{ slip: SlipView | null; prefill: ReturnType<typeof slipFromRead> | null; message: string }> {
  if (!isMoveKey(moveKey)) throw new UserError('Open the entry again – the slip box lost its key.');
  if (!isKantaStage(stage)) throw new UserError('Unknown stage for the kanta slip.');
  const k: SlipKind = isSlipKind(kind) ? kind : (() => { throw new UserError('Empty, part-load or loaded slip?'); })();
  if (!file || file.size <= 0) throw new UserError('Choose the photo / PDF of the kanta slip.');
  // Puja 10-12-2026: PDF or photo up to 20 MB; the AI read never stops the upload (time limit, failure = typed by hand).
  if (!(await slipsReady())) throw new UserError(MIGRATION);
  const up = { name: file.name, ...(await uploadBuffer(file)) };
  const hash = up.hash;
  const key = await storeFactoryFile(`kanta-slips/${stage.toLowerCase()}`, up);
  const r0 = await readFactoryFile(up);
  const read: PhotoRead | null = r0.read;
  const note: string | null = r0.cached ? 'read from cache (same slip before)' : r0.note;
  const prefill = read ? slipFromRead(k, read) : null;
  const time = prefill?.slipDate ? new Date(`${prefill.slipDate}T00:00:00+05:30`) : null;
  const rows = await prisma.$queryRaw<Row[]>(sql`INSERT INTO weighbridge_slips (move_key, stage, kind, s3_key, file_name, file_hash, slip_no, vehicle_no, weight_kg, printed_net_kg, slip_time, ai_read, ai_note, created_by)
    VALUES (${moveKey}, ${stage}, ${k}, ${key}, ${cleanFileName(file.name).slice(0, 200)}, ${hash}, ${prefill?.slipNo ?? null}, ${prefill?.vehicleNo ?? null}, ${prefill?.weightKg ?? null}, ${prefill?.printedNetKg ?? null}, ${time}, ${read ? JSON.stringify(read) : null}::jsonb, ${note}, ${user.name})
    RETURNING ${COLS}`);
  const slip = view(rows[0]);
  await prisma.editLog.create({ data: { tableName: 'weighbridge_slips', recordId: slip.id, fieldName: `${stage} ${k} slip ${moveKey}`, oldValue: null, newValue: `${file.name}${key ? ` · ${key}` : ' · file not stored (S3 not set up)'} · ${read ? readSummary(read) : (note ?? '–')}`.slice(0, 2000), ...auditUser(user) } }).catch(() => null);
  return { slip, prefill, message: `${k === 'EMPTY' ? 'Empty' : k === 'LOADED' ? 'Loaded' : 'Part-load'} vehicle slip added${key ? '' : ' (file storage not set up on this server – file not kept)'}. ${prefill?.weightKg ? 'Weight read – check it against the slip and confirm.' : `${SAVED_NOT_READ} (kg, slip no., vehicle) from the slip and confirm.`}` };
}

/** Typed slip values (manual slip / confirm of a read slip). */
function slipInput(kind: string, input: Record<string, unknown>) {
  const weight = numOrNull(input.weightKg, kind === 'EMPTY' ? 'Empty vehicle weight' : 'Loaded vehicle weight');
  if (weight === null) throw new UserError('Type the weight shown on the slip.');
  const printed = numOrNull(input.printedNetKg, 'Net on the slip');
  const slipNo = String(input.slipNo ?? '').trim().slice(0, 40) || null;
  const vehicle = String(input.vehicleNo ?? '').trim().toUpperCase().replace(/[\s-]/g, '').slice(0, 20) || null;
  const t = String(input.slipTime ?? '').trim();
  const time = t && !Number.isNaN(Date.parse(t)) ? new Date(t.length <= 10 ? `${t}T00:00:00+05:30` : t.length <= 16 ? `${t}:00+05:30` : t) : null;
  return { weight, printed, slipNo, vehicle, time };
}

/**
 * Puja 10-12-2026 ("give the provision to add the kanta slip"): a slip typed by hand with NO file – slip no., vehicle,
 * empty / loaded kg (+ net printed, time). Saved confirmed by the user who typed it; it replaces any earlier slip of the
 * same kind of this movement (kept, superseded). The photo / PDF can still be attached later ("Replace slip").
 */
export async function addManualSlip(moveKey: string, stage: string, kind: string, input: Record<string, unknown>, user: AuthUser): Promise<MovementView> {
  if (!isMoveKey(moveKey)) throw new UserError('Open the entry again – the slip box lost its key.');
  if (!isKantaStage(stage)) throw new UserError('Unknown stage for the kanta slip.');
  const k: SlipKind = isSlipKind(kind) ? kind : (() => { throw new UserError('Empty, part-load or loaded slip?'); })();
  if (!(await slipsReady())) throw new UserError(MIGRATION);
  const v = slipInput(k, input);
  const id = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: number }[]>(sql`INSERT INTO weighbridge_slips (move_key, stage, kind, s3_key, file_name, file_hash, slip_no, vehicle_no, weight_kg, printed_net_kg, slip_time, ai_read, ai_note, confirmed_by, confirmed_at, created_by)
      VALUES (${moveKey}, ${stage}, ${k}, NULL, ${MANUAL_FILE_NAME}, ${`typed:${moveKey}:${k}`}, ${v.slipNo}, ${v.vehicle}, ${v.weight}, ${v.printed}, ${v.time}, NULL, ${'typed by hand (no slip file)'}, ${user.name}, now(), ${user.name})
      RETURNING id`);
    const newId = rows[0].id;
    const label = String(input.partLabel ?? '').trim().slice(0, 120) || null;
    if (label) await tx.$executeRaw(sql`UPDATE weighbridge_slips SET part_label = ${label} WHERE id = ${newId}`);
    await tx.$executeRaw(sql`UPDATE weighbridge_slips SET superseded_at = now() WHERE move_key = ${moveKey} AND kind = ${k} AND id <> ${newId} AND superseded_at IS NULL`);
    return newId;
  });
  await prisma.editLog.create({ data: { tableName: 'weighbridge_slips', recordId: id, fieldName: `${stage} ${k} slip typed (no file) ${moveKey}`, oldValue: null, newValue: JSON.stringify({ weightKg: v.weight, printedNetKg: v.printed, slipNo: v.slipNo, vehicleNo: v.vehicle, slipTime: v.time }), ...auditUser(user) } }).catch(() => null);
  return movementView(moveKey);
}

const numOrNull = (v: unknown, label: string) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0 || n > 200_000) throw new UserError(`${label} must be a weight in kg (above 0, at most 200 MT).`);
  return Math.round(n * 1000) / 1000;
};

/** The user confirms (or corrects) the read values; the confirmed slip replaces any earlier slip of the same kind. */
export async function confirmSlip(id: number, input: Record<string, unknown>, user: AuthUser): Promise<MovementView> {
  if (!(await slipsReady())) throw new UserError(MIGRATION);
  const cur = (await prisma.$queryRaw<Row[]>(sql`SELECT ${COLS} FROM weighbridge_slips WHERE id = ${id}`))[0];
  if (!cur) throw new UserError('Slip not found.');
  const { weight, printed, slipNo, vehicle, time } = slipInput(cur.kind, input);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(sql`UPDATE weighbridge_slips SET weight_kg = ${weight}, printed_net_kg = ${printed}, slip_no = ${slipNo}, vehicle_no = ${vehicle}, slip_time = ${time}, confirmed_by = ${user.name}, confirmed_at = now() WHERE id = ${id}`);
    const label = String(input.partLabel ?? '').trim().slice(0, 120) || null;
    if (label) await tx.$executeRaw(sql`UPDATE weighbridge_slips SET part_label = ${label} WHERE id = ${id}`);
    await tx.$executeRaw(sql`UPDATE weighbridge_slips SET superseded_at = now() WHERE move_key = ${cur.move_key} AND kind = ${cur.kind} AND id <> ${id} AND superseded_at IS NULL`);
  });
  await prisma.editLog.create({ data: { tableName: 'weighbridge_slips', recordId: id, fieldName: `${cur.stage} ${cur.kind} slip confirmed`, oldValue: JSON.stringify({ weightKg: cur.weight_kg, printedNetKg: cur.printed_net_kg, slipNo: cur.slip_no, vehicleNo: cur.vehicle_no }), newValue: JSON.stringify({ weightKg: weight, printedNetKg: printed, slipNo, vehicleNo: vehicle, slipTime: time }), ...auditUser(user) } }).catch(() => null);
  return movementView(cur.move_key);
}

/** Link a movement's slips to the record(s) saved with them. No-op before the migration / without slips. */
export async function linkMovement(moveKey: unknown, refKind: SlipRefKind, refIds: number[], user: AuthUser, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<number> {
  if (!isMoveKey(moveKey) || !refIds.length || !(SLIP_REF_KINDS as readonly string[]).includes(refKind) || !(await slipsReady())) return 0;
  let n = 0;
  for (const id of refIds) {
    n += await db.$executeRaw(sql`INSERT INTO weighbridge_slip_refs (move_key, ref_kind, ref_id, created_by) VALUES (${moveKey}, ${refKind}, ${id}, ${user.name}) ON CONFLICT DO NOTHING`).catch(() => 0);
  }
  return n;
}

const toMovement = (moveKey: string, slips: SlipView[]): MovementView => ({
  moveKey,
  slips,
  net: movementNet(slips.map((s) => ({ kind: s.kind, label: s.label, weightKg: s.weightKg, printedNetKg: s.printedNetKg, slipNo: s.slipNo, vehicleNo: s.vehicleNo, confirmed: s.confirmed }))),
});

/**
 * Movements of many records of one kind in two queries (lists and record pages, rule 218): refId → its movements,
 * in the order they were linked. Records without slips are left out. Empty before the migration.
 */
export async function movementsByRef(refKind: SlipRefKind, refIds: number[]): Promise<Record<number, MovementView[]>> {
  const ids = [...new Set(refIds.filter((n) => Number.isInteger(n) && n > 0))].slice(0, 1000);
  const out: Record<number, MovementView[]> = {};
  if (!ids.length || !(SLIP_REF_KINDS as readonly string[]).includes(refKind) || !(await slipsReady())) return out;
  const refs = await prisma.$queryRaw<{ move_key: string; ref_id: number }[]>(sql`SELECT move_key, ref_id FROM weighbridge_slip_refs WHERE ref_kind = ${refKind} AND ref_id IN (${Prisma.join(ids)}) ORDER BY id`).catch(() => []);
  if (!refs.length) return out;
  const keys = [...new Set(refs.map((r) => r.move_key))];
  const rows = await prisma.$queryRaw<Row[]>(sql`SELECT ${COLS} FROM weighbridge_slips WHERE move_key IN (${Prisma.join(keys)}) AND superseded_at IS NULL ORDER BY id DESC`).catch(() => []);
  const byKey = new Map<string, SlipView[]>();
  for (const r of rows) byKey.set(r.move_key, [...(byKey.get(r.move_key) ?? []), view(r)]);
  const mv = new Map(keys.map((k) => [k, toMovement(k, byKey.get(k) ?? [])]));
  for (const r of refs) (out[r.ref_id] ??= []).push(mv.get(r.move_key)!);
  return out;
}

/** Short kanta text per record for logs / server lists ("Net 10,250 kg" | "Slip pending – …"); records without slips left out. */
export async function kantaTextsByRef(refKind: SlipRefKind, refIds: number[]): Promise<Map<number, string>> {
  const m = await movementsByRef(refKind, refIds).catch(() => ({}) as Record<number, MovementView[]>);
  return new Map(Object.entries(m).map(([id, ms]) => [Number(id), ms.map((x) => kantaBrief(x.net)).join(' | ')]));
}

/**
 * Rule 218: slips attached on a saved record (a list row / record page – "+ kanta slip") are linked to it at once. The
 * record must exist, the ref kind must take the stage, and the movement's slips must be of a stage the record takes.
 * Logged in edit_logs.
 */
export async function linkRecordMovement(stage: KantaStage, moveKey: string, refKind: SlipRefKind, refId: number, user: AuthUser): Promise<MovementView[]> {
  if (!(await slipsReady())) throw new UserError(MIGRATION);
  if (!isMoveKey(moveKey)) throw new UserError('Open the slip box again – it lost its key.');
  if (!refKindTakesStage(refKind, stage)) throw new UserError('These kanta slips cannot be linked to this record.');
  if (!Number.isInteger(refId) || refId <= 0) throw new UserError('Record not found.');
  const t = SLIP_REF_TABLE[refKind];
  const exists = await prisma.$queryRaw<{ ok: number }[]>(sql`SELECT 1 AS ok FROM ${Prisma.raw(`"${t.table}"`)} WHERE ${Prisma.raw(`"${t.id}"`)} = ${refId} LIMIT 1`);
  if (!exists.length) throw new UserError('Record not found – it may have been removed.');
  const stages = await prisma.$queryRaw<{ stage: string }[]>(sql`SELECT DISTINCT stage FROM weighbridge_slips WHERE move_key = ${moveKey}`);
  if (stages.some((s) => !refKindTakesStage(refKind, s.stage))) throw new UserError('These slips were attached for another stage – attach the slips again here.');
  const n = await linkMovement(moveKey, refKind, [refId], user);
  if (n) await prisma.editLog.create({ data: { tableName: 'weighbridge_slip_refs', recordId: refId, fieldName: `${refKind} kanta slips linked (${stage})`, oldValue: null, newValue: moveKey, ...auditUser(user) } }).catch(() => null);
  return (await movementsByRef(refKind, [refId]))[refId] ?? [];
}

/** Net kg of a movement for a save (null = slips not complete). */
export async function movementNetKg(moveKey: unknown): Promise<MovementView | null> {
  if (!isMoveKey(moveKey)) return null;
  return movementView(moveKey);
}

export type { KantaStage };
