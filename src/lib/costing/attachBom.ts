// BOM from the docket attachments (pure part, tested): attachment keys, the AI answer schema, and the answer of one
// enquiry line -> the BOM group createBomFromLines() takes.

export interface AttachBomRow {
  markNo?: string | null;
  description?: string | null;
  section?: string | null;
  lengthMm?: number | null;
  qty?: number | null;
  kgPerM?: number | null;
  unitWtKg?: number | null;
  totalKg?: number | null;
}
export interface AttachBomItem {
  itemId: number;
  kind: 'FAB' | 'NUTS_BOLTS' | 'BOUGHT_OUT' | 'NONE';
  drawingRef?: string | null;
  note?: string | null;
  rows?: AttachBomRow[];
}
export interface AttachBomAnswer {
  items: AttachBomItem[];
}

const n = { type: 'number', nullable: true };
const s = { type: 'string', nullable: true };
export const ATTACH_BOM_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          itemId: { type: 'integer' },
          kind: { type: 'string', enum: ['FAB', 'NUTS_BOLTS', 'BOUGHT_OUT', 'NONE'] },
          drawingRef: s,
          note: s,
          rows: { type: 'array', items: { type: 'object', properties: { markNo: s, description: s, section: s, lengthMm: n, qty: n, kgPerM: n, unitWtKg: n, totalKg: n } } },
        },
        required: ['itemId', 'kind'],
      },
    },
  },
  required: ['items'],
};

/** Docket `attachments` (JSON array or comma list) -> storage keys. */
export function attachmentKeys(raw: string | null | undefined): string[] {
  const t = String(raw ?? '').trim();
  if (!t) return [];
  try {
    return (t.startsWith('[') ? (JSON.parse(t) as unknown[]).map(String) : t.split(',')).map((x) => x.trim()).filter(Boolean);
  } catch {
    return [t];
  }
}

/** Display name of an attachment key ("<hash>_<id>_<name>" -> name). */
export function attachmentName(key: string): string {
  const base = decodeURIComponent(key.split('/').pop() ?? key);
  const parts = base.split('_');
  return parts.length > 2 ? parts.slice(2).join('_') : base;
}

const pos = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const qtyNum = (q: string | null | undefined) => {
  const m = String(q ?? '').replace(/,/g, '').match(/\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
};

export interface AttachBomPlan {
  group: { name: string; drawingNo: string | null; sets: number | null; lines: Record<string, unknown>[] } | null;
  note: string;
}

/** One line's AI answer -> BOM group (sets = the line quantity; nuts & bolts as kg totals, sets 1). */
export function attachBomLines(a: AttachBomItem | null, lineQty: string | null | undefined, lineName: string | null | undefined): AttachBomPlan {
  const note = String(a?.note ?? '').trim().slice(0, 300);
  const rows = (a?.rows ?? []).filter((r) => r && (r.section || r.description));
  if (!a || a.kind === 'NONE' || !rows.length) return { group: null, note: note || 'No BOM information for this line in the attachments.' };
  const qty = qtyNum(lineQty);
  const name = String(lineName ?? 'Structure').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Structure';
  const drawingNo = String(a.drawingRef ?? '').trim().slice(0, 200) || null;
  if (a.kind === 'NUTS_BOLTS') {
    const lines = rows.map((r, i) => ({
      markNo: r.markNo || `N&B-${i + 1}`,
      description: r.description || `Nuts & bolts ${r.section ?? ''}`.trim(),
      section: r.section ?? null,
      qtyPerSet: 1,
      unitWtKg: pos(r.totalKg) ?? (rows.length === 1 ? qty : null),
      category: 'NUTS_BOLTS',
    }));
    return { group: { name, drawingNo, sets: 1, lines }, note };
  }
  if (a.kind === 'BOUGHT_OUT') {
    const lines = rows.map((r) => ({ markNo: r.markNo ?? null, description: r.description || r.section, section: null, qtyPerSet: pos(r.qty), category: 'BOUGHT_OUT' }));
    // Qty not read = left blank (never assumed 1, Puja 13-12-2026) – the BOM check flags it for entry.
    const blank = lines.filter((l) => l.qtyPerSet === null).length;
    return { group: { name, drawingNo, sets: qty, lines }, note: [note, blank ? `${blank} line(s): qty not read – enter it` : ''].filter(Boolean).join(' · ').slice(0, 300) };
  }
  const lines = rows.map((r) => ({
    markNo: r.markNo ?? null,
    description: r.description ?? null,
    section: r.section ?? null,
    lengthMm: pos(r.lengthMm),
    // Qty not read = blank, never assumed 1 (Puja 13-12-2026).
    qtyPerSet: pos(r.qty),
    kgPerM: pos(r.kgPerM),
    unitWtKg: pos(r.unitWtKg),
    category: 'STRUCTURE',
  }));
  const thinOnly = rows.filter((r) => /^\s*(PL|PLATE)\.?\s*\d+(\.\d+)?\s*(MM)?\s*$/i.test(String(r.section ?? '')));
  const warn = thinOnly.length ? ` Plate size missing (only thickness "${thinOnly[0].section}"): give the blank W x T and length on the BOM line.` : '';
  return { group: { name, drawingNo, sets: qty, lines }, note: (note + warn).trim() };
}

/** A line that is a steel part (clamp, cleat, bracket ...) is never a bought-out: it is made from the library. */
export const FAB_PART_RE = /\b(stay clamp|clamp|cleat|bracket|cross ?arm|channel|angle|plate|stiff?ner|eye ?bolt|hook)/i;

/** Library search phrase of a line ("Stay clamps for Stay Set" -> "stay clamp") and the count per unit ("4 stay per pole" -> 4). */
export function fabPartOf(lineName: string | null | undefined): { phrase: string; perUnit: number } | null {
  const t = String(lineName ?? '');
  const m = t.match(FAB_PART_RE);
  if (!m) return null;
  const phrase = m[1].toLowerCase().replace(/\s+/g, ' ');
  const per = t.match(/(\d+)\s*(stays?|nos?\.?|pcs?)\s*(per|\/)\s*(pole|set|structure)/i);
  return { phrase, perUnit: per ? Number(per[1]) : 1 };
}
