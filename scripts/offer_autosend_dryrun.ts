// Offer auto-send DRY RUN on live dockets (Puja 01-12-2026): which open dockets would get their offer
// sent automatically now. READ-ONLY: the BOM check is computed with dryRun (no run row, no status
// change, no mail, no new AI call); the offer decision is computed with previewOffer (no PDF, no S3,
// no offer_sends row, no mail).
//
//   node --env-file=.env --conditions=react-server --import tsx scripts/offer_autosend_dryrun.ts [--dockets 531,533] [--out scratch/offer_autosend_dryrun.md]
//
// Default dockets: open dockets (no order, created in the last 45 days) + CEE-000531 / 533 / 538 / 540.
import fs from 'fs';
import path from 'path';

process.env.BOM_CHECK_MAIL = 'off';
process.env.OFFER_MAIL = 'off';

const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const cell = (s: string) => s.replace(/\|/g, '/').replace(/\n/g, ' ');

async function main() {
  const { prisma } = await import('../src/lib/prisma');
  const { runBomCheck } = await import('../src/modules/bomCheck/server/run');
  const { previewOffer } = await import('../src/modules/offer/server/send');
  const named = (arg('--dockets') ?? '531,533,538,540').split(',').map((x) => `CEE-${x.trim().padStart(6, '0')}`);
  const since = new Date(Date.now() - 45 * 86400_000);
  const ds = await prisma.dockerPartyName.findMany({
    where: { OR: [{ docketNoQtnNo: { in: named } }, ...(arg('--dockets') ? [] : [{ createdAt: { gte: since }, orders: { none: {} } }])] },
    orderBy: { docketNoQtnNo: 'asc' },
    select: { id: true, docketNoQtnNo: true, partyName: true },
  });
  const rows: string[] = [];
  const would: string[] = [];
  for (const d of ds) {
    try {
      const s = await runBomCheck(d.id, { trigger: 'DRY_RUN', dryRun: true, byName: 'offer dry run' });
      const fails = s.results.filter((r) => r.status === 'FAIL' || r.status === 'PENDING').map((r) => `${r.code}${r.hardFail ? ' (hard)' : ''}`);
      const p = await previewOffer(d.id, s.status);
      const outcome = p.decision.action === 'SEND' ? 'Would SEND' : p.decision.action === 'WOULD_SEND' ? 'Would auto-send (logged "would send" – switch OFF)' : 'Held for Puja';
      if (p.decision.action !== 'HELD') would.push(`${d.docketNoQtnNo} (${d.partyName ?? ''}) → ${p.to.join(', ')}`);
      rows.push(`| ${d.docketNoQtnNo} | ${cell((d.partyName ?? '').slice(0, 32))} | ${s.status === 'APPROVED_AUTO' ? 'Approved – auto' : s.hardFail ? 'Pending – Puja (HARD)' : 'Pending – Puja'} | ${fails.join(', ') || '–'} | ${outcome} | ${cell(p.decision.reason)} | ${p.to.join(', ') || '–'} (${p.toSource}) | ${p.value ? `Rs ${p.value.toLocaleString('en-IN')}` : '–'} |`);
    } catch (e) {
      rows.push(`| ${d.docketNoQtnNo} | ${cell((d.partyName ?? '').slice(0, 32))} | ERROR | | | ${cell((e as Error).message.slice(0, 150))} | | |`);
    }
  }
  const on = await prisma.planSettings.findUnique({ where: { id: 1 }, select: { offerAutoSend: true } });
  const out = [
    '# Offer auto-send – dry run on live dockets',
    '',
    `Run ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. READ-ONLY: BOM check computed as a dry run (no run saved, no status change, no mail, no new AI call – drawings not yet read show C4 "Pending – AI unavailable"); offer decision computed without PDF, S3, log row or mail.`,
    `OFFER_AUTO_SEND is ${on?.offerAutoSend ? 'ON' : 'OFF'} → a passing docket is logged "would send" and NOT mailed until the switch is turned on.`,
    'Rules: src/lib/offer/autoSend.ts (decideOffer, offerBlockers). Party mail = docket offer mail, else the enquiry mail sender (our own domain excluded).',
    '',
    `**Would go out automatically now: ${would.length}**${would.length ? '' : ' (none)'}`,
    ...would.map((w) => `- ${w}`),
    '',
    '| Docket | Party | BOM check (dry run) | Failing checks | Offer | Why | Party mail | Offer value |',
    '|---|---|---|---|---|---|---|---|',
    ...rows,
    '',
  ].join('\n');
  const file = arg('--out') ?? 'scratch/offer_autosend_dryrun.md';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out);
  console.log(out);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
