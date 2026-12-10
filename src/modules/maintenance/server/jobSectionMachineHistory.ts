// Section -> machine from the work actually done (Puja 09-12-2026): for every section + machine type, the machine on
// which most pieces of that section were entered (card entries; tie = latest entry). Only sections WITHOUT a mapping
// are filled – a mapping set by hand is never changed. Dry run = the proposal; apply = setSectionMachine (edit_logs).
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';

type Row = { sk: string; type: string; machine_id: number; code: string; pcs: number; entries: number; last: string };

export async function runSectionMachineHistory(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const ready = await prisma.$queryRawUnsafe<{ ok: boolean }[]>(`SELECT to_regclass('public.section_machine_map') IS NOT NULL AS ok`);
  if (!ready[0]?.ok) throw new Error('Migration 20261214120000_section_machine_map is not applied.');
  const rows = await prisma.$queryRawUnsafe<Row[]>(`
    SELECT upper(btrim(c.section_key))::text AS sk, upper(m.operation)::text AS type, m.id::int AS machine_id, m.code::text AS code,
           sum(e.qty_made)::int AS pcs, count(*)::int AS entries, max(coalesce(e.entry_date, e.entered_at::date))::text AS last
      FROM production_entry e
      JOIN production_card c ON c.card_id = e.card_id
      JOIN machines m ON m.id = e.machine_id
     WHERE e.qty_made > 0 AND m.active AND coalesce(btrim(c.section_key), '') <> '' AND upper(m.operation) <> 'OTHER'
     GROUP BY 1, 2, 3, 4`);
  const mapped = await prisma.$queryRawUnsafe<{ sk: string; type: string; code: string | null }[]>(
    `SELECT s.section_key::text AS sk, s.machine_type::text AS type, m.code::text AS code FROM section_machine_map s LEFT JOIN machines m ON m.id = s.machine_id`,
  );
  const have = new Map(mapped.map((r) => [`${r.sk}|${r.type}`, r.code]));
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const k = `${r.sk}|${r.type}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(r);
  }
  const proposal: Record<string, unknown>[] = [];
  const toSet: { sectionKey: string; type: string; machineId: number }[] = [];
  for (const [k, list] of groups) {
    list.sort((a, b) => b.pcs - a.pcs || b.last.localeCompare(a.last));
    const best = list[0];
    const existing = have.get(k);
    const action = existing !== undefined ? `kept – already mapped to ${existing ?? '?'}` : 'map';
    if (existing === undefined) toSet.push({ sectionKey: best.sk, type: best.type, machineId: best.machine_id });
    proposal.push({
      section: best.sk,
      'machine type': best.type,
      machine: best.code,
      'pcs on it': best.pcs,
      'entries on it': best.entries,
      'last entry': best.last,
      'other machines used': list.slice(1).map((r) => `${r.code} ${r.pcs} pcs`).join(' · ') || '–',
      action,
    });
  }
  const applied: Record<string, unknown>[] = [];
  if (ctx.apply && user) {
    const { setSectionMachine } = await import('@/modules/production/server/sectionMachines');
    for (const s of toSet) {
      try {
        const r = await setSectionMachine(s, user as never);
        applied.push({ section: s.sectionKey, 'machine type': s.type, machine: r.machineCode, result: r.changed ? 'mapped' : 'no change' });
      } catch (e) {
        applied.push({ section: s.sectionKey, 'machine type': s.type, result: `NOT mapped: ${(e as Error).message}` });
      }
    }
  }
  return {
    Summary: [
      { item: ctx.apply ? 'APPLIED' : 'DRY RUN – nothing written', value: `${groups.size} section · machine type pair(s) with entries` },
      { item: 'To map (no mapping yet)', value: toSet.length },
      { item: 'Already mapped – kept as is', value: groups.size - toSet.length },
    ],
    Proposal: proposal.sort((a, b) => String(a.section).localeCompare(String(b.section))),
    ...(applied.length ? { Applied: applied } : {}),
  };
}
