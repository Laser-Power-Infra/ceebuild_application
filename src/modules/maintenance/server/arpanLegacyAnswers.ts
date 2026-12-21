import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { poNoKeySql } from '@/lib/orders/poNumber';

// Puja 21-12-2026 ("whatsapp reply aa gaye, dekh kar main mein push karo"): Arpan's answers (WhatsApp 21-12 11:12)
// to the list of legacy orders on no app order. Each answer is stored on the legacy order (PO spelling / project /
// flag + edit_logs); the legacy order is linked only when exactly ONE app order carries that PO no. or project,
// never guessed. A new PO spelling also lets the daily rule-280 job link it once that app order exists.
const sql = Prisma.sql;

type Ans = { lg: string; po?: string; project?: string; findProject?: string; note: string };
const ANSWERS: Ans[] = [
  { lg: '%117, 118%', po: '123/PR/NBPDCL/2025', note: 'Arpan 21-12: LOA 117, 118 dt 06.02.2026 & NIT 123/PR/NBPDCL/2025 – same PO, already supplied' },
  { lg: 'BW26Y-00001', project: 'RDSS NADIA PK-29', findProject: '%NADIA%29%', note: 'Arpan 21-12: for RDSS Nadia pk-29 project of Laser Power & Infra Limited' },
  { lg: '%GI Fabrication Material/2025-26/072%', note: 'Arpan 21-12: already supplied, order closed in app' },
  { lg: 'OZ25120-001', project: 'CACHAR RDSS PKG-2', findProject: '%CACHAR%2%', note: 'Arpan 21-12: for Cachar RDSS project PKG-2 of Laser Power & Infra Limited' },
  { lg: '%PLANING 67 68%', note: 'Arpan 21-12: no information (stock planning) – no order' },
  { lg: 'PT25Y-00006', po: 'PT25Y-00006', note: 'Arpan 21-12: internal order Laser MFG -> Ceebuild dt 24-07-2025 (PO copy PT25Y-00006.PDF on WhatsApp)' },
  { lg: '%SHORTLISTED ASSAM%', note: 'Arpan 21-12: no information available – no order' },
  { lg: '%22-07-2026%', po: '8100008312', project: 'PVVNL Noida', findProject: '%NOIDA%', note: 'Arpan 21-12: UMPESL – PVVNL Noida project, PO 8100008312' },
  { lg: '%13-05-2026%', po: '8100007997', project: 'JBVNL Jamshedpur', findProject: '%JAMSHEDPUR%', note: 'Arpan 21-12: UMPESL – JBVNL Jamshedpur project, PO 8100007997' },
];

export async function applyArpanLegacyAnswers(byName: string): Promise<string[]> {
  const out: string[] = [];
  for (const a of ANSWERS) {
    const lgs = await prisma.$queryRaw<{ id: number; po_no: string; order_id: number | null; client: string | null }[]>(sql`
      SELECT id, po_no, order_id, client FROM lg_order WHERE po_no ILIKE ${a.lg} OR label ILIKE ${a.lg} ORDER BY id`);
    if (lgs.length !== 1) { out.push(`${a.lg}: ${lgs.length} legacy orders – skipped`); continue; }
    const l = lgs[0];
    await prisma.$executeRaw(sql`UPDATE lg_order SET
        po_spellings = CASE WHEN ${a.po ?? null}::text IS NULL OR ${a.po ?? ''} = ANY(po_spellings) THEN po_spellings ELSE array_append(po_spellings, ${a.po ?? ''}) END,
        project = coalesce(${a.project ?? null}, project),
        flags = CASE WHEN 'ARPAN_2112' = ANY(flags) THEN flags ELSE array_append(flags, 'ARPAN_2112') END,
        updated_at = now() WHERE id = ${l.id}`);
    await prisma.editLog.create({ data: { tableName: 'lg_order', recordId: l.id, fieldName: 'arpan_answer', oldValue: null, newValue: a.note, userId: null, userName: byName } });
    let res = 'noted';
    if (l.order_id) res = `already on app order #${l.order_id}`;
    else {
      const cands = await prisma.$queryRaw<{ id: number; po: string }[]>(sql`
        SELECT id, po_number AS po FROM orders
        WHERE (${a.po ?? null}::text IS NOT NULL AND ${Prisma.raw(poNoKeySql('po_number'))} = ${Prisma.raw(poNoKeySql(`'${(a.po ?? '').replace(/'/g, "''")}'`))})
           OR (${a.findProject ?? null}::text IS NOT NULL AND (project ILIKE ${a.findProject ?? ''} OR remarks ILIKE ${a.findProject ?? ''} OR delivery_address ILIKE ${a.findProject ?? ''}))
        ORDER BY id`);
      if (cands.length === 1) {
        await prisma.$executeRaw(sql`UPDATE lg_order SET order_id = ${cands[0].id}, link_status = 'LINKED_APP_ORDER', updated_at = now() WHERE id = ${l.id} AND order_id IS NULL`);
        await prisma.editLog.create({ data: { tableName: 'lg_order', recordId: l.id, fieldName: 'order_id', oldValue: null, newValue: `${cands[0].id} (${cands[0].po}) – ${a.note}`, userId: null, userName: byName } });
        res = `LINKED -> ${cands[0].po}`;
      } else res = cands.length ? `${cands.length} app orders (${cands.map((c) => c.po).join(' / ').slice(0, 120)}) – not linked` : 'no app order';
    }
    out.push(`${l.po_no.slice(0, 40)}: ${res}`);
  }
  return out;
}
