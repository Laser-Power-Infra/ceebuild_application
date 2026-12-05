// Stores master (Puja 01-12-2026, spec 7B): consumables / spares / earth & GI pipes / fasteners bought for the
// factory (248 items from the purchase history; importer scripts/import_store_items.ts). Satya proposes the min
// stock, Puja approves; issue against a machine / production card; reorder list = balance below the approved
// min stock. Fasteners inward and the complaints register live here too. Pure rules (tests/stores.test.ts).

export const STORE_CATEGORIES = ['CONSUMABLE', 'SPARE', 'TOOL', 'EARTHING', 'GI_PIPE', 'FASTENER', 'SAFETY', 'ELECTRICAL', 'PAINT', 'OTHER', 'RM_SECTION', 'BOUGHT_OUT', 'SEMI_FINISHED', 'FINISHED'] as const;
export type StoreCategory = (typeof STORE_CATEGORIES)[number];

/** Category guessed from the item name (importer / new item). */
export function categoryOf(name: string): StoreCategory {
  const s = name.toUpperCase();
  if (/\bEARTH(ING)?\b|\bCHEMICAL EARTH|\bELECTRODE ROD/.test(s)) return 'EARTHING';
  if (/\bGI\b.*\bPIPE|\bPIPE\b.*\bGI\b/.test(s)) return 'GI_PIPE';
  if (/\bBOLT|\bNUT\b|\bNUTS\b|\bWASHER|\bSCREW|\bFASTENER|\bANCHOR/.test(s)) return 'FASTENER';
  if (/\bGLOVE|\bHELMET|\bGOGGLE|\bSHOE|\bAPRON|\bMASK\b/.test(s)) return 'SAFETY';
  if (/\bCUTTING WHEEL|\bGRINDING|\bDISC\b|\bELECTRODE|\bWELDING ROD|\bWIRE\b|\bBLADE|\bGAS\b|\bOXYGEN|\bDA\b/.test(s)) return 'CONSUMABLE';
  if (/\bDRILL|\bPUNCH|\bDIE\b|\bTAP\b|\bBIT\b/.test(s)) return 'TOOL';
  if (/\bBEARING|\bBELT|\bSEAL|\bGEAR|\bHYDRAULIC|\bOIL\b|\bGREASE/.test(s)) return 'SPARE';
  if (/\bCABLE|\bSWITCH|\bMCB|\bLAMP|\bBULB|\bMOTOR/.test(s)) return 'ELECTRICAL';
  if (/\bPAINT|\bPRIMER|\bTHINNER|\bZINC RICH/.test(s)) return 'PAINT';
  return 'OTHER';
}

/** Key used to de-duplicate item names ("Cutting Wheel 14\"" == "CUTTING  WHEEL 14 inch"). */
export const itemKey = (name: string) =>
  name
    .toUpperCase()
    .replace(/["”]/g, ' INCH ')
    .replace(/\bINCHES\b/g, 'INCH')
    .replace(/[^A-Z0-9.]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');

export interface StoreBalanceIn {
  id: number;
  name: string;
  uom: string;
  minStock: number | null;
  /** IN − OUT ± ADJ */
  balance: number;
  lastRate?: number | null;
  /** Average issue per 30 days (for the suggested qty). */
  monthlyUse?: number | null;
}

/** Reorder list: approved min stock set and balance below it; suggested qty tops up to max(min, 1 month use). */
export function reorderList(items: StoreBalanceIn[]): (StoreBalanceIn & { shortBy: number; suggestQty: number })[] {
  return items
    .filter((i) => i.minStock !== null && i.minStock > 0 && i.balance < i.minStock)
    .map((i) => {
      const target = Math.max(i.minStock!, i.monthlyUse ?? 0);
      return { ...i, shortBy: Math.round((i.minStock! - i.balance) * 1000) / 1000, suggestQty: Math.ceil(target - i.balance) };
    })
    .sort((a, b) => b.shortBy / (b.minStock || 1) - a.shortBy / (a.minStock || 1));
}

export type MinStockState = 'NONE' | 'PROPOSED' | 'APPROVED' | 'REJECTED';
/** What the min stock column shows: approved value, plus a pending proposal for Puja. */
export function minStockState(o: { minStock: number | null; proposedMin: number | null; proposalStatus: string | null }): { state: MinStockState; text: string } {
  if (o.proposalStatus === 'PROPOSED' && o.proposedMin !== null) return { state: 'PROPOSED', text: `${o.minStock ?? '–'} → ${o.proposedMin} (awaiting Puja)` };
  if (o.proposalStatus === 'REJECTED') return { state: 'REJECTED', text: `${o.minStock ?? '–'} (last proposal rejected)` };
  return o.minStock !== null ? { state: 'APPROVED', text: String(o.minStock) } : { state: 'NONE', text: '–' };
}

/** Stock balance from moves. */
export function balanceOf(moves: { direction: string; qty: number }[]): number {
  let b = 0;
  for (const m of moves) b += m.direction === 'IN' ? m.qty : m.direction === 'OUT' ? -m.qty : m.qty;
  return Math.round(b * 1000) / 1000;
}

/** An issue may not take the balance below zero. */
export function checkIssue(balance: number, qty: number, target: { machineId: number | null; cardNo: string | null; empCode?: string | null }): string | null {
  if (!(qty > 0)) return 'Issue qty must be above 0.';
  // Puja 05-12-2026: an issue is against a machine code, a production card or an employee code.
  if (!target.machineId && !target.cardNo && !target.empCode) return 'Issue against a machine, a production card or an employee code.';
  if (qty > balance) return `Only ${balance} in stock.`;
  return null;
}

// ---------------------------------------------------------------- CSV importer (scripts/import_store_items.ts)

/** Minimal CSV parser (quotes, commas, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') row.push(cell), (cell = '');
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

export interface ImportItem {
  name: string;
  key: string;
  uom: string;
  category: StoreCategory;
  lastRate: number | null;
  lastVendor: string | null;
  purchases: number;
}

/**
 * Purchase lines (name, uom, rate, vendor columns by header) -> distinct store items. Headers matched loosely:
 * item / description / name; uom / unit; rate; vendor / supplier / party.
 */
export function itemsFromPurchaseRows(rows: string[][]): { items: ImportItem[]; skipped: number } {
  if (!rows.length) return { items: [], skipped: 0 };
  const h = rows[0].map((x) => x.trim().toLowerCase());
  const col = (...names: string[]) => h.findIndex((x) => names.some((n) => x === n || x.includes(n)));
  const ci = col('item', 'description', 'name');
  const cu = col('uom', 'unit');
  const cr = col('rate');
  const cv = col('vendor', 'supplier', 'party');
  if (ci < 0) throw new Error('No item / description column in the header.');
  const by = new Map<string, ImportItem>();
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const name = String(r[ci] ?? '').trim().replace(/\s+/g, ' ');
    if (!name) {
      skipped++;
      continue;
    }
    const key = itemKey(name);
    const rate = cr >= 0 ? Number(String(r[cr] ?? '').replace(/[^0-9.]/g, '')) || null : null;
    const prev = by.get(key);
    if (prev) {
      prev.purchases++;
      if (rate) prev.lastRate = rate;
      if (cv >= 0 && r[cv]) prev.lastVendor = r[cv].trim();
      continue;
    }
    by.set(key, { name, key, uom: (cu >= 0 && String(r[cu] ?? '').trim().toUpperCase()) || 'NOS', category: categoryOf(name), lastRate: rate, lastVendor: cv >= 0 ? String(r[cv] ?? '').trim() || null : null, purchases: 1 });
  }
  return { items: [...by.values()].sort((a, b) => a.name.localeCompare(b.name)), skipped };
}

// ---------------------------------------------------------------- complaints register

export const COMPLAINT_SOURCES = ['CLIENT', 'VENDOR', 'INTERNAL', 'CONTRACTOR', 'TRANSPORTER'] as const;
export const COMPLAINT_STATUSES = ['OPEN', 'IN_PROGRESS', 'CLOSED'] as const;
/** Days open; overdue when past the target date and not closed. */
export function complaintAge(o: { raisedDate: string; targetDate: string | null; status: string; today: string }): { days: number; overdue: boolean } {
  const days = Math.max(0, Math.round((Date.parse(o.today) - Date.parse(o.raisedDate)) / 86400000));
  return { days, overdue: o.status !== 'CLOSED' && !!o.targetDate && o.targetDate < o.today };
}
