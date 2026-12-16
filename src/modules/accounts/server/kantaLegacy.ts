import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { kantaDocs, type KantaDoc, type KantaFlow, type KantaLine } from '@/lib/accounts/kantaLegacy';

// Kanta slips of movements from before the app entries (kanta_legacy_lines, Maintenance job KANTA_LEGACY).

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
type Row = { id: number; slip_no: string; doc_no: string; flow: string; party_raw: string; party_id: number | null; vehicle_no: string | null; weigh_date: Date | null; gross: number | null; tare: number | null; net: number; kg: number; doc_date: Date; doc_kg: number | null; description: string | null; remarks: string | null };

/** All lines; none before the migration is applied. */
export async function kantaLegacyLines(): Promise<(KantaLine & { id: number; partyId: number | null })[]> {
  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
    SELECT id, slip_no, doc_no, flow, party_raw, party_id, vehicle_no, weigh_date, gross_kg::float AS gross, tare_kg::float AS tare, slip_net_kg::float AS net,
      kg::float AS kg, doc_date, doc_kg::float AS doc_kg, description, remarks FROM kanta_legacy_lines ORDER BY doc_date, id`).catch(() => [] as Row[]);
  return rows.map((r) => ({ id: r.id, slipNo: r.slip_no, docNo: r.doc_no, flow: r.flow as KantaFlow, party: r.party_raw, partyId: r.party_id, vehicleNo: r.vehicle_no, weighDate: day(r.weigh_date), grossKg: r.gross, tareKg: r.tare, slipNetKg: r.net, kg: r.kg, docDate: day(r.doc_date)!, docKg: r.doc_kg, description: r.description, remarks: r.remarks }));
}

/** Documents with their kanta weight, newest first (Job-work Bill Check, "Kanta weight vs document"). */
export const kantaLegacyDocs = async (): Promise<KantaDoc[]> => kantaDocs(await kantaLegacyLines()).sort((a, b) => b.docDate.localeCompare(a.docDate) || a.docNo.localeCompare(b.docNo));
