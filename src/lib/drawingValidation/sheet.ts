// Sheet-wise drawing validation (Puja 06-12-2026): a whole client-approved sheet is validated in one click once its
// marks match the sheet; only the marks that do not match are shown as exceptions. "Drawings to validate" is one count
// with its due date (top of Factory and QC), not an override item per mark. Pure (tested).

/** Mapping flags that mean "the mark does not match the approved sheet" (src/lib/drawingmap/mapping.ts FlagCode). */
export const SHEET_MISMATCH_FLAGS = ['MAPPING_MISSING', 'SECTION_MISMATCH', 'LENGTH_MISMATCH', 'QTY_MISMATCH', 'FILE_MISSING', 'REVISED'] as const;

export interface SheetRowIn {
  mark: string;
  /** To validate (TO_APPROVE / list tab TO_VALIDATE). */
  open: boolean;
  /** Approved sheet of the mark (file id or master key); null = not mapped. */
  sheetKey: string | null;
  sheetLabel: string | null;
  sheetUrl: string | null;
  hasPartDrawing: boolean;
  /** Why the mark does not match its approved sheet (empty = matches). */
  mismatch: string[];
}

export interface SheetGroup {
  key: string;
  label: string;
  url: string | null;
  /** Open marks that match the sheet – validated together by "Validate sheet". */
  matching: string[];
  /** Open marks that do not match, with the reasons (shown one by one). */
  exceptions: { mark: string; reasons: string[] }[];
  /** Marks of the sheet already validated / waiting on comments. */
  done: number;
}

/** Why an open mark cannot go with its sheet in one click (empty = it can). */
export function sheetExceptionReasons(r: Pick<SheetRowIn, 'hasPartDrawing' | 'mismatch' | 'sheetKey'>): string[] {
  const out: string[] = [];
  if (!r.sheetKey) out.push('No approved sheet mapped');
  if (!r.hasPartDrawing) out.push('Part drawing not generated yet');
  out.push(...r.mismatch);
  return out;
}

/** Open marks of one order grouped by their approved sheet (sheets with something to validate only). */
export function sheetGroups(rows: SheetRowIn[]): SheetGroup[] {
  const by = new Map<string, SheetGroup>();
  for (const r of rows) {
    const key = r.sheetKey ?? '–';
    const g = by.get(key) ?? { key, label: r.sheetLabel ?? 'No approved sheet mapped', url: r.sheetUrl, matching: [], exceptions: [], done: 0 };
    if (!r.open) g.done++;
    else {
      const why = sheetExceptionReasons(r);
      if (why.length) g.exceptions.push({ mark: r.mark, reasons: why });
      else g.matching.push(r.mark);
    }
    by.set(key, g);
  }
  return [...by.values()].filter((g) => g.matching.length || g.exceptions.length);
}

export interface ToValidateSummary {
  /** Marks waiting for validation (all open orders). */
  marks: number;
  /** Approved sheets with marks waiting. */
  sheets: number;
  /** Of these marks: ready for one-click sheet validation. */
  ready: number;
  /** Earliest delivery due of an order with marks waiting (YYYY-MM-DD). */
  due: string | null;
  /** Orders with marks waiting. */
  orders: number;
  /** Fix 24: marks not mapped (no approved sheet / no part drawing) – shown with the same count line. */
  notMapped: number;
  /** Marks validated via the item sheet whose own client sheet is still awaited (Puja 09-12-2026). */
  ownSheetAwaited?: number;
  /** The same per utility of the approval: "own SBPDCL sheet awaited" – marks + the drawings to chase (backlog 1.5). */
  ownSheetBy?: { label: string; marks: number; drawings: string[] }[];
}

/** "own SBPDCL sheet awaited: 162" (one part per utility), empty when none (backlog 1.5). */
export function ownSheetText(s: Pick<ToValidateSummary, 'ownSheetAwaited' | 'ownSheetBy'> | null | undefined): string {
  if (!s?.ownSheetAwaited) return '';
  const by = s.ownSheetBy?.length ? s.ownSheetBy : [{ label: 'own client sheet awaited', marks: s.ownSheetAwaited }];
  return by.map((x) => `${x.label}: ${x.marks}`).join(' · ');
}

/**
 * One count with its due date (Fix 24, Puja 06-12-2026): marks to validate + marks not mapped, earliest delivery due of
 * an order with either (the order's delivery date, not a per-mark date).
 */
export function toValidateSummary(orders: { due: string | null; groups: SheetGroup[] }[], notMapped: { orderId?: number; due: string | null; marks: number }[] = []): ToValidateSummary {
  const live = orders.filter((o) => o.groups.length);
  const marks = live.reduce((t, o) => t + o.groups.reduce((s, g) => s + g.matching.length + g.exceptions.length, 0), 0);
  const ready = live.reduce((t, o) => t + o.groups.reduce((s, g) => s + g.matching.length, 0), 0);
  const nm = notMapped.filter((x) => x.marks > 0);
  const due = [...live.map((o) => o.due), ...nm.map((x) => x.due)].filter((d): d is string => !!d).sort()[0] ?? null;
  return { marks, sheets: live.reduce((t, o) => t + o.groups.length, 0), ready, due, orders: live.length, notMapped: nm.reduce((t, x) => t + x.marks, 0) };
}

/**
 * "Validate whole sheet" (Fix 24): every open mark of the sheet that matches it is validated, except the marks the
 * validator ticked as exceptions; marks that do not match are never validated by the sheet click.
 */
export function sheetMarksToValidate(g: Pick<SheetGroup, 'matching' | 'exceptions'>, ticked: string[] = []): { validate: string[]; leftOut: string[]; exceptions: string[] } {
  const t = new Set(ticked.map((m) => String(m).trim().toUpperCase()).filter(Boolean));
  const validate = g.matching.filter((m) => !t.has(m.toUpperCase()));
  const leftOut = g.matching.filter((m) => t.has(m.toUpperCase()));
  return { validate, leftOut, exceptions: g.exceptions.map((e) => e.mark) };
}
