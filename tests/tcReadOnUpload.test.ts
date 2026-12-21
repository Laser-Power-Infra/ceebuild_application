import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { heatFlags } from '../src/lib/stores/tc';
import {
  heatRowsOf,
  isCurrentExtract,
  kgOf,
  mergeHeat,
  normalizeTcExtract,
  NOT_READABLE,
  TC_CHEM,
  TC_EXTRACT_VERSION,
  TC_HEADER_FIELDS,
  TC_READ_PROMPT,
  TC_READ_SCHEMA,
  TC_READING_NOTE,
  tcDateOf,
  tcExtractView,
} from '../src/lib/stores/tcExtract';

// Puja 11-12-2026: "The OCR run on TCs is missing" (the Stores switch was OFF) → "remove any switch and keep it auto on –
// as soon as a TC is uploaded, data is extracted from the TC"; "not just heat no – ALL data will be extracted from the TC".

const root = process.cwd();
const src = (p: string) => readFileSync(join(root, p), 'utf8');
const fnBody = (code: string, fn: string) => {
  const start = code.indexOf(`export async function ${fn}(`);
  assert.ok(start >= 0, `${fn} exists`);
  const end = code.indexOf('\nexport ', start + 10);
  return code.slice(start, end < 0 ? undefined : end);
};
const walk = (dir: string): string[] =>
  readdirSync(join(root, dir)).flatMap((n) => {
    const p = join(dir, n);
    return statSync(join(root, p)).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
const files = walk('src');
const rel = (p: string) => relative('.', p).split(sep).join('/');

test('no switch: no code path checks tcAiEnabled; Stores settings, Mill TCs and the job have no "TC AI off"', () => {
  assert.deepEqual(files.filter((f) => /\btcAiEnabled\b/.test(src(f))).map(rel), [], 'tcAiEnabled is not read or written anywhere in src');
  assert.doesNotMatch(src('src/app/(ops)/factory/stores/page.tsx'), /name="tcAiEnabled"/);
  const page = src('src/app/(ops)/quality/tc/page.tsx');
  assert.doesNotMatch(page, /AI reading of TCs: |Read heats \(AI\) is off|Stores settings"/);
  assert.match(page, /t\.active && edit && t\.fileKey && \(/, 'Read button shown for every TC file');
  assert.doesNotMatch(src('src/modules/qa/server/labLots.ts'), /AI reading of TCs is off/);
  assert.doesNotMatch(src('src/modules/stores/server/inward.ts'), /AI reading of TCs is off/);
  assert.doesNotMatch(src('src/modules/stores/ui/TcUploadBox.tsx'), /AI reading of TCs is off/);
});

test('every upload path that stores a mill TC starts the read right after the save (never awaited by the screen)', () => {
  const inward = src('src/modules/stores/server/inward.ts');
  // TC box on Mill TCs / RM inward "TC pending" (uploadTcAction, uploadTcForm) -> addTcToReceipt
  const add = fnBody(inward, 'addTcToReceipt');
  assert.match(add, /queueTcRead\(\[u\.docId\], user, f\)/);
  assert.doesNotMatch(add, /readTcCapped|readTcWithAi/);
  const actions = src('src/app/actions/stores.ts');
  for (const fn of ['uploadTcAction', 'uploadTcForm']) assert.match(fnBody(actions, fn), /addTcToReceipt\(/, fn);
  // factory purchase entry
  const pe = fnBody(inward, 'savePurchaseEntry');
  assert.match(pe, /queueTcRead\(tcDocs, user, tc\)/);
  assert.doesNotMatch(pe, /readTcCapped|withTimeLimit\(readTcWithAi/);
  assert.match(fnBody(actions, 'savePurchaseEntryForm'), /savePurchaseEntry\(/);
  // queueTcRead -> the hook (background)
  const q = fnBody(inward, 'queueTcRead');
  assert.match(q, /readTcOnUpload\(\{ tcIds, file:/);
  assert.match(q, /return TC_READING_NOTE/);
  // order RM Receipt tab (mill TC staged under rm-receipts/) -> addReceipt, after the transaction
  const rec = fnBody(src('src/modules/rm/server/receipts.ts'), 'addReceipt');
  assert.match(rec, /readTcOnUpload\(\{ receiptIds: \[saved\.id\] \}, user\)/);
  assert.ok(rec.indexOf('readTcOnUpload(') > rec.indexOf('const saved = await prisma.$transaction'), 'after the commit');
  assert.match(fnBody(src('src/app/actions/rm.ts'), 'addReceiptAction'), /addReceipt\(id, i, user\)/);
  // QA "Mill test certificate" record on an RM lot (file staged by /api/qa/upload) -> addQaRecord, after the transaction
  const qa = fnBody(src('src/modules/qa/server/service.ts'), 'addQaRecord');
  assert.match(qa, /if \(form\.key === 'MILL_TC' && lotType === 'RM_LOT' && key\) readTcOnUpload\(\{ qaRecordIds: \[saved\.id\] \}, user\)/);
  assert.ok(qa.indexOf('readTcOnUpload(') > qa.indexOf('const saved = await prisma.$transaction'), 'after the commit');
  // the hook: Next 16 after(), fallback outside a request, never throws
  const hook = src('src/modules/stores/server/tcReadHook.ts');
  assert.match(hook, /import \{ after \} from 'next\/server'/);
  assert.match(hook, /after\(run\)/);
  assert.match(hook, /void run\(\)/);
  assert.match(hook, /readTcsNow\(/);
  assert.match(hook, /\.catch\(/);
});

test('TC records / uploads are made only on paths wired to the read (a new path must be wired too)', () => {
  assert.deepEqual(files.filter((f) => /rmTcDoc\.create\(/.test(src(f))).map(rel).sort(), ['src/modules/qa/server/labLots.ts', 'src/modules/stores/server/inward.ts']);
  assert.deepEqual(files.filter((f) => /(^|[^\w.])uploadTc\(/m.test(src(f).replace(/export async function uploadTc\(/, ''))).map(rel), ['src/modules/stores/server/inward.ts']);
  const inward = src('src/modules/stores/server/inward.ts');
  const callers = ['addTcToReceipt', 'savePurchaseEntry'].filter((fn) => /\buploadTc\(/.test(fnBody(inward, fn)));
  assert.deepEqual(callers, ['addTcToReceipt', 'savePurchaseEntry']);
  // receipts with a mill TC key written by a user save: addReceipt only (maintenance copies keep an existing key)
  assert.deepEqual(files.filter((f) => /\n\s+millTcKey,\r?\n/.test(src(f))).map(rel), ['src/modules/rm/server/receipts.ts']);
  // the read itself: failures logged, AI not set up not counted against the file
  const logged = fnBody(inward, 'readTcLogged');
  assert.match(logged, /'ai_read_failed'/);
  assert.match(logged, /if \(!notSetUp\)/);
  const now = fnBody(inward, 'readTcsNow');
  assert.match(now, /receiptTcDoc/);
  assert.match(now, /qaRecordTcDoc/);
  assert.match(now, /readTcLogged\(id, user, file\)/);
});

test('hourly tc-read = catch-up: version-aware, leaves fresh uploads to the upload read, same failure log; job description', () => {
  const lab = fnBody(src('src/modules/qa/server/labLots.ts'), 'readPendingTcs');
  assert.match(lab, /coalesce\(ai_extract->>'v', ''\) <> \$\{String\(TC_EXTRACT_VERSION\)\}/);
  assert.match(lab, /TC_READ_UPLOAD_GRACE_MIN/);
  assert.match(lab, /readTcLogged\(d\.id, user\)/);
  assert.match(lab, /if \(r\.notSetUp\) break/);
  const jobs = src('src/modules/scheduler/server/jobs.ts');
  assert.match(jobs, /'tc-read':\s*'Catch-up – files are read on upload\./);
  assert.match(src('src/modules/scheduler/server/admin.ts'), /description: JOB_DESCRIPTIONS\[j\.jobKey\] \?\? j\.description/);
});

test('one AI call per file: cache by hash at the current extract version; the full prompt / schema; old reads keep heat values', () => {
  const inward = src('src/modules/stores/server/inward.ts');
  assert.match(inward, /aiExtract: \{ path: \['v'\], equals: TC_EXTRACT_VERSION \}/);
  const read = fnBody(inward, 'readTcWithAi');
  assert.match(read, /readSameFile\(d\.fileHash\)/);
  assert.match(read, /prompt: TC_READ_PROMPT/);
  assert.match(read, /schema: TC_READ_SCHEMA/);
  assert.match(read, /normalizeTcExtract\(r\.data, true\)/);
  assert.match(read, /mergeHeat\([^;]*readBefore \? 'prev' : 'read'\)/);
  assert.match(read, /aiReadPlan\(/, 'a file the AI cannot take is refused before any call');
  // a heat corrected on Mill TCs keeps the other elements read from the TC
  assert.match(fnBody(inward, 'saveHeat'), /\{ \.\.\.\(\(h\.chem \?\? \{\}\)/);
  assert.equal(TC_EXTRACT_VERSION, 2);
});

test('schema + prompt ask for everything printed; unreadable is listed, never guessed', () => {
  const s = TC_READ_SCHEMA as { properties: Record<string, { properties?: Record<string, unknown>; items?: { properties: Record<string, unknown>; required?: string[] } }>; required: string[] };
  for (const [k] of TC_HEADER_FIELDS) assert.ok(s.properties.header.properties![k], `header ${k}`);
  for (const k of ['tcNo', 'tcDate', 'mill', 'plant', 'supplier', 'consignee', 'poRef', 'invoiceNo', 'invoiceDate', 'vehicleNo', 'standard', 'grade', 'product', 'size', 'deliveryCondition', 'totalPcs', 'totalBundles', 'totalWeight']) assert.ok(s.properties.header.properties![k], k);
  const line = s.properties.lines.items!;
  for (const k of [...TC_CHEM, 'heatNo', 'section', 'size', 'length', 'pcs', 'bundles', 'weight', 'otherElements', 'YS', 'UTS', 'EL', 'YR', 'bend', 'bendMandrel', 'impact', 'hardness', 'hardnessScale', 'remarks', 'unreadable']) assert.ok(line.properties[k], `line ${k}`);
  assert.deepEqual(line.required, ['heatNo']);
  for (const k of ['signatory', 'inspectionAgency', 'statements']) assert.ok(s.properties.footer.properties![k], `footer ${k}`);
  assert.ok(s.properties.unreadable);
  assert.deepEqual([...TC_CHEM], ['C', 'Mn', 'S', 'P', 'Si', 'CE', 'Cr', 'Ni', 'Cu', 'Mo', 'V', 'Nb', 'Ti', 'Al', 'N', 'B']);
  assert.match(TC_READ_PROMPT, /Never guess/);
  assert.match(TC_READ_PROMPT, /unreadable/);
  assert.match(TC_READ_PROMPT, /per size line/);
  assert.match(TC_READING_NOTE, /being read now/);
});

const fresh = normalizeTcExtract(
  {
    header: { tcNo: ' TC/26/4521 ', tcDate: '05.12.2026', mill: 'Rashmi Metaliks', grade: 'E250 BR', standard: 'IS 2062:2011', totalWeight: '24.560 MT', plant: '' },
    lines: [
      { heatNo: 'h 2611 a', section: 'ISA', size: '75x75x6', length: '6.0 M', pcs: 120, bundles: 6, weight: '12.400 MT', grade: 'E250 BR', C: 0.18, Mn: 0.82, S: 0.021, P: 0.024, Si: 0.19, CE: 0.33, Cr: 0.03, otherElements: [{ element: 'N (ppm)', value: 62 }], YS: 312, UTS: 452, EL: 26, YR: 0.69, bend: 'OK', bendMandrel: '2t', impact: { values: [48, 51, 46], tempC: 0, specimen: '10x10' }, unreadable: ['Ni'] },
      { heatNo: 'H2611A', section: 'ISA', size: '65x65x6', weight: '12.160 MT', C: 0.2, YS: 300, unreadable: ['length'] },
      { heatNo: 'H2612', size: '50x50x5', weight: 'about 3', Mn: 0.9 },
      { heatNo: '  ', C: 0.1 },
    ],
    footer: { signatory: 'QA Manager', statements: ['Conforms to IS 2062:2011'] },
    unreadable: ['vehicleNo', 'mill seal'],
  },
  true,
);

test('normalize: version stamped, heat no. keyed, blanks dropped, a line without a heat no. dropped; version 1 still read', () => {
  assert.equal(fresh.v, TC_EXTRACT_VERSION);
  assert.ok(isCurrentExtract(fresh));
  assert.equal(fresh.header.tcNo, 'TC/26/4521');
  assert.equal(fresh.header.plant, undefined);
  assert.deepEqual(fresh.lines.map((l) => l.heatNo), ['H2611A', 'H2611A', 'H2612']);
  assert.equal(fresh.lines[0].chem['N (ppm)'], 62);
  assert.equal(fresh.lines[0].chem.Cr, 0.03);
  assert.deepEqual(fresh.lines[0].mech, { YS: 312, UTS: 452, EL: 26, YR: 0.69 });
  assert.deepEqual(fresh.lines[0].impact, { values: [48, 51, 46], tempC: 0, specimen: '10x10' });
  // the stored answer (cache for the same file, Mill TCs view) reads back unchanged
  assert.deepEqual(normalizeTcExtract(JSON.parse(JSON.stringify(fresh))), fresh);
  const v1 = normalizeTcExtract({ tcNo: 'T-1', mill: 'SAIL', heats: [{ heatNo: 'A1', grade: 'E250', section: 'ISMC 100', C: 0.2, Mn: 1, YS: 260, UTS: 420, EL: 23 }] });
  assert.equal(v1.v, 1);
  assert.ok(!isCurrentExtract(v1), 'read before 11-12-2026 = read again once');
  assert.equal(v1.header.tcNo, 'T-1');
  assert.equal(v1.header.mill, 'SAIL');
  assert.deepEqual(v1.lines[0].chem, { C: 0.2, Mn: 1 });
  assert.deepEqual(v1.lines[0].mech, { YS: 260, UTS: 420, EL: 23 });
  assert.ok(!isCurrentExtract(null));
});

test('one heat row per heat: size lines combined, kg from the printed weight (MT = x1000, no unit = not assumed), grade on the line only', () => {
  const rows = heatRowsOf(fresh);
  assert.equal(rows.length, 2);
  const a = rows[0];
  assert.equal(a.heatNo, 'H2611A');
  assert.equal(a.sectionLabel, 'ISA 75x75x6 / ISA 65x65x6');
  assert.equal(a.qtyKg, 24560);
  assert.equal(a.grade, 'E250 BR');
  assert.equal(a.chem.C, 0.18, 'first printed value');
  assert.equal(a.chem.Cr, 0.03);
  assert.equal(a.mech.YS, 312);
  const b = rows[1];
  assert.equal(b.qtyKg, null);
  assert.equal(b.grade, null, 'no grade on the line = default grade of the limit check');
  assert.equal(kgOf('24.560 MT'), 24560);
  assert.equal(kgOf('1,250 kg'), 1250);
  assert.equal(kgOf('2.5 M.T.'), 2500);
  assert.equal(kgOf('3 Tonnes'), 3000);
  assert.equal(kgOf('6 MTR'), null);
  assert.equal(kgOf('1250'), null);
  assert.equal(kgOf(null), null);
});

test('merge: first read wins over typed values but never erases them; a TC read before keeps its heat values', () => {
  const read = heatRowsOf(fresh)[0];
  const typed = { grade: 'E250', sectionLabel: null, qtyKg: null, chem: { C: 0.21, Mn: null }, mech: {} };
  const first = mergeHeat(typed, { ...read, grade: null }, 'read');
  assert.equal(first.chem.C, 0.18);
  assert.equal(first.grade, 'E250', 'a value the read left out keeps what was typed');
  const corrected = { grade: 'E250A', sectionLabel: 'ISA 75', qtyKg: 12000, chem: { C: 0.17, Mn: null }, mech: { YS: 300 } };
  const again = mergeHeat(corrected, read, 'prev');
  assert.equal(again.chem.C, 0.17, 'hand correction kept');
  assert.equal(again.chem.Mn, 0.82, 'blank filled by the read');
  assert.equal(again.chem.Cr, 0.03, 'new element added');
  assert.equal(again.mech.YS, 300);
  assert.equal(again.mech.UTS, 452);
  assert.equal(again.grade, 'E250A');
  assert.equal(again.qtyKg, 12000);
  assert.deepEqual(mergeHeat(null, read, 'prev').chem, read.chem);
});

test('grade check only where the limits master has a limit (no new limits for Cr, Ni …)', () => {
  const row = heatRowsOf(fresh)[0];
  const lim = [{ grade: 'E250', param: 'C', min: null, max: 0.23 }, { grade: 'E250', param: 'CE', min: null, max: 0.42 }];
  const flags = heatFlags({ heatNo: row.heatNo, grade: row.grade, chem: row.chem, mech: row.mech }, lim, 'E250');
  assert.deepEqual(flags.map((f) => f.param), []);
  const flags2 = heatFlags({ heatNo: 'X', grade: null, chem: { C: 0.3, Cr: 9 }, mech: {} }, lim, 'E250');
  assert.deepEqual(flags2.map((f) => `${f.param} ${f.kind}`), ['C OUT_OF_LIMIT', 'CE MISSING']);
});

test('TC date as printed (Indian day-first) – unclear = left empty', () => {
  assert.equal(tcDateOf('05.12.2026'), '2026-12-05');
  assert.equal(tcDateOf('5/12/26'), '2026-12-05');
  assert.equal(tcDateOf('2026-12-05'), '2026-12-05');
  assert.equal(tcDateOf('05-Dec-2026'), '2026-12-05');
  assert.equal(tcDateOf('05 DEC 26'), '2026-12-05');
  assert.equal(tcDateOf('31.02.2026'), null);
  assert.equal(tcDateOf('13/13/2026'), null);
  assert.equal(tcDateOf('Dec 2026'), null);
  assert.equal(tcDateOf(undefined), null);
});

test('Mill TCs record view: everything read, "not readable" where printed but not legible', () => {
  const v = tcExtractView(fresh);
  assert.ok(v.read);
  const h = Object.fromEntries(v.header.map((x) => [x.label, x.value]));
  assert.equal(h['TC / certificate no.'], 'TC/26/4521');
  assert.equal(h['Standard'], 'IS 2062:2011');
  assert.equal(h['Total weight'], '24.560 MT');
  assert.equal(h['Vehicle / wagon no.'], NOT_READABLE);
  assert.equal(h['Plant'], undefined, 'not printed = not shown');
  assert.equal(h['Not readable'], 'mill seal', 'other not-readable names are shown, never dropped');
  assert.equal(v.lines.length, 3);
  const [l1, l2] = v.lines;
  assert.match(l1.chem, /C 0\.18 · Mn 0\.82 · S 0\.021 · P 0\.024 · Si 0\.19 · CE 0\.33 · Cr 0\.03 · Ni not readable · N \(ppm\) 62/);
  assert.match(l1.mech, /YS 312 · UTS 452 · EL % 26 · YS\/UTS 0\.69 · Bend OK \(mandrel 2t\) · Impact 48 \/ 51 \/ 46 J @ 0 °C \(10x10\)/);
  assert.equal(l1.size, 'ISA 75x75x6');
  assert.equal(l1.pcs, '120');
  assert.equal(l2.length, NOT_READABLE);
  assert.equal(l2.grade, 'E250 BR', 'header grade shown for a line without its own');
  assert.deepEqual(v.footer, ['Signatory: QA Manager', 'Conforms to IS 2062:2011']);
  assert.deepEqual(tcExtractView(null), { header: [], lines: [], footer: [], read: false });
  const page = src('src/app/(ops)/quality/tc/page.tsx');
  assert.match(page, /<TcReadView t=\{t\} \/>/);
  assert.match(page, /tcExtractView\(t\.aiExtract\)/);
  assert.match(page, /All data read from the TC/);
  assert.match(page, /\/api\/attachments\/\$\{encodeURIComponent\(t\.fileKey\)\}/);
});

test('rule book + change note', () => {
  const rules = src('src/lib/ui/rules.ts');
  // R246 is merged into R243 (same channel, 21-12-2026): its text is there, marked [R246].
  assert.match(rules, /\[(?:246, "|R246\] )Mill TC read on upload, all data \(Puja 11-12-2026[^\]]*always on, read on upload/);
  assert.match(src('CHANGELOG.md'), /### Mill TCs read on upload, always on, ALL data from the TC/);
});
