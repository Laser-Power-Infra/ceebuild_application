import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { pickRate } from '@/lib/costing/calc';
import { allRates } from '@/modules/costing/server/master';
import { execSettings } from '@/modules/orderExec/server/common';
import { offerValidityDays as validityOf, offerValidTill, decideChangeOutcome, type ChangeAskedBy } from '@/lib/offer/offerRules';
import { enquiryAssignCode } from '@/lib/stores/stockReservation';

// Puja 25-12-2026 (voice, rule discussion):
// - Offer validity never more than a week (exec_settings OFFER_VALIDITY_DAYS, capped at 7); printed on the offer.
// - BOM changed after an offer went: show whether the offer is still valid; a change the PARTY asked for (quantity too) =
//   revised offer through the normal BOM check + VA rules; a change from OUR side = re-cost at today's actual rates, show
//   the new VA and the ways to bring the cost down (free stock / offcut, combining with other open indents, cheaper
//   regular supplier / galvaniser). VA still >= minimum = offer unchanged, logged; below = approval (to Puja via Arpan).
// - What the kept rate relies on (free stock / offcut rows) is reserved for that offer until its validity ends, released
//   by itself after; a PO booked against the docket moves it to the order.

const sql = Prisma.sql;
const ymd = (d: Date) => new Date(d.getTime() + 5.5 * 3600000).toISOString().slice(0, 10);

export async function offerValidityDays(): Promise<number> {
  return validityOf((await execSettings()).OFFER_VALIDITY_DAYS);
}

/** The last offer actually sent for a docket with its validity. */
export async function lastSentOffer(docketId: number) {
  const s = await prisma.offerSend.findFirst({ where: { docketId, status: 'SENT', sentAt: { not: null } }, orderBy: { id: 'desc' }, select: { id: true, sentAt: true, offerValue: true, docketNo: true } });
  if (!s?.sentAt) return null;
  const days = await offerValidityDays();
  const till = offerValidTill(s.sentAt, days);
  return { id: s.id, sentAt: s.sentAt, value: s.offerValue ? Number(s.offerValue) : null, docketNo: s.docketNo, validTill: till, valid: ymd(new Date()) <= till, days };
}

/** Who asked for the BOM change: a party mail (amendment / clarification / revised enquiry) after the offer, else our side. */
async function askedBy(docketId: number, since: Date, trigger: string, detail: string | null): Promise<{ by: ChangeAskedBy; why: string }> {
  const set = await prisma.$queryRaw<{ asked_by: string; note: string | null }[]>(sql`SELECT asked_by, note FROM offer_change_asked WHERE docket_id = ${docketId} AND created_at >= ${since} ORDER BY id DESC LIMIT 1`).catch(() => []);
  if (set[0]) return { by: set[0].asked_by === 'PARTY' ? 'PARTY' : 'OUR_SIDE', why: `marked ${set[0].asked_by === 'PARTY' ? 'party request' : 'our side'}${set[0].note ? ` – ${set[0].note}` : ''}` };
  if (/party|amend|revis|enquiry|client/i.test(`${trigger} ${detail ?? ''}`)) return { by: 'PARTY', why: `trigger "${trigger}${detail ? ` – ${detail}` : ''}"` };
  const mail = await prisma.enquiryIntake.findFirst({ where: { docketId, createdAt: { gt: since }, classification: { in: ['AMENDMENT', 'CLARIFICATION', 'ENQUIRY'] } }, orderBy: { id: 'desc' }, select: { id: true, subject: true } });
  if (mail) return { by: 'PARTY', why: `party mail after the offer (#${mail.id} "${(mail.subject ?? '').slice(0, 60)}")` };
  return { by: 'OUR_SIDE', why: 'no party request on record after the offer – our-side change' };
}

/**
 * Called by the BOM check before the offer is queued. True = queue the (revised) offer as usual. False = an offer is out
 * and the change is ours: the offer stays, the change is re-costed and reviewed (async, logged in offer_change_reviews).
 */
export async function offerChangeGate(docketId: number, runId: number, trigger: string, detail: string | null, byName: string): Promise<boolean> {
  try {
    const last = await lastSentOffer(docketId);
    if (!last) return true;
    const who = await askedBy(docketId, last.sentAt, trigger, detail);
    if (who.by === 'PARTY') {
      await saveReview({ docketId, offerSendId: last.id, runId, askedBy: 'PARTY', askedWhy: who.why, validTill: last.validTill, valid: last.valid, quoted: last.value, outcome: 'REVISED_OFFER', note: 'Party asked for the change: revised offer through the BOM check + standard VA rules (OFFER_AUTO_SEND decides the mail).', byName });
      return true;
    }
    void reviewOurSideChange(docketId, runId, last, who.why, byName).catch((e) => console.error('[offer change review]', docketId, e));
    return false;
  } catch (e) {
    console.error('[offer change gate]', docketId, e);
    return true;
  }
}

interface Review {
  docketId: number;
  offerSendId: number;
  runId: number;
  askedBy: ChangeAskedBy;
  askedWhy: string;
  validTill: string;
  valid: boolean;
  quoted: number | null;
  newCost?: number | null;
  newVaPct?: number | null;
  minVaPct?: number | null;
  outcome: string;
  options?: string[];
  reserved?: number[];
  note: string;
  byName: string;
}

async function saveReview(r: Review) {
  const rows = await prisma.$queryRaw<{ id: number }[]>(sql`INSERT INTO offer_change_reviews (docket_id, offer_send_id, bom_check_run_id, asked_by, asked_why, offer_valid_till, offer_valid, quoted_value, new_cost, new_va_pct, min_va_pct, outcome, options, reserved_store_ids, note, created_by_name)
    VALUES (${r.docketId}, ${r.offerSendId}, ${r.runId}, ${r.askedBy}, ${r.askedWhy}, ${r.validTill}::date, ${r.valid}, ${r.quoted}, ${r.newCost ?? null}, ${r.newVaPct ?? null}, ${r.minVaPct ?? null}, ${r.outcome}, ${JSON.stringify(r.options ?? [])}::jsonb, ${r.reserved ?? []}::int[], ${r.note}, ${r.byName}) RETURNING id`).catch((e) => {
    console.error('[offer change review] save', e);
    return [] as { id: number }[];
  });
  const id = rows[0]?.id ?? 0;
  await prisma.editLog.create({ data: { tableName: 'offer_change_reviews', recordId: id, fieldName: 'outcome', oldValue: `offer #${r.offerSendId} valid till ${r.validTill}${r.valid ? '' : ' (expired)'}`, newValue: `${r.askedBy}: ${r.outcome} – ${r.note}`.slice(0, 2000), userName: r.byName } });
  return id;
}

/** Our-side change: re-cost every item at today's rates, compare with the quoted value, list ways to cut the cost. */
async function reviewOurSideChange(docketId: number, runId: number, last: NonNullable<Awaited<ReturnType<typeof lastSentOffer>>>, why: string, byName: string) {
  const { previewCosting } = await import('@/modules/costing/server/compute');
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: docketId }, select: { docketNoQtnNo: true } });
  const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: docket?.docketNoQtnNo ?? '__none__' }, select: { id: true } });
  const boms = items.length ? await prisma.itemBom.findMany({ where: { itemId: { in: items.map((i) => i.id) } }, orderBy: { id: 'desc' }, select: { id: true, itemId: true } }) : [];
  const latest = new Map<number, number>();
  for (const b of boms) if (!latest.has(b.itemId)) latest.set(b.itemId, b.id);
  let cost = 0;
  const sections = new Map<string, number>();
  const notes: string[] = [];
  for (const bomId of latest.values()) {
    try {
      const p = await previewCosting(bomId, {});
      cost += p.result.costTotal;
      for (const s of p.sectionWeights) sections.set(s.key, (sections.get(s.key) ?? 0) + s.kg);
    } catch (e) {
      notes.push(`BOM #${bomId}: not costed (${(e as Error).message.slice(0, 80)})`);
    }
  }
  const rates = await allRates();
  const today = ymd(new Date());
  const minVa = pickRate(rates, 'MIN_VA_PCT', null, today)?.value ?? 8;
  const quoted = last.value;
  const va = quoted !== null && cost > 0 ? Math.round(((quoted - cost) / cost) * 10000) / 100 : null;
  const opts = await costCutOptions(docketId, sections, today);
  const saving = opts.stockSavingRs;
  const vaWithSavings = quoted !== null && cost - saving > 0 ? Math.round(((quoted - (cost - saving)) / (cost - saving)) * 10000) / 100 : null;
  const outcome = decideChangeOutcome({ vaPct: va, vaWithSavingsPct: saving > 0 ? vaWithSavings : null, minVaPct: minVa, offerValid: last.valid });
  let reserved: number[] = [];
  if (outcome === 'KEPT_WITH_SAVINGS' && last.valid) reserved = await reserveForOffer(docketId, last.docketNo ?? docket?.docketNoQtnNo ?? `#${docketId}`, opts.stockIds, last.validTill, byName);
  const id = await saveReview({
    docketId, offerSendId: last.id, runId, askedBy: 'OUR_SIDE', askedWhy: why, validTill: last.validTill, valid: last.valid, quoted, newCost: Math.round(cost), newVaPct: va, minVaPct: minVa, outcome, options: [...opts.lines, ...notes], reserved,
    note: outcome === 'UNCHANGED' ? `Offer unchanged: VA ${va}% at today's rates (min ${minVa}%).` : outcome === 'KEPT_WITH_SAVINGS' ? `Offer kept: VA ${va}% alone, ${vaWithSavings}% with the free stock assigned to this enquiry till ${last.validTill}.` : outcome === 'EXPIRED' ? `Offer expired on ${last.validTill}: nothing sent to the party; re-offer only when they ask.` : `VA ${va ?? '–'}% at today's rates is below the minimum ${minVa}% – Puja decides: bear it, or revised offer with the reason.`,
    byName,
  });
  if (outcome === 'APPROVAL') {
    const { submitForApproval } = await import('@/modules/controls/server/approvalQueue');
    await submitForApproval({ source: 'offerchange', approvalType: 'PUJA_OFFER_VA_BELOW_MIN', title: `${docket?.docketNoQtnNo ?? docketId}: our BOM change – VA ${va ?? '–'}% below minimum ${minVa}%`, detail: `Offer #${last.id} (Rs ${quoted?.toLocaleString('en-IN') ?? '–'}) valid till ${last.validTill}; cost now Rs ${Math.round(cost).toLocaleString('en-IN')}. Approve = keep the offer (bear the margin); Return = send a revised offer with the reason. Ways to cut cost: ${opts.lines.join(' · ').slice(0, 900)}`, refTable: 'offer_change_reviews', refId: id, party: null, amount: quoted, href: `/dockets/${docketId}` }, { id: 0, name: byName });
  }
}

/** Ways to bring the cost down for the sections of the BOM (figures from the records only). */
async function costCutOptions(docketId: number, sections: Map<string, number>, today: string) {
  const keys = [...sections.keys()];
  const lines: string[] = [];
  let stockSavingRs = 0;
  const stockIds: number[] = [];
  if (!keys.length) return { lines: ['No BOM sections to compare.'], stockSavingRs, stockIds };
  const rates = await allRates();
  const scrap = pickRate(rates, 'SCRAP_RATE', null, today)?.value ?? null;
  const free = await prisma.rmStoreStock.findMany({ where: { sectionKey: { in: keys }, active: true, qty: { gt: 0 }, reservedIndentNo: null, notToCut: null }, orderBy: [{ sectionKey: 'asc' }, { lengthMm: 'desc' }], select: { id: true, sectionKey: true, section: true, lengthMm: true, qty: true, kind: true } });
  const kgm = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, kgPerM: true } })).map((s) => [s.sectionKey, s.kgPerM ? Number(s.kgPerM) : 0]));
  const usedKg = new Map<string, number>();
  for (const r of free) {
    const need = (sections.get(r.sectionKey) ?? 0) - (usedKg.get(r.sectionKey) ?? 0);
    if (need <= 0) continue;
    const kg = Math.min(need, (r.lengthMm / 1000) * r.qty * (kgm.get(r.sectionKey) ?? 0));
    if (kg <= 0) continue;
    usedKg.set(r.sectionKey, (usedKg.get(r.sectionKey) ?? 0) + kg);
    const rm = pickRate(rates, 'RM_RATE', r.sectionKey, today)?.value ?? null;
    // Offcut counts at scrap rate (Puja 25-12-2026); a full bar at the lower of today's and its old rate – today's here.
    const perKg = rm !== null ? (r.kind === 'OFFCUT' && scrap !== null ? rm - scrap : 0) : 0;
    stockSavingRs += Math.max(0, perKg) * kg;
    stockIds.push(r.id);
    lines.push(`Free ${r.kind === 'OFFCUT' ? 'offcut' : 'stock'} ${r.section} ${r.lengthMm} mm × ${r.qty} (~${Math.round(kg)} kg${perKg > 0 ? `, saves ~Rs ${Math.round(perKg * kg).toLocaleString('en-IN')} at scrap rate` : ', no buying'})`);
  }
  const open = await prisma.rmIndentLine.findMany({ where: { sectionKey: { in: keys }, indent: { status: 'DRAFT' } }, select: { sectionKey: true, sectionLabel: true, bars: true, indent: { select: { indentNo: true } } }, take: 40 });
  const bySec = new Map<string, string[]>();
  for (const l of open) bySec.set(l.sectionKey, [...(bySec.get(l.sectionKey) ?? []), `${l.indent.indentNo} (${l.bars} bars)`]);
  for (const [k, list] of bySec) lines.push(`Combine with open draft indents for ${k}: ${[...new Set(list)].slice(0, 4).join(', ')} – one lot, full bars, less offcut`);
  const galv = await prisma.vendorRateContract.findMany({ where: { process: 'GALVANISING', effectiveFrom: { lte: new Date() }, OR: [{ validTo: null }, { validTo: { gte: new Date() } }] }, orderBy: { rate: 'asc' }, select: { rate: true, party: { select: { name: true } } }, take: 3 });
  if (galv.length > 1) lines.push(`Galvaniser: cheapest contract ${galv[0].party.name} Rs ${Number(galv[0].rate)}/kg (next ${galv[1].party.name} Rs ${Number(galv[1].rate)}/kg)`);
  const quotes = await prisma.$queryRaw<{ family: string; supplier: string; rate: number }[]>(sql`SELECT subject AS family, COALESCE(source, '') AS supplier, value::float AS rate FROM cost_rates WHERE kind = 'RM_RATE' AND effective_from >= (now() - interval '30 days') AND subject IS NOT NULL ORDER BY value ASC LIMIT 5`).catch(() => []);
  for (const q of quotes.slice(0, 2)) lines.push(`Steel: lowest recent rate ${q.family} Rs ${q.rate}/kg (${q.supplier.slice(0, 50)})`);
  if (!lines.length) lines.push('No free stock, open indent or cheaper contract found for these sections.');
  return { lines, stockSavingRs: Math.round(stockSavingRs), stockIds };
}

/** Assign free store rows to the enquiry till its offer validity ("Assigned to enquiry <docket>", code OFFER:<docket>; never Free, never on hold). */
export async function reserveForOffer(docketId: number, docketNo: string, storeIds: number[], validTill: string, byName: string): Promise<number[]> {
  const done: number[] = [];
  for (const id of storeIds) {
    const n = await prisma.rmStoreStock.updateMany({ where: { id, active: true, reservedIndentNo: null, notToCut: null }, data: { reservedIndentNo: enquiryAssignCode(docketNo), updatedByName: byName } });
    if (!n.count) continue;
    done.push(id);
    await prisma.$executeRaw(sql`INSERT INTO offer_reservations (docket_id, docket_no, store_id, valid_till, status, created_by_name) VALUES (${docketId}, ${docketNo}, ${id}, ${validTill}::date, 'ACTIVE', ${byName})`);
    await prisma.editLog.create({ data: { tableName: 'rm_store_stock', recordId: id, fieldName: 'reserved_indent_no', oldValue: null, newValue: `${enquiryAssignCode(docketNo)} – assigned to enquiry ${docketNo} till the offer validity ${validTill} (Puja 25-12-2026)`, userName: byName } });
  }
  return done;
}

/** Daily: offer reservations past validity released; those whose docket got an order (PO) move to that order. */
export async function offerReservationsJob(byName = 'Offer reservations (automatic)') {
  const rows = await prisma.$queryRaw<{ id: number; docket_id: number; docket_no: string; store_id: number; valid_till: Date }[]>(sql`SELECT id, docket_id, docket_no, store_id, valid_till FROM offer_reservations WHERE status = 'ACTIVE'`).catch(() => []);
  let moved = 0;
  let released = 0;
  const today = ymd(new Date());
  for (const r of rows) {
    const order = await prisma.order.findFirst({ where: { docketId: r.docket_id }, orderBy: { id: 'asc' }, select: { id: true, createdAt: true } });
    const till = r.valid_till.toISOString().slice(0, 10);
    const code = enquiryAssignCode(r.docket_no);
    if (order && ymd(order.createdAt) <= till) {
      const n = await prisma.rmStoreStock.updateMany({ where: { id: r.store_id, reservedIndentNo: code }, data: { reservedIndentNo: `IND-${order.id}-STOCK`, updatedByName: byName } });
      await prisma.$executeRaw(sql`UPDATE offer_reservations SET status = 'MOVED_TO_ORDER', order_id = ${order.id}, closed_at = now() WHERE id = ${r.id}`);
      await prisma.editLog.create({ data: { tableName: 'rm_store_stock', recordId: r.store_id, fieldName: 'reserved_indent_no', oldValue: code, newValue: n.count ? `IND-${order.id}-STOCK – PO booked within the offer validity` : 'row changed meanwhile – reservation closed', userName: byName } });
      moved++;
    } else if (today > till) {
      await prisma.rmStoreStock.updateMany({ where: { id: r.store_id, reservedIndentNo: code }, data: { reservedIndentNo: null, updatedByName: byName } });
      await prisma.$executeRaw(sql`UPDATE offer_reservations SET status = 'RELEASED', closed_at = now() WHERE id = ${r.id}`);
      await prisma.editLog.create({ data: { tableName: 'rm_store_stock', recordId: r.store_id, fieldName: 'reserved_indent_no', oldValue: code, newValue: `released – offer validity ${till} over`, userName: byName } });
      released++;
    }
  }
  return { active: rows.length, moved, released };
}

/** Mark who asked for the BOM change of a docket (Office / Admin), read by the next BOM check. */
export async function markChangeAskedBy(docketId: number, by: ChangeAskedBy, note: string, user: { name: string }) {
  await prisma.$executeRaw(sql`INSERT INTO offer_change_asked (docket_id, asked_by, note, created_by_name) VALUES (${docketId}, ${by}, ${note || null}, ${user.name})`);
  await prisma.editLog.create({ data: { tableName: 'offer_change_asked', recordId: docketId, fieldName: 'asked_by', oldValue: null, newValue: `${by}${note ? ` – ${note}` : ''}`, userName: user.name } });
  return `BOM change marked as ${by === 'PARTY' ? 'party request' : 'our side'}.`;
}

/** Docket panel: offer validity + the latest change review. */
export async function offerChangeStatus(docketId: number) {
  const last = await lastSentOffer(docketId);
  const rev = await prisma.$queryRaw<{ asked_by: string; outcome: string; note: string; new_va_pct: number | null; options: string[]; created_at: Date }[]>(sql`SELECT asked_by, outcome, note, new_va_pct::float AS new_va_pct, options, created_at FROM offer_change_reviews WHERE docket_id = ${docketId} ORDER BY id DESC LIMIT 1`).catch(() => []);
  return { last, review: rev[0] ?? null };
}
