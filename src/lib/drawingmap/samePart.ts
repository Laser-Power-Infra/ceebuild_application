// Same part on another approved drawing of the order (Puja 19-12-2026, Lanarsy PO 112 / CEE-000532).
// The client's structure drawings repeat one part under one mark with the same section and cut length (e.g. 910
// BELTING ANGLE-A L50X50X6 × 1737 on HT-025 … HT-029). When holes / slots / bends were read (approved sheet, or the
// earlier part drawing – REFERENCE) for that part on ONE drawing only, the other drawings' per-mark sheets stayed
// "holes not captured". A mark with no drawn feature of its own takes them from the same part: same mark, same
// section key, same cut length, another approved drawing of the same order. Every copied row is REFERENCE and TO
// CONFIRM with the source in its note ("same part as <drawing>/<mark>"); never across different marks, sections or
// lengths, and nothing when the candidates disagree (holes / slots differ) – then it stays "holes not captured".
// Pure (tests/samePart.test.ts).

export interface SamePartRow {
  drawingId: number | null;
  drawingNo: string | null;
  /** Approved-drawing mark of the BOM line (normalised). */
  dmark: string;
  sectionKey: string | null;
  lengthMm: number | null;
}

export interface SamePartFeature {
  drawingId: number | null;
  markNo: string | null;
  kind: string;
  source: string | null;
  positions: unknown;
  diaMm: unknown;
  note?: string | null;
  toConfirm?: boolean;
}

/** Kinds that make a part drawing more than a plain cut bar. */
export const SAME_PART_KINDS = new Set(['HOLE', 'SLOT', 'BEND', 'NOTCH', 'FISHTAIL', 'WELD']);
const DRAWN = new Set(['DRAWING', 'REFERENCE']);
const norm = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
/** Positions as numbers: an array, or text such as "50, 300" / "50|300". */
const posList = (v: unknown): (number | null)[] => (Array.isArray(v) ? v.map(num) : typeof v === 'string' ? v.split(/[^0-9.]+/).filter(Boolean).map(Number) : [num(v)]);

/** Features of one candidate row (its drawing, its mark or "<mark>-<length>"). */
function featsOf<F extends SamePartFeature>(r: SamePartRow, feats: F[]): F[] {
  const keys = new Set([r.dmark, r.lengthMm ? `${r.dmark}-${r.lengthMm}` : r.dmark]);
  return feats.filter((f) => f.drawingId === r.drawingId && keys.has(norm(f.markNo)) && DRAWN.has(String(f.source)) && SAME_PART_KINDS.has(f.kind));
}

/** Holes / slots as a comparable text (kind + dia + positions). */
function signature(fs: SamePartFeature[]): string {
  return fs
    .filter((f) => f.kind === 'HOLE' || f.kind === 'SLOT')
    .map((f) => `${f.kind}:${num(f.diaMm) ?? '?'}:${posList(f.positions).join('/')}`)
    .sort()
    .join('|');
}

export interface SamePartPick<F> {
  features: F[];
  /** "same part as HT-029/910" – null when nothing was taken. */
  from: string | null;
  why: string;
}

export function samePartFeatures<F extends SamePartFeature>(me: SamePartRow, rows: SamePartRow[], feats: F[]): SamePartPick<F> {
  if (!me.sectionKey || !me.lengthMm || !me.dmark) return { features: [], from: null, why: 'section / cut length / mark missing' };
  const cands = rows.filter(
    (r) => r.drawingId !== null && r.drawingId !== me.drawingId && r.dmark === me.dmark && r.sectionKey === me.sectionKey && r.lengthMm === me.lengthMm,
  );
  const seen = new Set<number>();
  const withFeats: { r: SamePartRow; fs: F[] }[] = [];
  for (const r of cands) {
    if (seen.has(r.drawingId!)) continue;
    seen.add(r.drawingId!);
    const fs = featsOf(r, feats);
    if (fs.length) withFeats.push({ r, fs });
  }
  if (!withFeats.length) return { features: [], from: null, why: 'same part not read on any other drawing of the order' };
  const sigs = new Set(withFeats.map((x) => signature(x.fs)));
  if (sigs.size > 1) return { features: [], from: null, why: `same part read differently on ${withFeats.map((x) => x.r.drawingNo).join(', ')} – not copied` };
  const src = withFeats[0];
  const from = `same part as ${src.r.drawingNo ?? `drawing #${src.r.drawingId}`}/${src.r.dmark} (${me.sectionKey} × ${me.lengthMm} mm)`;
  return {
    features: src.fs.map((f) => ({ ...f, source: 'REFERENCE', toConfirm: true, note: [from, f.note, 'to confirm'].filter(Boolean).join(' · ').slice(0, 300) })),
    from,
    why: from,
  };
}
