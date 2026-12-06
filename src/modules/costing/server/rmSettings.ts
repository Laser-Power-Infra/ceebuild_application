import 'server-only';
import { prisma } from '@/lib/prisma';
import { REGULAR_SUPPLIERS_DEFAULT } from '@/lib/costing/rmRate';

// Steel rate logic (Puja 06-12-2026): plan settings RM_REGULAR_SUPPLIERS (quotes of these suppliers are firm) and
// RM_ENQUIRY_AUTOSEND (stale-rate enquiries mailed at once). Read by raw SQL so a server without migration
// 20261209120000_steel_rate keeps working on the defaults.

export interface RmPlanSettings {
  regulars: string[];
  enquiryAutoSend: boolean;
}

export async function rmPlanSettings(): Promise<RmPlanSettings> {
  const rows = await prisma.$queryRaw<{ r: string | null; a: boolean | null }[]>`SELECT rm_regular_suppliers AS r, rm_enquiry_autosend AS a FROM plan_settings WHERE id = 1`.catch(() => []);
  const r = rows[0];
  const regulars = String(r?.r ?? '').split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
  return { regulars: regulars.length ? regulars : REGULAR_SUPPLIERS_DEFAULT, enquiryAutoSend: r?.a ?? true };
}
