// Legacy daily operations (Puja 21-12-2026: "these are all old sheets, extract suitable data and connect to the requisite
// data"). Tab ORDER TO EXEC – DAILY OPERATION ENTRY AGAINST PLANING of "Ceebuild – All Sheets" (CSV, header row with
// "PLANING NO@"): key = planning no @ item @ member @ mark @ RM type @ section @ length, OPERATION DATE, then pcs per
// process (first block: CUTTING … SALE) and GI out / in party + challan, sale bill no. One row per process with pcs > 0
// in lg_daily_operation, linked to the S4 planning line (planning no + mark + section + length; one fit only) and its
// legacy order. Rows with #REF / no date are reported, never guessed. History only. Undo = rows of the run.
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { sizeNums } from '@/lib/accounts/contractorBillMap';
import { gateDate } from '@/lib/accounts/gateInward';

export const LEGACY_DAILY_OPS_FILES = { ops: 'Daily operation entry.csv' } as const;
const sql = Prisma.sql;
const PROCESSES = ['CUTTING', 'PUNCHING', 'BENDING', 'WELDING', 'GRINDING', 'MARKING', 'THEAREDING', 'PACKING', 'GAL_OUT', 'GAL_IN', 'SEGREGATION', 'SALE'];
const PROC_NAME: Record<string, string> = { THEAREDING: 'THREADING' };
const num = (v: string) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
const mk = (s: string) => s.toUpperCase().replace(/\s+/g, '').replace(/\.+$/, '');

export async function runLegacyDailyOps(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const file = ctx.files[LEGACY_DAILY_OPS_FILES.ops];
  if (!file) throw new Error(`Upload ${LEGACY_DAILY_OPS_FILES.ops} first.`);
  const { prisma } = await import('@/lib/prisma');
  const wb = XLSX.read(file, { type: 'buffer', raw: true });
  const grid = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: false }) as string[][];
  const hi = grid.findIndex((r) => String(r[0] ?? '').trim().toUpperCase().startsWith('PLANING NO@'));
  if (hi < 0) throw new Error('Header row with "PLANING NO@" not found.');
  const head = grid[hi].map((h) => String(h).trim().toUpperCase());
  const col = (name: string) => head.indexOf(name);
  const dateCol = col('OPERATION DATE');
  const wtCol = col('ACTUAL_WEIGHT_PER PCS (IN KG)');
  const procCol = Object.fromEntries(PROCESSES.map((p) => [p, head.indexOf(p)]));
  const galOutParty = col('GAL OUT PARTY NAME'), galOutCh = col('GAL_OUT_CHALLAN_NO'), galInParty = col('GAL IN PARTY NAME'), galInCh = col('GAL IN CHALAN NO'), saleBill = col('SALE BILL NO');

  // S4 planning lines by planning no + mark
  const lines = await prisma.$queryRaw<{ id: bigint; pno: string; mark: string | null; sec: string | null; len: number | null; ord: number | null }[]>(sql`
    SELECT pl.lg_row_id AS id, p.planning_no AS pno, pl.mark_no AS mark, pl.section_key AS sec, pl.length_mm::float AS len, pl.lg_order_id AS ord
      FROM lg_planning_line pl JOIN lg_planning p ON p.id = pl.planning_id`).catch(() => []);
  const byPm = new Map<string, typeof lines>();
  const byP = new Map<string, typeof lines>();
  for (const l of lines) {
    const k = `${l.pno.trim().toUpperCase()}|${mk(l.mark ?? '')}`;
    byPm.set(k, [...(byPm.get(k) ?? []), l]);
    byP.set(l.pno.trim().toUpperCase(), [...(byP.get(l.pno.trim().toUpperCase()) ?? []), l]);
  }
  const why: Record<string, number> = {};
  const have = new Set((await prisma.$queryRaw<{ k: string }[]>(sql`SELECT row_key || '|' || process AS k FROM lg_daily_operation`).catch(() => [])).map((r) => r.k));

  const report: Record<string, unknown>[] = [];
  const skipped: Record<string, unknown>[] = [];
  const perProc: Record<string, number> = {};
  let linked = 0, unlinked = 0, added = 0, rowsRead = 0;
  for (const [i, r] of grid.slice(hi + 1).entries()) {
    const key = String(r[0] ?? '').trim();
    if (!key) continue;
    rowsRead += 1;
    const parts = key.split('@');
    const date = gateDate(String(r[dateCol] ?? '').trim());
    if (!date || parts.length < 7) {
      skipped.push({ row: hi + i + 2, key, why: !date ? 'no operation date' : 'key not planning@item@member@mark@type@section@length' });
      continue;
    }
    const [pno, , , mark, , section, lenRaw] = parts;
    const len = num(lenRaw);
    const secNums = sizeNums(section).join('x');
    const fits = (l: (typeof lines)[number]) => (len === null || l.len === null || Math.abs(l.len - len) < 1) && (!l.sec || !secNums || sizeNums(l.sec).join('x') === secNums);
    const inPlan = byP.get(pno.trim().toUpperCase()) ?? [];
    const byMark = (byPm.get(`${pno.trim().toUpperCase()}|${mk(mark)}`) ?? []).filter(fits);
    // mark spelled differently in S4 ("1" vs "C7X-1"): the S4 mark is the tail of the sheet mark + same section / length
    const byTail = byMark.length ? [] : inPlan.filter((l) => l.mark && mk(mark).endsWith(mk(l.mark)) && fits(l));
    const cands = byMark.length ? byMark : byTail;
    const line = cands.length === 1 ? cands[0] : null;
    const state = line ? (byMark.length ? 'linked' : 'linked – mark tail + section + length') : !inPlan.length ? 'planning no. not in the S4 register' : cands.length > 1 ? `${cands.length} lines fit` : `mark not in S4 planning (S4 marks e.g. ${[...new Set(inPlan.map((l) => l.mark))].slice(0, 4).join(', ')})`;
    why[state.replace(/ \(S4 marks.*$/, '')] = (why[state.replace(/ \(S4 marks.*$/, '')] ?? 0) + 1;
    if (line) linked += 1; else unlinked += 1;
    for (const p of PROCESSES) {
      const c = procCol[p];
      const pcs = c >= 0 ? num(String(r[c] ?? '')) : null;
      if (!pcs || pcs <= 0) continue;
      const process = PROC_NAME[p] ?? p;
      const rowKey = `${hi + i + 2}|${key}|${date}`.slice(0, 480);
      const party = p === 'GAL_OUT' ? String(r[galOutParty] ?? '') : p === 'GAL_IN' ? String(r[galInParty] ?? '') : '';
      const challan = p === 'GAL_OUT' ? String(r[galOutCh] ?? '') : p === 'GAL_IN' ? String(r[galInCh] ?? '') : p === 'SALE' ? String(r[saleBill] ?? '') : '';
      const clean = (s: string) => (s && s !== '#REF!' && s !== '#N/A' ? s.trim() : null);
      perProc[process] = (perProc[process] ?? 0) + pcs;
      const fresh = !have.has(`${rowKey}|${process}`);
      if (fresh && ctx.apply) {
        await prisma.$executeRaw(sql`
          INSERT INTO lg_daily_operation (row_key, process, op_date, planning_no, mark_no, section_key, length_mm, pcs, kg_per_pc, party_raw, challan_no, planning_lg_row_id, lg_order_id, created_by_name)
          VALUES (${rowKey}, ${process}, ${date}::date, ${pno}, ${mark}, ${section}, ${len}, ${pcs}, ${num(String(r[wtCol] ?? ''))}, ${clean(party)}, ${clean(challan)}, ${line?.id ?? null}, ${line?.ord ?? null}, ${user!.name})
          ON CONFLICT (row_key, process) DO NOTHING`);
        have.add(`${rowKey}|${process}`);
      }
      if (fresh) added += 1;
      if (report.length < 12000) report.push({ date, planning: pno, mark, section, length: len ?? '', process, pcs, party: clean(party) ?? '', challan: clean(challan) ?? '', 'planning line': line ? String(line.id) : '', link: state, new: fresh ? 'yes' : 'already loaded' });
    }
  }
  return {
    Summary: [
      { item: 'Sheet rows read', value: rowsRead },
      { item: 'Linked to a planning line / not linked', value: `${linked} / ${unlinked}` },
      { item: 'Link result (sheet rows)', value: Object.entries(why).map(([k, v]) => `${k}: ${v}`).join(' · ') },
      { item: 'Process rows new', value: added },
      { item: 'Pcs by process', value: Object.entries(perProc).map(([k, v]) => `${k} ${v}`).join(' · ') || '–' },
      { item: 'Skipped (no date / bad key)', value: skipped.length },
    ],
    Rows: report,
    Skipped: skipped,
  };
}
