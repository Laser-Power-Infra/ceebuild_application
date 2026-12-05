import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { resolveContractor, type LabourBy } from '@/lib/planning/entryDetails';
import type { Tx } from '@/modules/rm/server/common';

// In-house / contractor labour on production entries (user 05-12-2026). Contractors = party master, vendor type
// FAB_CONTRACTOR, active (the contractor master loader puts them there).

export type ContractorOption = { id: number; name: string };

export async function fabContractors(): Promise<ContractorOption[]> {
  return prisma.partyMaster.findMany({ where: { vendorTypes: { has: 'FAB_CONTRACTOR' }, vendorStatus: 'ACTIVE' }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
}

/** Labour of an entry with the contractor checked / filled (the only active contractor when none chosen). */
export async function resolveLabour<T extends { labourBy: LabourBy | null; contractorPartyId: number | null }>(h: T): Promise<T> {
  if (h.labourBy !== 'CONTRACTOR') return { ...h, contractorPartyId: null };
  try {
    return { ...h, contractorPartyId: resolveContractor(h.labourBy, h.contractorPartyId, await fabContractors()) };
  } catch (e) {
    throw new UserError((e as Error).message);
  }
}

/** Contractor names by id (lists / exports). */
export async function contractorNames(ids: (number | null | undefined)[]): Promise<Map<number, string>> {
  const xs = [...new Set(ids.filter((x): x is number => !!x))];
  if (!xs.length) return new Map();
  const rows = await prisma.partyMaster.findMany({ where: { id: { in: xs } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Labour of a daily / auto entry onto its production log and the production_entries booked from it. */
export async function stampLabour(tx: Tx, logId: number, l: { labourBy: string | null; contractorPartyId: number | null }) {
  if (!l.labourBy) return;
  await tx.productionLog.update({ where: { id: logId }, data: { labourBy: l.labourBy, contractorPartyId: l.contractorPartyId } });
  await tx.productionEntry.updateMany({ where: { logId }, data: { labourBy: l.labourBy, contractorPartyId: l.contractorPartyId } });
}
