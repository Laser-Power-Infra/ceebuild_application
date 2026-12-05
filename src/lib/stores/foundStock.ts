// Stock found within the premises (Puja 05-12-2026): "section type m only full bar, off stock as option h – instead
// kis production stage pr h wo mention hone se btr hoga"; "bulk upload feature with template download option bhi
// chahie". The stage replaces the old Cut / Uncut choice: Full bar and Cut stay RM store stock; any later stage is a
// semi-finished piece (stage done + stages left), Finished = finished product. Pure rules (tests/foundStock.test.ts).

import { WIP_STAGES, type WipStage } from './wip';

export type FoundStage = 'UNCUT' | 'CUT' | Exclude<WipStage, 'CUTTING'> | 'FINISHED';
export const FOUND_STAGES: { key: FoundStage; label: string; hi: string }[] = [
  { key: 'UNCUT', label: 'Full bar (uncut)', hi: 'पूरा बार (बिना कटा)' },
  { key: 'CUT', label: 'Cut (offcut / piece)', hi: 'कटा (टुकड़ा)' },
  ...WIP_STAGES.filter((s) => s.key !== 'CUTTING').map((s) => ({ key: s.key as Exclude<WipStage, 'CUTTING'>, label: `${s.label} done`, hi: `${s.label} हो चुका` })),
  { key: 'FINISHED', label: 'Finished product', hi: 'तैयार माल' },
];
export const isRmStage = (s: FoundStage) => s === 'UNCUT' || s === 'CUT';

/** Stage from a cell / form value: the key, the label, or common words (full bar, offcut, punched, bent, welded …). */
export function foundStageOf(v: unknown): FoundStage | null {
  const t = String(v ?? '').trim().toUpperCase();
  if (!t) return null;
  const exact = FOUND_STAGES.find((s) => s.key === t || s.label.toUpperCase() === t);
  if (exact) return exact.key;
  if (/UNCUT|FULL/.test(t)) return 'UNCUT';
  if (/FINISH|READY|FG\b/.test(t)) return 'FINISHED';
  if (/PACK/.test(t)) return 'PACKING';
  if (/INSPECT/.test(t)) return 'INSPECTION';
  if (/PAINT/.test(t)) return 'PAINTING';
  if (/GALV|\bGI\b|HDG/.test(t)) return 'GALVANISING';
  if (/MARK|STAMP/.test(t)) return 'MARKING';
  if (/THREAD/.test(t)) return 'THREADING';
  if (/WELD/.test(t)) return 'WELDING';
  if (/BEND|BENT|FORM/.test(t)) return 'BENDING';
  if (/NOTCH/.test(t)) return 'NOTCHING';
  if (/PUNCH|DRILL|HOL/.test(t)) return 'HOLING';
  if (/CUT|OFF ?CUT|OFF ?STOCK|PIECE/.test(t)) return 'CUT';
  return null;
}

export interface FoundRow {
  row: number;
  section: string;
  lengthMm: number | null;
  pcs: number | null;
  stageRaw: string;
  stage: FoundStage | null;
  location: string | null;
  markNo: string | null;
  note: string | null;
}
type Col = 'section' | 'lengthMm' | 'pcs' | 'stage' | 'location' | 'markNo' | 'note';
const HEAD: [Col, RegExp][] = [
  ['section', /^(section|size|section\s*size|item|material)$/i],
  ['lengthMm', /^(length|length\s*\(?mm\)?|length\s*mm|len)$/i],
  ['pcs', /^(pcs|qty|nos|pieces|quantity)$/i],
  ['stage', /^(stage|production\s*stage|stage\s*done|type|section\s*type|cut\s*\/\s*uncut|condition)$/i],
  ['location', /^(location|where\s*found|place)$/i],
  ['markNo', /^(mark|mark\s*no\.?|part\s*mark)$/i],
  ['note', /^(remarks?|note|notes)$/i],
];
const txt = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim() || null;
const num = (v: unknown) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v ?? '').replace(/,/g, '').trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

export const FOUND_TEMPLATE_HEAD = ['Section', 'Length mm', 'Pcs', 'Stage', 'Where found', 'Mark', 'Remark'];

/** Sheet rows -> found-stock rows; header = first row (within 15) naming Section, Length and Pcs. */
export function parseFoundSheet(rows: unknown[][]): FoundRow[] {
  let hi = -1;
  let map: Partial<Record<Col, number>> = {};
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const m: Partial<Record<Col, number>> = {};
    (rows[i] ?? []).forEach((c, j) => {
      const t = String(c ?? '').replace(/\s+/g, ' ').replace(/[*:]+$/, '').trim();
      for (const [k, re] of HEAD) if (m[k] === undefined && re.test(t)) m[k] = j;
    });
    if (m.section !== undefined && m.lengthMm !== undefined && m.pcs !== undefined) {
      hi = i;
      map = m;
      break;
    }
  }
  if (hi < 0) throw new Error(`Header row not found – use the template columns: ${FOUND_TEMPLATE_HEAD.join(', ')}.`);
  const out: FoundRow[] = [];
  for (let i = hi + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const get = (k: Col) => (map[k] === undefined ? null : r[map[k]!]);
    const section = txt(get('section')) ?? '';
    const lengthMm = num(get('lengthMm'));
    const pcs = num(get('pcs'));
    if (!section && lengthMm === null && pcs === null) continue;
    if (/^(total|grand total)\b/i.test(section)) continue;
    const stageRaw = txt(get('stage')) ?? '';
    out.push({ row: i + 1, section: section.toUpperCase(), lengthMm, pcs, stageRaw, stage: foundStageOf(stageRaw), location: txt(get('location')), markNo: txt(get('markNo'))?.toUpperCase() ?? null, note: txt(get('note')) });
  }
  return out;
}

/** Problems of one row (empty = OK). Same limits as the form. */
export function foundRowProblems(r: Pick<FoundRow, 'section' | 'lengthMm' | 'pcs' | 'stage' | 'stageRaw'>): string[] {
  const p: string[] = [];
  if (!r.section) p.push('Section missing');
  if (r.lengthMm === null || r.lengthMm < 100 || r.lengthMm > 20000) p.push('Length must be 100 – 20000 mm');
  if (r.pcs === null || !Number.isInteger(r.pcs) || r.pcs < 1) p.push('Pcs must be a whole number above 0');
  if (!r.stage) p.push(r.stageRaw ? `Stage "${r.stageRaw}" not understood` : 'Stage missing (Full bar / Cut / Punched … / Finished)');
  return p;
}
