import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { toNum } from '@/lib/bom/parse';
import { normalizeDocketNo } from '@/lib/dockets';
import { offerHsn } from '@/lib/po/hsn';
import { NOT_COSTED_BOM_REQUIRED } from '@/lib/offerBom';
import { pickRate, RATE_KINDS, type RateRow } from '@/lib/costing/calc';
import { manualPrices } from '@/lib/manualPrice';
import { allRates } from './master';
import { docketCosting } from './compute';
import { unitCheck } from '@/lib/costing/units';
import { OFFER_DIFFERS } from '@/lib/finish';
import { assertOfferAllowed } from '@/modules/bomCheck/server/query';

// Rev 2 §11: the quotation as quoted is frozen when it is sent or approved. A snapshot is never
// changed; a new revision is a new row (Rev 0, 1, ...). Back-dated master changes never touch it.

export const SNAPSHOT_STATUSES = ['SENT', 'APPROVED'] as const;

export interface SnapshotItem {
  itemId: number;
  itemNameParty: string | null;
  ourItemName: string | null;
  /** Finish offered (MS_BLACK | PRIMER_PAINTED | HDG | OTHER); absent on snapshots before 30-11-2026. */
  finish?: string | null;
  hsn: string;
  qty: string | null;
  uom: string | null;
  price: string | null;
  uomOfQtn: string | null;
  /** qty x price when both are numbers (same unit), else null. */
  value: number | null;
  costingId: number | null;
  vaPct: number | null;
  sellPerKg: number | null;
  /** Which BOM the price is based on (Puja 30-11, P2); absent on older snapshots. */
  bomBasis?: string | null;
  bomId?: number | null;
  wtPerSetKg?: number | null;
  /** Admin override remark when a structure item was frozen without a BOM. */
  bomOverride?: string | null;
}

export interface SnapshotPayload {
  docket: Record<string, unknown>;
  items: SnapshotItem[];
  /** Latest rate of every kind / subject in force on the quoted date. */
  rates: RateRow[];
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const isYmd = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Rates in force on `date`: one row per kind + subject (latest effective on or before the date). */
function ratesOn(rates: RateRow[], date: string): RateRow[] {
  const out: RateRow[] = [];
  for (const kind of RATE_KINDS) {
    const subjects = [...new Set(rates.filter((r) => r.kind === kind).map((r) => r.subject))];
    for (const s of subjects) {
      const r = pickRate(rates, kind, s, date, false);
      if (r) out.push(r);
    }
  }
  return out;
}

async function buildPayload(docketId: number, quotedOn: string, prices?: Record<number, string>) {
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: docketId } });
  if (!docket) throw new UserError('Docket not found.');
  const no = docket.docketNoQtnNo ? normalizeDocketNo(docket.docketNoQtnNo) : null;
  const items = no ? await prisma.itemTable.findMany({ where: { docketNoQtnNo: no }, orderBy: { id: 'asc' } }) : [];
  const costings = items.length
    ? await prisma.itemCosting.findMany({ where: { itemId: { in: items.map((i) => i.id) } }, orderBy: { id: 'desc' } })
    : [];
  const rates = ratesOn(await allRates(), quotedOn);
  const out: SnapshotItem[] = items.map((i) => {
    const c = costings.find((x) => x.itemId === i.id && x.applied) ?? costings.find((x) => x.itemId === i.id) ?? null;
    const price = prices?.[i.id] ?? i.price;
    const q = toNum(i.qty);
    const pr = toNum(price);
    return {
      itemId: i.id,
      itemNameParty: i.itemNameParty,
      ourItemName: i.ourItemName,
      finish: i.finish,
      hsn: offerHsn(i),
      qty: i.qty,
      uom: i.uom,
      price: price ?? null,
      uomOfQtn: i.uomOfQtn,
      // Offer value in the enquiry's unit (rate converted through kg per set / no. / metre when the units differ).
      value: unitCheck({ qty: q, enquiryUom: i.uom, price: pr, quoteUom: i.uomOfQtn, kgPerSet: c && c.sets.toNumber() > 0 ? (c.billingBasis === 'GALV' ? c.galvWtKg : c.blackWtKg).toNumber() / c.sets.toNumber() : null, unitWeight: i.weightPerPiece, sqmPerSet: toNum(i.sqmPerSet) }).offerValue,
      costingId: c?.id ?? null,
      vaPct: c ? c.vaPct.toNumber() : null,
      sellPerKg: c ? c.sellPerKg.toNumber() : null,
    };
  });
  const { createdAt, updatedAt, ...d } = docket;
  const payload: SnapshotPayload = { docket: { ...d, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() }, items: out, rates };
  return { docket, payload, total: out.reduce((a, x) => a + (x.value ?? 0), 0) };
}

/** Freeze the docket as quoted. Admin only (the quotation is Puja's call). */
export async function freezeQuotation(
  docketId: number,
  input: { quotedOn?: unknown; status?: unknown; note?: unknown; sentTo?: unknown; prices?: Record<number, string>; bomOverride?: unknown },
  user: AuthUser,
) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can freeze a quotation.');
  // Puja 01-12: no offer until the docket's BOM check is "Approved – auto" or "Approved – Puja".
  await assertOfferAllowed(docketId);
  const quotedOn = isYmd(input.quotedOn) ? input.quotedOn : ymd(new Date());
  const status = (SNAPSHOT_STATUSES as readonly string[]).includes(String(input.status)) ? String(input.status) : 'SENT';
  const { docket, payload, total } = await buildPayload(docketId, quotedOn, input.prices);
  if (payload.items.length === 0) throw new UserError('The docket has no items to freeze.');
  // C6: a typed (manual, not system-costed) price must be approved by an Admin before the offer is frozen.
  const items = await prisma.itemTable.findMany({ where: { id: { in: payload.items.map((i) => i.itemId) } }, select: { id: true, price: true, priceSource: true, priceApprovedBy: true, itemNameParty: true } });
  const manual = await manualPrices(items);
  const pending = items.filter((i) => manual[i.id] && manual[i.id].review !== 'APPROVED' && !(input.prices && input.prices[i.id]));
  if (pending.length)
    throw new UserError(
      `Manual price(s) not approved by an Admin: ${pending.map((i) => `#${i.id} ${(i.itemNameParty ?? '').slice(0, 40)}${manual[i.id].review === 'REJECTED' ? ' (rejected)' : ''}`).join('; ')}. Approve them on the docket costing page first.`,
    );
  // Costing screen fix 3: the offer is assessed in the enquiry's unit; no conversion factor blocks it.
  const dc = await docketCosting(docketId);
  // Item 25: a line with no price (only an estimate / nothing) is "Not costed – BOM required": an
  // estimate never goes into the offer.
  const unpriced = dc.rows.filter((r) => !String(r.price ?? '').trim() && !(input.prices && input.prices[r.itemId]));
  if (unpriced.length)
    throw new UserError(`${NOT_COSTED_BOM_REQUIRED}: ${unpriced.map((r) => `#${r.itemId} ${(r.itemNameParty ?? '').slice(0, 40)}`).join('; ')}. Create the BOM and cost it (an estimate is not a price).`);
  // Puja 30-11: finish must be specified and every offer line must match its enquiry line (material,
  // finish, section, unit, quantity). Not overridable here: correct the line or have an Admin confirm the finish.
  const finishBlocked = dc.rows
    .map((r) => ({ r, b: r.finishBlockers.filter((x) => !(input.prices && input.prices[r.itemId] && x.startsWith(`${OFFER_DIFFERS}: unit`))) }))
    .filter((x) => x.b.length);
  if (finishBlocked.length)
    throw new UserError(`Offer cannot be frozen: ${finishBlocked.map(({ r, b }) => `#${r.itemId} ${(r.itemNameParty ?? '').slice(0, 40)}: ${b.join('; ')}`).join(' | ')}`);
  const mismatch = dc.rows.filter((r) => r.unit.mismatch && !(input.prices && input.prices[r.itemId]));
  if (mismatch.length) throw new UserError(`Unit mismatch – conversion missing: ${mismatch.map((r) => `#${r.itemId} ${(r.itemNameParty ?? '').slice(0, 40)} (${r.unit.mismatch})`).join('; ')}. Give the weight per unit or quote in the enquiry's unit.`);
  // Puja 30-11 (P2): structure items must be quoted on a BOM / assembly; an Admin may override with a remark (logged).
  const noBom = dc.rows.filter((r) => r.offerBom.blocker);
  const override = typeof input.bomOverride === 'string' ? input.bomOverride.trim().slice(0, 500) : '';
  if (noBom.length && !override)
    throw new UserError(
      `${noBom[0].offerBom.blocker}: ${noBom.map((r) => `#${r.itemId} ${(r.itemNameParty ?? '').slice(0, 40)}`).join('; ')}. Create the BOM (library drawing, enquiry drawing / GTP, or typed) on the item costing page, or freeze with an Admin override remark.`,
    );
  for (const it of payload.items) {
    const r = dc.rows.find((x) => x.itemId === it.itemId);
    if (!r) continue;
    it.bomBasis = r.offerBom.basis;
    it.bomId = r.bomId;
    it.wtPerSetKg = r.offerBom.wtPerSetKg;
    if (r.offerBom.blocker) it.bomOverride = override;
  }
  return prisma.$transaction(async (tx) => {
    const last = await tx.quotationSnapshot.findFirst({ where: { docketId }, orderBy: { rev: 'desc' }, select: { rev: true } });
    const rev = last ? last.rev + 1 : 0;
    const s = await tx.quotationSnapshot.create({
      data: {
        docketId,
        docketNo: docket.docketNoQtnNo,
        rev,
        quotedOn: new Date(`${quotedOn}T00:00:00Z`),
        status,
        note: typeof input.note === 'string' ? input.note.slice(0, 1000) || null : null,
        sentTo: typeof input.sentTo === 'string' ? input.sentTo.slice(0, 300) || null : null,
        totalValue: Math.round(total * 100) / 100,
        payload: payload as unknown as Prisma.InputJsonValue,
        createdById: user.id,
        createdByName: user.name,
      },
    });
    await tx.editLog.create({
      data: {
        tableName: 'quotation_snapshots',
        recordId: s.id,
        fieldName: 'ALL_FIELDS',
        oldValue: 'NONE (New Record)',
        newValue: JSON.stringify({ docketId, rev, quotedOn, status, items: payload.items.length, total: s.totalValue?.toNumber() ?? null }),
        ...auditUser(user),
      },
    });
    if (noBom.length)
      await tx.editLog.create({
        data: {
          tableName: 'quotation_snapshots',
          recordId: s.id,
          fieldName: 'BOM_OVERRIDE (quoted without BOM)',
          oldValue: noBom.map((r) => `#${r.itemId} ${(r.itemNameParty ?? '').slice(0, 60)}`).join('; ').slice(0, 2000),
          newValue: override,
          ...auditUser(user),
        },
      });
    return { id: s.id, rev, bomOverrides: noBom.length };
  });
}

export interface SnapshotRow {
  id: number;
  rev: number;
  quotedOn: string;
  status: string;
  note: string | null;
  sentTo: string | null;
  totalValue: number | null;
  createdByName: string | null;
  createdAt: string;
  items: SnapshotItem[];
  rateCount: number;
}

/** Costing history of a docket: every frozen revision, newest first, and the live prices to compare. */
export async function quotationHistory(docketId: number) {
  const rows = await prisma.quotationSnapshot.findMany({ where: { docketId }, orderBy: { rev: 'desc' } });
  const live = await buildPayload(docketId, ymd(new Date()));
  const snapshots: SnapshotRow[] = rows.map((r) => {
    const p = r.payload as unknown as SnapshotPayload;
    return {
      id: r.id,
      rev: r.rev,
      quotedOn: ymd(r.quotedOn),
      status: r.status,
      note: r.note,
      sentTo: r.sentTo,
      totalValue: r.totalValue ? r.totalValue.toNumber() : null,
      createdByName: r.createdByName,
      createdAt: r.createdAt.toISOString(),
      items: p.items ?? [],
      rateCount: p.rates?.length ?? 0,
    };
  });
  return { snapshots, live: live.payload.items, liveTotal: Math.round(live.total * 100) / 100 };
}
