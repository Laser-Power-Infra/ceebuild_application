// Backward mapping of the S6 AD report (Puja 05-12-2026: "backward mapping has to be done – only then we shall be
// able to identify the difference"). S6 = the weighed challan registers of the old Ceebuild office sheet:
//   OUT          outward challans: GI-out to galvanisers, job work, dispatch to the client, scrap, zinc issues
//   IN-OUT       inward: purchases (GRN), GI / job-work received
//   Consumption  per outward challan (from 01-04-2025): raw material weight and scrap the sheet booked
// Each challan is tied back to the S1 movement rows with the same challan no. (marks, order, section via the item
// master); what S1 does not explain is split by the sections named in the description. Pure; tests in
// tests/s6Map.test.ts; loaded by scripts/legacy_history.ts step 11b into lg_s6_movement.

import { sectionSig } from '@/lib/finance/reconcile';

export type S6Type = 'GI_OUT' | 'JOB_OUT' | 'DISPATCH_GI' | 'DISPATCH_BLACK' | 'SCRAP_SALE' | 'ZINC_ISSUE' | 'PURCHASE' | 'GI_IN' | 'JOB_IN' | 'OTHER';

/** Output that leaves the fabrication shop for good as black steel (mass balance): GI-out + black dispatch. */
export const BLACK_OUTPUT: readonly S6Type[] = ['GI_OUT', 'DISPATCH_BLACK'];

/** Challan no. as a match key: upper case, no spaces / dots, one separator, "2025-26" → "25-26". */
export function challanKey(v: string | null | undefined): string {
  return String(v ?? '')
    .toUpperCase()
    .replace(/\b20(\d{2})\s*[-/]\s*(?:20)?(\d{2})\b/g, '$1-$2')
    .replace(/[\s.]+/g, '')
    .replace(/[\\_]+/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/|\/$/g, '');
}

/** Trailing serial of a challan no. ("CB/CHALLAN/25-26/177" → 177), for the date + serial fallback. */
export function challanSerial(v: string | null | undefined): number | null {
  const m = challanKey(v).match(/(\d+)$/);
  return m ? Number(m[1]) : null;
}

const FAMILY_LABEL: Record<string, string> = { ISA: 'ANGLE', ISMC: 'CHANNEL', ISMB: 'BEAM', FLAT: 'FLAT', PLATE: 'PLATE', ROUND: 'ROUND', PIPE: 'PIPE', SQUARE: 'SQUARE' };

/**
 * Sections named in a free-text description, in order, family carried to the next size when left out
 * ("MS FLAT 45X5 & 50X10, MS CHANNEL 100X50 & 75X40" → FLAT 45x5, FLAT 50x10, ISMC 100x50, ISMC 75x40). Inch sizes
 * (40") and counts ("1455 NOS", "QTY-1000") are not section sizes. A family without a size gives "<family> ?".
 */
export function sectionsInText(desc: string | null | undefined): string[] {
  const t = String(desc ?? '')
    .toUpperCase()
    .replace(/\(\s*\d+\s*(?:NOS?|PCS|SETS?)\s*\)/g, ' ')
    .replace(/\b(?:QTY|QUANTITY)\s*[-:.]?\s*\d+\s*(?:NOS?|PCS)?/g, ' ')
    .replace(/\d+\s*[-]?\s*(?:NOS?|PCS|SETS?)\b/g, ' ')
    .replace(/\b(?:NOS?|PCS)\s*[-:.]?\s*\d+/g, ' ')
    .replace(/\d+(?:\.\d+)?\s*(?:"|''|INCH)/g, ' ')
    .replace(/\bM\.\s*S\.?/g, 'MS ');
  const parts = t.split(/,|&|\+|;|\bAND\b/);
  const out: string[] = [];
  let carry: string | null = null;
  for (const p of parts) {
    const sig = sectionSig(p);
    const fam = sig.family ?? carry;
    if (sig.family) carry = sig.family;
    if (!fam) continue;
    // Only the first size group is the section ("50×5--1450mm": 1450 is the length).
    const grp = p.match(/\d+(?:\.\d+)?(?:\s*[X×*]\s*\d+(?:\.\d+)?)*/)?.[0];
    const dims = grp ? (grp.match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter((n) => n > 0) : [];
    const key = dims.length ? `${fam} ${dims.join('x')}` : sig.family ? `${fam} ?` : null;
    if (key && !out.includes(key)) out.push(key);
  }
  // "ANGLE ?" next to a sized angle adds nothing.
  return out.filter((k) => !(k.endsWith(' ?') && out.some((o) => o !== k && o.startsWith(k.slice(0, -1)))));
}

export const familyLabel = (bucket: string) => {
  const [f, ...rest] = bucket.split(' ');
  return `${FAMILY_LABEL[f] ?? f} ${rest.join(' ')}`.trim();
};

export interface PartyKind { types: string[]; vendorTypes: string[] }

const isCustomer = (name: string, p: PartyKind | null) => p?.types.includes('Customer') || /LASER\s*POWER/i.test(name);

/** Type of an OUT row from its party (party master types) and description. */
export function classifyOut(party: string, desc: string, p: PartyKind | null): { type: S6Type; why: string } {
  const d = desc.toUpperCase();
  if (/SCRAP/.test(d)) return { type: 'SCRAP_SALE', why: 'description says scrap' };
  if (/ZINC/.test(d)) return { type: 'ZINC_ISSUE', why: 'zinc issued to the galvaniser' };
  if (isCustomer(party, p)) return /GALVAN|\bGI\b|H\.?D\.?G|HOT\s*DIP/.test(d) ? { type: 'DISPATCH_GI', why: 'to the client, galvanised' } : { type: 'DISPATCH_BLACK', why: 'to the client, black / not marked galvanised' };
  if (p && (p.types.some((t) => /galvan/i.test(t)) || p.vendorTypes.includes('GALVANISER'))) return { type: 'GI_OUT', why: 'party is a galvaniser' };
  if (p && (p.types.some((t) => /job work|anil/i.test(t)) || p.vendorTypes.includes('JOB_WORKER'))) return { type: 'JOB_OUT', why: 'party is a job worker' };
  return { type: 'OTHER', why: p ? 'party type does not say galvaniser / job worker / client' : 'party not in the party master' };
}

/** Type of an IN-OUT (inward) row. */
export function classifyIn(party: string, desc: string, p: PartyKind | null): { type: S6Type; why: string } {
  const d = desc.toUpperCase();
  if (p && (p.types.some((t) => /galvan/i.test(t)) || p.vendorTypes.includes('GALVANISER'))) return { type: 'GI_IN', why: 'from a galvaniser' };
  if (p && (p.types.some((t) => /job work|anil/i.test(t)) || p.vendorTypes.includes('JOB_WORKER'))) return { type: 'JOB_IN', why: 'from a job worker' };
  if (sectionsInText(d).length) return { type: 'PURCHASE', why: 'steel section received' };
  return { type: 'OTHER', why: 'not steel / party type not known' };
}

export interface S1Line { challanKey: string; serial: number | null; date: string | null; markNo: string | null; sectionKey: string | null; kgStd: number | null; kgLegacy: number | null; lgOrderId: number | null }
export interface S6Mapped {
  s1Rows: number;
  s1Kg: number;
  marks: string[];
  lgOrderIds: number[];
  /** kg per section bucket: from S1 where it explains the challan, the rest split over the sections in the text. */
  bySection: Record<string, number>;
  status: 'MAPPED_S1' | 'PARTLY_S1' | 'SECTION_FROM_TEXT' | 'MIXED_TEXT' | 'UNMAPPED';
  note: string | null;
}

/**
 * One S6 challan tied back to the S1 movement lines of the same challan (key, else same date + serial). S1 kg (standard
 * kg, else the legacy kg) is booked to the S1 sections; the weighed kg S1 does not cover goes to the sections in the
 * description (evenly when several and no S1 split – flagged).
 */
export function mapChallan(row: { challanNo: string; date: string | null; kg: number; desc: string }, s1: S1Line[], sectionOf: (k: string | null) => string | null): S6Mapped {
  const key = challanKey(row.challanNo);
  const ser = challanSerial(row.challanNo);
  let lines = key ? s1.filter((l) => l.challanKey === key) : [];
  if (!lines.length && ser !== null && row.date) lines = s1.filter((l) => l.serial === ser && l.date === row.date);
  const bySection: Record<string, number> = {};
  const add = (k: string, kg: number) => (bySection[k] = Math.round(((bySection[k] ?? 0) + kg) * 10) / 10);
  let s1Kg = 0;
  for (const l of lines) {
    const kg = l.kgStd ?? l.kgLegacy ?? 0;
    s1Kg += kg;
    add(sectionOf(l.sectionKey) ?? 'UNKNOWN SECTION', kg);
  }
  s1Kg = Math.round(s1Kg * 10) / 10;
  const rest = Math.round((row.kg - s1Kg) * 10) / 10;
  const text = sectionsInText(row.desc);
  let status: S6Mapped['status'];
  let note: string | null = null;
  if (lines.length && Math.abs(rest) <= Math.max(1, row.kg * 0.02)) status = 'MAPPED_S1';
  else if (lines.length) {
    status = 'PARTLY_S1';
    note = `S1 explains ${s1Kg} of ${row.kg} kg`;
    if (rest > 0) {
      const tgt = text.length ? text : ['UNKNOWN SECTION'];
      for (const k of tgt) add(k, rest / tgt.length);
    }
  } else if (text.length === 1) {
    status = 'SECTION_FROM_TEXT';
    add(text[0], row.kg);
  } else if (text.length > 1) {
    status = 'MIXED_TEXT';
    note = `No S1 lines; ${row.kg} kg split evenly over ${text.length} sections named (${text.join(', ')}) – no weights per section`;
    for (const k of text) add(k, row.kg / text.length);
  } else {
    status = 'UNMAPPED';
    note = 'No S1 lines and no section in the description';
    add('UNKNOWN SECTION', row.kg);
  }
  return { s1Rows: lines.length, s1Kg, marks: [...new Set(lines.map((l) => l.markNo).filter((x): x is string => !!x))], lgOrderIds: [...new Set(lines.map((l) => l.lgOrderId).filter((x): x is number => x !== null))], bySection, status, note };
}

/** Legacy number: "4,48,748.30" → 448748.3; blank / text → null. */
export function legacyAmount(v: string | null | undefined): number | null {
  const t = String(v ?? '').replace(/[,\s₹]/g, '').replace(/\.$/, '');
  if (!t || !/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}
