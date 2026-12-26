// The fixed rules C1-C12 of the BOM auto-check (Puja 01-12-2026). Pure (no I/O): tests/bomCheck.test.ts.
// Pass / Fail is decided here only – never by AI opinion. AI only reads the drawing (input) and
// explains the differences found here (output text).

import { bomFinishMismatch, detectFinish, FINISH_LABEL, FINISH_NOT_SPECIFIED, finishSettled, isFinish } from '../finish';
import { kgPerUnit, parseWeightPer, quoteUnit, type QuoteUnit } from '../costing/units';
import { sectionKey as toSectionKey } from '../bom/parse';
import { keyStandard } from '../legacy/sectionWeights';
import { nbSize } from '../costing/drawings';
import { zincPickup, type Pickup } from '../costing/zinc';
import { CHECK_TITLE, type BomIn, type BomLineIn, type CheckCode, type CheckResult, type CheckStatus, type DocketCheckInput, type ItemIn, type SourceRef, type Tolerances } from './types';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number, d = 3) => String(Math.round(n * 10 ** d) / 10 ** d);
const pct = (a: number, b: number) => (b === 0 ? (a === 0 ? 0 : Infinity) : (Math.abs(a - b) / Math.abs(b)) * 100);
export const normMark = (m: string | null | undefined) => String(m ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Lines that are fabricated and in our scope. */
export const structLines = (b: BomIn | null) => (b ? b.lines.filter((l) => l.category === 'STRUCTURE' && l.scope === 'IN_SCOPE') : []);
const inScope = (l: BomLineIn) => l.scope !== 'NOT_IN_SCOPE' && l.scope !== 'CLIENT_SUPPLY';
// A stored key is normalised again ("ISMC200X75X6.2" -> ISMC200X75, web thickness is not part of the key).
// A plate given as W x t ("PL 200x12" on a drawing) is the flat key FLAT200X12 (same as the single-piece BOM).
const plateAsFlat = (k: string | null) => {
  const m = k?.match(/^(?:PL|PLATE)(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)$/);
  if (!m) return k;
  return Number(m[1]) >= Number(m[2]) ? `FLAT${m[1]}X${m[2]}` : `FLAT${m[2]}X${m[1]}`;
};
const toKey = (s: string | null | undefined) => plateAsFlat(toSectionKey(s));
const keyOf = (l: { sectionKey: string | null; section: string | null }) => toKey(l.sectionKey) ?? toKey(l.section);
/** Same drawing file whether stored with spaces or underscores ("HERO PROJECT … (2).pdf" = "HERO_PROJECT_…_2_.pdf"). */
const fileKey = (f: string) => f.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Master kg/m, else the standard formula for flats / rounds / squares (W x t x 0.00785, d² x 0.00617, a² x 0.00785). */
const masterOrFormula = (sections: DocketCheckInput['sections'], k: string): { kgPerM: number; locked: boolean } | undefined => {
  const m = sections[k];
  if (m) return m;
  const f = keyStandard(k);
  return f?.formulaKgm && f.family !== 'PLATE' ? { kgPerM: f.formulaKgm, locked: true } : undefined;
};
/** Drawing files shared by several checked lines = general arrangement (each line is one member of it). */
const sharedDrawings = (inp: DocketCheckInput) => {
  const n = new Map<string, number>();
  for (const i of checked(inp)) if (i.drawing.status === 'OK') n.set(fileKey(i.drawing.file), (n.get(fileKey(i.drawing.file)) ?? 0) + 1);
  return n;
};

/** Black weight per set (kg) from the section master only (typed kg/m never used). null when a line cannot be weighed. */
export function wtPerSet(b: BomIn | null, sections: DocketCheckInput['sections']): number | null {
  const ls = structLines(b);
  if (!ls.length) return null;
  let sum = 0;
  for (const l of ls) {
    const k = keyOf(l);
    const kg = k ? masterOrFormula(sections, k)?.kgPerM : undefined;
    if (!kg || !l.lengthMm || !l.qtyPerSet) return null;
    sum += (kg * l.lengthMm * l.qtyPerSet) / 1000;
  }
  return r3(sum);
}

/** Thickness (mm) of a section key: ISA50X50X6 -> 6, FLAT50X6 -> 6; null when not in the key (channels, rounds). */
export function sectionThickness(key: string | null): number | null {
  const k = String(key ?? '');
  const a = k.match(/^ISA\d+(?:\.\d+)?X\d+(?:\.\d+)?X(\d+(?:\.\d+)?)$/);
  if (a) return Number(a[1]);
  const f = k.match(/^FLAT\d+(?:\.\d+)?X(\d+(?:\.\d+)?)$/);
  if (f) return Number(f[1]);
  return null;
}

/**
 * Item 26: zinc pick-up of a BOM line's section - the same zincPickup() as the costing (surface per kg x
 * coating mass of the BOM's spec x galvaniser efficiency; flat ZINC_PCT when the section cannot be measured).
 */
export function pickupOfLine(key: string | null, kgPerM: number | null, tol: Tolerances, spec: string | null | undefined): Pickup | null {
  return tol.pickup ? zincPickup(key, kgPerM, { ...tol.pickup, spec: spec ?? null }) : null;
}

/** Zinc % for a thickness from thickness-banded rows (subjects THK<=N / THK>N; DEFAULT otherwise). Legacy helper. */
export function zincFor(t: number | null, rows: { subject: string; value: number }[]): { value: number; subject: string } | null {
  const bands = rows
    .map((r) => ({ r, m: r.subject.toUpperCase().replace(/\s/g, '').match(/^THK(<=|>)(\d+(?:\.\d+)?)$/) }))
    .filter((x) => x.m)
    .map((x) => ({ ...x.r, op: x.m![1], n: Number(x.m![2]) }));
  if (t !== null && bands.length) {
    const le = bands.filter((b) => b.op === '<=' && t <= b.n).sort((a, b) => a.n - b.n)[0];
    if (le) return { value: le.value, subject: le.subject };
    const gt = bands.filter((b) => b.op === '>' && t > b.n).sort((a, b) => b.n - a.n)[0];
    if (gt) return { value: gt.value, subject: gt.subject };
  }
  const d = rows.find((r) => r.subject.toUpperCase() === 'DEFAULT');
  return d ? { value: d.value, subject: 'DEFAULT' } : null;
}

// ---------------------------------------------------------------------------
// Per-item outcome, folded into one result per check.
// ---------------------------------------------------------------------------

interface Part {
  item: ItemIn | null;
  status: CheckStatus;
  hard?: boolean;
  reason: string;
  diffs?: string[];
  details?: Record<string, unknown>;
  refs?: SourceRef[];
}

function fold(code: CheckCode, parts: Part[], naReason: string): CheckResult {
  const has = (s: CheckStatus) => parts.some((p) => p.status === s);
  const status: CheckStatus = has('FAIL') ? 'FAIL' : has('PENDING') ? 'PENDING' : has('PASS') ? 'PASS' : 'NA';
  const pick = parts.filter((p) => p.status === status);
  const reason =
    parts.length === 0
      ? naReason
      : pick
          .map((p) => (p.item ? `${p.item.label}: ${p.reason}` : p.reason))
          .join(' | ')
          .slice(0, 2000);
  return {
    code,
    title: CHECK_TITLE[code],
    status,
    hardFail: status === 'FAIL' && parts.some((p) => p.status === 'FAIL' && p.hard),
    reason: reason || naReason,
    diffs: parts.filter((p) => p.status === 'FAIL' || p.status === 'PENDING').flatMap((p) => (p.diffs?.length ? p.diffs : [p.reason]).map((d) => (p.item ? `${p.item.label}: ${d}` : d))),
    details: { items: parts.map((p) => ({ itemId: p.item?.id ?? null, item: p.item?.label ?? null, status: p.status, hard: !!p.hard, reason: p.reason, ...(p.details ?? {}) })) },
    sourceRefs: parts.flatMap((p) => p.refs ?? []),
  };
}

const missingTol = (code: CheckCode, what: string): CheckResult => ({
  code,
  title: CHECK_TITLE[code],
  status: 'FAIL',
  hardFail: false,
  reason: `${what} is missing in the Costing Master (kind BOM_CHECK / MIN_VA_PCT) – set it with its effective date.`,
  diffs: [`${what} missing in the master`],
  details: {},
  sourceRefs: [],
});

/** Items that the check looks at: fabricated items and anything with a BOM. */
const checked = (inp: DocketCheckInput) => inp.items.filter((i) => i.structure || i.bom);

// ---------------------------------------------------------------------------
// C1 Scope
// ---------------------------------------------------------------------------
export function c1Scope(inp: DocketCheckInput): CheckResult {
  const parts: Part[] = [];
  for (const i of inp.items) {
    if (!i.structure && !i.bom) continue;
    if (!i.bom) parts.push({ item: i, status: 'FAIL', reason: 'enquiry line has no BOM', diffs: ['no BOM for this enquiry line'] });
    else if (!i.bom.lines.some(inScope)) parts.push({ item: i, status: 'FAIL', reason: `BOM #${i.bom.id} has no line in scope` });
    else {
      // Sale items clubbed in the structure BOM (Puja 09-12-2026): a note on the scope, never a fail.
      const sale = i.bom.lines.filter((l) => l.saleItem);
      const note = sale.length ? `; ${sale.length} sale item line(s) – not part of fabricated structure, quote / supply separately per set / nos: ${sale.map((l) => `${l.markNo ?? `row ${l.rowNo}`} ${l.description ?? ''} (${l.saleItem})`.trim()).join('; ')}` : '';
      parts.push({ item: i, status: 'PASS', reason: `BOM #${i.bom.id} (${i.bom.lines.length} lines)${note}`, details: sale.length ? { saleItems: sale.map((l) => ({ markNo: l.markNo, description: l.description, qtyPerSet: l.qtyPerSet, note: l.saleItem })) } : undefined });
    }
  }
  for (const o of inp.orphanBoms)
    parts.push({ item: null, status: 'FAIL', reason: `BOM #${o.bomId} (${o.lines} lines) belongs to item #${o.itemId}, which is not an enquiry line of this docket`, diffs: [`BOM #${o.bomId} without an enquiry line`] });
  return fold('C1', parts, 'No fabricated item and no BOM on this docket.');
}

// ---------------------------------------------------------------------------
// C2 Material and finish (docket 531 rule: never default to galvanised)
// ---------------------------------------------------------------------------
export function c2Finish(inp: DocketCheckInput): CheckResult {
  const parts: Part[] = [];
  for (const i of checked(inp)) {
    const d: string[] = [];
    const f = isFinish(i.finish) ? i.finish : null;
    const said = detectFinish(i.itemNameParty);
    if (!f) d.push(FINISH_NOT_SPECIFIED);
    else if (!finishSettled(i.finishSource)) {
      if (!said) d.push(`${FINISH_NOT_SPECIFIED} (line set to ${FINISH_LABEL[f]}, enquiry does not say – Admin to confirm)`);
      else if (said !== f) d.push(`enquiry asks ${FINISH_LABEL[said]}, line is ${FINISH_LABEL[f]}`);
    }
    if (i.bom) {
      if (f) {
        const m = bomFinishMismatch(f, i.bom);
        if (m) d.push(m);
      }
      if (i.bom.galvanised && f !== 'HDG') d.push('BOM is costed galvanised but the enquiry line is not galvanised');
    }
    if (f) {
      const ours = detectFinish(`${i.ourItemName ?? ''} ${i.size ?? ''}`);
      if (ours && ours !== f) d.push(`our description says ${FINISH_LABEL[ours]}, line is ${FINISH_LABEL[f]}`);
    }
    const uniq = [...new Set(d)];
    parts.push(
      uniq.length
        ? { item: i, status: 'FAIL', hard: true, reason: uniq.join('; '), diffs: uniq, details: { finish: f, enquirySays: said, bomGalvanised: i.bom?.galvanised ?? null } }
        : { item: i, status: 'PASS', reason: `${f ? FINISH_LABEL[f] : '–'} ${i.finishSource === 'ASSUMED' ? '– assumed (not stated in enquiry or records), printed on the offer' : i.finishSource === 'RECORDS' ? 'from the records' : 'as the enquiry asks'}`, details: { finish: f, enquirySays: said } },
    );
  }
  return fold('C2', parts, 'No fabricated item on this docket.');
}

/**
 * BOM weight for the whole quantity (black and galvanised): each structure's weight per set x its set
 * count (a single structure without a set count uses the costing's sets). null when not computable.
 */
export function bomTotals(i: ItemIn, inp: DocketCheckInput): { black: number; gi: number } | null {
  if (!i.bom) return null;
  const ls = structLines(i.bom);
  if (!ls.length) return null;
  const single = i.bom.groups.length <= 1;
  let black = 0;
  let gi = 0;
  for (const l of ls) {
    const k = keyOf(l);
    const m = k ? masterOrFormula(inp.sections, k) : undefined;
    if (!m || !l.lengthMm || !l.qtyPerSet) return null;
    const g = i.bom.groups.find((x) => x.id === l.groupId);
    const sets = single ? (g?.sets ?? i.bom.groups[0]?.sets ?? i.costing?.sets ?? null) : (g?.sets ?? null);
    if (sets === null) return null;
    const b = ((m.kgPerM * l.lengthMm * l.qtyPerSet) / 1000) * sets;
    black += b;
    gi += b * (1 + (pickupOfLine(k, m.kgPerM, inp.tol, i.bom.galvSpec)?.pct ?? 0) / 100);
  }
  return { black: r3(black), gi: r3(gi) };
}

// ---------------------------------------------------------------------------
// C3 Unit (set vs kg / MT / m: conversion shown and checked)
// ---------------------------------------------------------------------------
const UL: Record<QuoteUnit, string> = { KG: 'kg', MT: 'MT', SET: 'set', NOS: 'no.', MTR: 'm', SQM: 'sqm' };

/** kg per set on the billing basis (galvanised weight for a galvanised BOM). */
function billedKgPerSet(i: ItemIn, inp: DocketCheckInput): number | null {
  const black = wtPerSet(i.bom, inp.sections);
  if (black === null) return null;
  if (!i.bom?.galvanised) return black;
  let gi = 0;
  for (const l of structLines(i.bom)) {
    const k = keyOf(l)!;
    const kgm = masterOrFormula(inp.sections, k)!.kgPerM;
    const z = pickupOfLine(k, kgm, inp.tol, i.bom.galvSpec);
    gi += ((kgm * l.lengthMm! * l.qtyPerSet!) / 1000) * (1 + (z?.pct ?? 0) / 100);
  }
  return r3(gi);
}

export function c3Unit(inp: DocketCheckInput): CheckResult {
  const parts: Part[] = [];
  const wtTol = inp.tol.wtTolPct;
  for (const i of checked(inp)) {
    const d: string[] = [];
    // Soft differences: Puja may approve them (a hard one can only be corrected).
    const soft: string[] = [];
    const eu = quoteUnit(i.uom);
    const quoteBlank = !String(i.uomOfQtn ?? '').trim();
    const qu = quoteBlank ? eu : quoteUnit(i.uomOfQtn);
    let working: string | null = null;
    if (!eu) d.push(`enquiry unit "${i.uom ?? ''}" not recognised (set / no. / kg / MT / m / sqm) – conversion missing`);
    if (!quoteBlank && !qu) d.push(`unit of quote "${i.uomOfQtn}" not recognised – conversion missing`);
    if (eu && i.enquiryLine?.unit) {
      const mail = quoteUnit(i.enquiryLine.unit);
      if (mail && mail !== eu) {
        // The docket line's unit was changed on purpose (logged edit to this unit, e.g. the party's revised request):
        // not a hard fail – Puja confirms the revision (CEE-000540 Mtr -> KG).
        const rev = i.uomRevision && quoteUnit(i.uomRevision.to) === eu ? i.uomRevision : null;
        if (rev) soft.push(`enquiry mail asks per ${i.enquiryLine.unit}, docket line revised to per ${i.uom}${rev.by ? ` by ${rev.by.replace(/\s*\(.*\)$/, '')}` : ''}${rev.at ? ` on ${rev.at}` : ''} – confirm the party's revised unit`);
        // User 04-12: an enquiry-mail vs docket unit difference is never a hard block – Puja approves or sends back.
        else soft.push(`enquiry mail asks per ${i.enquiryLine.unit}, docket line is per ${i.uom} – confirm the unit with the party`);
      }
    }
    const kgSet = billedKgPerSet(i, inp);
    const w = parseWeightPer(i.weightPerPiece);
    const weights = { kgPerSet: kgSet, kgPerNo: w && (w.per === 'NOS' || w.per === null) ? w.kg : kgSet, kgPerMetre: w && w.per === 'MTR' ? w.kg : null, sqmPerSet: i.sqmPerSet ?? null };
    if (eu && qu) {
      const kE = kgPerUnit(eu, weights);
      const kQ = kgPerUnit(qu, weights);
      if (eu !== qu) {
        if ((eu === 'SQM' || qu === 'SQM') && !(i.sqmPerSet && i.sqmPerSet > 0)) d.push(`quoted per ${UL[qu]}, enquiry per ${UL[eu]}: sqm per set not set on the item – unit mismatch, conversion missing`);
        else if (kE === null || kQ === null) d.push(`quoted per ${UL[qu]}, enquiry per ${UL[eu]}: no kg per ${kE === null ? UL[eu] : UL[qu]} – unit mismatch, conversion missing`);
        else working = `1 ${UL[eu]} = ${fmt(kE)} kg, 1 ${UL[qu]} = ${fmt(kQ)} kg: rate per ${UL[eu]} = rate per ${UL[qu]} x ${fmt(kE / kQ, 4)}`;
      } else if (eu !== 'KG' && eu !== 'MT' && kE) working = `${fmt(kE)} kg per ${UL[eu]} (BOM, ${i.bom?.galvanised ? 'galvanised' : 'black'} weight)`;
      // The weight used in the costing (the basis of the per-set / per-unit conversion) must be the BOM's.
      const tot = bomTotals(i, inp);
      if (i.costing && tot && wtTol !== null) {
        const galv = i.costing.billingBasis === 'GALV';
        const ck = galv ? i.costing.galvWtKg : i.costing.blackWtKg;
        const bk = galv ? tot.gi : tot.black;
        if (ck > 0 && pct(ck, bk) > wtTol) d.push(`costing #${i.costing.id} is on ${fmt(ck)} kg, the BOM gives ${fmt(bk)} kg (${galv ? 'galvanised' : 'black'}) – conversion would be wrong, re-cost`);
      }
    }
    parts.push(
      d.length
        ? // Minmoy 10-12-2026: a C3 unit fail is soft – Puja may approve it or send it back (no hard block).
          { item: i, status: 'FAIL', hard: false, reason: [...d, ...soft].join('; '), diffs: [...d, ...soft], details: { enquiryUnit: eu, quoteUnit: qu, kgPerSet: kgSet, working } }
        : soft.length
        ? // User 04-12: an enquiry-mail vs docket unit difference is not a fail at all – the line passes (auto-approve) with the note.
          { item: i, status: 'PASS', reason: `per ${eu ? UL[eu] : '?'} – note: ${soft.join('; ')}`, details: { enquiryUnit: eu, quoteUnit: qu, kgPerSet: kgSet, working, unitNote: soft } }
        : { item: i, status: 'PASS', reason: working ? `per ${eu ? UL[eu] : '?'} – ${working}` : `quoted per ${eu ? UL[eu] : '?'} as the enquiry`, details: { enquiryUnit: eu, quoteUnit: qu, kgPerSet: kgSet, working } },
    );
  }
  return fold('C3', parts, 'No fabricated item on this docket.');
}

// ---------------------------------------------------------------------------
// C4 Drawing match: the drawing as read (AI, cached) vs the BOM, line by line.
// ---------------------------------------------------------------------------
export function c4Drawing(inp: DocketCheckInput): CheckResult {
  const tol = inp.tol.lenTolMm;
  if (tol === null) return missingTol('C4', 'Length tolerance (BOM_CHECK LEN_TOL_MM)');
  const parts: Part[] = [];
  // A drawing shared by several enquiry lines is the general arrangement (e.g. the whole pole top, CEE-000545):
  // each line is matched only with the drawing members of its own marks / sections; the GA's qty per set is per
  // structure, not per enquiry line (the enquiry quantity governs, C7), so qty and section-paired marks are not compared.
  const shareCount = sharedDrawings(inp);
  for (const i of checked(inp)) {
    const dw = i.drawing;
    if (dw.status === 'NONE') {
      parts.push({ item: i, status: 'NA', reason: dw.reason });
      continue;
    }
    if (dw.status === 'PENDING_AI') {
      parts.push({ item: i, status: 'PENDING', reason: `Pending – AI unavailable: ${dw.reason}`, refs: [{ file: dw.file, page: null, what: 'drawing not read yet' }] });
      continue;
    }
    if (!i.bom) {
      parts.push({ item: i, status: 'FAIL', hard: true, reason: 'drawing has members but there is no BOM', diffs: ['no BOM against the drawing'] });
      continue;
    }
    const ga = (shareCount.get(fileKey(dw.file)) ?? 0) > 1;
    const bom = structLines(i.bom).map((l) => ({ ...l, sectionKey: keyOf(l) }));
    const allRefs = dw.members.map((m) => ({ ...m, sectionKey: toKey(m.sectionKey) ?? toKey(m.section) }));
    const refs = ga
      ? allRefs.filter((r) => bom.some((b) => (r.mark && normMark(r.mark) !== '' && normMark(b.markNo) === normMark(r.mark)) || (r.sectionKey && b.sectionKey === r.sectionKey)))
      : allRefs;
    if (ga && !refs.length) {
      parts.push({ item: i, status: 'NA', reason: `not detailed on the general arrangement ${dw.file} (shared by ${shareCount.get(fileKey(dw.file))} lines)` });
      continue;
    }
    const used = new Set<number>();
    const pairs: { r: (typeof refs)[number]; b: (typeof bom)[number] | null; how: string }[] = [];
    const left: typeof refs = [];
    // 1. Same mark (when the drawing prints marks).
    for (const r of refs) {
      const b = r.mark ? bom.find((x) => !used.has(x.id) && normMark(x.markNo) === normMark(r.mark) && normMark(r.mark) !== '') : undefined;
      if (b) {
        used.add(b.id);
        pairs.push({ r, b, how: 'mark' });
      } else left.push(r);
    }
    // 2. Same section, nearest length.
    const still: typeof refs = [];
    for (const r of left) {
      const cands = bom.filter((x) => !used.has(x.id) && x.sectionKey && x.sectionKey === r.sectionKey);
      cands.sort((a, b) => Math.abs((a.lengthMm ?? 0) - (r.lengthMm ?? 0)) - Math.abs((b.lengthMm ?? 0) - (r.lengthMm ?? 0)));
      const b = cands[0];
      if (b) {
        used.add(b.id);
        pairs.push({ r, b, how: 'section' });
      } else still.push(r);
    }
    const d: string[] = [];
    const rows: Record<string, unknown>[] = [];
    const src: SourceRef[] = [];
    const where = (r: { page: number | null }) => `${dw.file}${r.page ? ` p.${r.page}` : ''}`;
    for (const { r, b, how } of pairs) {
      if (!b) continue;
      const label = `${r.mark ?? r.name} (${r.section ?? '?'})`;
      const before = d.length;
      if (r.mark && normMark(b.markNo) !== normMark(r.mark) && !(ga && how === 'section')) d.push(`mark: drawing ${r.mark}, BOM row ${b.rowNo} ${b.markNo ?? '(none)'} [${where(r)}]`);
      if (how === 'mark' && r.sectionKey && b.sectionKey !== r.sectionKey) d.push(`${label} section: drawing ${r.section}, BOM ${b.section ?? b.sectionKey ?? '–'} [${where(r)}]`);
      if (r.lengthMm !== null && b.lengthMm !== null && Math.abs(r.lengthMm - b.lengthMm) > tol) d.push(`${label} length: drawing ${r.lengthMm} mm, BOM ${b.lengthMm} mm (± ${tol} mm) [${where(r)}]`);
      if (r.lengthMm !== null && b.lengthMm === null) d.push(`${label} length: drawing ${r.lengthMm} mm, BOM blank [${where(r)}]`);
      if (!ga && r.qtyPerSet !== null && (b.qtyPerSet ?? 0) !== r.qtyPerSet) d.push(`${label} qty per set: drawing ${r.qtyPerSet}, BOM ${b.qtyPerSet ?? 'blank'} [${where(r)}]`);
      rows.push({ drawing: { mark: r.mark, section: r.section, lengthMm: r.lengthMm, qtyPerSet: r.qtyPerSet, page: r.page }, bom: { row: b.rowNo, mark: b.markNo, section: b.section, lengthMm: b.lengthMm, qtyPerSet: b.qtyPerSet }, ok: d.length === before });
      src.push({ file: dw.file, page: r.page, what: `${label}: ${r.lengthMm ?? '?'} mm x ${r.qtyPerSet ?? '?'} / set` });
    }
    for (const r of still) {
      d.push(`${r.mark ?? r.name} ${r.section ?? ''} ${r.lengthMm ?? '?'} mm x ${r.qtyPerSet ?? '?'} on the drawing, not in the BOM [${where(r)}]`);
      src.push({ file: dw.file, page: r.page, what: `${r.mark ?? r.name}: not in BOM` });
      rows.push({ drawing: { mark: r.mark, section: r.section, lengthMm: r.lengthMm, qtyPerSet: r.qtyPerSet, page: r.page }, bom: null, ok: false });
    }
    for (const b of bom.filter((x) => !used.has(x.id))) {
      d.push(`BOM row ${b.rowNo} ${b.markNo ?? ''} ${b.section ?? ''} ${b.lengthMm ?? '?'} mm x ${b.qtyPerSet ?? '?'} is not on the drawing`);
      rows.push({ drawing: null, bom: { row: b.rowNo, mark: b.markNo, section: b.section, lengthMm: b.lengthMm, qtyPerSet: b.qtyPerSet }, ok: false });
    }
    parts.push(
      d.length
        ? { item: i, status: 'FAIL', hard: true, reason: `${d.length} difference(s) between the drawing and the BOM`, diffs: d, details: { file: dw.file, rows }, refs: src }
        : { item: i, status: 'PASS', reason: `${pairs.length} member(s) match ${dw.file} (± ${tol} mm)`, details: { file: dw.file, rows }, refs: src },
    );
  }
  return fold('C4', parts, 'No fabricated item on this docket.');
}

// ---------------------------------------------------------------------------
// C5 Assembly: parts combine into the assembly; qty per set as the assembly drawing.
// ---------------------------------------------------------------------------
export function c5Assembly(inp: DocketCheckInput): CheckResult {
  const parts: Part[] = [];
  for (const i of checked(inp)) {
    if (!i.bom) continue;
    const d: string[] = [];
    const notes: string[] = [];
    const g = i.bom.groups;
    if (g.length > 1) {
      const noSets = g.filter((x) => x.sets === null);
      if (noSets.length) d.push(`set count blank for structure ${noSets.map((x) => x.name).join(', ')}`);
    }
    for (const x of g) {
      if (x.siteSets && x.sets !== null) {
        const sum = Object.values(x.siteSets).reduce((a, b) => a + (Number(b) || 0), 0);
        if (Math.abs(sum - x.sets) > 1e-6) d.push(`structure ${x.name}: site-wise sets add up to ${sum}, structure has ${x.sets}`);
      }
    }
    // A mark is one part: the same mark twice in a structure must be the same section and length.
    const seen = new Map<string, BomLineIn>();
    for (const l of structLines(i.bom)) {
      const m = normMark(l.markNo);
      if (!m) continue;
      const k = `${l.groupId ?? 0}|${m}`;
      const p = seen.get(k);
      if (p && (keyOf(p) !== keyOf(l) || p.lengthMm !== l.lengthMm)) d.push(`mark ${l.markNo} is on rows ${p.rowNo} and ${l.rowNo} with different section / length`);
      else seen.set(k, l);
    }
    const dw = i.drawing;
    const bomMarks = new Map<string, number>();
    for (const l of structLines(i.bom)) if (normMark(l.markNo)) bomMarks.set(normMark(l.markNo), (bomMarks.get(normMark(l.markNo)) ?? 0) + (l.qtyPerSet ?? 0));
    if (dw.status === 'OK' && dw.partMarks && dw.partMarks.length) {
      const pm = new Set(dw.partMarks.map(normMark));
      const noPart = [...bomMarks.keys()].filter((m) => !pm.has(m));
      const noBom = [...pm].filter((m) => !bomMarks.has(m));
      if (noPart.length) d.push(`BOM mark(s) without a part drawing: ${noPart.join(', ')}`);
      if (noBom.length) d.push(`part drawing(s) not in the BOM: ${noBom.join(', ')}`);
    } else notes.push('no part drawings generated');
    if (dw.status === 'OK' && dw.assembly && dw.assembly.length) {
      for (const a of dw.assembly) {
        const q = bomMarks.get(normMark(a.mark));
        if (q === undefined) continue; // missing marks are C4 / part-drawing differences
        if (Math.abs(q - a.qtyPerSet) > 1e-6) d.push(`mark ${a.mark}: assembly drawing ${a.qtyPerSet} per set, BOM ${q} per set`);
      }
    } else notes.push('no assembly drawing to compare qty per set');
    parts.push(
      d.length
        ? { item: i, status: 'FAIL', reason: d.join('; '), diffs: d, details: { structures: g.length, marks: bomMarks.size } }
        : { item: i, status: 'PASS', reason: `${g.length || 1} structure(s), ${bomMarks.size} mark(s) consistent${notes.length ? ` (${notes.join('; ')})` : ''}`, details: { structures: g.length, marks: bomMarks.size, notes } },
    );
  }
  return fold('C5', parts, 'No BOM on this docket.');
}

// ---------------------------------------------------------------------------
// C6 Section and weight (section master, IS, locked; never typed)
// ---------------------------------------------------------------------------
export function c6Weight(inp: DocketCheckInput): CheckResult {
  const { wtTolPct, kgmTolPct } = inp.tol;
  if (wtTolPct === null) return missingTol('C6', 'Weight tolerance (BOM_CHECK WT_TOL_PCT)');
  if (kgmTolPct === null) return missingTol('C6', 'kg/m tolerance (BOM_CHECK KGM_TOL_PCT)');
  const parts: Part[] = [];
  const shared = sharedDrawings(inp);
  for (const i of checked(inp)) {
    if (!i.bom) continue;
    const hard: string[] = [];
    const soft: string[] = [];
    let sum = 0;
    const rows: Record<string, unknown>[] = [];
    for (const l of structLines(i.bom)) {
      const k = keyOf(l);
      const m = k ? masterOrFormula(inp.sections, k) : undefined;
      if (!k) {
        hard.push(`row ${l.rowNo} ${l.markNo ?? ''}: section blank`);
        continue;
      }
      if (!m) {
        hard.push(`row ${l.rowNo} ${l.markNo ?? ''}: section ${l.section ?? k} not in the section master`);
        continue;
      }
      if (l.kgPerM !== null && l.kgPerM > 0 && pct(l.kgPerM, m.kgPerM) > kgmTolPct) soft.push(`row ${l.rowNo} ${k}: typed ${l.kgPerM} kg/m, master ${m.kgPerM} kg/m (master is used – a typed kg/m never overrides it)`);
      if (!l.lengthMm) {
        soft.push(`row ${l.rowNo} ${l.markNo ?? ''}: length blank – unit weight cannot be calculated`);
        continue;
      }
      const unit = (m.kgPerM * l.lengthMm) / 1000;
      if (l.unitWtKg !== null && l.unitWtKg > 0 && pct(l.unitWtKg, unit) > kgmTolPct) soft.push(`row ${l.rowNo} ${l.markNo ?? ''}: unit weight ${l.unitWtKg} kg typed, kg/m x length = ${fmt(unit)} kg`);
      sum += unit * (l.qtyPerSet ?? 0);
      rows.push({ row: l.rowNo, mark: l.markNo, section: k, kgPerM: m.kgPerM, locked: m.locked, lengthMm: l.lengthMm, unitWtKg: r3(unit), qtyPerSet: l.qtyPerSet });
    }
    const perSet = r3(sum);
    const refs: SourceRef[] = [];
    let given: { value: number; from: string } | null = null;
    // A general arrangement's weight is the whole structure, not this line.
    if (i.drawing.status === 'OK' && i.drawing.weightKg && (shared.get(fileKey(i.drawing.file)) ?? 0) <= 1) {
      given = { value: i.drawing.weightKg.value, from: `${i.drawing.file}${i.drawing.weightKg.page ? ` p.${i.drawing.weightKg.page}` : ''}` };
      refs.push({ file: i.drawing.file, page: i.drawing.weightKg.page, what: `weight per set ${i.drawing.weightKg.value} kg` });
    } else {
      const w = parseWeightPer(i.weightPerPiece);
      if (w && w.per === 'SET') given = { value: w.kg, from: 'enquiry line (weight per set)' };
    }
    if (given && !hard.length && pct(perSet, given.value) > wtTolPct) soft.push(`weight per set ${fmt(perSet)} kg vs ${fmt(given.value)} kg on ${given.from} (± ${wtTolPct}%)`);
    const d = [...hard, ...soft];
    parts.push(
      d.length
        ? { item: i, status: 'FAIL', hard: hard.length > 0, reason: d.join('; '), diffs: d, details: { wtPerSetKg: perSet, given, rows }, refs }
        : { item: i, status: 'PASS', reason: `${rows.length} line(s) on master kg/m, ${fmt(perSet)} kg per set${given ? ` (${given.from}: ${given.value} kg)` : ''}`, details: { wtPerSetKg: perSet, given, rows }, refs },
    );
  }
  return fold('C6', parts, 'No BOM on this docket.');
}

// ---------------------------------------------------------------------------
// C7 Quantity: sets x qty per set = BOM total; total MT vs the enquiry quantity.
// ---------------------------------------------------------------------------
export function c7Quantity(inp: DocketCheckInput): CheckResult {
  const wtTol = inp.tol.wtTolPct;
  if (wtTol === null) return missingTol('C7', 'Weight tolerance (BOM_CHECK WT_TOL_PCT)');
  const parts: Part[] = [];
  for (const i of checked(inp)) {
    if (!i.bom) continue;
    const d: string[] = [];
    for (const l of i.bom.lines.filter(inScope)) if (!(l.qtyPerSet && l.qtyPerSet > 0)) d.push(`row ${l.rowNo} ${l.markNo ?? l.description ?? ''}: qty per set blank`);
    const eu = quoteUnit(i.uom);
    // Billed weight per set (galvanised weight for a galvanised BOM).
    const per = billedKgPerSet(i, inp);
    const single = i.bom.groups.length <= 1;
    const gSets = single ? (i.bom.groups[0]?.sets ?? null) : null;
    let sets: number | null = null;
    let totalKg: number | null = null;
    let enquiryKg: number | null = null;
    if (eu === 'SET' || eu === 'NOS') {
      sets = i.qty;
      if (single && gSets !== null && i.qty !== null && Math.abs(gSets - i.qty) > 1e-6) d.push(`BOM structure has ${gSets} sets, enquiry asks ${i.qty} ${i.uom}`);
    } else if (eu === 'SQM' && i.qty !== null) {
      // Per sqm (KESCo DTR fencing): enclosures = ROUNDUP(sqm / sqm per set).
      if (i.sqmPerSet && i.sqmPerSet > 0) {
        sets = Math.ceil(i.qty / i.sqmPerSet - 1e-9);
        if (single && gSets !== null && Math.abs(gSets - sets) > 1e-6) d.push(`BOM structure has ${gSets} sets, enquiry ${i.qty} sqm / ${i.sqmPerSet} sqm per set = ${sets} sets`);
      } else d.push('enquiry per sqm: sqm per set not set on the item');
    } else if ((eu === 'KG' || eu === 'MT') && i.qty !== null) {
      enquiryKg = i.qty * (eu === 'MT' ? 1000 : 1);
      sets = single ? (gSets ?? (i.costing?.sets ?? null)) : null;
      if (sets === null && per) sets = r3(enquiryKg / per);
    }
    if (single && per !== null && sets !== null) totalKg = r3(per * sets);
    if (!single && i.costing) totalKg = i.costing.billingBasis === 'GALV' ? i.costing.galvWtKg : i.costing.blackWtKg;
    if (enquiryKg !== null && totalKg !== null && per) {
      // The enquiry tonnage may be black or galvanised weight: within tolerance of either is accepted.
      const black = single && sets !== null ? (wtPerSet(i.bom, inp.sections) ?? per) * sets : totalKg;
      const allowed = Math.max((enquiryKg * wtTol) / 100, per);
      if (Math.abs(totalKg - enquiryKg) > allowed && Math.abs(black - enquiryKg) > allowed) d.push(`BOM total ${fmt(totalKg / 1000)} MT vs enquiry ${fmt(enquiryKg / 1000)} MT (allowed ± ${fmt(allowed / 1000)} MT)`);
    }
    if (i.costing && single && sets !== null && (eu === 'SET' || eu === 'NOS') && Math.abs(i.costing.sets - sets) > 1e-6) d.push(`costing #${i.costing.id} is on ${i.costing.sets} sets, enquiry ${sets}`);
    const n = sets;
    const marks = single && n !== null ? structLines(i.bom).map((l) => ({ row: l.rowNo, mark: l.markNo, qtyPerSet: l.qtyPerSet, sets: n, total: l.qtyPerSet !== null ? r3(l.qtyPerSet * n) : null })) : [];
    if (sets === null && i.costing) sets = i.costing.sets;
    const det = { enquiry: `${i.qty ?? '?'} ${i.uom ?? ''}`.trim(), sets, wtPerSetKg: per, totalMt: totalKg !== null ? r3(totalKg / 1000) : null, enquiryMt: enquiryKg !== null ? r3(enquiryKg / 1000) : null, marks };
    parts.push(
      d.length
        ? { item: i, status: 'FAIL', reason: d.join('; '), diffs: d, details: det }
        : { item: i, status: 'PASS', reason: `${sets ?? '?'} set(s)${totalKg !== null ? ` = ${fmt(totalKg / 1000)} MT` : ''}${enquiryKg !== null ? ` vs enquiry ${fmt(enquiryKg / 1000)} MT` : ''}`, details: det },
    );
  }
  return fold('C7', parts, 'No BOM on this docket.');
}

// ---------------------------------------------------------------------------
// C8 Bought-outs per GTP: size, grade, qty per set.
// ---------------------------------------------------------------------------
const BO_RE = /\b(BOLTS?|NUTS?|WASHERS?|MESH|FOUNDATION|ANCHOR|HARDWARE|FASTENERS?|U[\s-]?BOLT|CLAMP SET)\b/i;
const GRADE_RE = /\b(4\.6|5\.6|6\.8|8\.8|10\.9)\b/;
const QTY_RE = /(\d+)\s*(?:NOS?\.?|PCS|PIECES|SETS?)\b/i;

export function c8BoughtOut(inp: DocketCheckInput): CheckResult {
  const parts: Part[] = [];
  for (const i of checked(inp)) {
    if (!i.bom) continue;
    const bo = i.bom.lines.filter((l) => (l.category === 'NUTS_BOLTS' || l.category === 'BOUGHT_OUT') && l.scope !== 'NOT_IN_SCOPE');
    const gtp = i.drawing.status === 'OK' ? i.drawing.gtp.filter((g) => BO_RE.test(`${g.item} ${g.section} ${g.specification}`)) : [];
    if (!bo.length && !gtp.length) continue;
    const d: string[] = [];
    const refs: SourceRef[] = [];
    for (const l of bo) {
      if (!(l.qtyPerSet && l.qtyPerSet > 0)) d.push(`row ${l.rowNo} ${l.description ?? l.rateKey ?? ''}: qty per set blank`);
      if (l.category === 'NUTS_BOLTS' && !nbSize(l.rateKey, l.section, l.description)) d.push(`row ${l.rowNo} ${l.description ?? ''}: bolt size (M16X40 …) not given`);
    }
    const file = i.drawing.status === 'OK' ? i.drawing.file : '';
    for (const g of gtp) {
      const text = `${g.item} ${g.section} ${g.specification}`;
      const size = nbSize(g.section, g.specification, g.item);
      const isMesh = /MESH/i.test(text);
      const hit = bo.find((l) => (size ? nbSize(l.rateKey, l.section, l.description) === size : isMesh ? /MESH/i.test(`${l.description ?? ''} ${l.rateKey ?? ''} ${l.section ?? ''}`) : false));
      refs.push({ file, page: g.page, what: `GTP: ${g.item} ${g.section}`.trim() });
      if (!size && !isMesh) continue; // a GTP row without a size cannot be matched; listed as a reference only
      if (!hit) {
        d.push(`GTP ${g.item} ${size ?? g.section} not in the BOM [${file}${g.page ? ` p.${g.page}` : ''}]`);
        continue;
      }
      const grade = text.match(GRADE_RE)?.[1];
      if (grade && !`${hit.description ?? ''} ${hit.rateKey ?? ''} ${hit.section ?? ''}`.includes(grade)) d.push(`${size ?? g.item}: GTP grade ${grade}, BOM row ${hit.rowNo} has no grade ${grade}`);
      const q = g.specification.match(QTY_RE)?.[1] ?? g.section.match(QTY_RE)?.[1];
      if (q && hit.qtyPerSet !== Number(q)) d.push(`${size ?? g.item}: GTP ${q} per set, BOM ${hit.qtyPerSet ?? 'blank'} per set`);
    }
    const note = gtp.length ? `${gtp.length} GTP bought-out row(s) compared` : 'no GTP to compare – sizes and quantities checked only';
    parts.push(d.length ? { item: i, status: 'FAIL', reason: d.join('; '), diffs: d, refs, details: { lines: bo.length, gtpRows: gtp.length } } : { item: i, status: 'PASS', reason: `${bo.length} bought-out line(s); ${note}`, refs, details: { lines: bo.length, gtpRows: gtp.length } });
  }
  return fold('C8', parts, 'No bought-outs (bolts, nuts, washers, mesh …) in the BOMs or GTPs.');
}

// ---------------------------------------------------------------------------
// C9 Galvanising: zinc pick-up by section (item 26, same function as the costing); GI weight = black x (1 + zinc %).
// ---------------------------------------------------------------------------
export function c9Galv(inp: DocketCheckInput): CheckResult {
  const parts: Part[] = [];
  const wtTol = inp.tol.wtTolPct ?? 0;
  for (const i of checked(inp)) {
    if (!i.bom) continue;
    if (i.finish !== 'HDG' && !i.bom.galvanised) continue;
    if (!structLines(i.bom).length && i.finish === 'HDG' && i.bom.galvanised) continue; // nuts & bolts / bought-outs only: no zinc on the BOM weight
    const d: string[] = [];
    if (i.finish === 'HDG' && !i.bom.galvanised) d.push('line is galvanised but the BOM is not costed galvanised');
    if (i.bom.galvanised && i.bom.billingBasis !== 'GALV') d.push('galvanised BOM billed on the black weight – must be the galvanised weight');
    let black = 0;
    let gi = 0;
    const rows: Record<string, unknown>[] = [];
    let weighable = true;
    for (const l of structLines(i.bom)) {
      const k = keyOf(l);
      const m = k ? masterOrFormula(inp.sections, k) : undefined;
      if (!m || !l.lengthMm || !l.qtyPerSet) {
        weighable = false;
        continue;
      }
      const t = sectionThickness(k);
      const z = pickupOfLine(k, m.kgPerM, inp.tol, i.bom.galvSpec);
      if (!z) {
        d.push(`zinc pick-up for ${k} cannot be worked out: no coating mass / ZINC_PCT in the costing master`);
        continue;
      }
      const b = (m.kgPerM * l.lengthMm * l.qtyPerSet) / 1000;
      black += b;
      gi += b * (1 + z.pct / 100);
      rows.push({ row: l.rowNo, section: k, thicknessMm: t, zincPct: r2(z.pct), zincFrom: z.source === 'FLAT' ? 'ZINC_PCT DEFAULT (flat)' : z.basis, blackKg: r3(b), giKg: r3(b * (1 + z.pct / 100)) });
    }
    const tot = bomTotals(i, inp);
    if (i.costing && weighable && tot && tot.black > 0 && i.costing.galvWtKg > 0) {
      if (pct(i.costing.galvWtKg, tot.gi) > wtTol) d.push(`costing #${i.costing.id} GI weight ${fmt(i.costing.galvWtKg)} kg, BOM black ${fmt(tot.black)} + zinc = ${fmt(tot.gi)} kg – re-cost`);
    }
    parts.push(
      d.length
        ? { item: i, status: 'FAIL', reason: d.join('; '), diffs: d, details: { blackKgPerSet: r3(black), giKgPerSet: r3(gi), rows } }
        : { item: i, status: 'PASS', reason: `GI weight ${fmt(gi)} kg/set (black ${fmt(black)} + zinc pick-up by section)`, details: { blackKgPerSet: r3(black), giKgPerSet: r3(gi), rows } },
    );
  }
  return fold('C9', parts, 'No galvanised line on this docket.');
}

// ---------------------------------------------------------------------------
// C10 History: last approved BOM of the same item / utility / state.
// ---------------------------------------------------------------------------
export function c10History(inp: DocketCheckInput): CheckResult {
  const lim = inp.tol.histWtPct;
  if (lim === null) return missingTol('C10', 'History weight limit (BOM_CHECK HIST_WT_PCT)');
  const parts: Part[] = [];
  for (const i of checked(inp)) {
    if (!i.bom) continue;
    const h = i.history;
    if (!h) {
      parts.push({ item: i, status: 'NA', reason: 'no earlier approved BOM of this item for the same utility / state' });
      continue;
    }
    const d: string[] = [];
    const per = wtPerSet(i.bom, inp.sections);
    const multi = i.bom.groups.length > 1 || h.structures > 1;
    // The weight per set of a mixed BOM is not one structure's weight: compare the marks only.
    if (!multi && per !== null && h.wtPerSetKg) {
      const p = pct(per, h.wtPerSetKg);
      if (p > lim) d.push(`weight per set ${fmt(per)} kg vs ${fmt(h.wtPerSetKg)} kg on ${h.docketNo ?? 'earlier'} BOM #${h.bomId} (${fmt(p, 1)}% > ${lim}%)`);
    }
    const now = new Set(structLines(i.bom).map((l) => normMark(l.markNo)).filter(Boolean));
    const was = new Set(h.marks.map(normMark).filter(Boolean));
    if (now.size && was.size) {
      const added = [...now].filter((m) => !was.has(m));
      const removed = [...was].filter((m) => !now.has(m));
      if (added.length) d.push(`marks added vs ${h.docketNo ?? 'earlier'}: ${added.join(', ')}`);
      if (removed.length) d.push(`marks removed vs ${h.docketNo ?? 'earlier'}: ${removed.join(', ')}`);
    }
    const det = { compareWith: { bomId: h.bomId, docketNo: h.docketNo, level: h.level, wtPerSetKg: h.wtPerSetKg }, wtPerSetKg: per };
    parts.push(d.length ? { item: i, status: 'FAIL', reason: d.join('; '), diffs: d, details: det } : { item: i, status: 'PASS', reason: `same marks, weight within ${lim}% of ${h.docketNo ?? ''} BOM #${h.bomId} (${h.level})`, details: det });
  }
  return fold('C10', parts, 'No BOM on this docket.');
}

// ---------------------------------------------------------------------------
// C11 Supply lengths above 7 m: Fail-soft (goes to Puja, not a hard block).
// ---------------------------------------------------------------------------
export function c11Lengths(inp: DocketCheckInput): CheckResult {
  const max = inp.tol.maxSupplyMm;
  if (max === null) return missingTol('C11', 'Maximum supply length (plan settings)');
  const parts: Part[] = [];
  for (const i of checked(inp)) {
    if (!i.bom) continue;
    const long = structLines(i.bom).filter((l) => (l.lengthMm ?? 0) > max);
    parts.push(
      long.length
        ? { item: i, status: 'FAIL', reason: `${long.length} member(s) longer than ${max / 1000} m – full-length member, transport: confirm`, diffs: long.map((l) => `row ${l.rowNo} ${l.markNo ?? ''} ${l.section ?? ''} ${l.lengthMm} mm > ${max} mm (full-length member / transport)`), details: { rows: long.map((l) => ({ row: l.rowNo, mark: l.markNo, lengthMm: l.lengthMm })) } }
        : { item: i, status: 'PASS', reason: `all members up to ${max / 1000} m` },
    );
  }
  return fold('C11', parts, 'No BOM on this docket.');
}

// ---------------------------------------------------------------------------
// C12 Costing sanity: rate per kg within the band of the last N months' offers; VA >= minimum.
// ---------------------------------------------------------------------------
export function c12Costing(inp: DocketCheckInput): CheckResult {
  const { minVaPct, rateBandPct, rateBandMonths } = inp.tol;
  if (minVaPct === null) return missingTol('C12', 'Minimum VA % (MIN_VA_PCT)');
  if (rateBandPct === null || rateBandMonths === null) return missingTol('C12', 'Rate band (BOM_CHECK RATE_BAND_PCT / RATE_BAND_MONTHS)');
  const parts: Part[] = [];
  for (const i of checked(inp)) {
    const c = i.costing;
    const va = c ? c.vaPct : (i.manualVa?.vaPct ?? null);
    // A costing of nuts & bolts / bought-outs only has no structure Rs/kg (0): band not applicable.
    const perKg0 = c ? c.sellPerKg : (i.manualVa?.ratePerKg ?? null);
    const perKg = perKg0 !== null && perKg0 > 0 ? perKg0 : null;
    if (va === null && perKg0 === null) {
      parts.push({ item: i, status: 'NA', reason: 'not costed yet' });
      continue;
    }
    const d: string[] = [];
    const notes: string[] = [];
    if (va !== null && va < minVaPct - 1e-9) d.push(`VA ${fmt(va, 2)}% below the minimum ${minVaPct}%`);
    const b = i.rateBand;
    if (perKg !== null && b && b.n > 0) {
      const lo = r2(b.min * (1 - rateBandPct / 100));
      const hi = r2(b.max * (1 + rateBandPct / 100));
      if (perKg < lo || perKg > hi) d.push(`Rs ${fmt(perKg, 2)}/kg outside the band Rs ${lo} – ${hi}/kg (${b.n} offer(s) of this item in the last ${rateBandMonths} months, ± ${rateBandPct}%)`);
    } else if (perKg === null) notes.push('no structure Rs/kg (nuts & bolts / bought-outs only) – band not checked');
    else notes.push(`no offer of this item in the last ${rateBandMonths} months – band not checked`);
    const det = { source: c ? `costing #${c.id}${c.applied ? ' (applied)' : ''}` : 'manual price', vaPct: va, sellPerKg: perKg, band: b };
    parts.push(d.length ? { item: i, status: 'FAIL', reason: d.join('; '), diffs: d, details: det } : { item: i, status: 'PASS', reason: `VA ${va !== null ? fmt(va, 2) : '?'}%, Rs ${perKg !== null ? fmt(perKg, 2) : '?'}/kg${notes.length ? ` (${notes.join('; ')})` : ''}`, details: det });
  }
  return fold('C12', parts, 'No fabricated item on this docket.');
}

export const RULES: Record<CheckCode, (inp: DocketCheckInput) => CheckResult> = {
  C1: c1Scope,
  C2: c2Finish,
  C3: c3Unit,
  C4: c4Drawing,
  C5: c5Assembly,
  C6: c6Weight,
  C7: c7Quantity,
  C8: c8BoughtOut,
  C9: c9Galv,
  C10: c10History,
  C11: c11Lengths,
  C12: c12Costing,
};

/** All twelve checks; a rule that throws is a FAIL with the error (never a silent pass). */
export function runChecks(inp: DocketCheckInput): CheckResult[] {
  return (Object.keys(RULES) as CheckCode[]).map((code) => {
    try {
      return RULES[code](inp);
    } catch (e) {
      return { code, title: CHECK_TITLE[code], status: 'FAIL' as const, hardFail: false, reason: `check could not run: ${(e as Error).message}`, diffs: [`check error: ${(e as Error).message}`], details: {}, sourceRefs: [] };
    }
  });
}
