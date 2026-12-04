/**
 * Service lines of an offer (freight / transport / loading, CEE-000536 "Freight to KESCo (Kanpur) – space basis,
 * 14 sets per truck" at Rs 43,745 per TRIP). They are not steel: no finish, no drawing / QAP approval mark,
 * no unit conversion and no HSN 7308. Pure, client-safe.
 */

const SERVICE_NAME = /^\W*(FREIGHT|TRANSPORT(ATION)?|CARTAGE|LOADING|UNLOADING|PACKING\s*(&|AND)\s*FORWARDING)\b/i;
const SERVICE_UNIT = /^(TRIP|TRIPS|TRUCK|TRUCKS|VEHICLE|VEHICLES|LOAD|LOADS)$/i;

export function isServiceLine(i: { ourItemName?: string | null; itemNameParty?: string | null; uom?: string | null }): boolean {
  if (SERVICE_NAME.test(String(i.ourItemName ?? '')) || SERVICE_NAME.test(String(i.itemNameParty ?? ''))) return true;
  return SERVICE_UNIT.test(String(i.uom ?? '').trim().replace(/\.$/, ''));
}

/** SAC printed for a service line when the item has no own HSN / SAC: 9965 goods transport services. */
export const SERVICE_SAC = '9965';
