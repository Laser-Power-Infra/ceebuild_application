import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { markInstrumentNeed } from '@/modules/factory/server/instrumentNeeds';

// Puja 17-12-2026: "Satya ke mail ke hisaab se list populate karo … hamare build ke hisaab se lab mein aur kya kya
// instruments hone chahiye wo bhi usi list mein, not available likh ke … chemical aur mechanical dono tarah ke test".
// One-time data load:
//  1. the 13 instruments of Satya's mail of 02-12-2026 ("Calibration Equipment Summary") into the F-09 register
//     (Admin entry on Puja's instruction – in use; the broken hydrometer and the UTM out of calibration are kept, not in use);
//  2. instrument types the list needs (spectrometer, UTM, hydrometer …);
//  3. the required-instrument list (lab_instrument_needs) widened to every dimensional, mechanical and chemical test of
//     our work (IS 2062 steel, IS 1608 / 1599 tests, IS 2629 / 4759 / 6745 galvanising), each marked Available with its
//     instrument or Not available – marked as QC, so a spec that does not meet the requirement goes to Puja.
// Checks first, skips what is already there, every change in edit_logs.

const ADMIN = { id: 0, username: 'system', name: 'Satya list 02-12-2026 (entered by system on Puja\'s instruction)', role: 'Admin' } as AuthUser;
const QC = { id: 0, username: 'system', name: 'Satya list 02-12-2026 (entered by system)', role: 'QC' } as AuthUser;
const TMSCC = 'TMSCC Technologies LLP (NABL)';
const CERT_NOTE = 'Certificate no. in Satya\'s sheet shows as a date – confirm the real certificate no. and upload the certificate.';

const TYPES: [string, string, string][] = [
  ['SPECTROMETER', 'Spectrometer (chemical composition of steel)', '[{"key":"elements","label":"Elements","unit":"","rule":"EQ"}]'],
  ['UTM', 'Universal testing machine (tensile / bend)', '[{"key":"capacityKn","label":"Capacity","unit":"kN","rule":"MIN"},{"key":"resolutionKn","label":"Resolution","unit":"kN","rule":"MAX"}]'],
  ['IMPACT_TESTER', 'Impact tester (Charpy)', '[{"key":"capacityJ","label":"Capacity","unit":"J","rule":"MIN"}]'],
  ['HARDNESS_TESTER', 'Hardness tester', '[{"key":"scale","label":"Scale","unit":"","rule":"EQ"}]'],
  ['BEND_TEST', 'Bend test mandrels / fixture', '[{"key":"mandrelMm","label":"Largest mandrel","unit":"mm","rule":"MIN"}]'],
  ['HYDROMETER', 'Hydrometer (specific gravity)', '[{"key":"rangeSg","label":"Range","unit":"sp.gr","rule":"MIN"},{"key":"leastCountSg","label":"Least count","unit":"sp.gr","rule":"MAX"}]'],
  ['THERMOMETER', 'Thermometer', '[{"key":"rangeC","label":"Range","unit":"°C","rule":"MIN"},{"key":"leastCountC","label":"Least count","unit":"°C","rule":"MAX"}]'],
  ['PYROMETER', 'Pyrometer / thermocouple (zinc bath)', '[{"key":"rangeC","label":"Range","unit":"°C","rule":"MIN"}]'],
  ['ANALYTICAL_BALANCE', 'Analytical balance', '[{"key":"capacityG","label":"Capacity","unit":"g","rule":"MIN"},{"key":"readabilityG","label":"Readability","unit":"g","rule":"MAX"}]'],
  ['TITRATION_KIT', 'Titration kit (acid / iron in pickle)', '[]'],
  ['PROTRACTOR', 'Bevel protractor', '[{"key":"leastCountDeg","label":"Least count","unit":"°","rule":"MAX"}]'],
  ['PLUG_GAUGE', 'Plug / pin gauge (hole dia go / no-go)', '[{"key":"rangeMm","label":"Range","unit":"mm","rule":"MIN"}]'],
  ['THREAD_GAUGE', 'Thread ring / plug gauge', '[{"key":"sizes","label":"Sizes","unit":"","rule":"EQ"}]'],
];

type Inst = { no: string; name: string; type: string; make: string; range: string; lc: string | null; specs: Record<string, string>; cal: string; due: string; agency: string; active: boolean; remarks: string; sl: string };
const INSTRUMENTS: Inst[] = [
  { sl: '1', no: 'CCPL/SS-01', name: 'Steel scale', type: 'STEEL_RULE', make: 'Kristeel Shinwa', range: '0–1000 mm', lc: '0.5 mm & 1 mm', specs: { rangeMm: '1000', leastCountMm: '0.5' }, cal: '2026-02-28', due: '2027-02-27', agency: TMSCC, active: true, remarks: CERT_NOTE },
  { sl: '2', no: 'CCPL/HM/01', name: 'Hydrometer', type: 'HYDROMETER', make: 'Omsons', range: '1.0–2.0 sp.gr @ 20 °C ±5 °C', lc: '0.01 sp.gr', specs: { rangeSg: '2.0', leastCountSg: '0.01' }, cal: '2026-02-28', due: '2027-02-27', agency: TMSCC, active: false, remarks: `Broken (Satya list 02-12-2026) – not in use. ${CERT_NOTE}` },
  { sl: '3', no: 'CCPL/MT/01', name: 'Measuring steel tape', type: 'TAPE', make: 'Freemans', range: '0–5000 mm', lc: '1 mm', specs: { rangeM: '5', leastCountMm: '1' }, cal: '2026-02-28', due: '2027-02-27', agency: TMSCC, active: true, remarks: CERT_NOTE },
  { sl: '4', no: 'CCPL/MT/02', name: 'Measuring steel tape', type: 'TAPE', make: 'Freemans', range: '0–3000 mm', lc: '1 mm', specs: { rangeM: '3', leastCountMm: '1' }, cal: '2026-02-28', due: '2027-02-27', agency: TMSCC, active: true, remarks: CERT_NOTE },
  { sl: '5', no: 'CCPL/DVC/01', name: 'Digital vernier caliper', type: 'VERNIER', make: 'Baker', range: '0–150 mm', lc: '0.01 mm', specs: { rangeMm: '150', leastCountMm: '0.01' }, cal: '2026-02-28', due: '2027-02-27', agency: TMSCC, active: true, remarks: CERT_NOTE },
  { sl: '6', no: 'CCPL/GTM/01', name: 'Glass thermometer', type: 'THERMOMETER', make: 'JRM', range: '−10 to 360 °C', lc: null, specs: { rangeC: '360' }, cal: '2026-02-28', due: '2027-02-27', agency: TMSCC, active: true, remarks: CERT_NOTE },
  { sl: '7', no: 'CTG-01', name: 'Digital coating thickness gauge with foils', type: 'DFT_GAUGE', make: 'Metravi', range: '0–1250 µm', lc: '0.1 µm', specs: { rangeMicron: '1250', resolutionMicron: '0.1' }, cal: '2026-02-28', due: '2027-02-27', agency: TMSCC, active: true, remarks: CERT_NOTE },
  { sl: '8', no: 'CCPL/CTG/01', name: 'Digital coating thickness gauge with foils', type: 'DFT_GAUGE', make: 'Fujitech', range: '0–1250 µm', lc: '0.1 µm', specs: { rangeMicron: '1250', resolutionMicron: '0.1' }, cal: '2026-06-10', due: '2027-06-09', agency: TMSCC, active: true, remarks: 'Certificate no. 260610/37-01 (Satya list 02-12-2026) – upload the certificate.' },
  { sl: '9', no: 'CCPL/EM/01', name: 'Digital external micrometer', type: 'MICROMETER', make: 'Mitutoyo', range: '0–25 mm', lc: '0.001 mm', specs: { rangeMm: '25', leastCountMm: '0.001' }, cal: '2026-02-28', due: '2027-02-27', agency: TMSCC, active: true, remarks: CERT_NOTE },
  { sl: '10', no: 'BLPH306', name: 'Digital weighing balance', type: 'WEIGH_SCALE', make: 'BELS', range: '0–300 kg', lc: '0.05 kg', specs: { capacityKg: '300', readabilityKg: '0.05' }, cal: '2026-02-28', due: '2027-02-27', agency: TMSCC, active: true, remarks: CERT_NOTE },
  { sl: '11', no: 'BLP10', name: 'Digital weighing balance', type: 'WEIGH_SCALE', make: 'BELS', range: '0–10 kg', lc: '0.001 kg', specs: { capacityKg: '10', readabilityKg: '0.001' }, cal: '2026-02-28', due: '2027-02-27', agency: TMSCC, active: true, remarks: CERT_NOTE },
  { sl: '12', no: 'CCPL/WE-600D', name: 'Digital display hydraulic universal testing machine', type: 'UTM', make: 'Jinan Liling', range: '12–600 kN', lc: '0.5 kN', specs: { capacityKn: '600', resolutionKn: '0.5' }, cal: '2025-11-25', due: '2026-11-24', agency: TMSCC, active: false, remarks: 'Certificate no. 2025/11/2748. Calibration expired 24-11-2026; marked "Not Available" in Satya list 02-12-2026 – not in use until re-calibrated.' },
  { sl: '13', no: 'SR-1405790', name: 'Metavision atomic emission spectrometer', type: 'SPECTROMETER', make: 'Metal Power', range: 'C, Mn, S, P, Si … (steel base)', lc: null, specs: { elements: 'C Mn S P Si CE' }, cal: '2026-02-20', due: '2027-02-19', agency: 'Asphire System', active: true, remarks: 'Certificate no. CAL-257-26-27; ambient 23 °C ±2 °C. NABL not stated in the list – confirm.' },
];

// [code, label, type, source, required specs, required text (test / parameters / standard), sort, mark: instrument no. | 'NA', remark]
type Need = [string, string, string, 'CHECK_LINE' | 'POST_GALV', Record<string, string>, string, number, string, string | null];
const NEW_NEEDS: Need[] = [
  // dimensional (fabrication)
  ['STEEL_RULE', 'Steel rule', 'STEEL_RULE', 'CHECK_LINE', { rangeMm: '1000', leastCountMm: '1' }, 'Dimensional – short lengths, edge / end distance of holes', 32, 'CCPL/SS-01', null],
  ['MICROMETER', 'Micrometer (plate / flat thickness)', 'MICROMETER', 'CHECK_LINE', { rangeMm: '25', leastCountMm: '0.01' }, 'Dimensional – thickness of flats / plates / angles at RM inward (IS 2062 tolerance)', 34, 'CCPL/EM/01', null],
  ['TRY_SQUARE', 'Try square', 'TRY_SQUARE', 'CHECK_LINE', { sizeMm: '300' }, 'Dimensional – squareness of cut ends / fit-up', 36, 'NA', null],
  ['PROTRACTOR', 'Bevel protractor', 'PROTRACTOR', 'CHECK_LINE', { leastCountDeg: '1' }, 'Dimensional – bend / cut angle (clamps, bent arms)', 38, 'NA', null],
  ['RADIUS_GAUGE', 'Radius gauge', 'RADIUS_GAUGE', 'CHECK_LINE', { rangeMm: '25' }, 'Dimensional – bend radius of formed parts', 39, 'NA', null],
  ['PLUG_GAUGE', 'Plug / pin gauge set (hole dia go / no-go)', 'PLUG_GAUGE', 'CHECK_LINE', { rangeMm: '26' }, 'Dimensional – punched / drilled hole dia (14–26 mm)', 41, 'NA', null],
  ['THREAD_GAUGE', 'Thread ring / plug gauges', 'THREAD_GAUGE', 'CHECK_LINE', { sizes: 'M12 M16 M20 M24' }, 'Dimensional – threads of bolts / stay rods / eye bolts (IS 4218)', 42, 'NA', null],
  // mechanical (steel, IS 2062 / IS 1608 / IS 1599 / IS 1757 / IS 1500)
  ['UTM', 'Universal testing machine – tensile test', 'UTM', 'CHECK_LINE', { capacityKn: '400', resolutionKn: '1' }, 'Mechanical – yield strength, UTS, elongation of steel (IS 1608, IS 2062)', 80, 'NA', 'UTM CCPL/WE-600D is in the register but its calibration expired on 24-11-2026 and it is marked "Not Available" (Satya 02-12-2026).'],
  ['BEND_TEST', 'Bend test fixture / mandrels', 'BEND_TEST', 'CHECK_LINE', { mandrelMm: '50' }, 'Mechanical – bend test of steel (IS 1599, IS 2062)', 82, 'NA', null],
  ['IMPACT_TESTER', 'Impact tester (Charpy V-notch)', 'IMPACT_TESTER', 'CHECK_LINE', { capacityJ: '300' }, 'Mechanical – impact value for E250 BR / B0 / C grades (IS 1757, IS 2062)', 84, 'NA', null],
  ['HARDNESS_TESTER', 'Hardness tester (Brinell / Rockwell)', 'HARDNESS_TESTER', 'CHECK_LINE', { scale: 'HB / HRB' }, 'Mechanical – hardness of bolts / nuts and steel when asked (IS 1500, IS 1586)', 86, 'NA', null],
  // chemical (steel)
  ['SPECTROMETER', 'Spectrometer – chemical composition of steel', 'SPECTROMETER', 'CHECK_LINE', { elements: 'C Mn S P Si CE' }, 'Chemical – C, Mn, S, P, Si, carbon equivalent of steel (IS 2062, IS 8811)', 90, 'SR-1405790', null],
  // chemical / galvanising (IS 2629, IS 4759, IS 6745, IS 2633)
  ['HYDROMETER', 'Hydrometer – pickling acid / flux strength', 'HYDROMETER', 'POST_GALV', { rangeSg: '1.4', leastCountSg: '0.01' }, 'Chemical – specific gravity of HCl pickle and flux bath (IS 2629)', 100, 'NA', 'Hydrometer CCPL/HM/01 is broken (Satya 02-12-2026).'],
  ['TITRATION_KIT', 'Titration kit – acid strength / iron in pickle', 'TITRATION_KIT', 'POST_GALV', {}, 'Chemical – free acid and iron content of the pickling bath (IS 2629)', 102, 'NA', null],
  ['THERMOMETER', 'Thermometer – flux / Preece solution', 'THERMOMETER', 'POST_GALV', { rangeC: '100', leastCountC: '1' }, 'Chemical – temperature of flux bath and Preece CuSO4 solution (18 ± 2 °C, IS 2633)', 104, 'CCPL/GTM/01', null],
  ['PYROMETER', 'Pyrometer / thermocouple – zinc bath', 'PYROMETER', 'POST_GALV', { rangeC: '600' }, 'Chemical – zinc bath temperature 440–460 °C (IS 2629)', 106, 'NA', null],
  ['ANALYTICAL_BALANCE', 'Analytical balance – mass of zinc coating', 'ANALYTICAL_BALANCE', 'POST_GALV', { capacityG: '200', readabilityG: '0.001' }, 'Chemical – mass of zinc coating by stripping, g/m² (IS 6745, IS 4759)', 108, 'NA', 'BELS BLP10 reads 1 g only – a 0.001 g balance is needed for the stripping test.'],
];

// Existing required instruments (migration 20261211150000): what Satya's list has for them.
const EXISTING: [string, string, string | null][] = [
  ['COATING_GAUGE', 'CCPL/CTG/01', 'Second gauge CTG-01 (Metravi) also in the register.'],
  ['VERNIER', 'CCPL/DVC/01', 'Only a 0–150 mm vernier in the list; the required range is 300 mm.'],
  ['TAPE', 'CCPL/MT/01', 'Longest tape in the list is 5 m; the required length is 10 m.'],
  ['WELD_GAUGE', 'NA', null],
  ['WEIGH_SCALE', 'BLPH306', null],
  ['PREECE_KIT', 'NA', 'Thermometer CCPL/GTM/01 is available; the CuSO4 Preece kit is not in the list (or use a NABL lab report, QAP 5.5).'],
  ['ADHESION_KIT', 'NA', null],
];

export async function labInstruments(): Promise<string[]> {
  const out: string[] = [];
  const audit = auditUser(ADMIN);
  const has = await prisma.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('lab_instrument_needs')::text AS t`;
  if (!has[0]?.t) return ['lab_instrument_needs table missing (migration 20261211150000) – nothing done'];

  let types = 0;
  for (const [code, label, fields] of TYPES) {
    types += await prisma.$executeRaw`INSERT INTO instrument_types (code, label, spec_fields, interval_months) VALUES (${code}, ${label}, ${fields}::jsonb, 12) ON CONFLICT (code) DO NOTHING`;
  }
  out.push(`instrument types added: ${types}`);

  let added = 0;
  for (const i of INSTRUMENTS) {
    if (await prisma.qaInstrument.findUnique({ where: { instrumentNo: i.no }, select: { id: true } })) continue;
    const row = await prisma.qaInstrument.create({
      data: {
        name: i.name, instrumentNo: i.no, ceebuildSlNo: `SATYA-${i.sl}`, instrumentType: i.type, make: i.make, rangeText: i.range, leastCount: i.lc,
        specs: i.specs as Prisma.InputJsonValue, calibrationDate: new Date(`${i.cal}T00:00:00Z`), dueDate: new Date(`${i.due}T00:00:00Z`),
        agency: i.agency, location: 'Q.C. Lab', remarks: i.remarks, active: i.active, approvalStatus: 'APPROVED', updatedByName: ADMIN.name,
      },
    });
    await prisma.editLog.create({ data: { tableName: 'qa_instruments', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ ...i, source: 'Satya mail 02-12-2026 "Calibration Equipment Summary"' }).slice(0, 4000), ...audit } });
    added++;
  }
  out.push(`instruments added: ${added} of ${INSTRUMENTS.length}`);

  let needs = 0;
  for (const [code, label, type, source, req, text, sort] of NEW_NEEDS) {
    needs += await prisma.$executeRaw`INSERT INTO lab_instrument_needs (code, label, instrument_type, check_codes, source, required_specs, required_text, sort_order, updated_by_name)
      VALUES (${code}, ${label}, ${type}, '', ${source}, ${JSON.stringify(req)}::jsonb, ${text}, ${sort}, ${ADMIN.name}) ON CONFLICT (code) DO NOTHING`;
  }
  out.push(`required instruments added: ${needs}`);

  const marks: [string, string, string | null][] = [...EXISTING, ...NEW_NEEDS.map((n) => [n[0], n[7], n[8]] as [string, string, string | null])];
  const ids = new Map((await prisma.qaInstrument.findMany({ select: { id: true, instrumentNo: true } })).map((r) => [r.instrumentNo, r.id]));
  let marked = 0;
  for (const [code, inst, remark] of marks) {
    const cur = await prisma.$queryRaw<{ availability: string }[]>`SELECT availability FROM lab_instrument_needs WHERE code = ${code}`;
    if (cur[0] && cur[0].availability !== 'TO_CHECK') continue; // already marked by Satya / Puja
    const id = inst === 'NA' ? null : ids.get(inst);
    try {
      await markInstrumentNeed(id ? { code, availability: 'AVAILABLE', instrumentId: id, remarks: remark } : { code, availability: 'NOT_AVAILABLE', remarks: remark ?? 'Not in Satya\'s instrument list of 02-12-2026 – to arrange' }, QC);
      marked++;
    } catch (e) {
      out.push(`${code}: ${(e as Error).message}`);
    }
  }
  out.push(`required instruments marked: ${marked}`);

  // Certificate read (calibration_cert_read) on the AI allow-list when the list is in use.
  const allow = await prisma.aiGuardSetting.findUnique({ where: { key: 'ai_allowed_purposes' } });
  const list = (allow?.value ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (allow && list.length && !list.includes('calibration_cert_read')) {
    const value = [...list, 'calibration_cert_read'].join(',');
    await prisma.aiGuardSetting.update({ where: { key: 'ai_allowed_purposes' }, data: { value, updatedByName: ADMIN.name } });
    await prisma.editLog.create({ data: { tableName: 'ai_guard_settings', recordId: 0, fieldName: 'ai_allowed_purposes', oldValue: allow.value, newValue: value, ...audit } });
    out.push('AI allow-list: calibration_cert_read added');
  }
  return out;
}
