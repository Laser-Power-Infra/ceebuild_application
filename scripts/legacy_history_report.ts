// Count report for legacy steps 8–15 (Puja 30-11): per step rows in source vs loaded vs exceptions (with
// reason and examples) from the legacy_history.ts run, plus what is in the DB now (orders linked / created,
// dispatch matched / "PO to be updated", job-work opening balance, step 15 views) and differences per rule.
// Writes <out>.md and <out>.xlsx.
//
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/legacy_history_report.ts --run=<legacy_history --out json> --out=<path without extension>

import fs from 'node:fs';
import * as XLSX from 'xlsx';
import { PrismaClient } from './db';

const args = process.argv.slice(2);
const opt = (k: string) => args.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=');
const out = opt('out') ?? 'legacy_history_report';
const run = JSON.parse(fs.readFileSync(opt('run') ?? 'legacy_history.json', 'utf8')) as {
  apply: boolean;
  at: string;
  s4AsOf: string;
  reports: { step: string; target: string; source: string; rowsInSource: number; loaded: number; exceptions: { reason: string; count: number; examples: string[] }[]; notes?: string[] }[];
  pending: { step: string; what: string; table: string; state: string }[];
};
const prisma = new PrismaClient();
const q = <T>(s: string) => prisma.$queryRawUnsafe<T[]>(s);
const n = (v: unknown, d = 0) => (v === null || v === undefined || v === '' ? '' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: d }));
const md = (rows: (string | number)[][]) => rows.map((r, i) => `| ${r.join(' | ')} |${i === 0 ? `\n|${r.map(() => '---').join('|')}|` : ''}`).join('\n');

(async () => {
  const orders = await q<Record<string, unknown>>(`SELECT label, client, state, link_status, order_id, array_to_string(sources, ', ') sources, array_to_string(planning_nos, ', ') planning_nos, planning_lines, planned_mt_std, dispatch_lines, dispatch_mt, first_dispatch::text, last_dispatch::text, mc_count, array_to_string(flags, ', ') flags FROM lg_v_order_summary ORDER BY link_status, label`);
  const disp = await q<{ status: string; n: number; mt: number; with_sugg: number }>(`SELECT status, count(*)::int n, round(sum(kg_legacy) / 1000, 2)::float mt, count(suggested_po)::int with_sugg FROM lg_dispatch GROUP BY 1 ORDER BY 1`);
  const [dtot] = await q<{ n: number; mt: number; challans: number }>(`SELECT count(*)::int n, round(sum(kg_legacy) / 1000, 2)::float mt, count(DISTINCT challan_no)::int challans FROM lg_dispatch`);
  const jw = await q<Record<string, unknown>>(`SELECT process, party, balance_pcs, balance_kg, balance_kg_std, last_move::text, ob_pcs, ob_kg, ob_lines FROM lg_v_jw_balance ORDER BY process, party`);
  const ob = await q<{ status: string; n: number; kg: number }>(`SELECT status, count(*)::int n, round(sum(balance_kg), 1)::float kg FROM lg_jw_opening_balance GROUP BY 1`);
  const stage = await q<{ stage: string; n: number }>(`SELECT stage, count(*)::int n FROM lg_v_order_stage GROUP BY 1 ORDER BY 2 DESC`);
  const turn = await q<Record<string, unknown>>(`SELECT * FROM lg_v_job_turnaround ORDER BY cards DESC`);
  const rm = await q<Record<string, unknown>>(`SELECT stock_category, sum(lines)::int lines, round(sum(order_kg))::float order_kg, round(sum(received_kg))::float received_kg FROM lg_v_rm_vs_ordered GROUP BY 1 ORDER BY 1`);
  const rules = await q<{ code: string; title: string; status: string; needs: string | null; open: number; accepted: number; corrected: number; total: number }>(`
    SELECT r.code, r.title, r.status, r.needs, count(d.id) FILTER (WHERE d.active AND d.status = 'open')::int open,
      count(d.id) FILTER (WHERE d.active AND d.status = 'accepted')::int accepted, count(d.id) FILTER (WHERE d.active AND d.status = 'corrected')::int corrected,
      count(d.id) FILTER (WHERE d.active)::int total
    FROM legacy_diff_rules r LEFT JOIN legacy_differences d ON d.rule_code = r.code GROUP BY r.code, r.title, r.status, r.needs, r.sort_order ORDER BY r.sort_order`);
  const [lnk] = await q<{ linked: number; past: number }>(`SELECT count(*) FILTER (WHERE order_id IS NOT NULL)::int linked, count(*) FILTER (WHERE order_id IS NULL)::int past FROM lg_order`);
  const [app] = await q<{ n: number }>(`SELECT count(*)::int n FROM orders`);

  const lines: string[] = [];
  lines.push(`# Legacy load – count report (steps 8–13 and 15)`, '');
  lines.push(`Run ${run.at.slice(0, 16).replace('T', ' ')} UTC on the live DB (${run.apply ? 'applied after a dry-run with the same counts' : 'DRY RUN'}). S4 snapshot ${run.s4AsOf}. Legacy rows (lg_row / lg_* views) are not changed: the new tables below hold the new logic and point to the legacy row id. Re-running scripts/legacy_history.ts changes nothing (keyed on legacy row / PO / planning / indent no); app orders are linked by PO no, never duplicated (orders table: ${app.n} rows before and after).`, '');
  lines.push('## 1. Rows in source vs loaded vs exceptions', '');
  lines.push(md([['Step', 'Target table', 'Source', 'Rows in source', 'Loaded', 'Exceptions (reason: rows)'], ...run.reports.map((r) => [r.step, `\`${r.target}\``, r.source, n(r.rowsInSource), n(r.loaded), r.exceptions.length ? r.exceptions.map((e) => `${e.reason}: ${n(e.count)}`).join('<br>') : 'none'])]));
  lines.push('', '### Notes per step', '');
  for (const r of run.reports) for (const x of r.notes ?? []) lines.push(`- [${r.step}] ${r.target}: ${x}`);
  lines.push('', '### Exception examples', '');
  for (const r of run.reports) for (const e of r.exceptions) lines.push(`- [${r.step}] ${e.reason} (${n(e.count)}): ${e.examples.slice(0, 5).join('; ')}`);

  lines.push('', '## 2. Orders (step 8)', '', `${n(lnk.linked)} POs already in the app are LINKED (lg_order.order_id); ${n(lnk.past)} legacy-only past orders created in lg_order (not in the app orders table, so open orders / pipeline are unchanged).`, '');
  lines.push(md([['Order (PO)', 'Client', 'State', 'Link', 'Sources', 'Plan lines', 'Planned MT (std)', 'Dispatch lines', 'Dispatched MT', 'Last dispatch', 'Flags'], ...orders.map((o) => [String(o.label), String(o.client ?? ''), String(o.state ?? ''), String(o.link_status) + (o.order_id ? ` #${o.order_id}` : ''), String(o.sources), n(o.planning_lines), n(o.planned_mt_std, 3), n(o.dispatch_lines), n(o.dispatch_mt, 3), String(o.last_dispatch ?? ''), String(o.flags ?? '')])]));

  lines.push('', '## 3. Dispatch (step 13)', '', `${n(dtot.n)} lines, ${n(dtot.mt, 2)} MT, ${n(dtot.challans)} challans (S1 SALE = derived tab 6).`, '');
  lines.push(md([['Status', 'Lines', 'MT', 'With planning-PO suggestion'], ...disp.map((d) => [d.status, n(d.n), n(d.mt, 2), n(d.with_sugg)])]));

  lines.push('', '## 4. Job-work opening balance (derived tab 17, 20-11-2026)', '');
  lines.push(md([['Status', 'Lines', 'Kg'], ...ob.map((o) => [o.status, n(o.n), n(o.kg, 1)])]));
  lines.push('', 'Negative balances are not loaded: they are listed under difference rule D6 (entity jw_balance_mark) for physical check.', '');
  lines.push('### Job worker balances (step 15 view lg_v_jw_balance)', '');
  lines.push(md([['Process', 'Party', 'Balance pcs', 'Balance kg (legacy)', 'Balance kg (std)', 'Last movement', 'Opening pcs (prov.)', 'Opening kg (prov.)'], ...jw.map((j) => [String(j.process), String(j.party), n(j.balance_pcs, 2), n(j.balance_kg, 1), n(j.balance_kg_std, 1), String(j.last_move ?? '').slice(0, 10), n(j.ob_pcs, 2), n(j.ob_kg, 1)])]));

  lines.push('', '## 5. Step 15 views', '', '- `lg_v_std_weights` – std unit wt vs legacy per item', '- `lg_v_order_stage` – order status by stage per planning line', '- `lg_v_jw_balance` – job worker balances', '- `lg_v_rm_vs_ordered` – RM received vs ordered per CIND / stock category', '- `lg_v_job_turnaround` – job turnaround per job worker', '- `lg_v_order_summary` – PO planned vs dispatched with the app order link', '');
  lines.push('Shown on Administration → Legacy data (tabs) and, for linked POs, on the order page (Legacy history button → /orders/<id>/legacy).', '');
  lines.push(md([['Stage', 'Planning lines'], ...stage.map((x) => [x.stage, n(x.n)])]));
  lines.push('');
  lines.push(md([['Job worker', 'Cards', 'Returned', 'Late', 'Open past target', 'Avg turnaround days'], ...turn.map((x) => [String(x.party), n(x.cards), n(x.returned), n(x.returned_late), n(x.open_past_target), n(x.avg_turnaround_days, 1)])]));
  lines.push('');
  lines.push(md([['Stock category', 'Lines', 'Ordered kg', 'Received kg'], ...rm.map((x) => [String(x.stock_category), n(x.lines), n(x.order_kg), n(x.received_kg)])]));

  lines.push('', '## 6. Differences after the re-run (idempotent: one row per rule + entity + key + field)', '');
  lines.push(md([['Rule', 'What', 'State', 'Open', 'Accepted', 'Corrected', 'Needs'], ...rules.map((r) => [r.code, r.title, r.status === 'ACTIVE' ? 'run' : r.status === 'MERGED' ? 'merged' : 'pending source', r.status === 'ACTIVE' ? n(r.open) : '–', r.status === 'ACTIVE' ? n(r.accepted) : '–', r.status === 'ACTIVE' ? n(r.corrected) : '–', r.needs ?? ''])]));

  lines.push('', '## 7. Pending source', '');
  for (const p of run.pending) lines.push(`- [step ${p.step}] ${p.state}: ${p.what} (legacy table \`${p.table}\`, load with scripts/legacy_load.ts, dry-run first, then re-run scripts/legacy_history.ts)`);
  lines.push('- Tally (purchases, sales, job work bills, ledgers): access pending – D15, D16, D25, D26');
  fs.writeFileSync(`${out}.md`, lines.join('\n') + '\n');

  const wb = XLSX.utils.book_new();
  const add = (name: string, rows: Record<string, unknown>[]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ note: 'none' }]), name.slice(0, 31));
  add('Counts', run.reports.map((r) => ({ step: r.step, target: r.target, source: r.source, rows_in_source: r.rowsInSource, loaded: r.loaded, exceptions: r.exceptions.reduce((a, e) => a + e.count, 0), notes: (r.notes ?? []).join(' | ') })));
  add('Exceptions', run.reports.flatMap((r) => r.exceptions.map((e) => ({ step: r.step, target: r.target, reason: e.reason, rows: e.count, examples: e.examples.join('; ') }))));
  add('Orders', orders);
  add('Dispatch status', disp);
  add('JW balances', jw);
  add('JW opening', ob);
  add('Order stage', stage);
  add('Job turnaround', turn);
  add('RM vs ordered', rm);
  add('Differences', rules);
  add('Pending', run.pending);
  XLSX.writeFile(wb, `${out}.xlsx`);
  console.log(`written ${out}.md / .xlsx`);
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
