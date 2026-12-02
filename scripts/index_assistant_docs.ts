/**
 * Ask Ceebuild document indexer (spec 7D): fills doc_chunks (Postgres full-text search) for AI-mode
 * document retrieval. NOT run automatically – dry-run by default; `--apply` writes.
 *
 *   node --env-file=.env --import tsx scripts/index_assistant_docs.ts                  # dry-run, counts only
 *   node --env-file=.env --import tsx scripts/index_assistant_docs.ts --dir docs/sop --type SOP --dept ALL --apply
 *
 * Sources: the how-to guides (assistant_guides) and every .txt / .md file under --dir (text already
 * extracted from QAPs, POs, manuals, licensed standards …). Chunks of ~1,500 characters on paragraph
 * boundaries; a re-run replaces the chunks of the same (source_type, source_ref).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { prisma } from '../src/lib/prisma';

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const APPLY = args.includes('--apply');
const DIR = arg('--dir');
const TYPE = (arg('--type') ?? 'OTHER').toUpperCase();
const DEPT = (arg('--dept') ?? 'ALL').toUpperCase();
const MONEY = args.includes('--money');

export function chunkText(text: string, size = 1500): string[] {
  const paras = text.replace(/\r/g, '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const p of paras) {
    if (cur && cur.length + p.length + 2 > size) {
      out.push(cur);
      cur = '';
    }
    cur = cur ? `${cur}\n\n${p}` : p;
    while (cur.length > size * 1.5) {
      out.push(cur.slice(0, size));
      cur = cur.slice(size);
    }
  }
  if (cur) out.push(cur);
  return out;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(txt|md)$/i.test(n) ? [p] : [];
  });
}

type Doc = { sourceType: string; sourceRef: string; title: string; link: string | null; body: string; dept: string[]; money: boolean };

async function main() {
  const docs: Doc[] = [];
  for (const g of await prisma.assistantGuide.findMany({ where: { active: true } })) {
    docs.push({ sourceType: 'GUIDE', sourceRef: g.slug, title: g.title, link: g.link, body: g.body, dept: [g.dept], money: false });
  }
  if (DIR) {
    for (const f of walk(DIR)) {
      const rel = relative(DIR, f).replace(/\\/g, '/');
      docs.push({ sourceType: TYPE, sourceRef: rel, title: rel.replace(/\.(txt|md)$/i, ''), link: null, body: readFileSync(f, 'utf8'), dept: [DEPT], money: MONEY });
    }
  }
  let chunks = 0;
  for (const d of docs) {
    const parts = chunkText(d.body);
    chunks += parts.length;
    if (!APPLY) continue;
    await prisma.$transaction([
      prisma.docChunk.deleteMany({ where: { sourceType: d.sourceType, sourceRef: d.sourceRef } }),
      prisma.docChunk.createMany({ data: parts.map((body, i) => ({ sourceType: d.sourceType, sourceRef: d.sourceRef, title: d.title, link: d.link, chunkNo: i, body, deptScope: d.dept, hasMoney: d.money })) }),
    ]);
  }
  console.log(`${APPLY ? 'Indexed' : 'Dry-run:'} ${docs.length} document(s), ${chunks} chunk(s).${APPLY ? '' : ' Add --apply to write.'}`);
}

if (process.argv[1]?.includes('index_assistant_docs')) {
  main()
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
