// Stores additions (Puja Agarwal, GM, 05-12-2026). Pure rules (tests/storesWip.test.ts).
// - "jis bhi trh k indents aj tak bane h unk sabhi sections include krne h": every section / item of every indent ever
//   made (RM bar indents, bought-out BOM lines, ERP indents, stores indents) is an item of the stores master.
// - "alternate option reqd to input finished product": a store receipt can be a semi-finished or finished product.
// - "kitna kaam baki h ya current production stage completed till": such an entry records the stage completed and the
//   work still to be done.
import { categoryOf, itemKey } from './storesMaster';

export const STORE_ITEM_KINDS = ['ITEM', 'SEMI_FINISHED', 'FINISHED'] as const;
export type StoreItemKind = (typeof STORE_ITEM_KINDS)[number];
export const STORE_ITEM_KIND_LABELS: Record<StoreItemKind, string> = {
  ITEM: 'Bought item / section',
  SEMI_FINISHED: 'Semi-finished (work pending)',
  FINISHED: 'Finished product',
};

/** Production stages in flow order (cutting -> … -> packing). */
export const WIP_STAGES = [
  { key: 'CUTTING', label: 'Cutting' },
  { key: 'HOLING', label: 'Punching / drilling' },
  { key: 'NOTCHING', label: 'Notching' },
  { key: 'BENDING', label: 'Bending' },
  { key: 'WELDING', label: 'Welding' },
  { key: 'THREADING', label: 'Threading (outside)' },
  { key: 'MARKING', label: 'Marking / stamping' },
  { key: 'GALVANISING', label: 'Galvanising' },
  { key: 'PAINTING', label: 'Painting' },
  { key: 'INSPECTION', label: 'Inspection' },
  { key: 'PACKING', label: 'Packing' },
] as const;
export type WipStage = (typeof WIP_STAGES)[number]['key'];
export const stageLabel = (k: string | null | undefined) => WIP_STAGES.find((s) => s.key === k)?.label ?? (k ?? '–');

/**
 * Stages still to be done after the stage completed. `route` = the mark's own stages (from its drawing / routing) when
 * known, else every stage in the flow. FINISHED = nothing left. Ticked stages (`picked`) win when given.
 */
export function stagesLeft(kind: StoreItemKind, stageDone: string | null, route: readonly string[] | null, picked?: readonly string[]): WipStage[] {
  if (kind === 'FINISHED') return [];
  const order = WIP_STAGES.map((s) => s.key) as WipStage[];
  if (picked && picked.length) return order.filter((k) => picked.includes(k));
  const done = stageDone ? order.indexOf(stageDone as WipStage) : -1;
  const own = route && route.length ? order.filter((k) => route.includes(k)) : order;
  return own.filter((k) => order.indexOf(k) > done);
}

/** "Welding done · left: Marking, Galvanising, Inspection, Packing" */
export function wipText(kind: StoreItemKind, stageDone: string | null, left: readonly string[], workLeft: string | null): string {
  if (kind === 'FINISHED') return 'Finished – ready for dispatch';
  const a = stageDone ? `${stageLabel(stageDone)} done` : 'No stage done';
  const b = left.length ? `left: ${left.map(stageLabel).join(', ')}` : 'nothing left';
  return `${a} · ${b}${workLeft ? ` · ${workLeft}` : ''}`;
}

/** Store item name / key of a semi-finished or finished product: one item per order + mark. */
export function wipItem(kind: Exclude<StoreItemKind, 'ITEM'>, poNumber: string, markNo: string, description: string | null) {
  const name = `${kind === 'FINISHED' ? 'FG' : 'WIP'} ${markNo.toUpperCase()}${description ? ` ${description}` : ''} (PO ${poNumber})`.slice(0, 200);
  return { name, key: `${kind === 'FINISHED' ? 'FG' : 'WIP'}|${poNumber.toUpperCase()}|${markNo.toUpperCase()}` };
}

export type IndentSource = 'RM' | 'BO' | 'ERP';
export interface IndentItemIn {
  name: string | null;
  uom: string | null;
  source: IndentSource;
}
export interface NewStoreItem {
  key: string;
  name: string;
  category: string;
  uom: string;
  source: string;
}

const UOM: Record<string, string> = { KGS: 'KG', KILOGRAM: 'KG', NO: 'NOS', 'NO.': 'NOS', NUMBERS: 'NOS', PCS: 'NOS', PC: 'NOS', MTR: 'M', MTRS: 'M', METER: 'M', LTR: 'L', LITRE: 'L', SET: 'SET', SETS: 'SET', MT: 'MT' };
export const normUom = (u: string | null | undefined, fallback: string) => {
  const t = String(u ?? '').trim().toUpperCase();
  return t ? (UOM[t] ?? t.slice(0, 10)) : fallback;
};

/**
 * Items of all indents not yet in the stores master (by item key, first spelling wins): RM sections = category
 * RM_SECTION in kg; bought-out lines = their category from the name, else BOUGHT_OUT; ERP indent items = category from
 * the name. Blank / numeric-only names are skipped.
 */
export function itemsFromIndents(rows: IndentItemIn[], existingKeys: Set<string>): NewStoreItem[] {
  const out = new Map<string, NewStoreItem>();
  for (const r of rows) {
    const name = String(r.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!name || !/[A-Za-z]/.test(name)) continue;
    const key = itemKey(name);
    if (!key || existingKeys.has(key) || out.has(key)) continue;
    const guess = categoryOf(name);
    const category = r.source === 'RM' ? 'RM_SECTION' : r.source === 'BO' ? (guess === 'OTHER' ? 'BOUGHT_OUT' : guess) : guess;
    out.set(key, { key, name, category, uom: r.source === 'RM' ? 'KG' : normUom(r.uom, 'NOS'), source: `INDENT_${r.source}` });
  }
  return [...out.values()];
}

/** Count difference = physical − book (the ADJ move qty when Satya confirms). */
export const countDiff = (book: number, physical: number) => Math.round((physical - book) * 1000) / 1000;
