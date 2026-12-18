import { markKey, norm } from './mapping';

// Rule 264 (Puja 18-12-2026, UPCL NC26Y-00016 IND-10-3): "ये हर बार क्यों करना पड़ेगा? ऐप में कनेक्ट करो … डिपार्टमेंट की
// अप्रूव की हुई ड्राइंग बाय डिफ़ॉल्ट वहाँ लगाओ और उसके अगेंस्ट में पार्ट ड्राइंग ऑटोमेटेड करो". A BOM mark without a part
// drawing takes, by itself, what the app already holds for the same part:
//   1. drawing details (holes / bends / welds) of the SAME mark with the same section and cut length on another order of
//      the same docket, else of the same client – copied onto this order, then the part drawing is generated;
//   2. else the drawing details of another mark of the same section + cut length, only when every such mark has the
//      same details (one geometry – identical part);
//   3. else the legacy shop drawing (WorkOnGrid / AppSheet, legacy_file_downloads) of the same mark on a project of the
//      same client – filed as the mark's part drawing ("Legacy drawing – old order").
// Nothing is guessed: a mark with no source stays "hole drawing awaited". Pure rules here; server side in
// src/modules/drawingmap/server/defaultDrawings.ts.

export interface DdFeature {
  kind: string;
  positions: string | null;
  diaMm: string | null;
  offsetMm: string | null;
  face: string | null;
  count: number | null;
  bendAngle: string | null;
  bendRadius: string | null;
  weldType: string | null;
  weldSize: string | null;
  weldLength: string | null;
  weldPitch: string | null;
}

export interface DdCandidate {
  orderId: number;
  po: string;
  sameDocket: boolean;
  mark: string;
  sectionKey: string | null;
  lengthMm: number | null;
  features: DdFeature[];
}

export interface DdLegacy {
  id: number;
  legacyId: string;
  project: string | null;
  mark: string | null;
  saveAs: string;
}

export interface DdNeed {
  mark: string;
  sectionKey: string | null;
  lengthMm: number | null;
}

export type DdPick =
  | { kind: 'FEATURES'; from: DdCandidate; how: 'SAME_MARK' | 'SAME_GEOMETRY'; why: string }
  | { kind: 'LEGACY'; from: DdLegacy; why: string }
  | { kind: 'NONE'; why: string };

/** One string per feature set (order of rows ignored) – two marks are the same part only when these are equal. */
export function featureSignature(fs: DdFeature[]): string {
  const n = (v: string | number | null) => (v === null || v === undefined || v === '' ? '' : String(Number(v) === Number(v) && String(v).trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : String(v).trim().toUpperCase()));
  return fs
    .map((f) => [f.kind, String(f.positions ?? '').replace(/\s+/g, ''), n(f.diaMm), n(f.offsetMm), norm(f.face), n(f.count), n(f.bendAngle), n(f.bendRadius), norm(f.weldType), n(f.weldSize), n(f.weldLength), n(f.weldPitch)].join('~'))
    .sort()
    .join('|');
}

const sameSection = (a: string | null, b: string | null) => !!a && !!b && norm(a).replace(/\s+/g, '') === norm(b).replace(/\s+/g, '');

/** The default source of one mark (see the header). Candidates without features are ignored. */
export function pickDefaultDrawing(need: DdNeed, cands: DdCandidate[], legacy: DdLegacy[]): DdPick {
  const withF = cands.filter((c) => c.features.length > 0 && sameSection(c.sectionKey, need.sectionKey) && c.lengthMm != null && c.lengthMm === need.lengthMm);
  const order = (a: DdCandidate, b: DdCandidate) => Number(b.sameDocket) - Number(a.sameDocket) || b.orderId - a.orderId;
  const same = withF.filter((c) => norm(c.mark) === norm(need.mark) || (!!markKey(need.mark) && markKey(c.mark) === markKey(need.mark))).sort(order);
  if (same.length) {
    const c = same[0];
    return { kind: 'FEATURES', from: c, how: 'SAME_MARK', why: `same mark ${c.mark} (${need.sectionKey}, ${need.lengthMm} mm) on ${c.po}${c.sameDocket ? ' – same docket' : ' – same client'}` };
  }
  const sigs = new Set(withF.map((c) => featureSignature(c.features)));
  if (withF.length && sigs.size === 1) {
    const c = [...withF].sort(order)[0];
    return { kind: 'FEATURES', from: c, how: 'SAME_GEOMETRY', why: `same section and cut length as ${c.mark} on ${c.po} (${withF.length === 1 ? 'the only such part' : `all ${withF.length} such parts identical`})` };
  }
  const lg = legacy.filter((l) => !!l.mark && (norm(l.mark) === norm(need.mark) || (!!markKey(need.mark) && markKey(l.mark) === markKey(need.mark))));
  if (lg.length) {
    const l = [...lg].sort((a, b) => b.id - a.id)[0];
    return { kind: 'LEGACY', from: l, why: `legacy drawing ${l.saveAs} (project ${l.project ?? '–'}, mark ${l.mark})` };
  }
  if (withF.length) return { kind: 'NONE', why: `${withF.length} parts of the same section and length on other orders have different holes – not copied` };
  return { kind: 'NONE', why: 'no drawing details of this part on another order of the docket / client, and no legacy drawing of the mark' };
}

/** Legacy project of the same client: the legacy project text equals the project of one of the client's orders. */
export const normProject = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
