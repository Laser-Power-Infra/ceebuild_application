import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { sameParty } from '@/lib/stores/tallyIncoming';
import type { Move } from '@/lib/accounts/jwLegacyMatch';
import { dedupeMoves } from '@/lib/accounts/jwLegacyMatch';
import { kantaDocs, kantaMoves } from '@/lib/accounts/kantaLegacy';
import { kantaLegacyLines } from './kantaLegacy';

// Movements behind the Job-work Bill Check from every record (Puja 06-12-2026), in priority order:
//   KANTA weighbridge slips of old movements (kanta_legacy_lines, Puja 16-12-2026) – the actual weight
//   APP   galv_challans (OUT black / IN galvanised) + outside job-work challans
//   GATE  AD Report Ceebuild gate sheet (lg_s6_movement: OUT = sent to the galvaniser / job worker, IN-OUT = back)
//   SERVER server 242 job-work challans (to Jul 2025) – jw_legacy_moves source SERVER (Maintenance job JW_LEGACY)
//   (gate-sheet exports loaded by the same job are jw_legacy_moves source GATE, read with lg_s6_movement)
//   TALLY Tally job-work movements (out / in) and delivery notes (out)
// The same challan in several records is kept once (dedupeMoves). Links of a bill = fix_records of list "jwbill".

const sql = Prisma.sql;
export const JW_LIST = 'jwbill';
const safe = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[]);
const ymd = (d: Date | string | null) => (d ? (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10)) : null);

export interface MoveSet {
  moves: Move[];
  byId: Map<string, Move>;
  /** Sources with no rows (shown on the page). */
  notLoaded: string[];
}

export async function loadJwMoves(): Promise<MoveSet> {
  const [parties, galv, outside, gate, tjm, tdn, fileMoves, kanta] = await Promise.all([
    prisma.partyMaster.findMany({ select: { id: true, name: true } }),
    safe(prisma.$queryRaw<{ id: number; challan_no: string; direction: string; challan_date: Date; black: number | null; galv: number | null; vendor_id: number | null }[]>(sql`
      SELECT id, challan_no, direction, challan_date, black_wt_kg::float AS black, galv_wt_kg::float AS galv, vendor_id FROM galv_challans`)),
    safe(prisma.$queryRaw<{ id: number; challan_no: string; direction: string; challan_date: Date; party_id: number | null; kg: number | null }[]>(sql`
      SELECT c.id, c.challan_no, c.direction, c.challan_date, c.party_id, (SELECT sum(l.weight_kg) FROM outside_challan_lines l WHERE l.challan_id = c.id)::float AS kg
      FROM outside_challans c WHERE c.kind = 'JOB_WORK'`)),
    safe(prisma.$queryRaw<{ lg_row_id: number; move_date: Date | null; challan_no: string | null; party_id: number | null; party_raw: string | null; move_type: string; kg: number | null }[]>(sql`
      SELECT lg_row_id::int AS lg_row_id, move_date, challan_no, party_id, party_raw, move_type, kg::float AS kg FROM lg_s6_movement
      WHERE move_type IN ('GI_OUT', 'GI_IN', 'JOB_OUT', 'JOB_IN') AND lg_row_active(lg_row_id)`)).then(async (r) =>
      r.length ? r : safe(prisma.$queryRaw<typeof r>(sql`SELECT lg_row_id::int AS lg_row_id, move_date, challan_no, party_id, party_raw, move_type, kg::float AS kg FROM lg_s6_movement WHERE move_type IN ('GI_OUT', 'GI_IN', 'JOB_OUT', 'JOB_IN')`)),
    ),
    safe(prisma.$queryRaw<{ guid: string; line_no: number; voucher_date: Date; direction: string | null; party_name: string | null; process: string | null; challan_no: string | null; voucher_no: string | null; kg: number | null }[]>(sql`
      SELECT guid, line_no, voucher_date, direction, party_name, process, challan_no, voucher_no,
        coalesce(weight_kg, CASE WHEN upper(coalesce(uom, '')) LIKE 'KG%' THEN qty WHEN upper(coalesce(uom, '')) IN ('MT', 'TON', 'TONNE') THEN qty * 1000 END)::float AS kg
      FROM tl_jobwork_movement`)),
    safe(prisma.$queryRaw<{ guid: string; line_no: number; voucher_date: Date; party_name: string | null; voucher_no: string | null; kg: number | null }[]>(sql`
      SELECT guid, line_no, voucher_date, party_name, voucher_no,
        coalesce(weight_kg, CASE WHEN upper(coalesce(uom, '')) LIKE 'KG%' THEN qty WHEN upper(coalesce(uom, '')) IN ('MT', 'TON', 'TONNE') THEN qty * 1000 END)::float AS kg
      FROM tl_delivery_note`)),
    safe(prisma.$queryRaw<{ id: number; source: string; direction: string; move_date: Date; challan_no: string | null; party_raw: string | null; party_id: number | null; kind: string | null; kg: number }[]>(sql`
      SELECT id, source, direction, move_date, challan_no, party_raw, party_id, kind, kg::float AS kg FROM jw_legacy_moves`)),
    kantaLegacyLines(),
  ]);
  const pname = new Map(parties.map((p) => [p.id, p.name]));
  const moves: Move[] = kantaMoves(kantaDocs(kanta));
  for (const g of galv) {
    const out = g.direction === 'OUT';
    const kg = out ? (g.black ?? g.galv) : (g.galv ?? g.black);
    if (kg) moves.push({ id: `APP:G${g.id}`, source: 'APP', dir: out ? 'OUT' : 'IN', date: ymd(g.challan_date)!, partyId: g.vendor_id, party: g.vendor_id ? (pname.get(g.vendor_id) ?? null) : null, kg, challanNo: g.challan_no, kind: 'GALV' });
  }
  for (const c of outside) if (c.kg) moves.push({ id: `APP:J${c.id}`, source: 'APP', dir: c.direction === 'OUT' ? 'OUT' : 'IN', date: ymd(c.challan_date)!, partyId: c.party_id, party: c.party_id ? (pname.get(c.party_id) ?? null) : null, kg: c.kg, challanNo: c.challan_no, kind: 'JOBWORK' });
  for (const r of gate) {
    if (!r.kg || !r.move_date) continue;
    moves.push({ id: `GATE:${r.lg_row_id}`, source: 'GATE', dir: r.move_type.endsWith('_OUT') ? 'OUT' : 'IN', date: ymd(r.move_date)!, partyId: r.party_id, party: r.party_id ? (pname.get(r.party_id) ?? r.party_raw) : r.party_raw, kg: r.kg, challanNo: r.challan_no, kind: r.move_type.startsWith('GI_') ? 'GALV' : 'JOBWORK' });
  }
  for (const r of fileMoves) {
    if (!r.kg) continue;
    const src = r.source === 'SERVER' ? 'SERVER' : 'GATE';
    moves.push({ id: `${src}:F${r.id}`, source: src, dir: r.direction === 'OUT' ? 'OUT' : 'IN', date: ymd(r.move_date)!, partyId: r.party_id, party: r.party_id ? (pname.get(r.party_id) ?? r.party_raw) : r.party_raw, kg: r.kg, challanNo: r.challan_no, kind: r.kind === 'GALV' ? 'GALV' : r.kind === 'JOBWORK' ? 'JOBWORK' : null });
  }
  for (const t of tjm) {
    if (!t.kg) continue;
    moves.push({ id: `TALLY:M:${t.guid}:${t.line_no}`, source: 'TALLY', dir: /^IN/i.test(t.direction ?? '') ? 'IN' : 'OUT', date: ymd(t.voucher_date)!, partyId: null, party: t.party_name, kg: t.kg, challanNo: t.challan_no ?? t.voucher_no, kind: /galv/i.test(t.process ?? '') ? 'GALV' : null });
  }
  for (const t of tdn) if (t.kg) moves.push({ id: `TALLY:D:${t.guid}:${t.line_no}`, source: 'TALLY', dir: 'OUT', date: ymd(t.voucher_date)!, partyId: null, party: t.party_name, kg: t.kg, challanNo: t.voucher_no, kind: null });

  const same = (a: Move, b: Move) => (a.partyId && b.partyId ? a.partyId === b.partyId : sameParty(a.party, b.party));
  const kept = dedupeMoves(moves, same);
  const notLoaded: string[] = [];
  if (!fileMoves.some((r) => r.source === 'SERVER')) notLoaded.push('Server 242 job-work challans (not loaded)');
  if (!gate.length && !fileMoves.some((r) => r.source === 'GATE')) notLoaded.push('AD Report gate sheet IN-OUT / OUT (not loaded)');
  if (!tjm.length && !tdn.length) notLoaded.push('Tally job-work movements / delivery notes');
  return { moves: kept, byId: new Map(moves.map((m) => [m.id, m])), notLoaded };
}

/** Party test of a move against the bill's party (master id first, else the name). */
export const partyTest = (pid: number | null, name: string) => (m: Move) => (pid && m.partyId ? m.partyId === pid : sameParty(m.party, name));

export interface JwLink {
  rowKey: string;
  ids: string[];
  status: string;
  by: string;
  at: string;
  label: string | null;
  noReceipt: boolean;
}

/** Latest fix record per bill of list jwbill (UNDONE / REJECTED = no link). */
export async function jwLinks(): Promise<Map<string, JwLink>> {
  const rows = await prisma.fixRecord.findMany({ where: { listKey: JW_LIST }, orderBy: [{ fixedAt: 'asc' }, { id: 'asc' }] }).catch(() => []);
  const out = new Map<string, JwLink>();
  for (const r of rows) {
    if (r.status === 'UNDONE' || r.status === 'REJECTED') {
      out.delete(r.rowKey);
      continue;
    }
    out.set(r.rowKey, { rowKey: r.rowKey, ids: r.action === 'LINK' ? String(r.targetRef ?? '').split('+').filter(Boolean) : [], status: r.status, by: r.fixedByName, at: r.fixedAt.toISOString().slice(0, 10), label: r.targetLabel, noReceipt: r.action === 'NOT_APPLICABLE' });
  }
  return out;
}
