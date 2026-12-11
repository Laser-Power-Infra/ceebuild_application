import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { fetchFacet, fetchPage, plain, type TableSpec } from '@/lib/serverTable';
import { sectionKey, toNum, autoMapHeaders } from '@/lib/bom/parse';
import { lockUpload, recheckOpenUploads } from '@/modules/bom/server/mutations';
import { readWorkbook, sheetCells } from '@/modules/bom/server/workbook';
import type { TablePage, TableQuery } from '@/components/data-table/types';
import { EDITABLE_SECTION_FIELDS, type SectionRow } from '../columns';
import { applyDueVersions, recordMasterChanges } from '@/modules/masterVersions/server';
import { lockedKgDecision, reweighLine, type ReweighAction } from '@/lib/masters/lockedKg';
import { todayIst } from '@/lib/masters/versions';

const sql = Prisma.sql;

const SPEC: TableSpec = {
  from: sql`section_master s LEFT JOIN LATERAL (SELECT count(*)::int AS n FROM bom_pieces p WHERE p.section_key = s.section_key) u ON TRUE`,
  fallbackOrder: sql`s.label ASC, s.id ASC`,
  fields: {
    id: { text: sql`s.id::text`, raw: sql`s.id`, kind: 'number', searchable: false },
    label: { text: sql`s.label`, kind: 'text' },
    sectionKey: { text: sql`s.section_key`, kind: 'text' },
    kgPerM: { text: sql`s.kg_per_m::text`, raw: sql`s.kg_per_m::float`, kind: 'number', searchable: false },
    grade: { text: sql`s.grade`, kind: 'text' },
    approved: { text: sql`(CASE WHEN s.approved THEN 'Yes' ELSE 'No' END)`, kind: 'text', searchable: false },
    source: { text: sql`s.source`, kind: 'text' },
    kgLocked: { text: sql`(CASE WHEN s.kg_locked THEN 'Yes' ELSE 'No' END)`, kind: 'text', searchable: false },
    stdBasis: { text: sql`s.std_basis`, kind: 'text' },
    usedInBoms: { text: sql`u.n::text`, raw: sql`u.n`, kind: 'number', searchable: false },
  },
};

export async function listSections(query: TableQuery): Promise<TablePage<SectionRow>> {
  await applyDueVersions(); // Rev 2 §6: future-dated values whose date has come
  const { rows, agg } = await fetchPage<SectionRow, { total: number }>(SPEC, query, sql`count(*)::int AS total`);
  return { rows: plain(rows), total: agg.total };
}
export const listSectionsFacet = (key: string, query: TableQuery) => fetchFacet(SPEC, key, query);

function parseKgm(v: unknown) {
  const n = toNum(v);
  if (n === null || n <= 0) throw new UserError('kg/m must be a positive number.');
  return n;
}

/**
 * Legacy load step 4 (Puja 30-11): a standard kg/m (IS 808 / IS 1239 / W x T x 0.00785 …) is locked and
 * never typed over; a different value goes to the difference report, not into the master. An Admin changes a
 * locked standard only through changeLockedSectionKg (reason + standard reference, Puja 11-12-2026).
 */
function assertKgNotLocked(row: { kgLocked: boolean; kgPerM: Prisma.Decimal; label: string } | null, kgPerM: number, user: AuthUser) {
  if (!row) return;
  const d = lockedKgDecision({ path: 'TYPED', label: row.label, locked: row.kgLocked, currentKgPerM: row.kgPerM.toNumber(), newKgPerM: kgPerM, role: user.role });
  if (!d.ok) throw new UserError(d.error);
}

/** Add or replace by match key; then (after commit) re-checks every draft BOM. */
export async function upsertSection(input: Record<string, unknown>, user: AuthUser) {
  const label = String(input.label ?? '').trim().slice(0, 100);
  const key = sectionKey(label);
  if (!key) throw new UserError('Section is required.');
  const data = {
    label,
    kgPerM: parseKgm(input.kgPerM),
    grade: String(input.grade ?? '').trim().slice(0, 50) || null,
    approved: input.approved !== false && input.approved !== 'No',
    source: String(input.source ?? '').trim().slice(0, 200) || null,
  };
  const result = await prisma.$transaction(async (tx) => {
    const before = await tx.sectionMaster.findUnique({ where: { sectionKey: key } });
    assertKgNotLocked(before, data.kgPerM, user);
    const row = await tx.sectionMaster.upsert({ where: { sectionKey: key }, create: { sectionKey: key, ...data }, update: data });
    await recordMasterChanges(tx, 'section_master', key, before, data, user);
    await tx.editLog.create({
      data: {
        tableName: 'section_master',
        recordId: row.id,
        fieldName: before ? 'ALL_FIELDS (updated)' : 'ALL_FIELDS',
        oldValue: before ? JSON.stringify(before) : 'NONE (New Record)',
        newValue: JSON.stringify({ sectionKey: key, ...data }),
        ...auditUser(user),
      },
    });
    return { id: row.id };
  });
  await recheckOpenUploads(); // after commit: one short transaction per draft BOM
  return result;
}

export async function updateSectionField(id: number, field: string, value: string, user: AuthUser) {
  if (!(EDITABLE_SECTION_FIELDS as readonly string[]).includes(field)) throw new UserError('This column cannot be edited.');
  const result = await prisma.$transaction(async (tx) => {
    const row = await tx.sectionMaster.findUnique({ where: { id } });
    if (!row) throw new UserError('Section not found.');
    const text = value.trim();
    const data: Prisma.SectionMasterUpdateInput = {};
    if (field === 'label') {
      const key = sectionKey(text);
      if (!key) throw new UserError('Section is required.');
      const clash = await tx.sectionMaster.findUnique({ where: { sectionKey: key } });
      if (clash && clash.id !== id) throw new UserError(`${text} already exists.`);
      data.label = text.slice(0, 100);
      data.sectionKey = key;
    } else if (field === 'kgPerM') {
      data.kgPerM = parseKgm(text);
      assertKgNotLocked(row, data.kgPerM as number, user);
    }
    else if (field === 'approved') data.approved = text === 'Yes';
    else if (field === 'grade') data.grade = text.slice(0, 50) || null;
    else data.source = text.slice(0, 200) || null;
    await tx.sectionMaster.update({ where: { id }, data });
    // Rev 2 §6: a renamed section keeps its dated history; other fields get a version from today.
    if (data.sectionKey && data.sectionKey !== row.sectionKey) await tx.masterVersion.updateMany({ where: { tableName: 'section_master', recordKey: row.sectionKey }, data: { recordKey: String(data.sectionKey) } });
    else await recordMasterChanges(tx, 'section_master', row.sectionKey, row, data as Record<string, unknown>, user);
    const old = field === 'approved' ? (row.approved ? 'Yes' : 'No') : String((row as Record<string, unknown>)[field] ?? '');
    await tx.editLog.create({ data: { tableName: 'section_master', recordId: id, fieldName: field, oldValue: old, newValue: text, ...auditUser(user) } });
    return { id };
  });
  await recheckOpenUploads();
  return result;
}

interface SectionLineRow {
  id: number;
  uploadId: number;
  bomStatus: string;
  po: string;
  cancelStatus: string | null;
  markNo: string | null;
  section: string | null;
  description: string | null;
  lengthMm: number | null;
  totalQty: number | null;
  kgPerM: number | null;
  unitWtKg: number | null;
  totalWtKg: number | null;
}

export interface LockedKgLine {
  po: string;
  mark: string;
  action: ReweighAction | 'CLOSED_ORDER';
  oldKgPerM: number | null;
  newKgPerM: number | null;
  oldUnitWtKg: number | null;
  newUnitWtKg: number | null;
  note: string;
}

export interface LockedKgChangeResult {
  id: number;
  sectionKey: string;
  label: string;
  oldKgPerM: number;
  newKgPerM: number;
  validFrom: string;
  reweighed: LockedKgLine[];
  validated: LockedKgLine[];
  notChanged: LockedKgLine[];
  items: { code: string; status: string }[];
  message: string;
}

const dmy = (ymd: string) => ymd.split('-').reverse().join('-');
const kgTxt = (n: number | null) => (n === null ? '–' : String(Math.round(n * 1000) / 1000));
/** "PO: mark, mark; PO: mark" (business references only). */
function byPo(lines: LockedKgLine[], withWt = false) {
  const m = new Map<string, string[]>();
  for (const l of lines) m.set(l.po, [...(m.get(l.po) ?? []), withWt && l.newUnitWtKg !== null ? `${l.mark} (${kgTxt(l.oldUnitWtKg)} → ${kgTxt(l.newUnitWtKg)} kg/pc)` : l.mark]);
  return [...m].map(([po, marks]) => `${po}: ${[...new Set(marks)].join(', ')}`).join('; ');
}

/**
 * Admin: change a LOCKED standard kg/m (Puja 11-12-2026, PIPE20NB 1.56 -> 1.58). Needs the reason and the standard
 * reference; recorded as a dated master version from today (old value kept for "as on" an earlier date), edit_logs,
 * the row stays locked at the new value. Lines of each order's current BOM that carried the old standard are
 * re-weighed when that BOM is a draft (kg/m, kg / pc, total kg – as ORDER29_DRAWINGS_0912); a validated BOM is never
 * changed – its lines are listed in the message. Item-master weights follow the section master (view item_master_std).
 * Then every draft BOM is re-checked (recheckOpenUploads), as every section change.
 */
export async function changeLockedSectionKg(id: number, input: Record<string, unknown>, user: AuthUser): Promise<LockedKgChangeResult> {
  const newKg = toNum(input.kgPerM);
  if (newKg === null || newKg <= 0) throw new UserError('kg/m must be a positive number.');
  const today = todayIst();
  const result = await prisma.$transaction(
    async (tx) => {
      const row = await tx.sectionMaster.findUnique({ where: { id } });
      if (!row) throw new UserError('Section not found.');
      const oldKg = row.kgPerM.toNumber();
      const d = lockedKgDecision({
        path: 'CHANGE_STANDARD', label: row.label, locked: row.kgLocked, currentKgPerM: oldKg, newKgPerM: newKg, role: user.role,
        reason: String(input.reason ?? ''), standardRef: String(input.standardRef ?? ''),
      });
      if (!d.ok) throw new UserError(d.error);
      const why = `Locked standard changed: ${d.reason} – standard: ${d.standardRef}`.slice(0, 300);
      await tx.sectionMaster.update({ where: { id }, data: { kgPerM: newKg, stdBasis: d.standardRef, kgLocked: true } });
      await recordMasterChanges(tx, 'section_master', row.sectionKey, row, { kgPerM: newKg }, user, why);
      await tx.editLog.create({
        data: {
          tableName: 'section_master', recordId: id, fieldName: 'kgPerM (locked standard)',
          oldValue: JSON.stringify({ kgPerM: oldKg, stdBasis: row.stdBasis, kgLocked: row.kgLocked }),
          newValue: JSON.stringify({ kgPerM: newKg, stdBasis: d.standardRef, kgLocked: true, validFrom: today, reason: d.reason, standardRef: d.standardRef }),
          ...auditUser(user),
        },
      });

      // Current BOM of each order with lines of the section: lock them (id order) before reading the lines.
      const key = row.sectionKey.toUpperCase();
      const ups = await tx.$queryRaw<{ id: number }[]>(sql`SELECT DISTINCT u.id FROM bom_pieces p JOIN bom_uploads u ON u.id = p.upload_id
        WHERE upper(p.section_key) = ${key} AND u.id = (SELECT max(x.id) FROM bom_uploads x WHERE x.order_id = u.order_id) ORDER BY u.id`);
      for (const u of ups) await lockUpload(tx, u.id);
      const lines = ups.length
        ? await tx.$queryRaw<SectionLineRow[]>(sql`SELECT p.id, p.upload_id AS "uploadId", u.status AS "bomStatus", o.po_number AS po, o.cancel_status AS "cancelStatus",
              p.mark_no AS "markNo", p.section, p.description, p.length_mm AS "lengthMm", p.total_qty::float AS "totalQty", p.kg_per_m::float AS "kgPerM",
              p.unit_wt_kg::float AS "unitWtKg", p.total_wt_kg::float AS "totalWtKg"
            FROM bom_pieces p JOIN bom_uploads u ON u.id = p.upload_id JOIN orders o ON o.id = u.order_id
            WHERE upper(p.section_key) = ${key} AND p.upload_id IN (${Prisma.join(ups.map((u) => u.id))})
            ORDER BY o.po_number, p.row_no, p.id`)
        : [];
      const reweighed: LockedKgLine[] = [];
      const validated: LockedKgLine[] = [];
      const notChanged: LockedKgLine[] = [];
      for (const p of lines) {
        const r = reweighLine({ bomStatus: p.bomStatus, kgPerM: p.kgPerM, unitWtKg: p.unitWtKg, lengthMm: p.lengthMm, totalQty: p.totalQty, texts: [p.section, p.description] }, key, oldKg, newKg);
        const base = { po: p.po, mark: p.markNo ?? '–', oldKgPerM: r.givenKgPerM, oldUnitWtKg: p.unitWtKg };
        if (r.action === 'ALREADY') continue;
        if (r.action === 'REWEIGH' && p.cancelStatus) {
          notChanged.push({ ...base, action: 'CLOSED_ORDER', newKgPerM: null, newUnitWtKg: null, note: `order closed (${p.cancelStatus}) – not changed` });
          continue;
        }
        if (r.action === 'VALIDATED') {
          validated.push({ ...base, action: r.action, newKgPerM: r.kgPerM, newUnitWtKg: r.unitWtKg, note: r.note });
          continue;
        }
        if (r.action !== 'REWEIGH') {
          notChanged.push({ ...base, action: r.action, newKgPerM: null, newUnitWtKg: null, note: r.note });
          continue;
        }
        const wt = r.unitWtKg !== null ? { unitWtKg: r.unitWtKg, totalWtKg: r.totalWtKg } : {};
        await tx.bomPiece.update({ where: { id: p.id }, data: { kgPerM: r.kgPerM, ...wt } });
        await tx.editLog.create({
          data: {
            tableName: 'bom_pieces', recordId: p.id, fieldName: 'kg_per_m',
            oldValue: JSON.stringify({ kgPerM: p.kgPerM, unitWtKg: p.unitWtKg, totalWtKg: p.totalWtKg }),
            newValue: JSON.stringify({ kgPerM: r.kgPerM, ...(r.unitWtKg !== null ? wt : { unitWtKg: p.unitWtKg, totalWtKg: p.totalWtKg }), why: `Section ${key} standard ${kgTxt(oldKg)} → ${kgTxt(newKg)} kg/m from ${dmy(today)} (${d.standardRef})` }),
            ...auditUser(user),
          },
        });
        reweighed.push({ ...base, action: 'REWEIGH', newKgPerM: r.kgPerM, newUnitWtKg: r.unitWtKg ?? p.unitWtKg, note: r.note });
      }
      const items = await tx.$queryRaw<{ code: string; status: string }[]>(sql`SELECT item_code AS code, status FROM item_master WHERE upper(section_key) = ${key} ORDER BY item_code`);

      const toVerify = items.filter((i) => i.status !== 'ACTIVE');
      const msg = [
        `${row.label} (${key}): standard kg/m ${kgTxt(oldKg)} → ${kgTxt(newKg)} from ${dmy(today)} – ${d.standardRef}. Old value kept as a dated version (costing "as on" an earlier date uses it); the row stays locked.`,
        `Draft BOM lines re-weighed: ${reweighed.length}${reweighed.length ? ` – ${byPo(reweighed, true)}` : ''}.`,
        validated.length ? `NOT changed – BOM already validated (✓ Correct), reopen the BOM and set kg/m ${kgTxt(newKg)} on: ${byPo(validated)}.` : 'Validated BOMs with the old standard: none.',
        ...(notChanged.length ? [`NOT changed (check): ${notChanged.map((l) => `${l.po} ${l.mark} – ${l.note}`).join('; ')}.`] : []),
        `Item master: ${items.length} item(s) on ${key}, weights follow the section master${toVerify.length ? `; still to verify: ${toVerify.map((i) => i.code).join(', ')} (Admin › Legacy data › Item master)` : ''}.`,
        'Draft BOMs re-checked.',
      ];
      return { id, sectionKey: key, label: row.label, oldKgPerM: oldKg, newKgPerM: newKg, validFrom: today, reweighed, validated, notChanged, items, message: msg.join('\n') };
    },
    { timeout: 60_000, maxWait: 15_000 },
  );
  await recheckOpenUploads(); // after commit: one short transaction per draft BOM
  return result;
}

export async function deleteSection(id: number, user: AuthUser) {
  const result = await prisma.$transaction(async (tx) => {
    const row = await tx.sectionMaster.findUnique({ where: { id } });
    if (!row) throw new UserError('Section not found.');
    await tx.sectionMaster.delete({ where: { id } });
    await tx.editLog.create({ data: { tableName: 'section_master', recordId: id, fieldName: 'DELETED', oldValue: JSON.stringify(row), newValue: null, ...auditUser(user) } });
    return { id };
  });
  await recheckOpenUploads();
  return result;
}

/**
 * Import a section list (xlsx/csv) with columns Section and kg/m, optionally Grade / Approved / Source.
 * Existing sections are updated by match key. Returns counts.
 */
export async function importSections(buffer: Buffer, fileName: string, user: AuthUser) {
  const { cells } = sheetCells(readWorkbook(buffer));
  const headerRow = cells.findIndex((r) => {
    const m = autoMapHeaders((r ?? []).map((c) => String(c ?? '').trim()));
    return m.section && m.kgPerM;
  });
  if (headerRow < 0) throw new UserError('Could not find a header row with Section and kg/m columns.');
  const headers = cells[headerRow].map((c) => String(c ?? '').trim());
  const map = autoMapHeaders(headers);
  const col = (re: RegExp) => headers.findIndex((h) => re.test(h.toLowerCase().replace(/\s/g, '')));
  const iSec = headers.indexOf(map.section!);
  const iKgm = headers.indexOf(map.kgPerM!);
  const iGrade = col(/^grade|material/);
  const iAppr = col(/^approved|gtp/);

  const rows: { key: string; label: string; kgPerM: number; grade: string | null; approved: boolean }[] = [];
  const skipped: number[] = [];
  for (let r = headerRow + 1; r < cells.length; r++) {
    const row = cells[r] ?? [];
    const label = String(row[iSec] ?? '').trim();
    const key = sectionKey(label);
    const kgPerM = toNum(row[iKgm]);
    if (!label && kgPerM === null) continue;
    if (!key || kgPerM === null || kgPerM <= 0) {
      skipped.push(r + 1);
      continue;
    }
    const appr = iAppr >= 0 ? String(row[iAppr] ?? '').trim().toLowerCase() : '';
    rows.push({ key, label, kgPerM, grade: iGrade >= 0 ? String(row[iGrade] ?? '').trim() || null : null, approved: !['no', 'n', 'false', '0'].includes(appr) });
  }
  if (rows.length === 0) throw new UserError('No valid section rows found.');

  const result = await prisma.$transaction(async (tx) => {
    let added = 0;
    let updated = 0;
    for (const s of rows) {
      const exists = await tx.sectionMaster.findUnique({ where: { sectionKey: s.key } });
      assertKgNotLocked(exists, s.kgPerM, user);
      const data = { label: s.label, kgPerM: s.kgPerM, grade: s.grade, approved: s.approved, source: fileName.slice(0, 200) };
      await tx.sectionMaster.upsert({ where: { sectionKey: s.key }, create: { sectionKey: s.key, ...data }, update: data });
      await recordMasterChanges(tx, 'section_master', s.key, exists, data, user, `Imported from ${fileName.slice(0, 100)}`);
      if (exists) updated++;
      else added++;
    }
    await tx.editLog.create({
      data: { tableName: 'section_master', recordId: 0, fieldName: 'IMPORT', oldValue: null, newValue: JSON.stringify({ fileName, added, updated, skippedRows: skipped }), ...auditUser(user) },
    });
    return { added, updated, skipped };
  }, { timeout: 120_000 });
  await recheckOpenUploads();
  return result;
}
