import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { legacyFactoryStock, legacyZincAccounts, netZincDue, type LegacyZincAccount, type StoredZincLine, type ZincFlow } from '@/lib/registers/zincLegacy';

// Zinc account per galvaniser: old register (zinc_legacy_lines, Maintenance job ZINC_LEGACY) + app lots and zinc issues.

export async function zincLegacyLines(): Promise<StoredZincLine[]> {
  const ready = await prisma.$queryRaw<{ t: string | null }[]>(Prisma.sql`SELECT (SELECT column_name FROM information_schema.columns WHERE table_name = 'zinc_legacy_lines' AND column_name = 'contract_pct' LIMIT 1)::text AS t`);
  if (!ready[0]?.t) return [];
  return (await prisma.$queryRaw<(Omit<StoredZincLine, 'flow'> & { flow: string })[]>(Prisma.sql`
    SELECT id, line_key AS "lineKey", flow, party_raw AS party, party_id AS "partyId", doc_no AS "docNo", doc_date::text AS date, description,
      black_kg::float8 AS "blackKg", zinc_pct::float8 AS "zincPct", register_pct::float8 AS "registerPct", contract_pct::float8 AS "contractPct", zinc_kg::float8 AS "zincKg", nos, rate::float8 AS rate, remarks
    FROM zinc_legacy_lines ORDER BY doc_date, id`)).map((l) => ({ ...l, flow: l.flow as ZincFlow }));
}

export interface ZincAccountRow {
  partyId: number | null;
  party: string;
  legacy: LegacyZincAccount | null;
  appRequiredKg: number;
  appIssuedKg: number;
  /** App lots without a zinc % (their zinc is not in the figure). */
  appLotsWithoutPct: number;
  /** Plus = we still have to send it, minus = it lies with the galvaniser. */
  netDueKg: number;
}

export async function zincAccounts(): Promise<{ rows: ZincAccountRow[]; factory: ReturnType<typeof legacyFactoryStock> | null }> {
  const lines = await zincLegacyLines();
  const { galvOverview } = await import('./galvLots');
  const ov = await galvOverview(false);
  // The last challans of the old register are also lots in the app: counted there as soon as the lot has its zinc %.
  const inApp = new Set(ov.lots.filter((l) => l.partyId !== null && l.zinc.requiredKg !== null).map((l) => `${l.partyId}|${l.date}`));
  const legacy = legacyZincAccounts(lines, (l) => l.partyId !== null && inApp.has(`${l.partyId}|${l.date}`));
  const onOld = (id: number | null, date: string) => lines.some((l) => l.flow === 'BLACK' && l.partyId !== null && l.partyId === id && l.date === date);
  const rows: ZincAccountRow[] = legacy.map((a) => {
    const b = a.partyId === null ? undefined : ov.balances.find((x) => x.partyId === a.partyId);
    const appRequiredKg = b?.zincRequiredKg ?? 0;
    const appIssuedKg = b?.zincIssuedKg ?? 0;
    const appLotsWithoutPct = ov.lots.filter((l) => l.partyId !== null && l.partyId === a.partyId && l.zinc.requiredKg === null && !onOld(l.partyId, l.date)).length;
    return { partyId: a.partyId, party: b?.party || a.party, legacy: a, appRequiredKg, appIssuedKg, appLotsWithoutPct, netDueKg: netZincDue(a.dueKg, appRequiredKg, appIssuedKg) };
  });
  for (const b of ov.balances) {
    if (b.partyId !== null && rows.some((r) => r.partyId === b.partyId)) continue;
    rows.push({ partyId: b.partyId, party: b.party || '(no galvaniser)', legacy: null, appRequiredKg: b.zincRequiredKg, appIssuedKg: b.zincIssuedKg, appLotsWithoutPct: b.lotsWithoutPct, netDueKg: netZincDue(0, b.zincRequiredKg, b.zincIssuedKg) });
  }
  return { rows: rows.sort((a, b) => b.netDueKg - a.netDueKg), factory: lines.length ? legacyFactoryStock(lines) : null };
}
