// Old indents of closed contracts (Puja 06-12-2026: "old jitne closed contracts h unka bhi indent auto create krk uska
// bhi mapping k sath link krdo" – "only if sale affected against them"). Rules in src/lib/legacy/legacyIndent.ts.
//
// Scope: orders with a sale effected (Tally sale linked in tl_order_links, app invoice / dispatch, legacy dispatch)
// and register marks (repeated lines ignored) not yet linked to an indent line. Per order: one indent per old indent
// no. (LG-<order>-<CIND…>) and one "from old stock" indent (LG-<order>-STOCK), status LEGACY (record only – never
// pending, no receipt / stock created), one line per mark, register_lines.app_indent_line_id = the line. Purchase =
// Power BI PO lines of the indent (legacy reference); the PO no. on the line links the Tally purchase (T05 recon).
//
// DRY RUN (default) – writes NOTHING, makes reports/legacy-indents-<date>.xlsx:
//   node --env-file=.env --conditions=react-server --import tsx scripts/legacy_indents_closed.ts
// APPLY – after Puja approves the report, after the DB backup and migration 20261208190000_legacy_indent_link:
//   ... --apply --by <admin username>
// A re-run adds nothing (linked marks are skipped, an existing LG- indent is reused).
// Logic: src/modules/maintenance/server/jobLegacyIndents.ts (also run from /admin/maintenance).
import { runCli } from './_jobcli';
import { runLegacyIndents } from '../src/modules/maintenance/server/jobLegacyIndents';

runCli({ tag: 'legacy-indents', reportName: 'legacy-indents', job: runLegacyIndents }).catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
