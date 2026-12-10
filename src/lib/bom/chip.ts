/**
 * BOM chip (Puja 10-12-2026: "The BOM visibility and link on all pages of the app is mandatory."). Client-safe.
 *
 * Every page that shows an order or its work carries one chip with the order's latest BOM (its latest upload, the
 * same BOM the order page's BOM tab shows):
 *   No BOM (red) · BOM draft – N issues (amber) · BOM ✓ validated by <name> <date> (green) · BOM ✓ override (Admin)
 * with the revision / file name on hover and a link to /orders/<id>?tab=bom (always the latest BOM).
 * The status is read in one batch for many orders (`bomStatusFor` in ./statusDb.ts); no money in it.
 */

export type BomKind = 'NONE' | 'DRAFT' | 'VALIDATED' | 'OVERRIDE';

export interface BomStatus {
  orderId: number;
  kind: BomKind;
  /** The order's latest BOM upload (null = no BOM). */
  uploadId: number | null;
  /** Rows with a check flag (same count as "Rows with issues" on the BOM tab). */
  issues: number;
  /** Validated by (✓ Correct BOM) and when (ISO). */
  by: string | null;
  at: string | null;
  fileName: string | null;
  sheetName: string | null;
  /** Revision of the order's BOM: R0 = first upload, R1 = the next one … (the latest is the order's BOM). */
  rev: number | null;
  uploadedBy: string | null;
  uploadedAt: string | null;
  overrideNote: string | null;
}

/** One row as read by the batch query (latest upload per order + its flagged-row count). */
export interface BomStatusRow {
  order_id: number;
  upload_id: number;
  status: string | null;
  file_name: string | null;
  sheet_name: string | null;
  confirmed_by_name: string | null;
  confirmed_at: Date | string | null;
  override_note: string | null;
  uploaded_by_name: string | null;
  created_at: Date | string | null;
  uploads: number;
  issues: number;
}

const iso = (d: Date | string | null | undefined): string | null => {
  if (!d) return null;
  const x = d instanceof Date ? d : new Date(d);
  return Number.isNaN(x.getTime()) ? null : x.toISOString();
};

export const noBom = (orderId: number): BomStatus => ({
  orderId,
  kind: 'NONE',
  uploadId: null,
  issues: 0,
  by: null,
  at: null,
  fileName: null,
  sheetName: null,
  rev: null,
  uploadedBy: null,
  uploadedAt: null,
  overrideNote: null,
});

/** Status of one order from its latest-upload row (undefined / null row = No BOM). */
export function toBomStatus(orderId: number, r: BomStatusRow | null | undefined): BomStatus {
  if (!r) return noBom(orderId);
  const correct = r.status === 'CORRECT';
  const override = correct && !!r.override_note?.trim();
  return {
    orderId,
    kind: override ? 'OVERRIDE' : correct ? 'VALIDATED' : 'DRAFT',
    uploadId: r.upload_id,
    issues: Math.max(0, Number(r.issues) || 0),
    by: correct ? r.confirmed_by_name : null,
    at: correct ? iso(r.confirmed_at) : null,
    fileName: r.file_name,
    sheetName: r.sheet_name,
    rev: Math.max(0, (Number(r.uploads) || 1) - 1),
    uploadedBy: r.uploaded_by_name,
    uploadedAt: iso(r.created_at),
    overrideNote: override ? r.override_note : null,
  };
}

/** dd-mm-yyyy in India time (same on the server and in the browser). */
export function bomDate(at: string | null): string {
  if (!at) return '';
  const t = new Date(at).getTime();
  if (Number.isNaN(t)) return '';
  const d = new Date(t + 330 * 60_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}-${p(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`;
}

export const bomHref = (orderId: number) => `/orders/${orderId}?tab=bom`;

/** "R2 · client BOM.xlsx" – the revision / file of the BOM (null = no BOM). */
export function bomRevLabel(s: BomStatus): string | null {
  if (s.kind === 'NONE') return null;
  return [s.rev != null ? `R${s.rev}` : null, s.fileName].filter(Boolean).join(' · ') || null;
}

export type BomTone = 'red' | 'amber' | 'green';

export interface BomChipView {
  tone: BomTone;
  /** Chip text. */
  label: string;
  /** Hover text: revision, file, sheet, uploaded / validated, override note. */
  title: string;
  href: string;
  /** Override (Admin): green with a mark. */
  mark: boolean;
}

/** Chip text, colour and hover for one order's BOM. */
export function bomChipView(s: BomStatus): BomChipView {
  const href = bomHref(s.orderId);
  const rev = bomRevLabel(s);
  const hover = (head: string) =>
    [
      head,
      rev ? `Revision ${rev}` : null,
      s.sheetName ? `Sheet ${s.sheetName}` : null,
      s.uploadedAt ? `Uploaded ${bomDate(s.uploadedAt)}${s.uploadedBy ? ` by ${s.uploadedBy}` : ''}` : null,
      s.overrideNote ? `Override note: ${s.overrideNote}` : null,
      'Click to open the latest BOM',
    ]
      .filter(Boolean)
      .join('\n');
  if (s.kind === 'NONE') return { tone: 'red', label: 'No BOM', title: hover('No BOM uploaded for this order yet'), href, mark: false };
  if (s.kind === 'DRAFT') {
    const label = s.issues > 0 ? `BOM draft – ${s.issues} issue${s.issues === 1 ? '' : 's'}` : 'BOM draft – to validate';
    return { tone: 'amber', label, title: hover(s.issues > 0 ? `${s.issues} BOM row(s) with issues – not validated yet` : 'BOM not validated yet (✓ Correct BOM)'), href, mark: false };
  }
  const when = [s.by ? `by ${s.by}` : null, bomDate(s.at) || null].filter(Boolean).join(' ');
  if (s.kind === 'OVERRIDE')
    return { tone: 'green', label: 'BOM ✓ override (Admin)', title: hover(`Validated on Admin override${when ? ` ${when}` : ''}${s.issues ? ` with ${s.issues} row(s) still flagged` : ''}`), href, mark: true };
  return { tone: 'green', label: `BOM ✓ validated${when ? ` ${when}` : ''}`, title: hover(`Validated (✓ Correct BOM)${when ? ` ${when}` : ''}`), href, mark: false };
}

/** Print / PDF text: "BOM: ✓ validated by Satya 09-12-2026 (R2 · file.xlsx)"; `ascii` for standard PDF fonts. */
export function bomPrintText(s: BomStatus, opts: { ascii?: boolean; po?: string | null } = {}): string {
  const v = bomChipView(s);
  const rev = bomRevLabel(s);
  const status = v.label.replace(/^BOM\s*/, '');
  const text = `BOM${opts.po ? ` ${opts.po}` : ''}: ${status}${rev ? ` (${rev})` : ''}`;
  return opts.ascii ? text.replace(/✓\s*/g, 'OK ').replace(/[–—]/g, '-').replace(/·/g, '|') : text;
}
