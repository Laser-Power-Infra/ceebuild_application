import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { heatClear, heatFlags } from '@/lib/stores/tc';
import { nablOpenLots } from '@/modules/qa/server/service';
import { limits } from '@/modules/stores/server/inward';
import { getStoresSettings } from '@/modules/stores/server/common';

// NABL report of a store lot with no order (management 11-12-2026): uploaded on Mill TCs › Store lots against that lot
// only (qa_records lot_type STOCK, lot_id = the store row, no order). The values are checked against the TC limits
// (IS 2062 grades, the same heat check as mill TCs): all clear = PASS and "NABL test to be arranged" clears on that
// lot; out of limit = FAIL (flag stays). An order the lot is assigned to later reads the record by lot (recordsFor).

export const NABL_PARAMS = ['C', 'Mn', 'S', 'P', 'Si', 'CE', 'YS', 'UTS', 'EL'] as const;
const MECH = new Set(['YS', 'UTS', 'EL']);
const txt = (v: unknown, max = 300) => String(v ?? '').trim().slice(0, max);

export interface StoreLotNabl {
  stockId: number;
  label: string;
  qty: number;
  open: boolean;
  reports: { id: number; reportNo: string | null; result: string | null; date: string; fileKey: string | null; fileName: string | null; by: string | null }[];
}

/** Active store lots with the NABL flag open, plus lots that already have a NABL report (latest first). */
export async function storeLotsNabl(): Promise<StoreLotNabl[]> {
  const rows = await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 } }, orderBy: [{ sectionKey: 'asc' }, { lengthMm: 'desc' }], select: { id: true, section: true, lengthMm: true, qty: true, location: true, kind: true } });
  const nabl = await nablOpenLots(prisma, { stockIds: rows.map((r) => r.id) });
  const recs = rows.length ? await prisma.qaRecord.findMany({ where: { voidedAt: null, form: 'NABL_REPORT', lotType: 'STOCK', lotId: { in: rows.map((r) => r.id) } }, orderBy: { id: 'desc' }, select: { id: true, lotId: true, reportNo: true, result: true, recordDate: true, fileKey: true, fileName: true, createdByName: true } }) : [];
  return rows
    .map((r) => ({
      stockId: r.id,
      label: `Stock #${r.id} · ${r.section} ${r.lengthMm} mm × ${r.qty} (${r.kind.toLowerCase()})${r.location ? ` · ${r.location}` : ''}`,
      qty: r.qty,
      open: nabl.stock.has(r.id),
      reports: recs.filter((x) => x.lotId === r.id).map((x) => ({ id: x.id, reportNo: x.reportNo, result: x.result, date: x.recordDate.toISOString().slice(0, 10), fileKey: x.fileKey, fileName: x.fileName, by: x.createdByName })),
    }))
    .filter((r) => r.open || r.reports.length);
}

/** QC / Stores: the NABL report of one store lot (file already stored under qa-records/). */
export async function saveStoreLotNabl(i: Record<string, unknown>, file: { key: string; name: string }, user: AuthUser) {
  const stockId = Number(i.stockId);
  const lot = Number.isSafeInteger(stockId) && stockId > 0 ? await prisma.rmStoreStock.findUnique({ where: { id: stockId } }) : null;
  if (!lot) throw new UserError('Pick the store lot.');
  if (!lot.active) throw new UserError('This store lot is not in stock (deleted / used).');
  const heatNo = txt(i.heatNo, 60);
  if (!heatNo) throw new UserError('Give the heat no. / tag of the lot as written on the report.');
  const lab = txt(i.lab, 120);
  if (!lab) throw new UserError('Give the NABL lab.');
  const recordDate = txt(i.recordDate, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(recordDate)) throw new UserError('Give the report date.');
  const chem: Record<string, number | null> = {};
  const mech: Record<string, number | null> = {};
  for (const k of NABL_PARAMS) {
    const raw = txt(i[`v_${k}`], 20);
    const v = raw === '' ? null : Number(raw);
    if (v !== null && !Number.isFinite(v)) throw new UserError(`${k} must be a number.`);
    (MECH.has(k) ? mech : chem)[k] = v;
  }
  const grade = txt(i.grade, 40) || null;
  if (![...Object.values(chem), ...Object.values(mech)].some((v) => v !== null)) throw new UserError('Enter the values from the report (chemistry / mechanical).');
  const s = await getStoresSettings();
  const lim = await limits();
  if (!lim.length) throw new UserError('No TC limits are set up (Stores › TC limits) – the IS check cannot run.');
  // A grade with no limit rows would pass on nothing: the empty heat must give MISSING flags, else refuse.
  if (!heatFlags({ heatNo, grade }, lim, s.tcDefaultGrade).length) throw new UserError(`No TC limits for grade ${grade ?? s.tcDefaultGrade} – the IS check cannot run. Check the grade.`);
  const flags = heatFlags({ heatNo, grade, chem, mech }, lim, s.tcDefaultGrade);
  const pass = heatClear(flags);
  const rows = flags.length
    ? flags.map((f) => ({ property: f.param, required: f.limit, found: f.value === null ? 'missing' : String(f.value), result: 'NOT OK' }))
    : NABL_PARAMS.filter((k) => (chem[k] ?? mech[k]) !== null && (chem[k] ?? mech[k]) !== undefined).map((k) => ({ property: k, required: 'within limit', found: String(chem[k] ?? mech[k]), result: 'OK' }));
  const label = `Stock #${lot.id} · ${lot.section} ${lot.lengthMm} mm × ${lot.qty} (${lot.kind.toLowerCase()})`;
  const rec = await prisma.$transaction(async (tx) => {
    const row = await tx.qaRecord.create({
      data: {
        orderId: null,
        form: 'NABL_REPORT',
        qapSl: '1.2',
        lotType: 'STOCK',
        lotId: lot.id,
        lotLabel: label,
        recordDate: new Date(`${recordDate}T00:00:00Z`),
        reportNo: txt(i.reportNo, 100) || null,
        result: pass ? 'PASS' : 'FAIL',
        data: { header: { lab, heatNo, grade: grade ?? '' }, rows } as Prisma.InputJsonValue,
        remarks: pass ? 'Within the TC limits – NABL flag cleared on this lot.' : `Out of limit / missing: ${flags.map((f) => `${f.param} ${f.value ?? 'missing'} (${f.limit})`).join('; ')}`.slice(0, 2000),
        fileKey: file.key,
        fileName: file.name.slice(0, 200),
        createdByName: user.name,
      },
    });
    await tx.editLog.create({ data: { tableName: 'qa_records', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ form: 'NABL_REPORT', lotType: 'STOCK', lotId: lot.id, heatNo, result: row.result }), ...auditUser(user) } });
    return row;
  });
  return pass ? `NABL report saved on ${label} – within limits, flag cleared.` : `NABL report saved on ${label} – NOT within limits (${flags.length} value(s)); flag stays open. Record #${rec.id}.`;
}
