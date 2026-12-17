// Old zinc register (Puja 17-12-2026): opening balances, black sent with its zinc %, zinc sent to each galvaniser and zinc
// bought -> zinc_legacy_lines, shown in the zinc account on Factory > Galvanising. Dry run = report only; Undo deletes the
// rows of the run; a line already loaded (key) is never loaded again.
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { legacyFactoryStock, legacyZincAccounts, readZincRows } from '@/lib/registers/zincLegacy';

export const ZINC_LEGACY_FILES = { zinc: 'Zinc old movements.xlsx' } as const;
const sql = Prisma.sql;

export async function runZincLegacy(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const file = ctx.files[ZINC_LEGACY_FILES.zinc];
  if (!file) throw new Error(`Upload ${ZINC_LEGACY_FILES.zinc} first.`);
  const { prisma } = await import('@/lib/prisma');
  const { resolveVendorByName } = await import('@/modules/vendor/server/master');
  const ready = await prisma.$queryRaw<{ t: string | null }[]>(sql`SELECT (SELECT column_name FROM information_schema.columns WHERE table_name = 'zinc_legacy_lines' AND column_name = 'contract_pct' LIMIT 1)::text AS t`);
  if (!ready[0]?.t) throw new Error('Table zinc_legacy_lines is not set up yet (migration 20261224200000, applied when the app starts).');

  const wb = XLSX.read(file, { type: 'buffer', cellDates: true });
  const { lines, skipped } = readZincRows(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null, raw: true }));
  const galv = new Set(lines.filter((l) => l.flow !== 'STOCK_IN' && l.flow !== 'STOCK_OPENING').map((l) => l.party));
  const pid = new Map<string, number | null>();
  for (const p of galv) pid.set(p, await resolveVendorByName(prisma, p).catch(() => null));
  const have = new Set((await prisma.$queryRaw<{ k: string }[]>(sql`SELECT line_key AS k FROM zinc_legacy_lines`)).map((r) => r.k));
  const fresh = lines.filter((l) => !have.has(l.lineKey));
  if (ctx.apply) {
    await prisma.$transaction(
      async (tx) => {
        for (const l of fresh)
          await tx.$executeRaw(sql`
            INSERT INTO zinc_legacy_lines (line_key, flow, party_raw, party_id, doc_no, doc_date, description, black_kg, zinc_pct, register_pct, contract_pct, zinc_kg, nos, rate, remarks, file_name, created_by_name)
            VALUES (${l.lineKey}, ${l.flow}, ${l.party}, ${pid.get(l.party) ?? null}, ${l.docNo}, ${l.date}::date, ${l.description}, ${l.blackKg}, ${l.zincPct}, ${l.registerPct}, ${l.contractPct}, ${l.zincKg}, ${l.nos}, ${l.rate}, ${l.remarks}, ${ZINC_LEGACY_FILES.zinc}, ${user!.name})
            ON CONFLICT (line_key) DO NOTHING`);
        await tx.editLog.create({ data: { tableName: 'zinc_legacy_lines', recordId: 0, fieldName: 'load', oldValue: null, newValue: `${fresh.length} old zinc lines loaded`, userId: user!.id, userName: user!.name } });
      },
      { timeout: 120_000 },
    );
  }
  const stored = lines.map((l, i) => ({ ...l, id: i + 1, partyId: pid.get(l.party) ?? null }));
  const acc = legacyZincAccounts(stored);
  const f = legacyFactoryStock(lines);
  return {
    Summary: [
      { item: 'Lines read', value: lines.length },
      { item: ctx.apply ? 'Lines added' : 'Lines that would be added', value: fresh.length },
      { item: 'Already loaded', value: lines.length - fresh.length },
      { item: 'Skipped', value: skipped.length },
      { item: 'Zinc at the factory kg', value: f.kg },
      { item: 'Zinc at the factory nos', value: f.nos ?? '–' },
      { item: 'Party not in the vendor master (matched by name)', value: [...pid].filter(([, v]) => !v).map(([k]) => k).join(', ') || 'none' },
    ],
    'By galvaniser': acc.map((a) => ({ galvaniser: a.party, 'opening due kg': a.openingDueKg, 'black kg': a.blackKg, 'zinc required kg': a.requiredKg, 'zinc sent kg': a.issuedKg, 'register above contract kg': a.aboveContractKg, 'due (+) / lying (-) kg': a.dueKg, 'lines without zinc %': a.linesWithoutPct, 'kg without zinc %': a.kgWithoutPct })),
    Mapping: acc.flatMap((a) => a.lots.map((l) => ({ galvaniser: a.party, challan: l.docNo ?? '', date: l.date, 'black kg': l.blackKg ?? '', 'register %': l.registerPct ?? '', 'contract %': l.contractPct ?? '', 'counted %': l.zincPct ?? '', 'above contract kg': l.aboveKg, 'required kg': l.requiredKg ?? '', 'mapped kg': l.mappedKg, 'short kg': l.shortKg, 'from zinc challans': l.from.map((x) => `${x.docNo ?? '?'} ${x.kg} kg`).join(' · ') }))),
    Skipped: skipped.map((s) => ({ row: s.rowNo, why: s.why })),
  };
}
