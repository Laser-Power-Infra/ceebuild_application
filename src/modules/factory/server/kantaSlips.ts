import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { cleanFileName, putObject, s3Configured } from '@/lib/s3';
import { geminiConfigured, geminiMimeOf } from '@/lib/gemini';
import { sha256 } from '@/lib/accounts/aiCache';
import { accountsAiJson } from '@/lib/accounts/ai';
import { normaliseRead, PHOTO_READ_PROMPT, PHOTO_READ_SCHEMA, readSummary, type PhotoRead, type PhotoReadRaw } from '@/lib/factory/photoRead';
import { isKantaStage, isMoveKey, kantaBrief, movementNet, refKindTakesStage, slipFromRead, SLIP_REF_KINDS, SLIP_REF_TABLE, type KantaStage, type MovementNet, type SlipKind, type SlipRefKind } from '@/lib/factory/kantaSlip';

/**
 * Kanta slips (Puja 09-12-2026): one table for every stage where material moves by vehicle. The screen makes a movement
 * key ("mv:…") before the entry exists; the empty / loaded slips are filed under it, and when the entry is saved the
 * movement is linked to the record(s) (weighbridge_slip_refs). AI read = the factory photo read (one lite call per file,
 * cached by sha256 – the same slip is never read twice); it only pre-fills, the user confirms. Migration
 * 20261215090000; before it is applied the slip is read but not kept (the screen says so).
 */

const MAX_BYTES = 12 * 1024 * 1024;
const READ_PURPOSE = 'factory_photo_read';
const sql = Prisma.sql;

export interface SlipView {
  id: number;
  kind: SlipKind;
  stage: string;
  fileName: string;
  url: string | null;
  slipNo: string | null;
  vehicleNo: string | null;
  weightKg: number | null;
  printedNetKg: number | null;
  slipTime: string | null;
  aiSummary: string;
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
const MIGRATION = 'Kanta slips are not set up on the server yet (migration 20261215090000_kanta_slips_galv_tally) – ask Admin to apply it on the Maintenance page.';

type Row = { id: number; move_key: string; stage: string; kind: string; s3_key: string | null; file_name: string; slip_no: string | null; vehicle_no: string | null; weight_kg: number | null; printed_net_kg: number | null; slip_time: Date | null; ai_read: PhotoReadRaw | null; ai_note: string | null; confirmed_by: string | null; confirmed_at: Date | null; created_by: string | null };
const view = (r: Row): SlipView => ({
  id: r.id,
  kind: r.kind === 'LOADED' ? 'LOADED' : 'EMPTY',
  stage: r.stage,
  fileName: r.file_name,
  url: r.s3_key ? `/api/attachments/${encodeURIComponent(r.s3_key)}` : null,
  slipNo: r.slip_no,
  vehicleNo: r.vehicle_no,
  weightKg: r.weight_kg === null ? null : Number(r.weight_kg),
  printedNetKg: r.printed_net_kg === null ? null : Number(r.printed_net_kg),
  slipTime: r.slip_time ? new Date(r.slip_time).toISOString() : null,
  aiSummary: r.ai_read ? readSummary(normaliseRead(r.ai_read)) : (r.ai_note ?? '–'),
  confirmed: !!r.confirmed_at,
  confirmedBy: r.confirmed_by,
  confirmedAt: r.confirmed_at ? new Date(r.confirmed_at).toISOString() : null,
  createdBy: r.created_by,
});
const COLS = sql`id, move_key, stage, kind, s3_key, file_name, slip_no, vehicle_no, weight_kg::float AS weight_kg, printed_net_kg::float AS printed_net_kg, slip_time, ai_read, ai_note, confirmed_by, confirmed_at, created_by`;

/** Current slips (latest of each kind, superseded ones left out) + the net of one movement. */
export async function movementView(moveKey: string): Promise<MovementView> {
  if (!isMoveKey(moveKey) || !(await slipsReady())) return { moveKey, slips: [], net: movementNet([]) };
  const rows = await prisma.$queryRaw<Row[]>(sql`SELECT ${COLS} FROM weighbridge_slips WHERE move_key = ${moveKey} AND superseded_at IS NULL ORDER BY id DESC`).catch(() => []);
  const slips = rows.map(view);
  return { moveKey, slips, net: movementNet(slips.map((s) => ({ kind: s.kind, weightKg: s.weightKg, printedNetKg: s.printedNetKg, slipNo: s.slipNo, vehicleNo: s.vehicleNo, confirmed: s.confirmed }))) };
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
  const k: SlipKind = kind === 'LOADED' ? 'LOADED' : kind === 'EMPTY' ? 'EMPTY' : (() => { throw new UserError('Empty or loaded slip?'); })();
  if (!file || file.size <= 0) throw new UserError('Choose the photo / PDF of the kanta slip.');
  if (file.size > MAX_BYTES) throw new UserError(`${file.name}: the file is over 12 MB – take the photo again at a lower size.`);
  const buf = Buffer.from(await file.arrayBuffer());
  const hash = sha256(buf);
  const mime = geminiMimeOf(file.name) ?? (file.type.startsWith('image/') || file.type === 'application/pdf' ? file.type : null);
  let key: string | null = null;
  if (s3Configured) {
    const ext = (file.name.match(/\.([a-z0-9]+)$/i)?.[1] ?? (mime?.split('/')[1] ?? 'bin')).toLowerCase();
    key = `kanta-slips/${stage.toLowerCase()}/${hash.slice(0, 24)}.${ext}`;
    await putObject(key, buf, mime ?? 'application/octet-stream').catch(() => {
      key = null;
    });
  }
  let read: PhotoRead | null = null;
  let note: string | null = null;
  if (!mime) note = 'not an image / PDF – not read';
  else if (!geminiConfigured()) note = 'AI reading is not set up – enter the values by hand';
  else {
    try {
      const r = await accountsAiJson<PhotoReadRaw>({ purpose: READ_PURPOSE, hash, files: [{ name: file.name, mimeType: mime, data: buf }], prompt: PHOTO_READ_PROMPT, schema: PHOTO_READ_SCHEMA, lite: true, guardPurpose: READ_PURPOSE });
      read = normaliseRead(r.data);
      if (r.cached) note = 'read from cache (same slip before)';
    } catch (e) {
      note = `could not be read: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300);
    }
  }
  const prefill = read ? slipFromRead(k, read) : null;
  if (!(await slipsReady())) return { slip: null, prefill, message: MIGRATION };
  const time = prefill?.slipDate ? new Date(`${prefill.slipDate}T00:00:00+05:30`) : null;
  const rows = await prisma.$queryRaw<Row[]>(sql`INSERT INTO weighbridge_slips (move_key, stage, kind, s3_key, file_name, file_hash, slip_no, vehicle_no, weight_kg, printed_net_kg, slip_time, ai_read, ai_note, created_by)
    VALUES (${moveKey}, ${stage}, ${k}, ${key}, ${cleanFileName(file.name).slice(0, 200)}, ${hash}, ${prefill?.slipNo ?? null}, ${prefill?.vehicleNo ?? null}, ${prefill?.weightKg ?? null}, ${prefill?.printedNetKg ?? null}, ${time}, ${read ? JSON.stringify(read) : null}::jsonb, ${note}, ${user.name})
    RETURNING ${COLS}`);
  const slip = view(rows[0]);
  await prisma.editLog.create({ data: { tableName: 'weighbridge_slips', recordId: slip.id, fieldName: `${stage} ${k} slip ${moveKey}`, oldValue: null, newValue: `${file.name}${key ? ` · ${key}` : ' · file not stored (S3 not set up)'} · ${read ? readSummary(read) : (note ?? '–')}`.slice(0, 2000), ...auditUser(user) } }).catch(() => null);
  return { slip, prefill, message: `${k === 'EMPTY' ? 'Empty' : 'Loaded'} vehicle slip added${key ? '' : ' (file storage not set up – file not kept)'}. ${prefill?.weightKg ? 'Weight read – check it against the slip and confirm.' : 'Weight not read – type it from the slip and confirm.'}` };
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
  const weight = numOrNull(input.weightKg, cur.kind === 'EMPTY' ? 'Empty vehicle weight' : 'Loaded vehicle weight');
  if (weight === null) throw new UserError('Type the weight shown on the slip.');
  const printed = numOrNull(input.printedNetKg, 'Net on the slip');
  const slipNo = String(input.slipNo ?? '').trim().slice(0, 40) || null;
  const vehicle = String(input.vehicleNo ?? '').trim().toUpperCase().replace(/[\s-]/g, '').slice(0, 20) || null;
  const t = String(input.slipTime ?? '').trim();
  const time = t && !Number.isNaN(Date.parse(t)) ? new Date(t.length <= 10 ? `${t}T00:00:00+05:30` : t.length <= 16 ? `${t}:00+05:30` : t) : null;
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(sql`UPDATE weighbridge_slips SET weight_kg = ${weight}, printed_net_kg = ${printed}, slip_no = ${slipNo}, vehicle_no = ${vehicle}, slip_time = ${time}, confirmed_by = ${user.name}, confirmed_at = now() WHERE id = ${id}`);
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
  net: movementNet(slips.map((s) => ({ kind: s.kind, weightKg: s.weightKg, printedNetKg: s.printedNetKg, slipNo: s.slipNo, vehicleNo: s.vehicleNo, confirmed: s.confirmed }))),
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
