// S11 Power BI "CEEBUILD ORDER TO EXECUTION" (Puja 01-12-2026) – command line runs. docs/S11_POWERBI.md
//
//   node --env-file=.env --conditions=react-server --import tsx scripts/powerbi_s11.ts status
//   node --env-file=.env --conditions=react-server --import tsx scripts/powerbi_s11.ts discover [--out=scratch/powerbi]
//   node --env-file=.env --conditions=react-server --import tsx scripts/powerbi_s11.ts extract
//
// status   : which POWERBI_* variables are missing (names only), last runs. No call to Microsoft.
// discover : datasources + COLUMNSTATISTICS + row counts + key proposals (column combos checked by DAX).
//            Writes <out>/S11_discovery_<date>.md (for Puja) and <out>/powerbi_keys.proposed.json
//            (copy the confirmed keys into scripts/legacy/powerbi_keys.json). Nothing is loaded.
// extract  : the same run as the daily n8n call: every table appended by key into the legacy store,
//            snapshot replaced, failure mail to Puja.
export {};
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const cmd = args.find((a) => !a.startsWith('--')) ?? 'status';
const opt = (k: string) => args.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=');

async function main() {
  const { authStatus } = await import('../src/lib/powerbi/auth');
  const { prisma } = await import('../src/lib/prisma');
  const st = authStatus();
  if (cmd === 'status') {
    console.log(st.configured ? `Power BI access configured (${st.mode}).` : `Power BI access not configured – missing: ${st.missing.join(', ')}`);
    for (const r of await prisma.powerbiRun.findMany({ orderBy: { id: 'desc' }, take: 10 })) console.log(`#${r.id} ${r.kind} ${r.status} ${r.startedAt.toISOString()} ${JSON.stringify(r.errors).slice(0, 200)}`);
  } else if (cmd === 'discover' || cmd === 'extract') {
    const { runPowerBi } = await import('../src/modules/powerbi/server/run');
    const r = await runPowerBi(cmd === 'discover' ? 'DISCOVER' : 'EXTRACT', 'scripts/powerbi_s11.ts');
    console.log(`Run #${r.runId} ${r.kind}: ${r.status}`);
    for (const e of r.errors) console.log(`  error ${e.step}${e.table ? ` / ${e.table}` : ''}: ${e.message}`);
    for (const [t, v] of Object.entries(r.tables)) console.log(`  ${t}: PBI ${v.pbiRows} rows, extracted ${v.extracted}, added ${v.inserted} (new ${v.newRows}, versions ${v.newVersions}), unchanged ${v.unchanged}, key ${v.keyMode}${v.warnings.length ? ` – ${v.warnings.join('; ')}` : ''}`);
    if (r.datasources) for (const d of r.datasources) console.log(`  datasource ${d.datasourceType}: ${d.looksLike} ${JSON.stringify(d.connectionDetails)}`);
    if (r.alert) console.log(`  alert ${r.alert.sent ? 'mailed' : 'NOT mailed'} to ${r.alert.to.join(', ')}${r.alert.error ? ` (${r.alert.error})` : ''}`);
    if (r.report) {
      const { proposedKeysJson } = await import('../src/lib/powerbi/report');
      const { keyFor } = await import('../src/lib/powerbi/config');
      const out = opt('out') ?? path.join('scratch', 'powerbi');
      fs.mkdirSync(out, { recursive: true });
      const day = new Date().toISOString().slice(0, 10);
      fs.writeFileSync(path.join(out, `S11_discovery_${day}.md`), r.report);
      const tables = await prisma.powerbiTable.findMany({ orderBy: { tableName: 'asc' } });
      const keys = proposedKeysJson(
        tables.map((t) => ({ name: t.tableName, rowCount: t.rowCount ?? 0, columns: [], proposal: t.proposedKey as never, keyInUse: keyFor(t.tableName), page: t.reportPage })),
      );
      fs.writeFileSync(path.join(out, 'powerbi_keys.proposed.json'), JSON.stringify({ keys }, null, 2));
      console.log(`Report for Puja: ${path.join(out, `S11_discovery_${day}.md`)}; proposed keys: ${path.join(out, 'powerbi_keys.proposed.json')}`);
    }
  } else throw new Error(`Unknown command "${cmd}" (status | discover | extract)`);
  await prisma.$disconnect();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
