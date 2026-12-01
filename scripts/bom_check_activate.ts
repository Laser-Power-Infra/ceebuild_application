// Activate the BOM auto-check for EXISTING dockets (Puja 01-12-2026). New BOMs are checked by
// themselves; dockets made before have no check run, so their offers follow the earlier rules until
// this script runs a real check on them (status saved, BOMs that pass are confirmed "Approved – auto",
// failed ones go to Puja by mail – unless BOM_CHECK_MAIL=off).
//
//   node --env-file=.env --conditions=react-server --import tsx scripts/bom_check_activate.ts --dockets 531,533,540 [--apply] [--no-mail]
//   node --env-file=.env --conditions=react-server --import tsx scripts/bom_check_activate.ts --open [--apply]
//
// Without --apply it only lists the dockets it would check (use scripts/bom_check_dryrun.ts for results).

export {};
const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const flag = (k: string) => process.argv.includes(k);

async function main() {
  if (flag('--no-mail')) process.env.BOM_CHECK_MAIL = 'off';
  const { prisma } = await import('../src/lib/prisma');
  const { runBomCheck } = await import('../src/modules/bomCheck/server/run');
  const list = arg('--dockets');
  const since = new Date(Date.now() - 45 * 86400_000);
  if (!list && !flag('--open')) throw new Error('Give --dockets 531,533 or --open');
  const ds = await prisma.dockerPartyName.findMany({
    where: list ? { docketNoQtnNo: { in: list.split(',').map((x) => `CEE-${x.trim().padStart(6, '0')}`) } } : { createdAt: { gte: since }, orders: { none: {} } },
    orderBy: { docketNoQtnNo: 'asc' },
    select: { id: true, docketNoQtnNo: true },
  });
  for (const d of ds) {
    const has = await prisma.bomCheckRun.count({ where: { docketId: d.id } });
    if (!flag('--apply')) {
      console.log(`${d.docketNoQtnNo}: would check${has ? ` (already ${has} run(s))` : ''}`);
      continue;
    }
    const s = await runBomCheck(d.id, { trigger: 'ACTIVATION', triggerDetail: 'scripts/bom_check_activate.ts', byName: 'activation script', skipOffer: true });
    console.log(`${d.docketNoQtnNo}: ${s.skipped ? 'unchanged, ' : ''}${s.status}${s.hardFail ? ' (hard fail)' : ''} run #${s.runId} mail ${s.mail ?? '–'}`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
