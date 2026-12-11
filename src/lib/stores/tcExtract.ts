// Mill TC – everything printed on it (Puja 11-12-2026: "remove any switch and keep it auto on – as soon as a TC is
// uploaded, data is extracted from the TC"; "not just heat no – ALL data will be extracted from the TC").
// Pure, unit-tested in tests/tcReadOnUpload.test.ts.
//
//  - One AI call per file, cached by file hash (rm_tc_docs.file_hash): the prompt / schema below. The answer is stored
//    with TC_EXTRACT_VERSION (rm_tc_docs.ai_extract.v); an answer of an older version is read again ONCE by the hourly
//    tc-read job (catch-up) – the TCs read before 11-12-2026 (heat no. + 9 values only) get the full read.
//  - Values are copied as printed. A value that is printed but cannot be read is left blank and named in `unreadable`
//    (shown "not readable" on Mill TCs) – never guessed.
//  - Per heat (rm_tc_heats): chemistry / mechanical numbers go in chem / mech (the grade check only looks at the params
//    the tc_limits master has – no limit is invented); the rest (header, size lines, bend, impact, footer) stays in
//    ai_extract and is shown read-only on Mill TCs.

export const TC_EXTRACT_VERSION = 2;

/** Screen sentence after a TC upload whose file is being read in the background (the upload never waits). */
export const TC_READING_NOTE = 'The TC is being read now – heat nos and all TC values show on Mill TCs within a minute; check them against the TC.';

/** Elements asked for by name (any other printed element comes in otherElements). */
export const TC_CHEM = ['C', 'Mn', 'S', 'P', 'Si', 'CE', 'Cr', 'Ni', 'Cu', 'Mo', 'V', 'Nb', 'Ti', 'Al', 'N', 'B'] as const;
/** Mechanical numbers kept per heat (MPa / % / ratio / hardness number). */
export const TC_MECH = ['YS', 'UTS', 'EL', 'YR', 'HARDNESS'] as const;

export const TC_HEADER_FIELDS = [
  ['tcNo', 'TC / certificate no.'],
  ['tcDate', 'TC date'],
  ['mill', 'Mill / manufacturer'],
  ['plant', 'Plant'],
  ['supplier', 'Supplier / consignor'],
  ['consignee', 'Consignee'],
  ['poRef', 'PO / order ref on TC'],
  ['invoiceNo', 'Invoice / challan no.'],
  ['invoiceDate', 'Invoice / challan date'],
  ['vehicleNo', 'Vehicle / wagon no.'],
  ['standard', 'Standard'],
  ['grade', 'Grade'],
  ['product', 'Product / section'],
  ['size', 'Size'],
  ['deliveryCondition', 'Delivery condition'],
  ['totalPcs', 'Total pcs'],
  ['totalBundles', 'Total bundles'],
  ['totalWeight', 'Total weight'],
] as const;
export type TcHeaderKey = (typeof TC_HEADER_FIELDS)[number][0];

export interface TcImpact {
  values?: number[];
  average?: number;
  tempC?: number;
  specimen?: string;
}

/** One heat (or one size line of a heat) as printed. */
export interface TcLine {
  heatNo: string;
  section?: string;
  size?: string;
  length?: string;
  pcs?: number;
  bundles?: number;
  weight?: string;
  grade?: string;
  /** Every element printed (named ones + otherElements), as printed. */
  chem: Record<string, number>;
  /** YS / UTS (MPa), EL (%), YR (YS/UTS ratio), HARDNESS – only when printed. */
  mech: Record<string, number>;
  bend?: string;
  bendMandrel?: string;
  impact?: TcImpact;
  hardnessScale?: string;
  remarks?: string;
  /** Fields printed but not readable (never guessed). */
  unreadable: string[];
}

export interface TcExtract {
  v: number;
  header: Partial<Record<TcHeaderKey, string>>;
  lines: TcLine[];
  footer: { signatory?: string; inspectionAgency?: string; statements: string[] };
  /** Header / footer fields printed but not readable. */
  unreadable: string[];
}

const S = { type: 'string' };
const N = { type: 'number' };
const arr = (items: object) => ({ type: 'array', items });
const obj = (properties: Record<string, object>, required?: string[]) => ({ type: 'object', properties, ...(required ? { required } : {}) });

/** Gemini response schema (OpenAPI subset) – one answer per file. */
export const TC_READ_SCHEMA = obj(
  {
    header: obj(Object.fromEntries(TC_HEADER_FIELDS.map(([k]) => [k, S]))),
    lines: arr(
      obj(
        {
          heatNo: S,
          section: S,
          size: S,
          length: S,
          pcs: N,
          bundles: N,
          weight: S,
          grade: S,
          ...Object.fromEntries(TC_CHEM.map((c) => [c, N])),
          otherElements: arr(obj({ element: S, value: N }, ['element'])),
          YS: N,
          UTS: N,
          EL: N,
          YR: N,
          bend: S,
          bendMandrel: S,
          impact: obj({ values: arr(N), average: N, tempC: N, specimen: S }),
          hardness: N,
          hardnessScale: S,
          remarks: S,
          unreadable: arr(S),
        },
        ['heatNo'],
      ),
    ),
    footer: obj({ signatory: S, inspectionAgency: S, statements: arr(S) }),
    unreadable: arr(S),
  },
  ['lines'],
);

export const TC_READ_PROMPT = [
  'This is a steel mill test certificate (TC). Read EVERYTHING printed on it and copy each value exactly as printed.',
  'header: TC / certificate no., TC date, mill / manufacturer, plant, supplier / consignor, consignee, the buyer PO / order ref printed on the TC, invoice / challan no. and date, vehicle / wagon no., standard (e.g. IS 2062:2011), grade (e.g. E250 BR), product / section and size, delivery condition (as rolled / normalised …), total pcs, total bundles and total weight (with its unit, e.g. "24.560 MT").',
  'lines: one entry per heat / cast no. AND per size line (a heat printed for several sizes = one entry per size): heat no., section, size, length (with unit), pcs, bundles, weight (with its unit), grade when printed on the line;',
  'chemistry in % as printed (C, Mn, S, P, Si, CE, Cr, Ni, Cu, Mo, V, Nb, Ti, Al, N, B; any other element printed goes in otherElements with its symbol; an element printed in ppm goes in otherElements as e.g. "N (ppm)");',
  'mechanical: YS and UTS in MPa only when printed in MPa or N/mm² (another unit: leave the number out and copy the printed text into remarks), EL (elongation) in %, YR = YS/UTS ratio only when printed, bend test result and mandrel as printed, impact (Charpy) values in J with the test temperature in °C and the specimen size, hardness with its scale; any remarks on the line.',
  'footer: authorised signatory / inspection agency, and every certificate statement (e.g. "conforms to IS 2062").',
  'Never guess: a value that is printed but cannot be read with certainty is left out and its field name is added to `unreadable` (of the line, or the top-level list for header / footer fields). Leave out values that are not printed.',
].join('\n');

const txt = (v: unknown, max = 300): string | undefined => {
  if (v === null || v === undefined) return undefined;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : undefined;
};
const numOf = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : undefined;
};
const strList = (v: unknown, max = 40): string[] => (Array.isArray(v) ? [...new Set(v.map((x) => txt(x, 120)).filter((x): x is string => !!x))].slice(0, max) : []);
/** Heat no. as the rest of the app keys it (upper case, no spaces). */
export const heatKey = (v: unknown) => String(v ?? '').toUpperCase().replace(/\s+/g, '');

type Raw = Record<string, unknown>;
const rec = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});

/** One line from the AI answer (values flat on the line) or from a stored extract (values in chem / mech). */
function lineOf(raw: Raw): TcLine | null {
  const heatNo = heatKey(raw.heatNo);
  if (!heatNo) return null;
  const sChem = rec(raw.chem);
  const sMech = rec(raw.mech);
  const chem: Record<string, number> = {};
  for (const c of TC_CHEM) {
    const n = numOf(raw[c] ?? sChem[c]);
    if (n !== undefined) chem[c] = n;
  }
  const others = [
    ...(Array.isArray(raw.otherElements) ? raw.otherElements.map((o) => [rec(o).element, rec(o).value] as const) : []),
    ...Object.entries(sChem).filter(([k]) => !(TC_CHEM as readonly string[]).includes(k)),
  ];
  for (const [e, val] of others) {
    const el = txt(e, 30);
    const n = numOf(val);
    if (el && n !== undefined && !(el in chem)) chem[el] = n;
  }
  const mech: Record<string, number> = {};
  for (const m of ['YS', 'UTS', 'EL', 'YR'] as const) {
    const n = numOf(raw[m] ?? sMech[m]);
    if (n !== undefined) mech[m] = n;
  }
  const hard = numOf(raw.hardness ?? sMech.HARDNESS);
  if (hard !== undefined) mech.HARDNESS = hard;
  const im = rec(raw.impact);
  const impact: TcImpact = {};
  const vals = Array.isArray(im.values) ? im.values.map(numOf).filter((x): x is number => x !== undefined) : [];
  if (vals.length) impact.values = vals;
  if (numOf(im.average) !== undefined) impact.average = numOf(im.average);
  if (numOf(im.tempC) !== undefined) impact.tempC = numOf(im.tempC);
  if (txt(im.specimen, 60)) impact.specimen = txt(im.specimen, 60);
  const line: TcLine = { heatNo, chem, mech, unreadable: strList(raw.unreadable) };
  const put = <K extends keyof TcLine>(k: K, v: TcLine[K] | undefined) => {
    if (v !== undefined) line[k] = v;
  };
  put('section', txt(raw.section, 80));
  put('size', txt(raw.size, 80));
  put('length', txt(raw.length, 40));
  put('pcs', numOf(raw.pcs));
  put('bundles', numOf(raw.bundles));
  put('weight', txt(raw.weight, 40));
  put('grade', txt(raw.grade, 40));
  put('bend', txt(raw.bend, 80));
  put('bendMandrel', txt(raw.bendMandrel, 40));
  put('impact', Object.keys(impact).length ? impact : undefined);
  put('hardnessScale', txt(raw.hardnessScale, 20));
  put('remarks', txt(raw.remarks, 300));
  return line;
}

/**
 * The AI answer in the stored shape (`fresh` = just read: stamped TC_EXTRACT_VERSION); a stored extract reads back
 * unchanged. Also reads the answer of version 1 (06-12-2026: { tcNo, mill, heats: [{ heatNo, grade, section, C … CE,
 * YS, UTS, EL }] }) so old records show and fill the same way.
 */
export function normalizeTcExtract(raw: unknown, fresh = false): TcExtract {
  const r = rec(raw);
  const h = rec(r.header);
  const header: TcExtract['header'] = {};
  for (const [k] of TC_HEADER_FIELDS) {
    const v = txt(h[k] ?? (k === 'tcNo' || k === 'mill' ? r[k] : undefined), 200);
    if (v) header[k] = v;
  }
  const rawLines = Array.isArray(r.lines) ? r.lines : Array.isArray(r.heats) ? r.heats : [];
  const lines = rawLines.map((l) => lineOf(rec(l))).filter((l): l is TcLine => !!l);
  const f = rec(r.footer);
  const footer: TcExtract['footer'] = { statements: strList(f.statements, 20) };
  if (txt(f.signatory, 120)) footer.signatory = txt(f.signatory, 120);
  if (txt(f.inspectionAgency, 120)) footer.inspectionAgency = txt(f.inspectionAgency, 120);
  return { v: fresh ? TC_EXTRACT_VERSION : (numOf(r.v) ?? 1), header, lines, footer, unreadable: strList(r.unreadable) };
}

/** A stored answer of the current version (else the file is read again once). */
export const isCurrentExtract = (ex: unknown): boolean => numOf(rec(ex).v) === TC_EXTRACT_VERSION;

/** Weight as printed -> kg ("24.560 MT" = 24560, "1,250 kg" = 1250); no unit printed = null (never assumed). */
export function kgOf(printed: string | null | undefined): number | null {
  const m = String(printed ?? '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(MTS?|M\.T\.?|T|TON|TONS|TONNES?|KGS?)\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  return /^KG/i.test(m[2]) ? n : Math.round(n * 1000 * 1000) / 1000;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** TC date as printed -> YYYY-MM-DD (Indian day-first order: 05.12.2026 = 5 Dec); unclear = null. */
export function tcDateOf(printed: string | null | undefined): string | null {
  const s = String(printed ?? '').trim();
  let y = 0;
  let mo = 0;
  let d = 0;
  let m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{2}|\d{4})$/))) [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = s.match(/^(\d{1,2})[\s\-./]*([A-Za-z]{3,9})[\s\-.,']*(\d{2}|\d{4})$/))) {
    const i = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    if (i < 0) return null;
    [d, mo, y] = [Number(m[1]), i + 1, Number(m[3])];
  } else return null;
  if (y < 100) y += 2000;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return null;
  return dt.toISOString().slice(0, 10);
}

/** The values one rm_tc_heats row takes from the read (one row per heat no.; size lines of the same heat combined). */
export interface TcHeatValues {
  heatNo: string;
  grade: string | null;
  sectionLabel: string | null;
  qtyKg: number | null;
  chem: Record<string, number>;
  mech: Record<string, number>;
}

export function heatRowsOf(ex: TcExtract): TcHeatValues[] {
  const by = new Map<string, TcLine[]>();
  for (const l of ex.lines) by.set(l.heatNo, [...(by.get(l.heatNo) ?? []), l]);
  return [...by.entries()].map(([heatNo, ls]) => {
    const chem: Record<string, number> = {};
    const mech: Record<string, number> = {};
    for (const l of ls) {
      for (const [k, v] of Object.entries(l.chem)) if (!(k in chem)) chem[k] = v;
      for (const [k, v] of Object.entries(l.mech)) if (!(k in mech)) mech[k] = v;
    }
    const sections = [...new Set(ls.map((l) => [l.section, l.size].filter(Boolean).join(' ')).filter(Boolean))];
    const kgs = ls.map((l) => (l.weight ? kgOf(l.weight) : null));
    const qtyKg = kgs.length && kgs.every((k) => k !== null) ? Math.round(kgs.reduce((a, k) => a + (k ?? 0), 0) * 1000) / 1000 : null;
    // grade printed on the heat line only (none = the default grade of the limit check, as before)
    return { heatNo, grade: ls.find((l) => l.grade)?.grade ?? null, sectionLabel: sections.length ? sections.join(' / ').slice(0, 120) : null, qtyKg, chem, mech };
  });
}

type Vals = Record<string, number | null | undefined>;
const known = (o: unknown): Record<string, number> => Object.fromEntries(Object.entries((o ?? {}) as Vals).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1])));

/**
 * The heat row after a read. First read of the TC file ('read'): the read values win, a value the read left out keeps
 * what was typed. A TC read before (re-read of an older version, Read again): the values on the row win – hand
 * corrections and confirmed values are never overwritten – and the read only fills what is missing.
 */
export function mergeHeat(
  prev: { grade?: string | null; sectionLabel?: string | null; qtyKg?: number | null; chem?: unknown; mech?: unknown } | null,
  read: TcHeatValues,
  prefer: 'read' | 'prev',
): { grade: string | null; sectionLabel: string | null; qtyKg: number | null; chem: Record<string, number>; mech: Record<string, number> } {
  const p = { grade: prev?.grade ?? null, sectionLabel: prev?.sectionLabel ?? null, qtyKg: prev?.qtyKg ?? null, chem: known(prev?.chem), mech: known(prev?.mech) };
  if (prefer === 'read') return { grade: read.grade ?? p.grade, sectionLabel: read.sectionLabel ?? p.sectionLabel, qtyKg: read.qtyKg ?? p.qtyKg, chem: { ...p.chem, ...read.chem }, mech: { ...p.mech, ...read.mech } };
  return { grade: p.grade ?? read.grade, sectionLabel: p.sectionLabel ?? read.sectionLabel, qtyKg: p.qtyKg ?? read.qtyKg, chem: { ...read.chem, ...p.chem }, mech: { ...read.mech, ...p.mech } };
}

export const NOT_READABLE = 'not readable';

const fmt = (n: number) => String(Math.round(n * 10000) / 10000);
const MECH_LABEL: Record<string, string> = { YS: 'YS', UTS: 'UTS', EL: 'EL %', YR: 'YS/UTS', HARDNESS: 'Hardness' };

/** Mill TCs record view (read-only): every value read, "not readable" where printed but not legible. */
export function tcExtractView(raw: unknown): {
  header: { label: string; value: string }[];
  lines: { heat: string; size: string; length: string; pcs: string; bundles: string; weight: string; grade: string; chem: string; mech: string; remarks: string; notReadable: string }[];
  footer: string[];
  read: boolean;
} {
  if (!raw) return { header: [], lines: [], footer: [], read: false };
  const ex = normalizeTcExtract(raw);
  const top = new Set(ex.unreadable.map((u) => u.toLowerCase()));
  const header: { label: string; value: string }[] = TC_HEADER_FIELDS.flatMap(([k, label]) => {
    const v = ex.header[k];
    return v ? [{ label, value: v }] : top.has(k.toLowerCase()) ? [{ label, value: NOT_READABLE }] : [];
  });
  const cell = (l: TcLine, k: string, v: string | number | undefined) => (v !== undefined && v !== '' ? String(v) : l.unreadable.some((u) => u.toLowerCase() === k.toLowerCase()) ? NOT_READABLE : '');
  const lines = ex.lines.map((l) => {
    const un = new Set(l.unreadable.map((u) => u.toLowerCase()));
    const chemKeys = [...TC_CHEM.filter((c) => c in l.chem || un.has(c.toLowerCase())), ...Object.keys(l.chem).filter((c) => !(TC_CHEM as readonly string[]).includes(c))];
    const chem = chemKeys.map((c) => `${c} ${c in l.chem ? fmt(l.chem[c]) : NOT_READABLE}`).join(' · ');
    const mechParts = TC_MECH.filter((m) => m in l.mech || un.has(m.toLowerCase())).map((m) => `${MECH_LABEL[m]} ${m in l.mech ? fmt(l.mech[m]) : NOT_READABLE}${m === 'HARDNESS' && l.hardnessScale && m in l.mech ? ` ${l.hardnessScale}` : ''}`);
    if (l.bend || un.has('bend')) mechParts.push(`Bend ${l.bend ?? NOT_READABLE}${l.bendMandrel ? ` (mandrel ${l.bendMandrel})` : ''}`);
    if (l.impact) {
      const i = l.impact;
      const vals = [i.values?.length ? i.values.map(fmt).join(' / ') : '', i.average !== undefined ? `avg ${fmt(i.average)}` : ''].filter(Boolean).join(' ');
      mechParts.push(`Impact ${vals || '–'} J${i.tempC !== undefined ? ` @ ${fmt(i.tempC)} °C` : ''}${i.specimen ? ` (${i.specimen})` : ''}`);
    } else if (un.has('impact')) mechParts.push(`Impact ${NOT_READABLE}`);
    return {
      heat: l.heatNo,
      size: [l.section, l.size].filter(Boolean).join(' ') || (un.has('size') || un.has('section') ? NOT_READABLE : ''),
      length: cell(l, 'length', l.length),
      pcs: cell(l, 'pcs', l.pcs),
      bundles: cell(l, 'bundles', l.bundles),
      weight: cell(l, 'weight', l.weight),
      grade: cell(l, 'grade', l.grade ?? ex.header.grade),
      chem,
      mech: mechParts.join(' · '),
      remarks: l.remarks ?? '',
      notReadable: l.unreadable.join(', '),
    };
  });
  const footer = [
    ex.footer.signatory ? `Signatory: ${ex.footer.signatory}` : top.has('signatory') ? `Signatory: ${NOT_READABLE}` : '',
    ex.footer.inspectionAgency ? `Inspection agency: ${ex.footer.inspectionAgency}` : top.has('inspectionagency') ? `Inspection agency: ${NOT_READABLE}` : '',
    ...ex.footer.statements,
  ].filter(Boolean);
  // other names the read gave as not readable (not one of the fields above) are still shown, never dropped
  const named = new Set([...TC_HEADER_FIELDS.map(([k]) => k.toLowerCase()), 'signatory', 'inspectionagency']);
  const rest = ex.unreadable.filter((u) => !named.has(u.toLowerCase()));
  if (rest.length) header.push({ label: 'Not readable', value: rest.join(', ') });
  return { header, lines, footer, read: true };
}
