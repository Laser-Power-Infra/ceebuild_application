// Galvanising masters (Puja item 26, 30-11-2026; Satya 01-12-2026): zinc rate, coating mass, galvaniser efficiency,
// galvaniser labour by class, contractual zinc %, GI transporter routes into the Costing Master.
// Logic: src/modules/maintenance/server/jobGalvMasters.ts (also run from /admin/maintenance).
//
// DRY RUN (default, writes nothing, report in reports/):
//   node --env-file=.env --conditions=react-server --import tsx scripts/item26_galv_masters.ts <dir with the 2 files>
// APPLY (back up cost_rates first): ... --apply --by <admin username>
// Files in <dir>: "GI master.xlsx", "TRANSPORTER RATE CHART EFFCT FROM 01-04-26.xlsx". Idempotent.
import { runCli } from './_jobcli';
import { GALV_FILES, runGalvMasters } from '../src/modules/maintenance/server/jobGalvMasters';

runCli({ tag: 'galv-masters', reportName: 'galv-masters', files: Object.values(GALV_FILES), job: runGalvMasters }).catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
