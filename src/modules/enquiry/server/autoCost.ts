import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { normalizeDocketNo } from '@/lib/dockets';
import { toNum } from '@/lib/bom/parse';
import { convertRate, flatKgPerMetre, normUnit } from '@/lib/costing/unitAlias';
import { createBomFromDrawing } from '@/modules/costing/server/itemBom';
import { saveCosting } from '@/modules/costing/server/compute';
import { autoBomDocket, type AutoBomLine } from '@/modules/costing/server/autoBomDocket';
import { noRuleReason } from '@/lib/costing/singlePiece';
import { detectFinish } from '@/lib/finish';
import { NOT_COSTED_BOM_REQUIRED } from '@/lib/offerBom';
import { AS_PER_IS_NOTE, isStandardsFor, specAttached } from '@/lib/enquiry/isBasis';

// Rev 2 §2 E4-E5 (stage 2, first part): as soon as an enquiry docket exists, every item gets a draft
// price the same day, without waiting for missing inputs:
//   1. APPROVED_DRAWING - the enquiry line is the same structure as an approved drawing (the AI picked
//      its type): BOM copied from the drawing (DRAFT, to be checked) and costed with the Costing Master.
//   2. LAST_QUOTED - no drawing: the last price we quoted for the same item, marked ESTIMATE.
//   3. NONE - nothing to go on: listed as "needs BOM / drawing from the party".
// Nothing is applied to the quotation and nothing is sent: the result is stored on the enquiry row
// ("budgetary – subject to drawing / BOM") for Puja's approval.

const SYSTEM: AuthUser = { id: 0, username: 'enquiry-automation', name: 'Enquiry automation (n8n)', role: 'User' } as AuthUser;

export interface AutoCostLine {
  itemId: number;
  description: string | null;
  ourItemName: string | null;
  qty: string | null;
  uom: string | null;
  /** AS_PER_IS = no technical specification came with the enquiry: BOM listed as per IS (user 05-12-2026). */
  basis: 'APPROVED_DRAWING' | 'AS_PER_IS' | 'LAST_QUOTED' | 'NONE';
  /** Standards the BOM is listed to (no spec attached); printed on the offer. */
  isStandards?: string[];
  drawing?: string | null;
  bomId?: number;
  costingId?: number;
  /** Rs per kg (structure) or per unit, before GST. */
  rate?: number | null;
  rateUnit?: string | null;
  total?: number | null;
  ok?: boolean;
  note: string;
}

export interface AutoCostResult {
  at: string;
  quoteDate: string;
  lines: AutoCostLine[];
  budgetary: boolean;
  total: number | null;
  needs: string[];
}

export async function autoCostEnquiry(intakeId: number): Promise<AutoCostResult | null> {
  // Puja 23-12-2026: the items are named by two AI readers before a BOM is taken for them. At most 90 s here (n8n waits);
  // a slower reading finishes by itself and the offer waits for it.
  const { checkEnquiryItems } = await import('./itemCheck');
  await Promise.race([checkEnquiryItems(intakeId).catch((e: Error) => console.error('[enquiry item check]', intakeId, e.message)), new Promise((r) => setTimeout(r, 90_000).unref())]);
  const intake = await prisma.enquiryIntake.findUnique({ where: { id: intakeId } });
  if (!intake?.docketId) return null;
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: intake.docketId } });
  if (!docket?.docketNoQtnNo) return null;
  const raw = (intake.extracted ?? {}) as { items?: { description?: string; libraryType?: string | null }[]; documents?: { type?: string | null }[] };
  // Puja 07-12-2026 (CEE-000545): the rule routes (plain section, single piece by section + length, repeat product) make
  // the BOMs of the whole docket first, inside one BOM-check hold; the draft costing below runs inside the same hold and
  // the docket is checked ONCE at the end (then prices applied / offer proposed / our drawing made when it passes).
  // Lines with a library drawing keep that drawing as their BOM source.
  const preItems = await prisma.itemTable.findMany({ where: { docketNoQtnNo: normalizeDocketNo(docket.docketNoQtnNo) }, orderBy: { id: 'asc' }, select: { id: true } });
  const skip = new Set<number>();
  for (const [i, it] of preItems.entries()) {
    const t = raw.items?.[i]?.libraryType?.trim();
    if (t && (await prisma.approvedDrawing.findFirst({ where: { status: 'APPROVED', itemType: t }, select: { id: true } }))) skip.add(it.id);
  }
  const box: { out: AutoCostResult | null } = { out: null };
  const batch = await autoBomDocket(intake.docketId, {
    user: SYSTEM,
    why: 'enquiry intake',
    skipItems: skip,
    work: async (lines) => {
      box.out = await costEnquiryLines(intakeId, docket.docketNoQtnNo!, raw, lines);
    },
  });
  // Another batch running on the docket, or a failure before the costing: the draft costing still runs.
  return box.out ?? (await costEnquiryLines(intakeId, docket.docketNoQtnNo, raw, batch?.lines ?? []));
}

async function costEnquiryLines(
  intakeId: number,
  docketNo: string,
  raw: { items?: { description?: string; libraryType?: string | null }[]; documents?: { type?: string | null }[] },
  auto: AutoBomLine[],
): Promise<AutoCostResult> {
  const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: normalizeDocketNo(docketNo) }, orderBy: { id: 'asc' } });
  // No technical specification attached: the BOM is listed as per IS (standard sections / weights), and said so.
  const asPerIs = !specAttached(raw.documents);
  const quoteDate = new Date().toISOString().slice(0, 10);
  const lines: AutoCostLine[] = [];
  for (const [i, it] of items.entries()) {
    const base = { itemId: it.id, description: it.itemNameParty, ourItemName: it.ourItemName, qty: it.qty, uom: it.uom };
    const libraryType = raw.items?.[i]?.libraryType?.trim() || null;
    try {
      const existing = await prisma.itemBom.findFirst({ where: { itemId: it.id }, orderBy: { id: 'desc' } });
      const drawing = !existing && libraryType ? await prisma.approvedDrawing.findFirst({ where: { status: 'APPROVED', itemType: libraryType }, orderBy: { approvalDate: 'desc' } }) : null;
      // The standard BOM by rule (plain section / single piece by section + length / same product made before) was made
      // by autoBomDocket before this loop; never a guess when no rule applies.
      const ruleNote = auto.find((a) => a.itemId === it.id)?.note ?? noRuleReason(it.itemNameParty);
      const bomId = existing?.id ?? (drawing ? (await createBomFromDrawing(it.id, drawing.id, libraryType, SYSTEM)).id : null);
      const isStd = asPerIs ? isStandardsFor(it.itemNameParty, it.finish) : undefined;
      if (bomId) {
        const c = await saveCosting(bomId, { quoteDate, apply: false }, SYSTEM);
        const row = await prisma.itemCosting.findUnique({ where: { id: c.id } });
        const flags = (row?.flags ?? {}) as { ok?: boolean; messages?: string[] };
        const perKg = /^(KG|KGS|MT)$/i.test(it.uom ?? '') || !row?.sellPerSet || row.sellPerSet.toNumber() === 0;
        lines.push({
          ...base,
          basis: asPerIs && !drawing ? 'AS_PER_IS' : 'APPROVED_DRAWING',
          isStandards: isStd,
          drawing: drawing ? `${drawing.drawingNo} rev ${drawing.revision}` : existing?.drawingRef ?? null,
          bomId,
          costingId: c.id,
          rate: row ? (perKg ? row.sellPerKg.toNumber() : row.sellPerSet.toNumber()) : null,
          rateUnit: perKg ? 'Rs/kg' : 'Rs/set',
          total: row ? row.sellTotal.toNumber() : null,
          ok: !!flags.ok,
          note: `${asPerIs ? `${AS_PER_IS_NOTE} (${(isStd ?? []).join('; ')}). ` : ''}Costed from the ${drawing || !asPerIs ? 'approved drawing' : 'standard BOM'} (BOM is a DRAFT to check)${flags.ok ? '' : `; open points: ${(flags.messages ?? []).slice(0, 3).join(' ')}`}`,
        });
        continue;
      }
      const last = await sameItemQuoted(it);
      if (last) {
        // Item 25: reference only – no current RM / zinc / freight; not in the offer total, BOM required.
        lines.push({ ...base, basis: 'LAST_QUOTED', rate: last.value, rateUnit: `Rs/${last.unit.toLowerCase()}`, total: null, ok: false, note: `${NOT_COSTED_BOM_REQUIRED}. Reference only (grey): same item last quoted Rs ${last.value}/${last.unit.toLowerCase()} (${last.ref}) – no current RM rate, zinc / galvanising or freight` });
        continue;
      }
      lines.push({ ...base, basis: 'NONE', isStandards: isStd, note: `${ruleNote}. ${asPerIs ? `${AS_PER_IS_NOTE}: no standard BOM for this item yet – make the BOM as per ${(isStd ?? []).join('; ')}` : 'No approved drawing or earlier price: BOM / drawing needed from the party'}` });
    } catch (e) {
      lines.push({ ...base, basis: 'NONE', note: `Could not cost: ${(e as Error).message.slice(0, 200)}` });
    }
  }
  const totals = lines.map((l) => l.total).filter((t): t is number => typeof t === 'number');
  const result: AutoCostResult = {
    at: new Date().toISOString(),
    quoteDate,
    lines,
    budgetary: lines.some((l) => (l.basis !== 'APPROVED_DRAWING' && l.basis !== 'AS_PER_IS') || !l.ok),
    total: totals.length ? Math.round(totals.reduce((a, b) => a + b, 0) * 100) / 100 : null,
    needs: lines.filter((l) => l.basis === 'NONE' || l.basis === 'LAST_QUOTED').map((l) => `${l.description ?? 'item'}: BOM / drawing (${NOT_COSTED_BOM_REQUIRED.toLowerCase()})`),
  };
  await prisma.enquiryIntake.update({ where: { id: intakeId }, data: { autoCost: result as unknown as Prisma.InputJsonValue } });
  return result;
}

/**
 * Every docket (typed on the dashboard or made from a mail) gets DRAFT prices right away, Puja's rule
 * (Rev 2 §2 stage 2): nothing is put on the item or the quotation without approval.
 *   - docket made from an enquiry -> autoCostEnquiry (drawing BOM costing / last quoted ESTIMATE / needs BOM),
 *     shown on Quotation -> Enquiries.
 *   - item with a BOM             -> M14 costing saved NOT applied (item costing page: check, then Apply).
 * Item prices typed or applied by a person are never changed.
 */
export async function autoPriceDocket(docketNo: string | null | undefined, user: AuthUser = SYSTEM) {
  const no = docketNo ? normalizeDocketNo(docketNo) : null;
  if (!no) return { drafts: 0 };
  const docket = await prisma.dockerPartyName.findUnique({ where: { docketNoQtnNo: no }, select: { id: true } });
  // Puja 03-12-2026 / 07-12-2026: the BOM is made right after the docket / item is created when a rule can make it
  // (plain section supply, single piece by section + length, the same product made before) – the whole docket in one
  // batch with ONE BOM check at the end (autoBomDocket), no "Create BOM" click.
  const intake = docket ? await prisma.enquiryIntake.findFirst({ where: { docketId: docket.id }, orderBy: { id: 'desc' }, select: { id: true } }) : null;
  if (intake) {
    const r = await autoCostEnquiry(intake.id);
    return { drafts: r?.lines.filter((l) => l.basis !== 'NONE').length ?? 0 };
  }
  if (!docket) return { drafts: 0 };
  const quoteDate = new Date().toISOString().slice(0, 10);
  let drafts = 0;
  let ran = false;
  const draftAll = async () => {
    ran = true;
    const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: no, OR: [{ price: null }, { price: '' }] }, orderBy: { id: 'asc' } });
    for (const it of items) {
      try {
        const bom = await prisma.itemBom.findFirst({ where: { itemId: it.id }, orderBy: { id: 'desc' } });
        if (!bom) continue;
        await saveCosting(bom.id, { quoteDate, apply: false }, user);
        drafts++;
      } catch (e) {
        console.error('[auto price draft]', no, it.id, (e as Error).message);
      }
    }
  };
  const batch = await autoBomDocket(docket.id, { user, why: 'docket / items added', work: draftAll });
  if (!batch && !ran) await draftAll();
  return { drafts };
}

/** Puja's "last quoted" for a draft: the same material + size quoted before in the same unit (see itemKey). */
async function sameItemQuoted(it: { id: number; itemNameParty: string | null; uom: string | null; uomOfQtn: string | null; docketNoQtnNo: string | null }) {
  const key = itemKey(it.itemNameParty);
  const unit = (it.uomOfQtn || it.uom || '').trim().toUpperCase();
  if (!key || !unit) return null;
  const cands = await prisma.itemTable.findMany({
    where: {
      id: { not: it.id },
      docketNoQtnNo: { not: it.docketNoQtnNo },
      price: { not: null },
      NOT: { price: '' },
      OR: [{ uomOfQtn: { equals: unit, mode: 'insensitive' } }, { uomOfQtn: null, uom: { equals: unit, mode: 'insensitive' } }],
    },
    orderBy: { id: 'desc' },
    take: 3000,
    select: { price: true, docketNoQtnNo: true, itemNameParty: true },
  });
  const prev = cands.find((c) => itemKey(c.itemNameParty) === key);
  const v = toNum(prev?.price);
  return v && v > 0 ? { value: v, unit, ref: `${prev!.docketNoQtnNo ?? 'earlier docket'} "${String(prev!.itemNameParty).slice(0, 50)}"` } : null;
}

/**
 * Material + size key of an item line: "GI Flat 50x6 mm Riser" -> "GI|FLAT|50X6", "GI FLAT SIZE:50MM X 6MM (2\" x 1/4\")"
 * -> "GI|FLAT|50X6", "MS ANGLE ISA 5050 SIZE 50MM X 50MM X 6MM" -> "MS|ANGLE|50X50X6". Null when no shape or size is found.
 */
export function itemKey(name: string | null | undefined): string | null {
  const s = String(name ?? '').toUpperCase().replace(/\(.*?\)/g, ' ');
  const shape = s.match(/\b(FLAT|ANGLE|CHANNEL|ROD|PIPE|BEAM|STRIP|PLATE|BOLT|NUT|WASHER|CLAMP|FENCING|MESH)\b/)?.[1];
  if (!shape) return null;
  const SIZE = /(\d+(?:\.\d+)?)\s*(?:MM)?\s*[X\*]\s*(\d+(?:\.\d+)?)(?:\s*(?:MM)?\s*[X\*]\s*(\d+(?:\.\d+)?))?/;
  // Size outside brackets first (inch equivalents are often in brackets); else the size in brackets:
  // "G.I.Strip (25 X 3 mm)" (30-11).
  const m = s.match(SIZE) ?? String(name ?? '').toUpperCase().match(SIZE);
  if (!m) return null;
  const dims = [m[1], m[2], m[3]].filter(Boolean).map((d) => String(Number(d)));
  // Finish from the wording (G.I. / galvanised / HDG / zinc = GI, painted = PT, MS / black = MS). A line that does not
  // say is never matched to an MS or GI price (CEE-000531: "MS FLAT 50x10" took the Rs 84 of "G.I Flat 50x10").
  const f = detectFinish(String(name ?? ''));
  const coat = f === 'HDG' ? 'GI' : f === 'PRIMER_PAINTED' ? 'PT' : f === 'MS_BLACK' ? 'MS' : f === 'OTHER' ? 'OT' : 'NA';
  // A line that is more than the bare section (with clamp, nuts & bolts, holding, support, assembly ...) is
  // a different product: "M.S. ANGLE 75X75X6 WITH HOLDING CLAMP, N & B" never prices a plain 75x75x6 angle.
  const extra = /\b(WITH|CLAMP|BOLT|BOLTS|NUT|NUTS|N\s*&\s*B|HOLDING|SUPPORT|ASSEMBL\w*|SET|STRUCTURE|FABRICATED)\b/.test(s.replace(shape, '')) ? '|+' : '';
  return `${coat}|${shape}|${dims.join('X')}${extra}`;
}

export interface DraftPrice {
  price: number;
  unit: string;
  /** M14_DRAFT = unapplied BOM costing, ENQUIRY = enquiry draft, ESTIMATE = same item last quoted. */
  source: 'M14_DRAFT' | 'ENQUIRY' | 'ESTIMATE';
  note: string;
  /** Item 25: an estimate is not a costing – "Not costed – BOM required", grey reference only. */
  notCosted?: boolean;
}

/**
 * Draft prices for items that have no price yet, for the docket table (shown grey, never saved on the
 * item: Puja's rule - a price is applied only after approval). One query per source, not per item.
 */
export async function draftPrices(items: { id: number; itemNameParty: string | null; uom: string | null; uomOfQtn: string | null; price: string | null; docketNoQtnNo: string | null }[], docketIds: number[]) {
  const open = items.filter((i) => !String(i.price ?? '').trim());
  const out: Record<number, DraftPrice> = {};
  if (!open.length) return out;
  const ids = open.map((i) => i.id);
  const isKg = (u: string | null) => /^(KG|KGS|MT)$/i.test((u ?? '').trim());
  // 1. M14 costing saved but not applied (latest per item).
  const costs = await prisma.itemCosting.findMany({ where: { itemId: { in: ids }, applied: false }, orderBy: { id: 'desc' }, select: { id: true, itemId: true, sellPerKg: true, sellPerSet: true } });
  for (const c of costs) {
    if (out[c.itemId]) continue;
    const it = open.find((i) => i.id === c.itemId)!;
    // Puja 30-11: the draft is shown in the enquiry's unit (per set for a set enquiry, CEE-000533).
    const perKg = isKg(it.uom) || c.sellPerSet.toNumber() === 0;
    out[c.itemId] = { price: perKg ? c.sellPerKg.toNumber() : c.sellPerSet.toNumber(), unit: perKg ? 'KG' : (it.uom || 'SET').toUpperCase(), source: 'M14_DRAFT', note: `M14 BOM costing #${c.id} (draft) – open the item costing and Apply` };
  }
  // 2. Enquiry draft (autoCost on the enquiry row).
  if (docketIds.length) {
    const intakes = await prisma.enquiryIntake.findMany({ where: { docketId: { in: docketIds }, NOT: { autoCost: { equals: Prisma.DbNull } } }, select: { autoCost: true } });
    for (const r of intakes)
      for (const l of ((r.autoCost as unknown as AutoCostResult | null)?.lines ?? [])) {
        if (out[l.itemId] || !ids.includes(l.itemId) || !(typeof l.rate === 'number' && l.rate > 0)) continue;
        const est = l.basis === 'LAST_QUOTED';
        out[l.itemId] = { price: l.rate, unit: String(l.rateUnit ?? '').replace(/^Rs\//i, '').toUpperCase() || 'KG', source: est ? 'ESTIMATE' : 'ENQUIRY', notCosted: est || undefined, note: l.note };
      }
  }
  // 3. Same material + size last quoted, shown in the ENQUIRY's unit (Puja 30-11): the same unit, else
  //    converted per kg <-> per MT, or per kg <-> per metre for flats / strips (CEE-000540: GI strip 25x3
  //    asked per metre, quoted before per kg).
  const rest = open.filter((i) => !out[i.id] && itemKey(i.itemNameParty));
  if (rest.length) {
    const priced = await prisma.itemTable.findMany({ where: { price: { not: null }, NOT: { price: '' } }, orderBy: { id: 'desc' }, take: 5000, select: { itemNameParty: true, price: true, uom: true, uomOfQtn: true, docketNoQtnNo: true } });
    const best = new Map<string, { price: number; ref: string; docket: string | null }>();
    for (const p of priced) {
      const k = itemKey(p.itemNameParty);
      const v = toNum(p.price);
      const u = normUnit(p.uomOfQtn) ?? normUnit(p.uom);
      if (!k || !u || !(v && v > 0)) continue;
      const any = `${k}#${u}`;
      if (!best.has(any)) best.set(any, { price: v, ref: `${p.docketNoQtnNo ?? 'earlier docket'} "${String(p.itemNameParty).slice(0, 50)}"`, docket: p.docketNoQtnNo });
    }
    for (const it of rest) {
      const key = itemKey(it.itemNameParty)!;
      const unit = normUnit(it.uom) ?? normUnit(it.uomOfQtn);
      if (!unit) continue;
      const kgPerM = flatKgPerMetre(key);
      const mine = (h: { docket: string | null } | undefined) => !h || (h.docket && h.docket === it.docketNoQtnNo);
      const same = best.get(`${key}#${unit}`);
      if (!mine(same)) {
        out[it.id] = { price: same!.price, unit, source: 'ESTIMATE', notCosted: true, note: `${NOT_COSTED_BOM_REQUIRED}. Reference only: same item last quoted in ${same!.ref} – no current RM rate, zinc / galvanising or freight` };
        continue;
      }
      for (const from of ['KG', 'MT', 'M']) {
        const h = best.get(`${key}#${from}`);
        if (from === unit || mine(h)) continue;
        const rate = convertRate(h!.price, from, unit, kgPerM);
        if (rate === null) continue;
        const working = from === 'KG' && unit === 'M' ? ` × ${kgPerM} kg/m (black)` : from === 'M' && unit === 'KG' ? ` ÷ ${kgPerM} kg/m (black)` : '';
        out[it.id] = { price: rate, unit, source: 'ESTIMATE', notCosted: true, note: `${NOT_COSTED_BOM_REQUIRED}. Reference only: Rs ${h!.price}/${from.toLowerCase()}${working} = Rs ${rate}/${unit.toLowerCase()} – same item last quoted in ${h!.ref}; no current RM rate, zinc / galvanising or freight` };
        break;
      }
    }
  }
  return out;
}
