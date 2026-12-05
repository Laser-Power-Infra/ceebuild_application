/**
 * Common spares & consumables list (Puja 05-12-2026: "against the indents for consumables section we shall auto
 * populate the common spares based on past purchases with boxes for input / update of current stock, proposed moq,
 * generally used for which machine/s – multi selection – … which shall be updated and become the master gradually
 * and then cost allocation becomes easier").
 *
 * Pure helpers:
 *  - commonSpares(): past purchase lines (app stores inward + Tally T05 non-steel lines) grouped by item key, the
 *    items bought at least `minBuys` times in the window, joined to the stores master and its spares row
 *    (machines, MOQ); MOQ / reorder level by R82 (consumableMoq – Costing Master CONSUMABLE_MOQ values passed in).
 *  - machineCost(): consumable cost per machine – an issue against a machine goes to it; an issue without a machine
 *    is split equally over the machines the item is tagged for; else "Not allocated".
 */
import { consumableMoq, moqChangeNeedsApproval, type MoqLimits } from '@/lib/rules/puja0412';
import { categoryOf, itemKey } from './storesMaster';
import { isSteelItem } from './tallyIncoming';

/** Categories that are not shop consumables / spares (RM, order bought-outs, products, fasteners for orders). */
export const NOT_SPARE_CATEGORIES = new Set(['RM_SECTION', 'BOUGHT_OUT', 'SEMI_FINISHED', 'FINISHED', 'FASTENER']);
const NOT_SPARE_WORDS = /\b(ZINC|SPELTER|FREIGHT|TRANSPORT|CARTAGE|ROUND OFF|DISCOUNT|GST|IGST|CGST|SGST|TCS|TDS|LOADING|UNLOADING)\b/;

export interface PurchaseLine {
  src: 'APP' | 'TALLY';
  date: string;
  name: string;
  qty: number;
  uom: string | null;
  rate: number | null;
  amount: number | null;
  vendor: string | null;
}

export interface MasterItem {
  id: number;
  itemKey: string;
  name: string;
  uom: string;
  category: string;
  balance: number;
  lastRate: number | null;
}

export interface SpareRow {
  itemId: number;
  machineIds: number[];
  moq: number | null;
  moqProposed: number | null;
  moqStatus: string | null;
  moqFormula: number | null;
  usedFor: string | null;
  confirmedAt: string | null;
  confirmedBy: string | null;
}

export interface SpareListRow {
  key: string;
  name: string;
  uom: string;
  category: string;
  itemId: number | null;
  inMaster: boolean;
  confirmed: boolean;
  buys: number;
  qtyBought: number;
  valueBought: number;
  firstDate: string;
  lastDate: string;
  lastRate: number | null;
  lastVendor: string | null;
  vendors: string[];
  sources: ('APP' | 'TALLY')[];
  balance: number | null;
  usePer100Mt: number | null;
  formulaMoq: number | null;
  reorderLevel: number | null;
  moq: number | null;
  moqProposed: number | null;
  moqStatus: string | null;
  machineIds: number[];
  usedFor: string | null;
  /** Balance at / below the reorder level (balance known). */
  reorder: boolean;
}

/** A purchase line that may be a shop spare / consumable (not steel, not zinc, not a tax / freight line). */
export function isSpareLine(name: string): boolean {
  const n = name.trim().toUpperCase();
  if (!n || n.length < 3) return false;
  if (isSteelItem(n) || NOT_SPARE_WORDS.test(n)) return false;
  return !NOT_SPARE_CATEGORIES.has(categoryOf(n));
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function monthsBetween(a: string, b: string): number {
  const d = (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000;
  return Math.max(1, Math.round((d / 30.44) * 10) / 10);
}

export interface CommonSparesOpts {
  minBuys: number;
  /** Months of purchases looked at (R82: 30). */
  windowMonths: number;
  avgMtPerMonth: number | null;
  plannedMtPerMonth: number | null;
  limits: MoqLimits | null;
}

export function commonSpares(lines: PurchaseLine[], master: MasterItem[], spares: SpareRow[], o: CommonSparesOpts): SpareListRow[] {
  const byKey = new Map<string, PurchaseLine[]>();
  for (const l of lines) {
    if (!isSpareLine(l.name) || !(l.qty > 0)) continue;
    const k = itemKey(l.name);
    if (!k) continue;
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(l);
  }
  const masterByKey = new Map(master.map((m) => [m.itemKey, m]));
  const spareByItem = new Map(spares.map((s) => [s.itemId, s]));
  const out: SpareListRow[] = [];
  const seen = new Set<string>();
  const build = (k: string, ls: PurchaseLine[], m: MasterItem | undefined): SpareListRow => {
    const sorted = [...ls].sort((a, b) => a.date.localeCompare(b.date));
    const last = sorted[sorted.length - 1];
    // A purchase (invoice) counts once even when the same item sits on several lines of the same day / vendor.
    const buys = new Set(sorted.map((l) => `${l.date}|${(l.vendor ?? '').toUpperCase()}`)).size;
    const qty = r3(sorted.reduce((t, l) => t + l.qty, 0));
    const value = Math.round(sorted.reduce((t, l) => t + (l.amount ?? (l.rate ?? 0) * l.qty), 0));
    const sp = m ? spareByItem.get(m.id) : undefined;
    const moqCalc =
      o.limits && o.avgMtPerMonth && o.plannedMtPerMonth && sorted.length
        ? consumableMoq(qty, Math.min(o.windowMonths, monthsBetween(sorted[0].date, last?.date ?? sorted[0].date) || 1), o.avgMtPerMonth, o.plannedMtPerMonth, o.limits)
        : { usePer100Mt: null, moq: null, reorderLevel: null };
    const balance = m ? m.balance : null;
    return {
      key: k,
      name: m?.name ?? last?.name ?? k,
      uom: m?.uom ?? (last?.uom || 'NOS').toUpperCase(),
      category: m?.category ?? categoryOf(last?.name ?? k),
      itemId: m?.id ?? null,
      inMaster: !!m,
      confirmed: !!sp?.confirmedAt,
      buys,
      qtyBought: qty,
      valueBought: value,
      firstDate: sorted[0]?.date ?? '',
      lastDate: last?.date ?? '',
      lastRate: last?.rate ?? m?.lastRate ?? null,
      lastVendor: last?.vendor ?? null,
      vendors: [...new Set(sorted.map((l) => l.vendor).filter((v): v is string => !!v))],
      sources: [...new Set(sorted.map((l) => l.src))],
      balance,
      usePer100Mt: moqCalc.usePer100Mt,
      formulaMoq: moqCalc.moq,
      reorderLevel: moqCalc.reorderLevel,
      moq: sp?.moq ?? null,
      moqProposed: sp?.moqProposed ?? null,
      moqStatus: sp?.moqStatus ?? null,
      machineIds: sp?.machineIds ?? [],
      usedFor: sp?.usedFor ?? null,
      reorder: balance !== null && moqCalc.reorderLevel !== null && balance <= moqCalc.reorderLevel,
    };
  };
  for (const [k, ls] of byKey) {
    const m = masterByKey.get(k);
    const sp = m ? spareByItem.get(m.id) : undefined;
    const buys = new Set(ls.map((l) => `${l.date}|${(l.vendor ?? '').toUpperCase()}`)).size;
    // Common = bought at least minBuys times; an item already confirmed on the spares list always stays.
    if (buys < o.minBuys && !sp) continue;
    out.push(build(k, ls, m));
    seen.add(k);
  }
  // Items confirmed on the list but with no purchase in the window stay on it (the master grows, never shrinks).
  for (const m of master) {
    if (seen.has(m.itemKey) || !spareByItem.has(m.id)) continue;
    out.push(build(m.itemKey, [], m));
  }
  return out.sort((a, b) => Number(b.reorder) - Number(a.reorder) || b.buys - a.buys || b.valueBought - a.valueBought || a.name.localeCompare(b.name));
}

/** MOQ entered on the list: within DEVIATION_PCT of the formula = applied; beyond it (or no formula) = Puja approves. */
export function moqDecision(newMoq: number, formulaMoq: number | null, limits: MoqLimits | null, isAdmin: boolean): 'APPLY' | 'PROPOSE' {
  if (isAdmin) return 'APPLY';
  if (!limits || formulaMoq === null) return 'PROPOSE';
  return moqChangeNeedsApproval(formulaMoq, newMoq, limits) ? 'PROPOSE' : 'APPLY';
}

export interface IssueLine {
  itemId: number;
  machineId: number | null;
  qty: number;
  rate: number | null;
}

export interface MachineCost {
  machineId: number | null;
  rs: number;
  direct: number;
  split: number;
  items: number;
}

/**
 * Consumable cost per machine: an issue against a machine goes to it (direct); an issue without a machine is split
 * equally over the machines the item is tagged for on the spares list (split); otherwise machineId null = not allocated.
 */
export function machineCost(issues: IssueLine[], machinesOf: Map<number, number[]>, rateOf: Map<number, number | null>): MachineCost[] {
  const acc = new Map<number | null, { rs: number; direct: number; split: number; items: Set<number> }>();
  const add = (m: number | null, rs: number, kind: 'direct' | 'split', item: number) => {
    const a = acc.get(m) ?? { rs: 0, direct: 0, split: 0, items: new Set<number>() };
    a.rs += rs;
    a[kind] += rs;
    a.items.add(item);
    acc.set(m, a);
  };
  for (const i of issues) {
    const rate = i.rate ?? rateOf.get(i.itemId) ?? null;
    if (rate === null || !(i.qty > 0)) continue;
    const rs = i.qty * rate;
    if (i.machineId) {
      add(i.machineId, rs, 'direct', i.itemId);
      continue;
    }
    const ms = machinesOf.get(i.itemId) ?? [];
    if (!ms.length) add(null, rs, 'direct', i.itemId);
    else for (const m of ms) add(m, rs / ms.length, 'split', i.itemId);
  }
  return [...acc.entries()]
    .map(([machineId, a]) => ({ machineId, rs: Math.round(a.rs), direct: Math.round(a.direct), split: Math.round(a.split), items: a.items.size }))
    .sort((a, b) => (a.machineId === null ? 1 : b.machineId === null ? -1 : b.rs - a.rs));
}
