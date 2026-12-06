import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { normalizeDocketNo } from '@/lib/dockets';
import { partyKey } from '@/lib/offer/autoSend';
import { toNum } from '@/lib/bom/parse';
import { classifyFab } from '@/lib/costing/fab';
import { pickRate, type CostResult, type RateRow } from '@/lib/costing/calc';
import {
  bomWeldedPct,
  suggestWeldBasis,
  weldOfferTerms,
  weldPerM,
  weldRatesOn,
  weldReprice,
  weldSlabOn,
  type WeldBasis,
  type WeldHistoryRow,
  type WeldSource,
} from '@/lib/costing/weld';
import { allRates } from './master';

// Welding / fabrication content per enquiry (Puja 06-12-2026). Tables docket_weld_basis / party_weld_profile
// (migration 20261210130000) are read by raw SQL with fallbacks, so the app works before the migration.

const today = () => new Date().toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Only until the Costing Master has WELD_BASIS REPRICE_TOL_PCT (migration seeds 5). */
const REPRICE_TOL_FALLBACK = 5;

type Row = { welded_pct: Prisma.Decimal; weld_m_per_mt: Prisma.Decimal | null; joints_per_mt: Prisma.Decimal | null };
const num = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : Number(d));

export interface SavedWeldBasis extends WeldBasis {
  note: string | null;
  updatedBy: string | null;
  updatedAt: string;
}

async function savedBasis(docketId: number): Promise<SavedWeldBasis | null> {
  const rows = await prisma.$queryRaw<(Row & { source: string; label: string | null; drawing_ref: string | null; note: string | null; updated_by_name: string | null; updated_at: Date })[]>`
    SELECT welded_pct, weld_m_per_mt, joints_per_mt, source, label, drawing_ref, note, updated_by_name, updated_at FROM docket_weld_basis WHERE docket_id = ${docketId}`.catch(() => []);
  const r = rows[0];
  if (!r) return null;
  return {
    weldedPct: Number(r.welded_pct),
    weldMPerMt: num(r.weld_m_per_mt),
    jointsPerMt: num(r.joints_per_mt),
    source: r.source as WeldSource,
    label: r.label ?? (r.source === 'CLIENT' ? 'Given by the client' : 'Entered'),
    drawingRef: r.drawing_ref,
    note: r.note,
    updatedBy: r.updated_by_name,
    updatedAt: r.updated_at.toISOString(),
  };
}

async function clientMemory(partyName: string | null) {
  const k = partyKey(partyName);
  if (!k) return null;
  const rows = await prisma.$queryRaw<(Row & { party_name: string | null })[]>`
    SELECT welded_pct, weld_m_per_mt, joints_per_mt, party_name FROM party_weld_profile WHERE party_key = ${k}`.catch(() => []);
  const r = rows[0];
  return r ? { weldedPct: Number(r.welded_pct), weldMPerMt: num(r.weld_m_per_mt), jointsPerMt: num(r.joints_per_mt), partyName: r.party_name } : null;
}

async function docketItems(docketNo: string | null) {
  if (!docketNo) return [];
  return prisma.itemTable.findMany({ where: { docketNoQtnNo: { equals: normalizeDocketNo(docketNo), mode: 'insensitive' } }, select: { id: true, itemNameParty: true, ourItemName: true } });
}

/** Welded % of a costing's lines (stored detail.result), all sets. */
function costingWeldedPct(detail: unknown): number | null {
  const res = (detail as { result?: CostResult } | null)?.result;
  if (!res) return null;
  if (res.weld) return res.weld.weldedPct;
  return bomWeldedPct((res.lines ?? []).filter((l) => l.status === 'COSTED').map((l) => ({ category: l.category, fabCat: l.fabCat, blackKg: l.blackWtKg * l.sets })));
}

/**
 * Past orders of the same item type (BOM structure type) with the same client, else the same delivery state:
 * the welded % of their applied costings, weld-m / joints per MT from their saved basis.
 */
async function weldHistory(docket: { id: number; partyName: string | null; state: string | null; deliveryState: string | null }, types: string[]): Promise<WeldHistoryRow[]> {
  if (!types.length) return [];
  const rows = await prisma.$queryRaw<{ docket_id: number; party_name: string | null; st: string | null; detail: unknown }[]>`
    SELECT c.docket_id, d.party_name, upper(coalesce(nullif(d.delivery_state, ''), d.state, '')) AS st, c.detail
    FROM item_costings c JOIN item_boms b ON b.id = c.bom_id JOIN "docket-party-name" d ON d.id = c.docket_id
    WHERE c.applied AND c.docket_id <> ${docket.id}
      AND upper(coalesce(b.structure_type, '')) IN (${Prisma.join(types)})
      AND EXISTS (SELECT 1 FROM orders o WHERE o.docket_id = d.id)
    ORDER BY c.id DESC LIMIT 80`.catch(() => []);
  const pk = partyKey(docket.partyName);
  const st = String(docket.deliveryState || docket.state || '').trim().toUpperCase();
  const ids = [...new Set(rows.map((r) => r.docket_id))];
  const bases = ids.length
    ? await prisma.$queryRaw<(Row & { docket_id: number })[]>`SELECT docket_id, welded_pct, weld_m_per_mt, joints_per_mt FROM docket_weld_basis WHERE docket_id IN (${Prisma.join(ids)})`.catch(() => [])
    : [];
  // One row per past docket (the latest costing).
  const seen = new Set<number>();
  const out: WeldHistoryRow[] = [];
  for (const r of rows) {
    if (seen.has(r.docket_id)) continue;
    const same = !!pk && partyKey(r.party_name) === pk;
    if (!same && (!st || r.st !== st)) continue;
    const b = bases.find((x) => x.docket_id === r.docket_id);
    const pct = b ? Number(b.welded_pct) : costingWeldedPct(r.detail);
    if (pct === null) continue;
    seen.add(r.docket_id);
    out.push({ weldedPct: pct, weldMPerMt: b ? num(b.weld_m_per_mt) : null, jointsPerMt: b ? num(b.joints_per_mt) : null, sameClient: same });
  }
  return out;
}

/** Black kg per set, fabrication category of each line of a BOM (current master kg/m). */
async function bomLineWeights(bomId: number) {
  const bom = await prisma.itemBom.findUnique({ where: { id: bomId }, include: { lines: true, groups: true } });
  if (!bom) return null;
  const keys = [...new Set(bom.lines.map((l) => l.sectionKey).filter((k): k is string => !!k))];
  const secs = keys.length ? await prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, kgPerM: true } }) : [];
  const kgm = new Map(secs.map((s) => [s.sectionKey, s.kgPerM.toNumber()]));
  const groupSets = new Map(bom.groups.map((g) => [g.id, toNum(g.sets) ?? 1]));
  const lines = bom.lines.map((l) => {
    const k = (l.sectionKey && kgm.get(l.sectionKey)) || toNum(l.kgPerM) || 0;
    const qty = toNum(l.qtyPerSet) ?? 0;
    const perSet = l.lengthMm && k ? (qty * l.lengthMm * k) / 1000 : (toNum(l.unitWtKg) ?? 0) * qty;
    const sets = l.groupId ? (groupSets.get(l.groupId) ?? 1) : 1;
    const g = l.groupId ? bom.groups.find((x) => x.id === l.groupId) : undefined;
    return {
      category: l.category,
      fabCat: l.fabCat ?? classifyFab({ sectionKey: l.sectionKey, section: l.section, description: l.description, lengthMm: l.lengthMm, structureType: g?.name ?? bom.structureType }),
      blackKg: l.scope === 'IN_SCOPE' ? perSet * sets : 0,
    };
  });
  return { bom, lines, weldedPct: bomWeldedPct(lines) };
}

export interface ItemReprice {
  itemId: number;
  itemName: string | null;
  /** Welded % the applied costing was priced on (0 = priced with no welding); null = old costing / none. */
  pricedPct: number | null;
  /** Welded % of the item's latest BOM; null = no BOM / no structure weight. */
  bomPct: number | null;
  flag: boolean;
  text: string | null;
}

export interface DocketWeld {
  saved: SavedWeldBasis | null;
  /** Pre-fill when nothing is saved: client memory > past orders > safe slab. */
  suggestion: WeldBasis | null;
  historyCount: number;
  tolPct: number;
  /** Variation rate per extra weld-m (welding cost per m x (1 + default VA %)); null = no welding rates. */
  variationPerM: number | null;
  /** Approved BOM vs priced basis, per item (Re-price over tolPct). */
  reprice: ItemReprice[];
  /** Weld metres per BOM line are not captured: the actual weld-m / MT cannot be recalculated. */
  weldMNote: string;
}

function variationRate(rates: RateRow[], date: string): number | null {
  const w = weldRatesOn(rates, date);
  const perM = weldPerM(w);
  if (!(perM > 0)) return null;
  const va = pickRate(rates, 'VA_PCT', null, date)?.value ?? 0;
  return r2(perM * (1 + va / 100));
}

export async function docketWeld(docketId: number): Promise<DocketWeld> {
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: docketId } });
  if (!docket) throw new UserError('Docket not found.');
  const items = await docketItems(docket.docketNoQtnNo);
  const ids = items.map((i) => i.id);
  const [rates, saved, memory, boms, costings] = await Promise.all([
    allRates(),
    savedBasis(docketId),
    clientMemory(docket.partyName),
    ids.length ? prisma.itemBom.findMany({ where: { itemId: { in: ids } }, orderBy: { id: 'desc' }, select: { id: true, itemId: true, structureType: true } }) : Promise.resolve([]),
    ids.length ? prisma.itemCosting.findMany({ where: { itemId: { in: ids }, applied: true }, orderBy: { id: 'desc' }, select: { itemId: true, detail: true } }) : Promise.resolve([]),
  ]);
  const t = today();
  const slab = weldSlabOn(rates, t);
  const types = [...new Set(boms.map((b) => String(b.structureType ?? '').trim().toUpperCase()).filter(Boolean))];
  const history = await weldHistory(docket, types);
  const tolPct = slab.repriceTolPct ?? REPRICE_TOL_FALLBACK;
  const reprice: ItemReprice[] = [];
  for (const i of items) {
    const b = boms.find((x) => x.itemId === i.id);
    const c = costings.find((x) => x.itemId === i.id);
    const res = (c?.detail as { result?: CostResult } | null)?.result;
    // Only a costing priced on a welding basis is compared (no basis = nothing was assumed).
    const pricedPct = res?.weld ? res.weld.weldedPct : null;
    const bomPct = b ? ((await bomLineWeights(b.id))?.weldedPct ?? null) : null;
    if (pricedPct === null && bomPct === null) continue;
    const rp = weldReprice(pricedPct, bomPct, tolPct);
    reprice.push({ itemId: i.id, itemName: i.itemNameParty ?? i.ourItemName, pricedPct, bomPct, flag: rp.flag, text: rp.text });
  }
  return {
    saved,
    suggestion: suggestWeldBasis({ clientMemory: memory, history, slab }),
    historyCount: history.length,
    tolPct,
    variationPerM: variationRate(rates, t),
    reprice,
    weldMNote: 'Weld metres per BOM line are not in the BOM – the actual weld-m / MT cannot be recalculated (only the welded %).',
  };
}

/**
 * Basis the costing of a BOM uses = the docket's saved basis (given by the client, or the assumption saved on the
 * docket costing page). Nothing saved = no welding cost (the existing WELDED fabrication rate stays the only
 * welding cost, so plain / tower items are not re-priced by an assumption nobody confirmed); `hint` then tells the
 * costing that the BOM has welded lines and the basis should be set.
 */
export async function weldBasisForBom(
  bomId: number,
  docketId: number | null,
): Promise<{ basis: { weldedPct: number; weldMPerMt: number | null; label: string; drawingRef: string | null } | null; hint: string | null }> {
  try {
    if (docketId) {
      const s = await savedBasis(docketId);
      if (s) return { basis: { weldedPct: s.weldedPct, weldMPerMt: s.weldMPerMt, label: s.label, drawingRef: s.drawingRef ?? null }, hint: null };
    }
    const w = await bomLineWeights(bomId);
    if (!w || !w.weldedPct || !(w.weldedPct > 0)) return { basis: null, hint: null };
    return { basis: null, hint: `Welding basis not set: ${w.weldedPct}% of the BOM weight is welded work – set the welded % / weld-m per MT on the docket costing page (pre-filled there) so the welded portion is costed and the offer prints the assumption.` };
  } catch (e) {
    console.error('[weld] basis', e);
    return { basis: null, hint: null };
  }
}

/** Save the docket's welding basis (client given / entered) and the client's usual ratio. Logged. */
export async function saveDocketWeld(docketId: number, input: Record<string, unknown>, user: AuthUser) {
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: docketId }, select: { id: true, partyName: true } });
  if (!docket) throw new UserError('Docket not found.');
  const n = (v: unknown) => (v === null || v === undefined || String(v).trim() === '' ? null : toNum(v));
  const pct = n(input.weldedPct);
  if (pct === null || pct < 0 || pct > 100) throw new UserError('Welded % must be between 0 and 100.');
  const m = n(input.weldMPerMt);
  const j = n(input.jointsPerMt);
  if ((m !== null && m < 0) || (j !== null && j < 0)) throw new UserError('Weld metres / joints per MT cannot be negative.');
  const source: WeldSource = input.source === 'CLIENT' ? 'CLIENT' : 'ENTERED';
  const label = String(input.label ?? '').trim().slice(0, 200) || (source === 'CLIENT' ? 'Given by the client' : 'Entered');
  const drawingRef = String(input.drawingRef ?? '').trim().slice(0, 200) || null;
  const note = String(input.note ?? '').trim().slice(0, 500) || null;
  const ok = await prisma.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('docket_weld_basis')::text AS t`.catch(() => [{ t: null }]);
  if (!ok[0]?.t) throw new UserError('The welding basis table is not set up yet – apply the pending migration on Admin → Maintenance first.');
  const before = await savedBasis(docketId);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO docket_weld_basis (docket_id, welded_pct, weld_m_per_mt, joints_per_mt, source, label, drawing_ref, note, updated_by_name, updated_at)
      VALUES (${docketId}, ${pct}, ${m}, ${j}, ${source}, ${label}, ${drawingRef}, ${note}, ${user.name}, now())
      ON CONFLICT (docket_id) DO UPDATE SET welded_pct = EXCLUDED.welded_pct, weld_m_per_mt = EXCLUDED.weld_m_per_mt, joints_per_mt = EXCLUDED.joints_per_mt,
        source = EXCLUDED.source, label = EXCLUDED.label, drawing_ref = EXCLUDED.drawing_ref, note = EXCLUDED.note, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()`;
    await tx.editLog.create({
      data: {
        tableName: 'docket_weld_basis',
        recordId: docketId,
        fieldName: 'WELD_BASIS',
        oldValue: before ? JSON.stringify({ weldedPct: before.weldedPct, weldMPerMt: before.weldMPerMt, jointsPerMt: before.jointsPerMt, source: before.source }) : 'NONE (New Record)',
        newValue: JSON.stringify({ weldedPct: pct, weldMPerMt: m, jointsPerMt: j, source, label, drawingRef, note }),
        ...auditUser(user),
      },
    });
    // Per-client memory (Puja: "save each client's usual welded ratio and pre-fill it next time").
    const k = partyKey(docket.partyName);
    if (k) {
      await tx.$executeRaw`
        INSERT INTO party_weld_profile (party_key, party_name, welded_pct, weld_m_per_mt, joints_per_mt, from_docket_id, updated_by_name, updated_at)
        VALUES (${k}, ${docket.partyName}, ${pct}, ${m}, ${j}, ${docketId}, ${user.name}, now())
        ON CONFLICT (party_key) DO UPDATE SET party_name = EXCLUDED.party_name, welded_pct = EXCLUDED.welded_pct, weld_m_per_mt = EXCLUDED.weld_m_per_mt,
          joints_per_mt = EXCLUDED.joints_per_mt, from_docket_id = EXCLUDED.from_docket_id, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()`;
      await tx.editLog.create({
        data: { tableName: 'party_weld_profile', recordId: docketId, fieldName: `WELD_RATIO ${k}`.slice(0, 100), oldValue: null, newValue: `${pct}% welded, ${m ?? '–'} weld-m/MT, ${j ?? '–'} joints/MT (docket #${docketId})`, ...auditUser(user) },
      });
    }
  });
  return { saved: true, note: 'Re-cost (Save) the items to apply the new welding basis.' };
}

/** Offer terms: Assumptions clause + variation per extra weld-m, when the docket's costings carry welding. */
export async function weldTermsForOffer(docketId: number): Promise<{ label: string; text: string }[]> {
  try {
    const docket = await prisma.dockerPartyName.findUnique({ where: { id: docketId }, select: { docketNoQtnNo: true } });
    const items = await docketItems(docket?.docketNoQtnNo ?? null);
    if (!items.length) return [];
    const costings = await prisma.itemCosting.findMany({ where: { itemId: { in: items.map((i) => i.id) }, applied: true }, orderBy: { id: 'desc' }, select: { detail: true } });
    const welds = costings.map((c) => (c.detail as { result?: CostResult } | null)?.result?.weld).filter((w): w is NonNullable<CostResult['weld']> => !!w);
    if (!welds.length) return [];
    // Several items: the weighted welded % and weld-m / MT over the welded kg.
    const totalKg = welds.reduce((a, w) => a + (w.weldedPct > 0 ? w.weldedKg / (w.weldedPct / 100) : 0), 0);
    const weldedKg = welds.reduce((a, w) => a + w.weldedKg, 0);
    const pct = totalKg > 0 ? r2((weldedKg / totalKg) * 100) : welds[0].weldedPct;
    const weldM = welds.reduce((a, w) => a + w.weldM, 0);
    const m = weldedKg > 0 && weldM > 0 ? r2(weldM / (weldedKg / 1000)) : null;
    const saved = await savedBasis(docketId);
    const rates = await allRates();
    return weldOfferTerms({ weldedPct: pct, weldMPerMt: m, drawingRef: saved?.drawingRef ?? null }, variationRate(rates, today()));
  } catch (e) {
    console.error('[weld] offer terms', e);
    return [];
  }
}

/** Order acceptance (contract review approval): open Re-price flags of the order's docket. */
export async function weldRepriceBlockers(docketId: number): Promise<string[]> {
  try {
    const d = await docketWeld(docketId);
    return d.reprice.filter((r) => r.flag).map((r) => `${(r.itemName ?? `item #${r.itemId}`).slice(0, 40)}: ${r.text}`);
  } catch (e) {
    console.error('[weld] reprice', e);
    return [];
  }
}
