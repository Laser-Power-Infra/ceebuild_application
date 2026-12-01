// Item 26 (Puja Agarwal 30-11-2026) + Satya's galvaniser data (01-12-2026): galvanising cost in the
// Costing Master.
//  1. Zinc rate = actual UIC zinc purchase rate (UIC RM RATE sheet, owner Samrat): Rs 450 (13-10),
//     435 (22-10), 430 (03-11), 390 (26-11), rate type ACTUAL. The LME-based estimate (Rs 389, 28-11) is
//     withdrawn (kept for the costings that used it). Later rows come from n8n (/api/n8n/rm-rate).
//  2. Coating mass for the theoretical zinc pick-up: DEFAULT 610 g/m² (IS 2629 / IS 4759), ISO 1461
//     bands; galvaniser efficiency DEFAULT 1.0 (Sinha, default galvaniser), Unique from its challan.
//  3. Galvanisers Solitare / Unique / DC Power (+ Sinha classes for comparison): labour per kg by class
//     (bills and GI master.xlsx), their contractual zinc consumption % (GI master.xlsx), and the GI
//     transporter rate chart (01-04-2026) per route. The default galvaniser (GALV_RATE DEFAULT, Sinha
//     Rs 4.03) is not changed.
//
// Run (back up cost_rates first):
//   node --env-file=.env --conditions=react-server --import tsx scripts/item26_galv_masters.ts \
//     --gi="<path>/GI master.xlsx" --transport="<path>/TRANSPORTER RATE CHART EFFCT FROM 01-04-26.xlsx" [--dry] [--user=<id>]
// Idempotent: a row already present for kind + subject + effective date + value is skipped.

import * as XLSX from 'xlsx';
import { prisma } from '../src/lib/prisma';

const args = process.argv.slice(2);
const arg = (k: string) => args.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=') ?? null;
const dry = args.includes('--dry');

interface Seed {
  kind: string;
  subject: string;
  value: number;
  unit: string;
  effectiveFrom: string;
  source: string;
  rateType: string | null;
  supplier?: string | null;
  owner?: string | null;
  updateFreqDays?: number | null;
}

const UIC = (d: string) => `ACTUAL – UIC zinc purchase rate, UIC RM RATE sheet, ${d}`;
const seeds: Seed[] = [
  ...(
    [
      ['2026-10-13', 450, '13-10-2026'],
      ['2026-10-22', 435, '22-10-2026'],
      ['2026-11-03', 430, '03-11-2026'],
      ['2026-11-26', 390, '26-11-2026'],
    ] as const
  ).map(([eff, v, d]) => ({ kind: 'ZINC_RATE', subject: 'DEFAULT', value: v, unit: 'Rs/kg', effectiveFrom: eff, source: UIC(d), rateType: 'ACTUAL', owner: 'Samrat (UIC RM RATE sheet)', updateFreqDays: null })),
];

// Coating mass (g/m²). Effective from the start of the GI cost master (24-11) so a re-cost at a quoted
// date (27 / 28-11) uses the pick-up by section.
const COAT = '2026-11-24';
const ITEM26 = 'Puja item 26 (30-11-2026)';
seeds.push(
  { kind: 'COATING_GSM', subject: 'DEFAULT', value: 610, unit: 'g/m2', effectiveFrom: COAT, source: `${ITEM26}: coating mass required by spec, IS 2629 / IS 4759 610 g/m² (≈ 86 µm)`, rateType: 'ACTUAL', owner: 'Puja' },
  { kind: 'COATING_GSM', subject: 'ISO1461|THK<1.5', value: 325, unit: 'g/m2', effectiveFrom: COAT, source: 'ISO 1461 Table 3 mean coating mass, steel < 1.5 mm (45 µm) – used when the spec says ISO 1461', rateType: 'ACTUAL', owner: 'Puja' },
  { kind: 'COATING_GSM', subject: 'ISO1461|THK<=3', value: 395, unit: 'g/m2', effectiveFrom: COAT, source: 'ISO 1461 Table 3 mean coating mass, steel 1.5 to 3 mm (55 µm)', rateType: 'ACTUAL', owner: 'Puja' },
  { kind: 'COATING_GSM', subject: 'ISO1461|THK<=6', value: 505, unit: 'g/m2', effectiveFrom: COAT, source: 'ISO 1461 Table 3 mean coating mass, steel > 3 to 6 mm (70 µm)', rateType: 'ACTUAL', owner: 'Puja' },
  { kind: 'COATING_GSM', subject: 'ISO1461|THK>6', value: 610, unit: 'g/m2', effectiveFrom: COAT, source: 'ISO 1461 Table 3 mean coating mass, steel > 6 mm (85 µm)', rateType: 'ACTUAL', owner: 'Puja' },
  { kind: 'GALV_EFFICIENCY', subject: 'DEFAULT', value: 1, unit: 'x', effectiveFrom: COAT, source: `${ITEM26}: default galvaniser (Sinha) – actual zinc issued / theoretical, 1.0 until measured`, rateType: 'ESTIMATE', owner: 'Puja' },
  // Unique challan 408/1/26-27 dt 02-10-2026: 8,460 kg flat 50x8 + 360 kg flat 25x3 (weighbridge 8,820 kg GI),
  // zinc consumed 315.9 kg; theoretical at 610 g/m² = 8460 x 2.25%/1.0225 + 360 x 5.80%/1.058 = 205.9 kg.
  { kind: 'GALV_EFFICIENCY', subject: 'UNIQUE', value: 1.53, unit: 'x', effectiveFrom: '2026-10-02', source: 'Unique challan 408/1/26-27 dt 02-10-2026: zinc consumed 315.9 kg vs theoretical 205.9 kg at 610 g/m² (flat 50x8 8,460 kg + 25x3 360 kg) – one challan only', rateType: 'ACTUAL', supplier: 'Unique Galvanizing Works', owner: 'Satya' },
);

// Galvaniser labour by class (Rs/kg on the weighed material weight – the bills are on the weighbridge GI weight).
const L = (g: string, cls: string, v: number, eff: string, source: string, rateType: string, supplier: string) =>
  seeds.push({ kind: 'GALV_RATE', subject: `${g}|${cls}`, value: v, unit: 'Rs/kg galv', effectiveFrom: eff, source, rateType, supplier, owner: 'Satya' });
const GIM = 'GI master.xlsx (Satya 01-12-2026), IS 86 micron';
L('SOLITARE', 'STRUCTURAL', 3.8, '2026-11-21', 'Solitare bill 1313/26-27 dt 21-11-2026: GI flat / clamp commercial Rs 3,800/MT (561 kg)', 'ACTUAL', 'Solitare Metallic Company');
L('SOLITARE', 'PIPE', 6, '2026-11-21', 'Solitare bill 1313/26-27 dt 21-11-2026: GI pipe commercial Rs 6,000/MT (175 kg)', 'ACTUAL', 'Solitare Metallic Company');
L('SOLITARE', 'THIN', 6, '2026-12-01', `${GIM}: flat clamp 3 mm LC 6`, 'QUOTE', 'Solitare Metallic Company');
L('SOLITARE', 'STRUCTURAL', 3.8, '2026-12-01', `${GIM}: flat 5-10 mm, angle / channel 5-6 mm LC 3.8`, 'QUOTE', 'Solitare Metallic Company');
L('UNIQUE', 'STRUCTURAL', 3.5, '2026-10-02', 'Unique bill 261/1/2026-27 dt 02-10-2026: MS flat 50x8 galvanizing Rs 3.50/kg (8,460 kg)', 'ACTUAL', 'Unique Galvanizing Works');
L('UNIQUE', 'THIN', 4.5, '2026-10-02', 'Unique bill 261/1/2026-27 dt 02-10-2026: MS flat 25x3 galvanizing Rs 4.50/kg (360 kg)', 'ACTUAL', 'Unique Galvanizing Works');
L('UNIQUE', 'STRUCTURAL', 3.5, '2026-12-01', `${GIM}: flat 5-10 mm, angle / channel LC 3.5`, 'QUOTE', 'Unique Galvanizing Works');
L('UNIQUE', 'THIN', 4.5, '2026-12-01', `${GIM}: flat clamp 3 mm LC 4.5`, 'QUOTE', 'Unique Galvanizing Works');
L('DC POWER', 'STRUCTURAL', 6, '2026-12-01', `${GIM}: flat 5-10 mm, angle / channel 5-6 mm LC 6`, 'QUOTE', 'DC Power Products');
L('DC POWER', 'THIN', 6, '2026-12-01', `${GIM}: flat clamp 3 mm LC 6`, 'QUOTE', 'DC Power Products');
L('DC POWER', 'PIPE', 6, '2026-12-01', `${GIM}: tube 40 / 100 mm x 3.2, pipe 40 NB LC 6`, 'QUOTE', 'DC Power Products');
L('DC POWER', 'RE_GI', 10, '2026-11-25', 'DC Power bill DC/SW/179/26-27 dt 25-11-2026: re-GI angle 50x6 / channel 100x50, galvanizing without zinc Rs 10/kg (930 kg)', 'ACTUAL', 'DC Power Products');
L('SINHA', 'STRUCTURAL', 4, '2026-12-01', `${GIM}: flat 5-10 mm, angle / channel LC 4 (master default stays Rs 4.03, Puja 25-11)`, 'QUOTE', 'Sinha Enterprise');
L('SINHA', 'THIN', 5, '2026-12-01', `${GIM}: flat clamp 3 mm LC 5`, 'QUOTE', 'Sinha Enterprise');

// Contractual zinc consumption % per galvaniser (GI master.xlsx, "GI MASTER with Comparision").
const GALVS: Record<string, number> = { SINHA: 6, 'DC POWER': 12, SOLITARE: 21, UNIQUE: 27 };
const num = (v: unknown) => {
  const s = String(v ?? '').trim().replace(',', '.');
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};
function giMaster(path: string) {
  const wb = XLSX.readFile(path);
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null });
  let item = '';
  const out: { galv: string; item: string; spec: string; zn: number; lc: number | null; qa: string | null }[] = [];
  for (const r of rows.slice(3)) {
    if (r[1]) item = String(r[1]).replace(/\s+/g, ' ').trim().toUpperCase();
    const spec = /^IS/i.test(String(r[2] ?? '')) ? 'IS' : /^CS/i.test(String(r[2] ?? '')) ? 'CS' : null;
    if (!item || !spec) continue;
    for (const [g, c] of Object.entries(GALVS)) {
      const zn = num(r[c]);
      if (zn === null) continue;
      out.push({ galv: g, item, spec, zn, lc: num(r[c + 1]), qa: r[c + 2] ? String(r[c + 2]) : null });
    }
  }
  return out;
}

function transporter(path: string) {
  const wb = XLSX.readFile(path);
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null });
  const out: Seed[] = [];
  const src = 'TRANSPORTER RATE CHART EFFCT FROM 01-04-26.xlsx (Satya 01-12-2026)';
  for (const r of rows.slice(2)) {
    const [f, t, dist, rate] = [r[0], r[1], r[2], num(r[3])];
    if (f && t && rate !== null) out.push({ kind: 'GALV_TRANSPORT_ROUTE', subject: `SANJAY|${String(f).trim()}>${String(t).trim()}`.toUpperCase(), value: rate, unit: 'Rs/MT', effectiveFrom: '2026-04-01', source: `${src}: Sanjay Transport, ${dist ?? ''} one way`, rateType: 'QUOTE', supplier: 'Sanjay Transport', owner: 'Satya' });
    const [f2, t2, d2, big, small] = [r[5], r[6], r[7], num(r[8]), num(r[9])];
    if (f2 && t2 && big !== null)
      out.push({ kind: 'GALV_TRANSPORT_ROUTE', subject: `MANGAL|${String(f2).trim()}>${String(t2).trim()}|>10MT`.toUpperCase(), value: big, unit: 'Rs/MT', effectiveFrom: '2026-04-01', source: `${src}: Mangal Transport, more than 10 MT, ${d2 ?? ''} one way`, rateType: 'QUOTE', supplier: 'Mangal Transport', owner: 'Satya' });
    if (f2 && t2 && small !== null)
      out.push({ kind: 'GALV_TRANSPORT_ROUTE', subject: `MANGAL|${String(f2).trim()}>${String(t2).trim()}|<10MT`.toUpperCase(), value: small, unit: 'Rs/trip', effectiveFrom: '2026-04-01', source: `${src}: Mangal Transport, less than 10 MT (per trip), ${d2 ?? ''} one way`, rateType: 'QUOTE', supplier: 'Mangal Transport', owner: 'Satya' });
  }
  return out;
}

(async () => {
  const gi = arg('gi');
  const tr = arg('transport');
  if (!gi || !tr) throw new Error('Give --gi=<GI master.xlsx> and --transport=<transporter chart .xlsx>');
  for (const z of giMaster(gi))
    seeds.push({
      kind: 'GALV_ZINC_PCT',
      subject: `${z.galv}|${z.item}|${z.spec}`,
      value: z.zn,
      unit: '%',
      effectiveFrom: '2026-12-01',
      source: `GI master.xlsx (Satya 01-12-2026): contractual zinc consumption, ${z.spec === 'IS' ? 'IS 86 micron' : 'CS 40 micron'}${z.lc !== null ? `, labour Rs ${z.lc}/kg` : ''}${z.qa ? `, QA ${z.qa}` : ''}`,
      rateType: 'QUOTE',
      supplier: z.galv,
      owner: 'Satya',
    });
  seeds.push(...transporter(tr));

  const user = arg('user') ? await prisma.user.findUnique({ where: { id: Number(arg('user')) } }) : await prisma.user.findFirst({ where: { name: { contains: 'minmoy', mode: 'insensitive' } } });
  const by = { userId: user?.id ?? null, userName: user?.name ?? 'Item 26 load' };
  let added = 0;
  let skipped = 0;
  const counts: Record<string, number> = {};
  for (const s of seeds) {
    const eff = new Date(`${s.effectiveFrom}T00:00:00Z`);
    const dup = await prisma.costRate.findFirst({ where: { kind: s.kind, subject: s.subject, effectiveFrom: eff, value: s.value, withdrawnAt: null } });
    if (dup) {
      skipped++;
      continue;
    }
    counts[s.kind] = (counts[s.kind] ?? 0) + 1;
    added++;
    if (dry) {
      console.log('ADD', s.kind, s.subject, s.value, s.unit, s.effectiveFrom, '|', s.source);
      continue;
    }
    await prisma.$transaction(async (tx) => {
      const prev = await tx.costRate.findFirst({ where: { kind: s.kind, subject: s.subject, effectiveFrom: { lte: eff }, withdrawnAt: null }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] });
      const row = await tx.costRate.create({
        data: { kind: s.kind, subject: s.subject, value: s.value, unit: s.unit, effectiveFrom: eff, source: s.source.slice(0, 300), rateType: s.rateType, supplier: s.supplier ?? null, owner: s.owner ?? null, updateFreqDays: s.updateFreqDays ?? null, createdById: by.userId, createdByName: by.userName },
      });
      await tx.editLog.create({
        data: { tableName: 'cost_rates', recordId: row.id, fieldName: `${s.kind} ${s.subject}`, oldValue: prev ? `${prev.value.toString()} ${prev.unit} from ${prev.effectiveFrom.toISOString().slice(0, 10)}` : 'NONE (New Record)', newValue: `${s.value} ${s.unit} from ${s.effectiveFrom} [${s.rateType ?? '-'}] (${s.source.slice(0, 200)}) – item 26 load`, ...by },
      });
    });
  }
  // The LME-based estimate is replaced by the actual purchase rate (kept, never used again).
  const lme = await prisma.costRate.findMany({ where: { kind: 'ZINC_RATE', withdrawnAt: null, rateType: 'ESTIMATE', source: { startsWith: 'LME-based' } } });
  for (const r of lme) {
    console.log(`${dry ? 'WOULD WITHDRAW' : 'WITHDRAW'} cost_rates #${r.id} ZINC_RATE ${r.value.toString()} from ${r.effectiveFrom.toISOString().slice(0, 10)}`);
    if (dry) continue;
    const why = 'Item 26 (Puja 30-11-2026): LME-based estimate replaced by the actual UIC zinc purchase rate (Rs 390 from 26-11-2026, UIC RM RATE sheet)';
    await prisma.$transaction([
      prisma.costRate.update({ where: { id: r.id }, data: { withdrawnAt: new Date(), withdrawnReason: why, withdrawnByName: by.userName } }),
      prisma.editLog.create({ data: { tableName: 'cost_rates', recordId: r.id, fieldName: 'withdrawn', oldValue: `ZINC_RATE DEFAULT ${r.value.toString()} Rs/kg from ${r.effectiveFrom.toISOString().slice(0, 10)}`, newValue: `WITHDRAWN: ${why}`, ...by } }),
    ]);
  }
  console.log(`${dry ? 'DRY RUN – ' : ''}added ${added}, skipped ${skipped} (already present)`, counts);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
