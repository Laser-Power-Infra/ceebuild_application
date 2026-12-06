// Command-line runner shared by the maintenance job scripts (the same jobs run from /admin/maintenance).
import fs from 'node:fs';
import path from 'node:path';
import { reportBuffer, type JobCtx, type JobReport } from '../src/modules/maintenance/server/jobTypes';

export async function runCli(o: { tag: string; reportName: string; files?: string[]; job: (ctx: JobCtx) => Promise<JobReport> }) {
  const argv = process.argv.slice(2);
  const arg = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const apply = argv.includes('--apply');
  const dir = argv.find((a, i) => !a.startsWith('--') && !['--by', '--out', '--from'].includes(argv[i - 1] ?? '')) ?? 'legacy_import';
  const { prisma } = await import('../src/lib/prisma');
  try {
    let user: JobCtx['user'] = null;
    if (apply) {
      const by = arg('--by');
      const u = by ? await prisma.user.findUnique({ where: { username: by } }) : null;
      if (!u || u.role !== 'Admin' || !u.isActive) throw new Error('--apply needs --by <active Admin username>.');
      user = { id: u.id, name: `system:${o.tag} (${u.name})` };
    }
    const files: Record<string, Buffer> = {};
    for (const f of o.files ?? []) {
      const p = path.join(dir, f);
      if (!fs.existsSync(p)) throw new Error(`File not found: ${p}`);
      files[f] = fs.readFileSync(p);
    }
    const report = await o.job({ apply, user, files, from: arg('--from') });
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const out = arg('--out') ?? path.join('reports', `${o.reportName}-${today}${apply ? '-applied' : ''}.xlsx`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, reportBuffer(report));
    for (const s of report.Summary ?? []) console.log(Object.values(s).join('  |  '));
    console.log(`\n${apply ? 'APPLIED' : 'DRY RUN – nothing written'}. Report: ${out}`);
  } finally {
    await prisma.$disconnect();
  }
}
