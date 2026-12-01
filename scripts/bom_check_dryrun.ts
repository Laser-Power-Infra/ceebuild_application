// BOM auto-check DRY RUN on live dockets (Puja 01-12-2026): computes C1-C12, writes NOTHING to the DB
// (no run row, no status change), sends NO mail and makes no new AI call (drawings already read are
// used from the cache / capture; others show "Pending – AI unavailable").
//
//   node --env-file=.env --conditions=react-server --import tsx scripts/bom_check_dryrun.ts [--dockets 531,533] [--out scratch/bomcheck_dryrun.md]
//
// Default dockets: open dockets (no order linked, created in the last 45 days) + CEE-000531 / 533 / 538 / 540.
import fs from 'fs';
import path from 'path';

process.env.BOM_CHECK_MAIL = 'off';

const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const { prisma } = await import('../src/lib/prisma');
  const { runBomCheck } = await import('../src/modules/bomCheck/server/run');
  const named = (arg('--dockets') ?? '531,533,538,540').split(',').map((x) => `CEE-${x.trim().padStart(6, '0')}`);
  const since = new Date(Date.now() - 45 * 86400_000);
  const ds = await prisma.dockerPartyName.findMany({ where: { OR: [{ docketNoQtnNo: { in: named } }, ...(arg('--dockets') ? [] : [{ createdAt: { gte: since }, orders: { none: {} } }])] }, orderBy: { docketNoQtnNo: 'asc' }, select: { id: true, docketNoQtnNo: true, partyName: true } });
  const out: string[] = [
    '# BOM auto-check – dry run on live dockets',
    '',
    `Run ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. DRY RUN: no status change, no run saved, no mail, no new AI call (drawings not yet read → C4 "Pending – AI unavailable").`,
    'Rules: src/lib/bomCheck/rules.ts. Tolerances from the Costing Master (BOM_CHECK, MIN_VA_PCT, ZINC_PCT) and plan settings (7 m supply length).',
    '',
    '| Docket | Party | Would be | Pass | Fail | N/A | Pending | Failing checks |',
    '|---|---|---|---|---|---|---|---|',
  ];
  const body: string[] = [];
  for (const d of ds) {
    try {
      const s = await runBomCheck(d.id, { trigger: 'DRY_RUN', dryRun: true, byName: 'dry run' });
      const n = (st: string) => s.results.filter((r) => r.status === st).length;
      const fails = s.results.filter((r) => r.status === 'FAIL').map((r) => `${r.code}${r.hardFail ? ' (hard)' : ''}`);
      const label = s.status === 'APPROVED_AUTO' ? 'Approved – auto' : s.hardFail ? 'Pending – Puja (HARD fail)' : 'Pending – Puja';
      out.push(`| ${d.docketNoQtnNo} | ${(d.partyName ?? '').slice(0, 30)} | ${label} | ${n('PASS')} | ${n('FAIL')} | ${n('NA')} | ${n('PENDING')} | ${fails.join(', ') || '–'} |`);
      body.push(`## ${d.docketNoQtnNo} – ${d.partyName ?? ''} (docket id ${d.id})`, '', `Would be: **${label}**. AI calls: ${s.aiCalls}.`, '', '| Check | Result | Reason |', '|---|---|---|');
      for (const r of s.results) body.push(`| ${r.code} ${r.title} | ${r.status}${r.hardFail ? ' (hard)' : ''} | ${r.reason.replace(/\|/g, '/').replace(/\n/g, ' ').slice(0, 900)} |`);
      body.push('');
    } catch (e) {
      out.push(`| ${d.docketNoQtnNo} | ${(d.partyName ?? '').slice(0, 30)} | ERROR | | | | | ${(e as Error).message.slice(0, 120)} |`);
    }
  }
  const file = arg('--out') ?? 'scratch/bomcheck_dryrun.md';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [...out, '', ...body].join('\n'));
  console.log(`dry run of ${ds.length} docket(s) → ${file}`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
