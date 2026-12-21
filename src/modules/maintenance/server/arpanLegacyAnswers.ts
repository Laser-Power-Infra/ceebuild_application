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
  { lg: 'BW26Y-00001', project: 'RDSS NADIA PK-29', note: 'Arpan 21-12: for RDSS Nadia pk-29 project of Laser Power & Infra Limited' },
  { lg: '%GI Fabrication Material/2025-26/072%', note: 'Arpan 21-12: already supplied, order closed in app' },
  { lg: 'OZ25120-001', project: 'CACHAR RDSS PKG-2', findProject: '%CACHAR%2%', note: 'Arpan 21-12: for Cachar RDSS project PKG-2 of Laser Power & Infra Limited' },
  { lg: '%67%68%', note: 'Arpan 21-12: no information (stock planning) – no order' },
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

/** v2: undo the BW26Y-00001 -> BW25Y-00006 link (same project, other PO no. – "ni milti to ni jodni"), list UMPESL / Planing 67-68 legacy orders. */
export async function arpanLegacyV2(byName: string): Promise<string[]> {
  const out: string[] = [];
  const bw = await prisma.$queryRaw<{ id: number; order_id: number | null }[]>(sql`SELECT id, order_id FROM lg_order WHERE po_no = 'BW26Y-00001'`);
  for (const b of bw) if (b.order_id) {
    await prisma.$executeRaw(sql`UPDATE lg_order SET order_id = NULL, link_status = 'LEGACY_ONLY', updated_at = now() WHERE id = ${b.id}`);
    await prisma.editLog.create({ data: { tableName: 'lg_order', recordId: b.id, fieldName: 'order_id', oldValue: String(b.order_id), newValue: null, userId: null, userName: byName } });
    out.push(`BW26Y-00001 unlinked from #${b.order_id}`);
  }
  const rows = await prisma.$queryRaw<{ id: number; po_no: string; label: string; client: string | null; plans: string }[]>(sql`
    SELECT id, po_no, label, client, array_to_string(planning_nos, ' ') AS plans FROM lg_order
    WHERE order_id IS NULL AND (client ILIKE '%UNIVERSAL%' OR client ILIKE '%UMPESL%' OR po_no ILIKE '%UMPESL%' OR label ILIKE '%UMPESL%' OR po_no ILIKE '%PLAN%' OR label ILIKE '%PLAN%'
      OR 'CPL0000101' = ANY(planning_nos) OR 'CPL0000082' = ANY(planning_nos) OR 'CPL0000097' = ANY(planning_nos))`);
  for (const r of rows) out.push(`#${r.id} po "${r.po_no.slice(0, 50)}" label "${r.label.slice(0, 50)}" [${(r.client ?? '').slice(0, 20)}] ${r.plans}`);
  const ump: Record<string, [string, string]> = { CPL0000101: ['8100008312', 'PVVNL Noida'], CPL0000082: ['8100007997', 'JBVNL Jamshedpur'] };
  for (const r of rows) for (const [plan, [po, proj]] of Object.entries(ump)) if (r.plans.split(' ').includes(plan)) {
    await prisma.$executeRaw(sql`UPDATE lg_order SET po_spellings = CASE WHEN ${po} = ANY(po_spellings) THEN po_spellings ELSE array_append(po_spellings, ${po}) END, project = ${proj},
      flags = CASE WHEN 'ARPAN_2112' = ANY(flags) THEN flags ELSE array_append(flags, 'ARPAN_2112') END, updated_at = now() WHERE id = ${r.id}`);
    await prisma.editLog.create({ data: { tableName: 'lg_order', recordId: r.id, fieldName: 'arpan_answer', oldValue: null, newValue: `Arpan 21-12: UMPESL – ${proj} project, PO ${po}`, userId: null, userName: byName } });
    const c = await prisma.$queryRaw<{ id: number; po: string }[]>(sql`SELECT id, po_number AS po FROM orders WHERE ${Prisma.raw(poNoKeySql('po_number'))} = ${po}`);
    if (c.length === 1) {
      await prisma.$executeRaw(sql`UPDATE lg_order SET order_id = ${c[0].id}, link_status = 'LINKED_APP_ORDER', updated_at = now() WHERE id = ${r.id} AND order_id IS NULL`);
      await prisma.editLog.create({ data: { tableName: 'lg_order', recordId: r.id, fieldName: 'order_id', oldValue: null, newValue: `${c[0].id} (${c[0].po}) – Arpan 21-12 PO ${po}`, userId: null, userName: byName } });
      out.push(`${plan}: LINKED -> ${c[0].po}`);
    } else out.push(`${plan}: PO ${po} stored, ${c.length} app orders`);
  }
  return out;
}

/** Puja 21-12-2026 13:53: "Planning No. 97 Sasaram ka pending supply hai, GI complete, ready 4.155 MT excluding V cross arm,
 *  ready for inspection – isko bhi Sasaram wala order pe mapping karo". The legacy order holding CPL0000097
 *  ('PLANING 67 68 IS10%_STOCK') is linked to the Sasaram app order (UA26Y-00011). */
export async function planning97ToSasaram(byName: string): Promise<string[]> {
  const o = await prisma.$queryRaw<{ id: number; po: string }[]>(sql`SELECT id, po_number AS po FROM orders WHERE ${Prisma.raw(poNoKeySql('po_number'))} = 'UA26Y00011'`);
  if (o.length !== 1) return [`Sasaram order: ${o.length} found – nothing done`];
  const ls = await prisma.$queryRaw<{ id: number; po_no: string; order_id: number | null; plans: string[] }[]>(sql`SELECT id, po_no, order_id, planning_nos AS plans FROM lg_order WHERE 'CPL0000097' = ANY(planning_nos)`);
  const out: string[] = [];
  for (const l of ls) {
    if (l.order_id === o[0].id) { out.push(`#${l.id} already on ${o[0].po}`); continue; }
    await prisma.$executeRaw(sql`UPDATE lg_order SET order_id = ${o[0].id}, link_status = 'LINKED_APP_ORDER', project = coalesce(project, 'Sasaram'),
      flags = CASE WHEN 'PUJA_2112_P97' = ANY(flags) THEN flags ELSE array_append(flags, 'PUJA_2112_P97') END, updated_at = now() WHERE id = ${l.id}`);
    await prisma.editLog.create({ data: { tableName: 'lg_order', recordId: l.id, fieldName: 'order_id', oldValue: l.order_id == null ? null : String(l.order_id), newValue: `${o[0].id} (${o[0].po}) – Puja 21-12: planning 97 = Sasaram pending supply, GI complete, 4.155 MT ready excl. V cross arm, ready for inspection`, userId: null, userName: byName } });
    out.push(`#${l.id} "${l.po_no.slice(0, 40)}" (${l.plans.join(' ')}) -> ${o[0].po}`);
  }
  const kg = await prisma.$queryRaw<{ n: number; kg: number }[]>(sql`SELECT count(*)::int AS n, coalesce(sum(req_kg_std), 0)::float AS kg FROM lg_planning_line WHERE lg_order_id IN (SELECT id FROM lg_order WHERE 'CPL0000097' = ANY(planning_nos))`).catch(() => []);
  out.push(`planning lines ${kg[0]?.n ?? '?'}, ${Math.round(kg[0]?.kg ?? 0)} kg`);
  return out.length ? out : ['CPL0000097 not found'];
}

/**
 * Puja 21-12-2026 14:14 ("ok"): CPL0000014 / CPL0000015 belong to AJ24Y-00026 (RDSS Howrah PK-7) and BW25Y-00006
 * (RDSS Nadia PK-29) per the legacy "ORDER TO EXECUTION" sheet (PLANING AG MC + BOM AGAINST PLANING), not to
 * PT25Y-00006. Their planning lines / links / MC rows move to the legacy order of that PO (only when exactly one is
 * found). PT25Y-00006 stays its own legacy order: Laser internal PO dt 24-07-2025, twin eye anchor rods (copper
 * coated) 500 + 500 nos, Rs 16,10,713, ship to Polypark – part of Harish ji's export work (EXPORT INDENT trading).
 */
export async function fixCpl14And15(byName: string): Promise<string[]> {
  const out: string[] = [];
  const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const pt = await prisma.$queryRaw<{ id: number; plans: string[] }[]>(sql`SELECT id, planning_nos AS plans FROM lg_order WHERE upper(regexp_replace(po_no, '[^A-Za-z0-9]', '', 'g')) = 'PT25Y00006' OR 'PT25Y-00006' = ANY(po_spellings)`);
  if (pt.length !== 1) return [`PT25Y-00006 legacy orders: ${pt.length} – nothing done`];
  const ptId = pt[0].id;
  for (const [plan, po, proj] of [['CPL0000014', 'AJ24Y-00026', 'RDSS HOWRAH PK-7'], ['CPL0000015', 'BW25Y-00006', 'RDSS NADIA PK-29']] as const) {
    const tgt = await prisma.$queryRaw<{ id: number; po_no: string }[]>(sql`SELECT id, po_no FROM lg_order WHERE id <> ${ptId} AND (upper(regexp_replace(po_no, '[^A-Za-z0-9]', '', 'g')) = ${key(po)} OR ${po} = ANY(po_spellings))`);
    if (tgt.length !== 1) { out.push(`${plan}: ${tgt.length} legacy orders for ${po} – not moved`); continue; }
    const t = tgt[0].id;
    const lines = await prisma.$executeRaw(sql`UPDATE lg_planning_line SET lg_order_id = ${t}, updated_at = now() WHERE lg_order_id = ${ptId} AND planning_key = ${plan}`);
    await prisma.$executeRaw(sql`INSERT INTO lg_planning_orders (planning_id, lg_order_id, register_lot_id, source)
      SELECT planning_id, ${t}, register_lot_id, 'Puja 21-12 fix (sheet: ORDER TO EXECUTION)' FROM lg_planning_orders po JOIN lg_planning p ON p.id = po.planning_id
      WHERE po.lg_order_id = ${ptId} AND p.planning_no = ${plan} ON CONFLICT DO NOTHING`);
    await prisma.$executeRaw(sql`DELETE FROM lg_planning_orders po USING lg_planning p WHERE p.id = po.planning_id AND po.lg_order_id = ${ptId} AND p.planning_no = ${plan}`);
    await prisma.$executeRaw(sql`UPDATE lg_order_mc SET lg_order_id = ${t} WHERE lg_order_id = ${ptId} AND planning_no = ${plan}
      AND NOT EXISTS (SELECT 1 FROM lg_order_mc x WHERE x.lg_order_id = ${t} AND x.planning_no = lg_order_mc.planning_no AND x.mc_no = lg_order_mc.mc_no)`).catch(() => 0);
    await prisma.$executeRaw(sql`UPDATE lg_order SET planning_nos = CASE WHEN ${plan} = ANY(planning_nos) THEN planning_nos ELSE array_append(planning_nos, ${plan}) END,
      project = coalesce(project, ${proj}), updated_at = now() WHERE id = ${t}`);
    await prisma.$executeRaw(sql`UPDATE lg_order SET planning_nos = array_remove(planning_nos, ${plan}), updated_at = now() WHERE id = ${ptId}`);
    await prisma.editLog.create({ data: { tableName: 'lg_order', recordId: ptId, fieldName: 'planning_nos', oldValue: plan, newValue: `moved to #${t} ${tgt[0].po_no} (${lines} planning lines) – sheet ORDER TO EXECUTION: ${plan} = ${po} ${proj} (Puja 21-12-2026)`, userId: null, userName: byName } });
    out.push(`${plan}: ${lines} lines -> #${t} ${tgt[0].po_no}`);
  }
  await prisma.$executeRaw(sql`UPDATE lg_order SET
      client = coalesce(client, 'Laser Power & Infra Limited'), po_date = coalesce(po_date, DATE '2025-07-24'),
      project = 'Internal (Laser MFG) – twin eye anchor rods, export work (Harish ji)',
      del_address = coalesce(del_address, 'Laser Power & Infra Limited, Plot PPB-1, Food & Poly Park, NH-6, Polypark, Dhulagori, Howrah 711302'),
      flags = CASE WHEN 'PT25Y_INTERNAL_2112' = ANY(flags) THEN flags ELSE array_append(flags, 'PT25Y_INTERNAL_2112') END, updated_at = now()
    WHERE id = ${ptId}`);
  await prisma.editLog.create({ data: { tableName: 'lg_order', recordId: ptId, fieldName: 'po_details', oldValue: null,
    newValue: 'PT25Y-00006 dt 24-07-2025 (Laser -> Ceebuild, internal): H/W twin eye anchor rod copper coated 16x7 mm 500 nos @ 1,120.564 + 12x8 mm 500 nos @ 1,609.458 = 13,65,010.75 + GST 2,45,701.94 = 16,10,713; delivery 30-07-2025, 30 days credit, ship to Polypark. Part of export work (EXPORT INDENT – INDENT_TRADING: Prakash, copper coating) with Harish ji\'s Rezayat orders ELO-1242#1 / ELO-1244. PO copy: Arpan WhatsApp 21-12 11:12.',
    userId: null, userName: byName } });
  out.push('PT25Y-00006: details + flag saved');
  return out;
}
