// Kanta slips of old movements (Puja 16-12-2026): loads the slip list (one row per slip + challan / bill / invoice) into
// kanta_legacy_lines, so the Job-work Bill Check compares the galvaniser's bill with the actual weighbridge weight.
// Dry run = report only. Undo deletes the rows of the run. Slip + document already loaded is never loaded again.
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { KANTA_FLOW_LABEL, kantaDocs, readKantaRows } from '@/lib/accounts/kantaLegacy';

export const KANTA_LEGACY_FILES = { slips: 'Kanta slips legacy.xlsx' } as const;
const sql = Prisma.sql;

export async function runKantaLegacy(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const file = ctx.files[KANTA_LEGACY_FILES.slips];
  if (!file) throw new Error(`Upload ${KANTA_LEGACY_FILES.slips} first.`);
  const { prisma } = await import('@/lib/prisma');
  const { resolveVendorByName } = await import('@/modules/vendor/server/master');
  const ready = await prisma.$queryRaw<{ t: string | null }[]>(sql`SELECT to_regclass('kanta_legacy_lines')::text AS t`);
  if (!ready[0]?.t) throw new Error('Table kanta_legacy_lines is not set up yet (migration 20261224130000, applied when the app starts).');

  const wb = XLSX.read(file, { type: 'buffer', cellDates: true });
  const { lines, skipped } = readKantaRows(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null, raw: true }));
  const pid = new Map<string, number | null>();
  for (const p of new Set(lines.map((l) => l.party))) pid.set(p, await resolveVendorByName(prisma, p).catch(() => null));
  const have = new Set((await prisma.$queryRaw<{ k: string }[]>(sql`SELECT slip_no || '|' || doc_no AS k FROM kanta_legacy_lines`)).map((r) => r.k));

  const fresh = lines.filter((l) => !have.has(`${l.slipNo}|${l.docNo}`));
  if (ctx.apply) {
    await prisma.$transaction(async (tx) => {
      for (const l of fresh)
        await tx.$executeRaw(sql`
          INSERT INTO kanta_legacy_lines (slip_no, doc_no, flow, party_raw, party_id, vehicle_no, weigh_date, gross_kg, tare_kg, slip_net_kg, kg, doc_date, doc_kg, description, remarks, file_name, created_by_name)
          VALUES (${l.slipNo}, ${l.docNo}, ${l.flow}, ${l.party}, ${pid.get(l.party) ?? null}, ${l.vehicleNo}, ${l.weighDate}::date, ${l.grossKg}, ${l.tareKg}, ${l.slipNetKg}, ${l.kg}, ${l.docDate}::date, ${l.docKg}, ${l.description}, ${l.remarks}, ${KANTA_LEGACY_FILES.slips}, ${user!.name})
          ON CONFLICT (slip_no, doc_no) DO NOTHING`);
      await tx.editLog.create({ data: { tableName: 'kanta_legacy_lines', recordId: 0, fieldName: 'load', oldValue: null, newValue: `${fresh.length} kanta slip lines loaded`, userId: user!.id, userName: user!.name } });
    });
  }
  const docs = kantaDocs(lines.map((l, id) => ({ ...l, id, partyId: pid.get(l.party) ?? null })));
  return {
    Summary: [
      { item: 'Slips read', value: new Set(lines.map((l) => l.slipNo)).size },
      { item: 'Documents', value: docs.length },
      { item: ctx.apply ? 'Lines added' : 'Lines that would be added', value: fresh.length },
      { item: 'Already loaded', value: lines.length - fresh.length },
      { item: 'Skipped', value: skipped.length },
      { item: 'Party not in the vendor master (matched by name)', value: [...pid].filter(([, v]) => !v).map(([k]) => k).join(', ') || 'none' },
    ],
    Documents: docs.map((d) => ({ flow: KANTA_FLOW_LABEL[d.flow], party: d.party, document: d.docNo, date: d.docDate, 'document kg': d.docKg ?? '', 'kanta kg': d.kg, 'document − kanta': d.docKg === null ? '' : Math.round((d.docKg - d.kg) * 100) / 100, slips: d.slips.join(', '), vehicle: d.vehicles.join(', ') })),
    Skipped: skipped.map((s) => ({ row: s.rowNo || '', why: s.why })),
  };
}
