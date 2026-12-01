// Legacy difference reports (Puja 30-11, step 16 base): run every ACTIVE rule (D1–D29 / X1–X3) on the
// as-is legacy rows against the new masters and save the differences (status / remarks of reviewed rows are
// kept; nothing is deleted). Rules that need S5–S10 / Tally stay PENDING_SOURCE (shown as not yet run).
// The same run is on the "Legacy data" screen (Admin: Re-run differences).
//
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/legacy_diffs.ts

import { runDifferences } from '../src/modules/legacy/server/differences';
import { prisma } from '../src/lib/prisma';

(async () => {
  const r = await runDifferences('legacy_diffs script');
  console.log(`Differences: ${r.total} (S1 as of ${r.s1AsOf}, S4 snapshot ${r.s4AsOf}, zinc ${r.zincPct}%)`);
  for (const [k, v] of Object.entries(r.byRule)) console.log(`  ${k}: ${v}`);
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
