import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { isAdminRole } from '@/lib/auth/session';
import { GI_PROCESS } from '@/lib/accounts/giContract';
import { galvContracts, galvOptionSplit, galvVendorAllowed, type GalvContractSummary } from '@/lib/vendor/galvContract';
import { vendorOptions } from './master';
import type { VendorOption } from '../types';

// Galvaniser dropdowns from the GI master (fix 20, Puja 06-12-2026): only galvanisers with a GALVANISING rate
// contract in force; others only for Admin, marked "other – no GI contract". See src/lib/vendor/galvContract.ts.

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
export const GALV_PICK_TYPES = ['GALVANISER', 'JOB_WORKER'];

/** Galvanising contracts in force on `date` per galvaniser (empty while the GI master is not loaded). */
export async function galvContractMap(date = istToday(), db: Pick<typeof prisma, 'vendorRateContract'> = prisma): Promise<Map<number, GalvContractSummary>> {
  const rows = await db.vendorRateContract
    .findMany({ where: { process: GI_PROCESS }, select: { partyId: true, process: true, item: true, basis: true, rate: true, effectiveFrom: true, validTo: true } })
    .catch(() => []);
  return galvContracts(
    rows.map((r) => ({ partyId: r.partyId, process: r.process, item: r.item, basis: r.basis, rate: r.rate.toNumber(), effectiveFrom: ymd(r.effectiveFrom)!, validTo: ymd(r.validTo) })),
    date,
  );
}

/** Picker options: contracted galvanisers (with zinc % / rate), then – Admin only – the others marked "other". */
export async function galvaniserOptions(role: string): Promise<VendorOption[]> {
  const [opts, contracts] = await Promise.all([vendorOptions(GALV_PICK_TYPES), galvContractMap()]);
  const split = galvOptionSplit(opts, contracts, isAdminRole(role));
  return [
    ...split.contracted.map((o) => ({ ...o, contract: contracts.get(o.id)?.label ?? null, contractZincPct: contracts.get(o.id)?.zincPct ?? null })),
    ...split.others.map((o) => ({ ...o, other: true, contract: null, contractZincPct: null })),
  ];
}

/** Simple id / name list for the galvanising stage screens (same rule). */
export async function galvaniserList(role: string): Promise<{ id: number; name: string }[]> {
  return (await galvaniserOptions(role)).map((o) => ({ id: o.id, name: o.other ? `${o.name} (other – no GI contract)` : o.contract ? `${o.name} · ${o.contract}` : o.name }));
}

/** Server check on a galvanising entry: a non-contract galvaniser needs Admin. Returns the contract (zinc %) if any. */
export async function assertGalvaniserAllowed(vendorId: number, role: string, date: string, db: Pick<typeof prisma, 'vendorRateContract'> = prisma) {
  const contracts = await galvContractMap(date, db);
  const ok = galvVendorAllowed(vendorId, contracts, isAdminRole(role));
  if (!ok.ok) throw new UserError(ok.why!);
  return contracts.get(vendorId) ?? null;
}
