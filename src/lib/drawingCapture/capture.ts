// AI reading of an approved drawing / GTP (Gemini): prompt, response schema, normalisation and
// the AI take-off BOM for drawings without a parametric template. Pure (no I/O).

import { DTR_PARAMS } from './dtrFencing';
import { HEADER_FIELDS, LOW_CONFIDENCE, type Captured, type CapturedHole, type CapturedMember, type CapturedShopOp, type CaptureHeader, type CaptureResult, type DraftBom, type DraftBomLine } from './types';

const DIM_KEYS = [...DTR_PARAMS.map((d) => d.key), 'MESH_SIZE', 'OTHER'];

const cv = { type: 'object', properties: { value: { type: 'string', nullable: true }, confidence: { type: 'number' } }, required: ['value', 'confidence'] };

export const CAPTURE_SCHEMA = {
  type: 'object',
  properties: {
    rotationApplied: { type: 'integer', nullable: true },
    header: { type: 'object', properties: Object.fromEntries(HEADER_FIELDS.map((f) => [f.key, cv])), required: HEADER_FIELDS.map((f) => f.key) },
    productType: cv,
    gtp: {
      type: 'array',
      items: {
        type: 'object',
        properties: { item: { type: 'string' }, section: { type: 'string' }, specification: { type: 'string' }, finish: { type: 'string' }, standard: { type: 'string' }, confidence: { type: 'number' }, page: { type: 'integer', nullable: true } },
        required: ['item', 'section', 'confidence'],
      },
    },
    dimensions: {
      type: 'array',
      items: {
        type: 'object',
        properties: { key: { type: 'string', enum: DIM_KEYS }, label: { type: 'string' }, valueMm: { type: 'number', nullable: true }, confidence: { type: 'number' }, note: { type: 'string', nullable: true } },
        required: ['key', 'label', 'valueMm', 'confidence'],
      },
    },
    members: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          mark: { type: 'string', nullable: true },
          page: { type: 'integer', nullable: true },
          name: { type: 'string' },
          section: { type: 'string', nullable: true },
          lengthMm: { type: 'number', nullable: true },
          qtyPerSet: { type: 'number', nullable: true },
          governingDims: { type: 'string', nullable: true },
          confidence: { type: 'number' },
          note: { type: 'string', nullable: true },
          holes: {
            type: 'array',
            nullable: true,
            items: {
              type: 'object',
              properties: { diaMm: { type: 'number' }, nos: { type: 'integer' }, positionMm: { type: 'number', nullable: true }, gaugeMm: { type: 'number', nullable: true }, face: { type: 'string', nullable: true }, purpose: { type: 'string', nullable: true } },
              required: ['diaMm', 'nos'],
            },
          },
          ops: { type: 'array', nullable: true, items: { type: 'string' } },
          // Rule 249 (Puja 13-12-2026): the operations as data, read by the AI from the drawing (no text parsing).
          shopOps: {
            type: 'array',
            nullable: true,
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string', enum: ['SLOT', 'NOTCH', 'BEND', 'WELD'] },
                positionMm: { type: 'number', nullable: true },
                sizeMm: { type: 'number', nullable: true },
                lengthMm: { type: 'number', nullable: true },
                count: { type: 'integer', nullable: true },
                angleDeg: { type: 'number', nullable: true },
                weldType: { type: 'string', nullable: true },
                face: { type: 'string', nullable: true },
                note: { type: 'string', nullable: true },
                sure: { type: 'boolean', nullable: true },
              },
              required: ['kind'],
            },
          },
          assembly: { type: 'string', nullable: true },
        },
        required: ['name', 'confidence'],
      },
    },
    assemblies: {
      type: 'array',
      nullable: true,
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          qtyPerSet: { type: 'number', nullable: true },
          marks: { type: 'array', items: { type: 'object', properties: { mark: { type: 'string' }, qty: { type: 'number', nullable: true } }, required: ['mark'] } },
          joints: { type: 'array', items: { type: 'string' } },
          notes: { type: 'array', items: { type: 'string' } },
          page: { type: 'integer', nullable: true },
        },
        required: ['name', 'marks'],
      },
    },
    drawingWeightKg: { type: 'object', nullable: true, properties: { value: { type: 'number', nullable: true }, page: { type: 'integer', nullable: true }, confidence: { type: 'number' } }, required: ['value', 'confidence'] },
    remarks: {
      type: 'array',
      items: { type: 'object', properties: { text: { type: 'string' }, kind: { type: 'string', enum: ['HANDWRITTEN_CORRECTION', 'NOTE'] }, confidence: { type: 'number' } }, required: ['text', 'kind', 'confidence'] },
    },
  },
  required: ['header', 'productType', 'gtp', 'dimensions', 'members', 'remarks'],
};

export const CAPTURE_PROMPT = `You read an approved engineering drawing / GTP (guaranteed technical particulars) of a steel structure for a fabrication shop.
The PDF may be a scan or a photo: read it with OCR and vision. If a sheet is rotated or skewed, read it in its correct orientation and give the rotation you applied (0, 90, 180 or 270) in rotationApplied.
IGNORE stamps, seals, signatures and initials. Do NOT read a dimension through a stamp or signature: if a value is covered or unclear, give valueMm null (or a low confidence) – never guess.
Handwritten corrections made by the client (e.g. "Brick masonry 300 mm above the FGL") must be captured in remarks with kind HANDWRITTEN_CORRECTION, and the corrected value used in dimensions with a note.

Capture:
1. header: drawing no., revision, sheet, title, client, department, approval reference (approval letter no.) and approval date (DD-MM-YYYY), scale. Each as { value, confidence 0..1 }; null when not on the drawing.
2. productType: "DTR_FENCING" when it is a distribution transformer (DTR) fencing / enclosure with posts, belting flats, mesh and a gate; else a short type name.
3. gtp: every row of the GTP particulars table: item, section / size, specification, finish, standard, with confidence.
4. dimensions (all in mm), with the keys:
   PLAN_LENGTH (long side of the plan, outer), PLAN_WIDTH (short side), GATE_WIDTH (gate opening), PILLAR_SIZE (PCC / pillar size around a post),
   FENCE_HEIGHT (height of the mesh / gate panel above the top of the brick wall – add the stacked elevation dimensions, e.g. 1200 + 300 = 1500, and say so in note),
   WALL_ABOVE_GL (brick wall above ground level), EMBED_BELOW_GL (post / wall below ground level), BAR_PITCH (gate infill bar spacing c/c),
   POST_SPACING (only when the plan shows intermediate posts), MESH_SIZE, OTHER (anything else that governs a member, explain in label).
5. members: every steel member / part with its mark / part no. exactly as printed (e.g. "4P-5", "LA-1", "BO-3"; null if none), section, governing dimensions, and, only if the drawing gives them, cut length and qty per set.
   For each member also give, when the drawing shows them (never invent):
   - holes: one row per hole group: diaMm, nos, positionMm (from end A along the member), gaugeMm (across the face), face (WEB / FLANGE / LEG A / LEG B), purpose (bolt size e.g. "M16 bolt", "earthing").
     A bolt size without a hole dia: hole dia = bolt + 2 mm (M20->22, M16->18, M12->14). Holes not shown = holes null.
   - ops: shop operations shown for the part, as short text: notch / cope (size), bend (angle, position), weld (type, size, to which mark), slot, cleat, stamping, drilling.
   - shopOps: the same operations as data, one row each: kind SLOT (sizeMm = slot width, lengthMm = slot length, positionMm, face), NOTCH (sizeMm = depth across the face, lengthMm = size along the member, positionMm = centre from end A, or 0 / the cut length for a cut at end A / end B, one row per end;
     note starts with the shape: "corner cut" (slanting), "V notch" or "square notch", and the edge "toe" or "heel"),
     BEND (angleDeg, positionMm from end A, count = number of bends), WELD (weldType FILLET / BUTT / TACK / PLUG, sizeMm = weld size, lengthMm = weld length, note = welded to which mark).
     Only what the drawing shows; a value not shown = null; sure = false when it is unclear.
   - assembly: the structure / assembly the member belongs to (as titled on the drawing).
   Bought-out items (bolts, nuts, washers, junction boxes, insulators) are members too, with mark, size and qty.
6. assemblies: every structure / assembly on the drawing: name, qty per set, the marks in it with their qty, the joints (bolted / welded with size) and fit-up notes.
7. remarks: notes and handwritten corrections.
8. drawingWeightKg: the total steel weight per set if the drawing / GTP prints it (kg), else value null.
For every gtp row and member give page = the 1-based page number of the document where you read it.
Confidence: 1 = printed and clearly legible; 0.7-0.9 = legible but partly obscured; below 0.7 = unclear (the app will highlight it).`;

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const conf = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n > 1 ? n / 100 : n)) : 0;
};
const s = (v: unknown, max = 300) => (v === null || v === undefined ? '' : String(v).trim().slice(0, max));
const capS = (v: unknown): Captured => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const value = s(o.value) || null;
  return { value, confidence: value ? conf(o.confidence) : 0, source: 'AI' };
};

/** Hole rows: a hole without a positive dia is dropped; nos defaults to 1. */
export function normaliseHoles(v: unknown[]): CapturedHole[] {
  return (v as Record<string, unknown>[])
    .filter((h) => h && typeof h === 'object')
    .map((h) => {
      const nos = num(h.nos);
      return { diaMm: num(h.diaMm) ?? 0, nos: nos && nos > 0 ? Math.round(nos) : 1, positionMm: num(h.positionMm), gaugeMm: num(h.gaugeMm), face: s(h.face, 30) || null, purpose: s(h.purpose, 80) || null };
    })
    .filter((h) => h.diaMm > 0 && h.diaMm < 200)
    .slice(0, 60);
}

/** AI operation rows (rule 249): unknown kinds dropped, numbers cleaned; nothing filled in. */
export function normaliseShopOps(v: unknown[]): CapturedShopOp[] {
  const K = ['SLOT', 'NOTCH', 'BEND', 'WELD'];
  const p = (x: unknown) => { const n = num(x); return n !== null && n > 0 ? n : null; };
  return (v as Record<string, unknown>[])
    .filter((o) => o && typeof o === 'object' && K.includes(String(o.kind).toUpperCase()))
    .map((o) => ({ kind: String(o.kind).toUpperCase() as CapturedShopOp['kind'], positionMm: num(o.positionMm), sizeMm: p(o.sizeMm), lengthMm: p(o.lengthMm), count: p(o.count), angleDeg: p(o.angleDeg), weldType: s(o.weldType, 20).toUpperCase() || null, face: s(o.face, 30) || null, note: s(o.note, 200) || null, sure: o.sure === false ? false : true }))
    .slice(0, 30);
}

/**
 * One capture from the readings of several page chunks of the same file (large PDFs are read in parts).
 * Header values: highest confidence wins; lists are joined with the page numbers moved by the chunk start.
 */
export function mergeCaptures(parts: { capture: CaptureResult; firstPage: number }[]): CaptureResult {
  if (parts.length === 1) return parts[0].capture;
  const out = blankCapture();
  const pg = (p: number | null | undefined, first: number) => (p ? p + first - 1 : p ?? null);
  for (const { capture: c, firstPage } of parts) {
    for (const f of HEADER_FIELDS) if (c.header[f.key].value && c.header[f.key].confidence > (out.header[f.key].value ? out.header[f.key].confidence : -1)) out.header[f.key] = c.header[f.key];
    if (c.productType.value && c.productType.confidence > (out.productType.value ? out.productType.confidence : -1)) out.productType = c.productType;
    out.gtp.push(...c.gtp.map((g) => ({ ...g, page: pg(g.page, firstPage) })));
    out.dimensions.push(...c.dimensions);
    out.members.push(...c.members.map((m) => ({ ...m, page: pg(m.page, firstPage) })));
    out.remarks.push(...c.remarks);
    if (c.assemblies?.length) (out.assemblies ??= []).push(...c.assemblies.map((a) => ({ ...a, page: pg(a.page, firstPage) })));
    if (c.drawingWeightKg && !out.drawingWeightKg) out.drawingWeightKg = { ...c.drawingWeightKg, page: pg(c.drawingWeightKg.page, firstPage) };
    if (out.rotationApplied === null) out.rotationApplied = c.rotationApplied;
  }
  // The same mark read on two chunks (e.g. GA + part sheet): keep the most complete reading.
  const byMark = new Map<string, CapturedMember>();
  const noMark: CapturedMember[] = [];
  const score = (m: CapturedMember) => (m.section ? 1 : 0) + (m.lengthMm !== null ? 1 : 0) + (m.qtyPerSet !== null ? 1 : 0) + (m.holes?.length ? 1 : 0) + m.confidence;
  for (const m of out.members) {
    if (!m.mark) {
      noMark.push(m);
      continue;
    }
    const k = m.mark.toUpperCase().replace(/\s+/g, '');
    const old = byMark.get(k);
    if (!old) byMark.set(k, m);
    else {
      const [a, b] = score(m) >= score(old) ? [m, old] : [old, m];
      byMark.set(k, { ...a, section: a.section ?? b.section, lengthMm: a.lengthMm ?? b.lengthMm, qtyPerSet: a.qtyPerSet ?? b.qtyPerSet, holes: a.holes?.length ? a.holes : b.holes, ops: a.ops?.length ? a.ops : b.ops, shopOps: a.shopOps?.length ? a.shopOps : b.shopOps, assembly: a.assembly ?? b.assembly });
    }
  }
  out.members = [...byMark.values(), ...noMark];
  return out;
}

/** Clean the AI answer (anything malformed is dropped or set to confidence 0). */
export function normaliseCapture(raw: unknown): CaptureResult {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const h = (r.header && typeof r.header === 'object' ? r.header : {}) as Record<string, unknown>;
  const header = Object.fromEntries(HEADER_FIELDS.map((f) => [f.key, capS(h[f.key])])) as unknown as CaptureHeader;
  const arr = (v: unknown) => (Array.isArray(v) ? v : []) as Record<string, unknown>[];
  return {
    header,
    productType: capS(r.productType),
    gtp: arr(r.gtp).slice(0, 60).map((g) => ({ item: s(g.item), section: s(g.section), specification: s(g.specification, 500), finish: s(g.finish), standard: s(g.standard), confidence: conf(g.confidence), page: num(g.page) })),
    dimensions: arr(r.dimensions)
      .slice(0, 60)
      .map((d) => ({ key: DIM_KEYS.includes(String(d.key)) ? String(d.key) : 'OTHER', label: s(d.label, 120), valueMm: num(d.valueMm), confidence: conf(d.confidence), note: s(d.note, 300) || null }))
      .map((d) => (d.valueMm !== null && d.valueMm <= 0 ? { ...d, valueMm: null, confidence: 0 } : d)),
    members: arr(r.members)
      .slice(0, 200)
      .map((m) => ({
        mark: s(m.mark, 40) || null,
        page: num(m.page),
        name: s(m.name, 120),
        section: s(m.section, 60) || null,
        lengthMm: num(m.lengthMm),
        qtyPerSet: num(m.qtyPerSet),
        governingDims: s(m.governingDims, 300) || null,
        confidence: conf(m.confidence),
        note: s(m.note, 300) || null,
        holes: Array.isArray(m.holes) ? normaliseHoles(m.holes) : null,
        ops: Array.isArray(m.ops) ? (m.ops as unknown[]).map((o) => s(o, 200)).filter(Boolean).slice(0, 20) : null,
        shopOps: Array.isArray(m.shopOps) ? normaliseShopOps(m.shopOps) : null,
        assembly: s(m.assembly, 120) || null,
      }))
      .filter((m) => m.name),
    assemblies: arr(r.assemblies)
      .slice(0, 60)
      .map((a) => ({
        name: s(a.name, 160),
        qtyPerSet: num(a.qtyPerSet),
        marks: arr(a.marks).map((x) => ({ mark: s(x.mark, 40), qty: num(x.qty) })).filter((x) => x.mark).slice(0, 300),
        joints: (Array.isArray(a.joints) ? a.joints : []).map((x: unknown) => s(x, 300)).filter(Boolean).slice(0, 30),
        notes: (Array.isArray(a.notes) ? a.notes : []).map((x: unknown) => s(x, 300)).filter(Boolean).slice(0, 30),
        page: num(a.page),
      }))
      .filter((a) => a.name),
    remarks: arr(r.remarks)
      .slice(0, 50)
      .map((x) => ({ text: s(x.text, 500), kind: x.kind === 'HANDWRITTEN_CORRECTION' ? ('HANDWRITTEN_CORRECTION' as const) : ('NOTE' as const), confidence: conf(x.confidence) }))
      .filter((x) => x.text),
    rotationApplied: num(r.rotationApplied),
    drawingWeightKg: (() => {
      const w = (r.drawingWeightKg && typeof r.drawingWeightKg === 'object' ? r.drawingWeightKg : null) as Record<string, unknown> | null;
      const v = w ? num(w.value) : null;
      return w && v !== null && v > 0 ? { value: v, page: num(w.page), confidence: conf(w.confidence) } : null;
    })(),
  };
}

/** A blank capture (AI not available): every value to be entered by hand. */
export function blankCapture(): CaptureResult {
  const empty: Captured = { value: null, confidence: 0, source: 'MANUAL' };
  return { header: Object.fromEntries(HEADER_FIELDS.map((f) => [f.key, { ...empty }])) as unknown as CaptureHeader, productType: { ...empty }, gtp: [], dimensions: [], members: [], remarks: [], rotationApplied: null };
}

export const isDtrFencing = (c: CaptureResult) => /DTR|TRANSFORMER\s*FENC|FENCING/i.test(`${c.productType.value ?? ''} ${c.header.title.value ?? ''}`);

/** Prefix of an auto mark from the member name / section (P post, F flat, G gate, ...). */
export function markPrefix(name: string, section: string | null): string {
  const t = `${name} ${section ?? ''}`.toUpperCase();
  if (/GATE/.test(t)) return 'G';
  if (/POST|COLUMN|STANCHION/.test(t)) return 'P';
  if (/MESH|WIRE/.test(t)) return 'MW';
  if (/BRACE|BRACING/.test(t)) return 'BR';
  if (/PLATE|CLEAT|GUSSET/.test(t)) return 'PL';
  if (/FLAT|BELT|STRIP/.test(t)) return 'F';
  if (/ANGLE|ISA|\bL\s*\d/.test(t)) return 'A';
  if (/CHANNEL|ISMC/.test(t)) return 'C';
  if (/BAR|ROD|ROUND|SQ/.test(t)) return 'B';
  if (/PIPE/.test(t)) return 'PP';
  return 'M';
}

/**
 * What the member IS: the name before "incl. / including / with / c/w / along with …". "GI earthing strip, incl.
 * hot-dipped hardware" is a strip (CEE-000549, Puja 23-12-2026) – the hardware it comes with is not the member.
 */
const memberHead = (name: string) => name.split(/[,(;]?\s*\b(?:INCL\b\.?|INCLUDING|INCLUSIVE OF|COMPLETE WITH|ALONG WITH|WITH|C\/W)\b/i)[0];
/** A rolled section / fabricated member word: such a member is made here, never bought out. */
const ROLLED = /\b(STRIPS?|FLATS?|ANGLES?|CHANNELS?|ISMC|ISA|ISMB|JOISTS?|BEAMS?|PLATES?|PIPES?|TUBES?|ROUND BARS?|SQ(?:UARE)? BARS?|RODS?|POSTS?|STRUCTURES?)\b/i;

const BOUGHT = /\b(BOLT|NUTS?|WASHER|JUNCTION BOX|INSULATOR|CLAMP SET|HARDWARE|FASTENER|ANCHOR BOLT|FOUNDATION BOLT)\b/i;

/** Bolts, nuts, washers, junction boxes … are bought out, not fabricated (no part drawing, no kg/m). */
export const isBoughtOut = (m: { mark?: string | null; name: string; section: string | null }) => {
  if (/^BO-?\d|^JB-?\d/i.test(m.mark ?? '')) return true;
  const head = memberHead(m.name);
  const bo = head.search(BOUGHT);
  if (bo < 0) return BOUGHT.test(m.section ?? '');
  // "Earthing strip & hardware": the section word comes first, so the member is the strip.
  const rolled = head.search(ROLLED);
  return !(rolled >= 0 && rolled < bo);
};

/** Marks P1, P2, F1 ... in drawing order. */
export function autoMarks(members: { name: string; section: string | null }[]): string[] {
  const n = new Map<string, number>();
  return members.map((m) => {
    const p = markPrefix(m.name, m.section);
    n.set(p, (n.get(p) ?? 0) + 1);
    return `${p}${n.get(p)}`;
  });
}

/**
 * AI take-off BOM (drawings with no template): one line per captured member. Weight from the GTP
 * Sections master kg/m. A member without length or qty stays in the BOM with qty / length blank and
 * is flagged – it is never filled in by guessing.
 */
export function takeoffBom(capture: CaptureResult, sets: number, kgPerM: (section: string) => number | null): DraftBom {
  // The mark printed on the drawing is kept (4P-5, LA-1, BO-3); an auto mark only when none is printed.
  const auto = autoMarks(capture.members);
  const used = new Set<string>();
  const marks = capture.members.map((m, i) => {
    let mk = (m.mark ?? '').trim() || auto[i];
    while (used.has(mk.toUpperCase())) mk = `${mk}*`;
    used.add(mk.toUpperCase());
    return mk;
  });
  const lines: DraftBomLine[] = capture.members.map((m, i) => {
    const bo = isBoughtOut(m);
    const k = m.section && !bo ? kgPerM(m.section) : null;
    const flags: string[] = [];
    if (m.confidence < LOW_CONFIDENCE) flags.push(`Read with low confidence (${Math.round(m.confidence * 100)}%) – confirm against the drawing`);
    if (!m.section) flags.push('Section not read – enter it');
    if (m.lengthMm === null && !bo) flags.push('Cut length not on the drawing – derive and enter it');
    if (m.qtyPerSet === null) flags.push('Qty per set not on the drawing – enter it');
    if (m.section && k === null && !bo) flags.push(`kg/m of ${m.section} not in the GTP Sections master`);
    // Qty not read = blank, never 0 (Puja 13-12-2026): the line carries the flag and "✓ Correct BOM" is blocked.
    const qty = m.qtyPerSet;
    const uw = k !== null && m.lengthMm !== null ? (k * m.lengthMm) / 1000 : null;
    const r3 = (v: number) => Math.round(v * 1000 + 1e-6) / 1000;
    return {
      mark: marks[i],
      member: m.name,
      item: m.name,
      section: m.section ?? '',
      kgPerM: k,
      lengthMm: m.lengthMm,
      qtyPerSet: qty,
      unitWtKg: uw === null ? null : r3(uw),
      wtPerSetKg: uw === null || qty === null ? null : r3(uw * qty),
      totalQty: qty === null ? null : qty * sets,
      totalWtKg: uw === null || qty === null ? null : r3(uw * qty * sets),
      category: bo ? 'BOUGHT_OUT' : 'STRUCTURE',
      basis: [m.governingDims ? `AI take-off: ${m.governingDims}` : 'AI take-off', m.page ? `page ${m.page}` : null].filter(Boolean).join(' · '),
      confidence: m.confidence,
      flags,
      group: m.assembly || markPrefix(m.name, m.section),
      holes: m.holes ?? null,
      ops: m.ops ?? null,
      shopOps: m.shopOps ?? null,
    };
  });
  const wt = Math.round(lines.reduce((a, l) => a + (l.wtPerSetKg ?? 0), 0) * 1000) / 1000;
  return { template: 'AI_TAKEOFF', sets, lines, wtPerSetKg: wt, totalWtKg: Math.round(wt * sets * 1000) / 1000, openPoints: lines.filter((l) => l.flags.length).map((l) => `${l.mark} ${l.member}: ${l.flags.join('; ')}`) };
}
