// Orders in hand – date sort and the Excel layout (user 05-12-2026: "orders in hand should be visible with date
// sorting option…"; "print the template summary in pdf in coloured version as is available on the main ui view or in
// excel"). Pure: the receive page and /api/production/orders-in-hand/export share it. Tests in tests/inHand.test.ts.

import { worksOrderNo } from './worksOrder';

export const IN_HAND_SORTS = ['due', 'po', 'mc', 'indent', 'prod'] as const;
export type InHandSort = (typeof IN_HAND_SORTS)[number];

export const cleanInHandSort = (v: string | null | undefined): InHandSort => ((IN_HAND_SORTS as readonly string[]).includes(v ?? '') ? (v as InHandSort) : 'due');

export interface InHandDates { po: string | null; mc: string | null; mcFrom: string | null; indent: string | null; indentDraft: boolean; prodStart: string | null }
export interface InHandStage { label: string; pct: number; text?: string }
export interface InHandRow {
  orderId: number;
  poNumber: string;
  client: string | null;
  deliveryDue: string | null;
  bomKg: number;
  fabKg: number;
  dispatchedKg: number;
  unexecKg: number;
  boughtOut: { lines: number; ready: number | null };
  stages: InHandStage[];
  dates: InHandDates;
}

export function inHandDate(o: Pick<InHandRow, 'deliveryDue' | 'dates'>, sort: InHandSort): string | null {
  return sort === 'po' ? o.dates.po : sort === 'mc' ? o.dates.mc : sort === 'indent' ? o.dates.indent : sort === 'prod' ? o.dates.prodStart : o.deliveryDue;
}

/** Sorted copy by the chosen date (ascending unless desc); orders without that date last; ties by PO no. */
export function sortInHand<T extends Pick<InHandRow, 'deliveryDue' | 'dates' | 'poNumber'>>(rows: T[], sort: InHandSort, desc: boolean): T[] {
  return [...rows].sort((a, b) => {
    const x = inHandDate(a, sort);
    const y = inHandDate(b, sort);
    if (!x || !y) return x ? -1 : y ? 1 : a.poNumber.localeCompare(b.poNumber);
    const c = desc ? y.localeCompare(x) : x.localeCompare(y);
    return c || a.poNumber.localeCompare(b.poNumber);
  });
}

/** dd-mm-yyyy, '' when missing. */
export const dmy = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('-') : '');

/** Stage % for a cell: number 0-100, '–' not applicable / no data (pct -1), '' not shown (pct -2). */
const pctCell = (pct: number): number | string => (pct >= 0 ? pct : pct === -2 ? '' : '–');

export const SORT_LABEL: Record<InHandSort, string> = { due: 'Due date', po: 'PO date', mc: 'MC received', indent: 'Indent', prod: 'Production start' };

/**
 * Sheets of the Excel: "Orders in hand" (one row per order: dates, kg, stage % in flow order) and "Stage details"
 * (one row per order + stage with the detail text shown on hover on the screen).
 */
export function inHandSheets(rows: InHandRow[], o: { asOf: string; sort: InHandSort; desc: boolean }): { summary: (string | number)[][]; details: (string | number)[][] } {
  const labels: string[] = [];
  for (const r of rows) for (const s of r.stages) if (!labels.includes(s.label)) labels.push(s.label);
  const title = `Ceebuild · Orders in hand as on ${o.asOf} · sorted by ${SORT_LABEL[o.sort]}${o.desc ? ' (latest first)' : ''} · stage % = progress by weight of fabricated items`;
  // Rule 241 (Puja 11-12-2026): a factory report – the order by its works order no. only (no PO no. / client).
  const head = ['Works order', 'PO date', 'MC received', 'MC from', 'Indent', 'Indent status', 'Production start', 'Due', 'BOM kg', 'Fabricated kg', 'Dispatched kg', 'Unexecuted kg', 'Bought-outs ready', ...labels.map((l) => `${l} %`)];
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const summary: (string | number)[][] = [[title], head];
  const details: (string | number)[][] = [['Works order', 'Stage', '%', 'Detail']];
  for (const r of rows) {
    const by = new Map(r.stages.map((s) => [s.label, s]));
    summary.push([
      worksOrderNo(r.orderId),
      dmy(r.dates.po),
      dmy(r.dates.mc),
      r.dates.mcFrom ?? '',
      dmy(r.dates.indent),
      r.dates.indent ? (r.dates.indentDraft ? 'Draft' : 'Issued') : '',
      dmy(r.dates.prodStart),
      dmy(r.deliveryDue),
      r1(r.bomKg),
      r1(r.fabKg),
      r1(r.dispatchedKg),
      r1(r.unexecKg),
      r.boughtOut.lines ? `${r.boughtOut.ready ?? '–'} of ${r.boughtOut.lines}` : '',
      ...labels.map((l) => (by.has(l) ? pctCell(by.get(l)!.pct) : '')),
    ]);
    for (const s of r.stages) details.push([worksOrderNo(r.orderId), s.label, pctCell(s.pct), s.text ?? '']);
  }
  return { summary, details };
}
