// Item 26 (Puja Agarwal, 30-11-2026): zinc pick-up % by section, not a flat 3.8%.
//
//   pick-up % = surface area per kg of the section (m²/kg, from its dimensions and standard kg/m)
//               x coating mass required by the spec (g/m², Costing Master COATING_GSM: DEFAULT 610,
//                 or the ISO 1461 band for the thickness when the spec says ISO 1461)
//               x galvaniser efficiency (actual zinc issued / theoretical, GALV_EFFICIENCY, 1.0 default)
//
// Surface area per metre (m²/m) from the section key (dimensions) - sharp corners, no root radius:
//   FLAT w x t           2 (w + t)
//   ISA a x b x t        2 (a + b)               (outer a + b, inner (a - t) + (b - t), toes 2t)
//   ISMC h x b           2h + 4b                 (outline, web thickness ignored: slightly high)
//   PIPE n NB            pi (2 OD - 2 t)         (inside + outside; OD from IS 1239, wall from kg/m)
//   RB d / SQ a          pi d / 4a
//   PLATE t (kg per m²)  2 m² per m² (both faces)
// A section that cannot be measured (bought-out, unknown key) falls back to the flat ZINC_PCT DEFAULT,
// named on the line. Pure functions (no I/O): tests/zincPickup.test.ts. The costing (calc.ts) and the
// BOM check C9 (src/lib/bomCheck) both use zincPickup().

const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** IS 1239 Pt 1 / ISO 65 outside diameters (mm) by nominal bore. */
export const PIPE_OD_MM: Record<number, number> = { 6: 10.2, 8: 13.6, 10: 17.2, 15: 21.3, 20: 26.9, 25: 33.7, 32: 42.4, 40: 48.3, 50: 60.3, 65: 76.1, 80: 88.9, 90: 101.6, 100: 114.3, 125: 139.7, 150: 165.1 };

/** Steel kg/m per mm² of section. */
const KGM_PER_MM2 = 0.00785;

export interface SectionSurface {
  /** Surface area per metre (m²/m); for a PLATE key, m² per m² of plate (2). */
  m2PerM: number;
  /** Thickness (mm) used for the ISO 1461 band; null when not known. */
  thicknessMm: number | null;
  basis: string;
}

/**
 * Surface area per metre of a section key (FLAT50X6, ISA50X50X6, ISMC100X50, PIPE40NB, RB16, SQ12, PLATE6),
 * with its standard kg/m (needed for pipes: wall thickness; channels: mean thickness). Null = not measurable.
 */
export function sectionSurface(key: string | null | undefined, kgPerM: number | null | undefined): SectionSurface | null {
  const k = String(key ?? '').toUpperCase().replace(/\s+/g, '');
  const kg = kgPerM && kgPerM > 0 ? kgPerM : null;
  let m = k.match(/^FLAT(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)$/);
  if (m) {
    const [w, t] = [Number(m[1]), Number(m[2])];
    return { m2PerM: (2 * (w + t)) / 1000, thicknessMm: Math.min(w, t), basis: `flat 2(w+t) = 2(${w}+${t}) mm` };
  }
  m = k.match(/^ISA(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)$/);
  if (m) {
    const [a, b, t] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return { m2PerM: (2 * (a + b)) / 1000, thicknessMm: t, basis: `angle 2(a+b) = 2(${a}+${b}) mm` };
  }
  m = k.match(/^ISMC(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)/);
  if (m) {
    const [h, b] = [Number(m[1]), Number(m[2])];
    const p = 2 * h + 4 * b;
    // Mean thickness of the open section = 2 x area / perimeter (for the ISO 1461 band only).
    const t = kg ? r2((2 * (kg / KGM_PER_MM2)) / p) : null;
    return { m2PerM: p / 1000, thicknessMm: t, basis: `channel 2h+4b = 2x${h}+4x${b} mm (IS 808 outline)` };
  }
  m = k.match(/^(?:GI|MS)?PIPE(\d+)NB$/);
  if (m) {
    const od = PIPE_OD_MM[Number(m[1])];
    if (!od || !kg) return null;
    // kg/m = pi (OD - t) t x 0.00785  ->  t = (OD - sqrt(OD² - 4 kg/m / (pi x 0.00785))) / 2
    const disc = od * od - (4 * kg) / (Math.PI * KGM_PER_MM2);
    if (disc <= 0) return null;
    const t = (od - Math.sqrt(disc)) / 2;
    return { m2PerM: (Math.PI * (2 * od - 2 * t)) / 1000, thicknessMm: r2(t), basis: `pipe inside + outside pi(2 OD - 2t), OD ${od} mm, wall ${r2(t)} mm from ${kg} kg/m` };
  }
  m = k.match(/^RB(\d+(?:\.\d+)?)$/);
  if (m) {
    const d = Number(m[1]);
    return { m2PerM: (Math.PI * d) / 1000, thicknessMm: d, basis: `round pi d = pi x ${d} mm` };
  }
  m = k.match(/^SQ(\d+(?:\.\d+)?)$/);
  if (m) {
    const a = Number(m[1]);
    return { m2PerM: (4 * a) / 1000, thicknessMm: a, basis: `square 4a = 4 x ${a} mm` };
  }
  m = k.match(/^PLATE(\d+(?:\.\d+)?)$/);
  if (m) return { m2PerM: 2, thicknessMm: Number(m[1]), basis: 'plate: both faces, 2 m² per m²' };
  return null;
}

/** Coating spec read from the BOM / PO wording. */
export type CoatingSpec = { kind: 'DEFAULT' } | { kind: 'ISO1461' } | { kind: 'GSM'; gsm: number; text: string };

/** Zinc density 7.14 g/cm³: 1 µm of coating = 7.14 g/m². */
export const ZINC_G_PER_M2_PER_MICRON = 7.14;

/**
 * "ISO 1461" -> ISO1461 (band by thickness); "610 g/m2" -> 610; "86 micron" -> 614 g/m²; blank /
 * anything else -> DEFAULT (Costing Master COATING_GSM DEFAULT).
 */
export function parseCoatingSpec(text: string | null | undefined): CoatingSpec {
  const s = String(text ?? '').trim();
  if (!s) return { kind: 'DEFAULT' };
  if (/1461/.test(s)) return { kind: 'ISO1461' };
  const g = s.match(/(\d{2,4}(?:\.\d+)?)\s*(?:g|gm|gms|grams?)\s*(?:\/|per)?\s*(?:m2|m²|sq\.?\s*m|sqm)/i);
  if (g) return { kind: 'GSM', gsm: Number(g[1]), text: s };
  const u = s.match(/(\d{2,3}(?:\.\d+)?)\s*(?:µm|μm|um|microns?|mic)\b/i);
  if (u) return { kind: 'GSM', gsm: Math.round(Number(u[1]) * ZINC_G_PER_M2_PER_MICRON), text: s };
  return { kind: 'DEFAULT' };
}

export interface BandRow {
  subject: string;
  value: number;
}

/**
 * Row of a thickness-banded subject set "<PREFIX>THK<op>N" (op <, <=, >, >=) for thickness t: the
 * tightest upper band (<, <= with the smallest N) else the highest lower band (>, >=). Null when none.
 */
export function bandFor(t: number | null, rows: BandRow[], prefix = ''): BandRow | null {
  if (t === null) return null;
  const re = new RegExp(`^${prefix.replace(/[|]/g, '\\|')}THK(<=|<|>=|>)(\\d+(?:\\.\\d+)?)$`);
  const bands = rows
    .map((r) => ({ r, m: r.subject.toUpperCase().replace(/\s/g, '').match(re) }))
    .filter((x) => x.m)
    .map((x) => ({ r: x.r, op: x.m![1], n: Number(x.m![2]) }));
  const ok = (b: (typeof bands)[number]) => (b.op === '<' ? t < b.n : b.op === '<=' ? t <= b.n : b.op === '>' ? t > b.n : t >= b.n);
  const upper = bands.filter((b) => (b.op === '<' || b.op === '<=') && ok(b)).sort((a, b) => a.n - b.n)[0];
  if (upper) return upper.r;
  const lower = bands.filter((b) => (b.op === '>' || b.op === '>=') && ok(b)).sort((a, b) => b.n - a.n)[0];
  return lower ? lower.r : null;
}

/** Everything zincPickup needs, from the Costing Master rows in force on the costing date. */
export interface PickupContext {
  /** COATING_GSM rows in force: DEFAULT (e.g. 610) and ISO1461|THK<1.5 / <=3 / <=6 / >6 bands. */
  coating: BandRow[];
  /** GALV_EFFICIENCY of the galvaniser used (1.0 when none). */
  efficiency: number;
  /** Flat ZINC_PCT DEFAULT (fallback for sections that cannot be measured); null = none. */
  fallbackPct: number | null;
  /** Spec wording of the BOM (null = DEFAULT coating). */
  spec?: string | null;
}

export interface Pickup {
  /** Zinc pick-up, % of the black weight. */
  pct: number;
  source: 'THEORETICAL' | 'FLAT';
  /** m² per kg (THEORETICAL). */
  m2PerKg: number | null;
  gsm: number | null;
  coatingFrom: string | null;
  efficiency: number;
  basis: string;
}

/** Coating mass (g/m²) for a thickness under the spec; null when the master has no row for it. */
export function coatingFor(spec: CoatingSpec, t: number | null, rows: BandRow[]): { gsm: number; from: string } | null {
  if (spec.kind === 'GSM') return { gsm: spec.gsm, from: `spec "${spec.text}"` };
  if (spec.kind === 'ISO1461') {
    const b = bandFor(t, rows, 'ISO1461|');
    if (b) return { gsm: b.value, from: `ISO 1461 ${b.subject.replace(/^ISO1461\|/i, '')}` };
  }
  const d = rows.find((r) => r.subject.toUpperCase() === 'DEFAULT');
  return d ? { gsm: d.value, from: 'DEFAULT' } : null;
}

/**
 * Zinc pick-up % of a section: surface per kg x coating mass x galvaniser efficiency. Falls back to the
 * flat ZINC_PCT DEFAULT when the section cannot be measured or there is no coating master. Null when
 * neither is available.
 */
export function zincPickup(key: string | null | undefined, kgPerM: number | null | undefined, ctx: PickupContext): Pickup | null {
  const eff = ctx.efficiency > 0 ? ctx.efficiency : 1;
  const surf = sectionSurface(key, kgPerM);
  const coat = surf ? coatingFor(parseCoatingSpec(ctx.spec), surf.thicknessMm, ctx.coating) : null;
  if (surf && coat && kgPerM && kgPerM > 0) {
    const m2PerKg = surf.m2PerM / kgPerM;
    const pct = m2PerKg * (coat.gsm / 1000) * 100 * eff;
    return {
      pct: r4(pct),
      source: 'THEORETICAL',
      m2PerKg: r4(m2PerKg),
      gsm: coat.gsm,
      coatingFrom: coat.from,
      efficiency: eff,
      basis: `${surf.basis}: ${r4(m2PerKg)} m²/kg x ${coat.gsm} g/m² (${coat.from})${eff !== 1 ? ` x efficiency ${eff}` : ''} = ${r2(pct)}%`,
    };
  }
  if (ctx.fallbackPct === null) return null;
  return {
    pct: ctx.fallbackPct,
    source: 'FLAT',
    m2PerKg: null,
    gsm: null,
    coatingFrom: null,
    efficiency: 1,
    basis: `flat ${ctx.fallbackPct}% (ZINC_PCT DEFAULT) – ${!surf ? 'surface area not known for this section' : !coat ? 'no coating mass in the Costing Master' : 'no kg/m'}`,
  };
}

/**
 * Galvanising cost per kg black: labour (per kg black, or per kg galv x (1 + pick-up)) + pick-up x zinc
 * rate + GI transport. E.g. 3 mm flat at 5.8%: 4.03 + 0.058 x 390 + 0.50 = Rs 27.15/kg.
 */
export function galvCostPerKgBlack(p: { pickupPct: number; zincRate: number; labour: number; labourPerGalvKg?: boolean; transport: number }): number {
  const z = p.pickupPct / 100;
  return p.labour * (p.labourPerGalvKg ? 1 + z : 1) + z * p.zincRate + p.transport;
}
