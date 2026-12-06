import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { PURCHASE_CATEGORIES, categoriesOfVendor, checklistMissing, deliveryFollowUp, indentTiles, isCategory, vendorRating, type SectionTile, type VendorRating } from '@/lib/orderExec/purchase';
import { numSetting } from '@/lib/orderExec/settings';
import { assertVendorApprovedForPo } from '@/modules/admin/server/masters';
import { execSettings, istToday, logEdit, num, optDate, optNum, optText, txt, ymd } from './common';

const sql = Prisma.sql;

/** Combined RM indent tiles by section over the issued indents of open orders (or one order). */
export async function sectionTiles(orderId?: number): Promise<SectionTile[]> {
  const where = orderId ? sql`ri.order_id = ${orderId}` : sql`o.cancel_status IS NULL`;
  // Open (ISSUED) and Draft indents of live orders; LEGACY indents (closed contracts, record only) whatever the order's state.
  const lines = await prisma.$queryRaw<{ order_id: number; status: string; section_key: string; section_label: string | null; wt: number | null; ordered: number | null }[]>(sql`
    SELECT ri.order_id, ri.status, l.section_key, l.section_label, coalesce(l.wt_kg, 0)::float AS wt,
      (CASE WHEN l.ordered_to_kind <> 'NOT_ORDERED' THEN coalesce(l.wt_kg * coalesce(l.ordered_bars, l.bars)::numeric / nullif(l.bars, 0), l.wt_kg) ELSE 0 END)::float AS ordered
    FROM rm_indent_lines l JOIN rm_indents ri ON ri.id = l.indent_id JOIN orders o ON o.id = ri.order_id
    WHERE l.line_type <> 'STOCK' AND ((ri.status IN ('ISSUED', 'DRAFT') AND ${where}) OR (ri.status = 'LEGACY' AND ${orderId ? sql`ri.order_id = ${orderId}` : sql`TRUE`}))`);
  const rec = await prisma.$queryRaw<{ section_key: string; kg: number | null }[]>(sql`
    SELECT upper(l.section_key) AS section_key, sum(coalesce(l.wt_kg, 0))::float AS kg
    FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id JOIN orders o ON o.id = r.order_id
    WHERE l.decision <> 'REJECTED' AND ${orderId ? sql`r.order_id = ${orderId}` : sql`o.cancel_status IS NULL`}
    GROUP BY upper(l.section_key)`);
  return indentTiles(
    lines.map((l) => ({ orderId: l.order_id, sectionKey: l.section_key, sectionLabel: l.section_label, requiredKg: l.wt ?? 0, orderedKg: l.ordered ?? 0, kind: (l.status === 'DRAFT' || l.status === 'LEGACY' ? l.status : 'ISSUED') as 'ISSUED' | 'DRAFT' | 'LEGACY' })),
    new Map(rec.map((r) => [r.section_key, r.kg ?? 0])),
  );
}

export interface SupplierRow {
  id: number | null;
  name: string;
  categories: string[];
  state: string | null;
  contact: string | null;
  status: string;
  approved: boolean;
  history: number;
  rating: VendorRating;
}

/** Supplier list by category (vendor master + purchase history), with the vendor rating. Never client names. */
export async function supplierList(): Promise<SupplierRow[]> {
  const s = await execSettings();
  const [vendors, hist, props] = await Promise.all([
    prisma.partyMaster.findMany({ where: { OR: [{ vendorTypes: { isEmpty: false } }, { partyTypes: { hasSome: ['VENDOR', 'SUPPLIER'] } }] }, orderBy: { name: 'asc' } }),
    prisma.$queryRaw<{ name: string; n: number }[]>(sql`
      SELECT upper(btrim(ordered_to_name)) AS name, count(*)::int AS n FROM rm_indent_lines WHERE coalesce(btrim(ordered_to_name), '') <> '' GROUP BY 1`),
    prisma.purchaseProposal.findMany({ where: { deletedAt: null }, select: { vendorName: true, vendorPartyId: true, category: true, status: true, promisedDate: true, receivedDate: true, rejectedPct: true } }),
  ]);
  const histBy = new Map(hist.map((h) => [h.name, h.n]));
  const late = numSetting(s, 'VENDOR_LATE_DAYS');
  const rows: SupplierRow[] = vendors.map((v) => {
    const mine = props.filter((p) => p.vendorPartyId === v.id || p.vendorName.toUpperCase() === v.name.toUpperCase());
    const cats = new Set<string>([...categoriesOfVendor({ vendorTypes: v.vendorTypes, itemsSupplied: v.itemsSupplied }), ...mine.map((p) => p.category)]);
    return {
      id: v.id,
      name: v.name,
      categories: [...cats],
      state: v.state,
      contact: [v.contactPerson, v.mobile].filter(Boolean).join(', ') || null,
      status: v.vendorStatus,
      approved: v.vendorStatus === 'ACTIVE' || v.vendorStatus === 'APPROVED',
      history: (histBy.get(v.name.toUpperCase()) ?? 0) + mine.length,
      rating: vendorRating(mine.map((p) => ({ promisedDate: ymd(p.promisedDate), receivedDate: ymd(p.receivedDate), rejectedPct: num(p.rejectedPct) })), late),
    };
  });
  // Suppliers seen only in purchase history (not yet in the vendor master).
  const known = new Set(vendors.map((v) => v.name.toUpperCase()));
  for (const h of hist)
    if (!known.has(h.name)) rows.push({ id: null, name: h.name, categories: ['RM'], state: null, contact: null, status: 'NOT IN MASTER', approved: false, history: h.n, rating: vendorRating([], late) });
  return rows;
}

export async function checklistItems() {
  const rows = await prisma.purchaseChecklistItem.findMany({ where: { active: true }, orderBy: [{ itemType: 'asc' }, { seq: 'asc' }] });
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.itemType] ??= []).push(r.checkText);
  return out;
}

export interface ProposalView {
  id: number;
  proposalNo: string;
  category: string;
  itemType: string;
  vendorName: string;
  orderId: number | null;
  items: string;
  qtyText: string | null;
  value: number | null;
  checklist: Record<string, boolean>;
  status: string;
  promisedDate: string | null;
  receivedDate: string | null;
  rejectedPct: number | null;
  approvedByName: string | null;
  remark: string | null;
  createdByName: string | null;
  createdAt: string;
  followUp: string | null;
  followups: { id: number; note: string; nextDate: string | null; by: string | null; at: string }[];
}

export async function listProposals(filter: { status?: string } = {}): Promise<ProposalView[]> {
  const rows = await prisma.purchaseProposal.findMany({ where: { deletedAt: null, ...(filter.status ? { status: filter.status } : {}) }, orderBy: { id: 'desc' }, take: 300 });
  const fu = await prisma.purchaseFollowup.findMany({ where: { proposalId: { in: rows.map((r) => r.id) } }, orderBy: { id: 'desc' } });
  const today = istToday();
  return rows.map((r) => ({
    id: r.id,
    proposalNo: r.proposalNo,
    category: r.category,
    itemType: r.itemType,
    vendorName: r.vendorName,
    orderId: r.orderId,
    items: r.items,
    qtyText: r.qtyText,
    value: num(r.value),
    checklist: (r.checklist ?? {}) as Record<string, boolean>,
    status: r.status,
    promisedDate: ymd(r.promisedDate),
    receivedDate: ymd(r.receivedDate),
    rejectedPct: num(r.rejectedPct),
    approvedByName: r.approvedByName,
    remark: r.remark,
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    followUp: deliveryFollowUp({ status: r.status, promisedDate: ymd(r.promisedDate), receivedDate: ymd(r.receivedDate) }, today),
    followups: fu.filter((f) => f.proposalId === r.id).map((f) => ({ id: f.id, note: f.note, nextDate: ymd(f.nextDate), by: f.createdByName, at: f.createdAt.toISOString() })),
  }));
}

/** Purchase executive proposes a PO (checklist of its item type complete); always goes to Puja for approval. */
export async function createProposal(input: Record<string, unknown>, user: AuthUser) {
  const category = txt(input.category).toUpperCase();
  if (!isCategory(category)) throw new UserError(`Category must be one of ${PURCHASE_CATEGORIES.join(', ')}.`);
  const itemType = txt(input.itemType).toUpperCase() || category;
  const vendorName = txt(input.vendorName);
  const items = txt(input.items);
  if (!vendorName || !items) throw new UserError('Give the vendor and the items.');
  const vendor = await prisma.partyMaster.findFirst({ where: { name: { equals: vendorName, mode: 'insensitive' } } });
  if (vendor && !['ACTIVE', 'APPROVED'].includes(vendor.vendorStatus)) throw new UserError(`Vendor ${vendor.name} is ${vendor.vendorStatus} – no PO without vendor approval.`);
  // "No PO without approval" (Admin → Vendor approval): approved, not expired, not on hold, statutory documents complete.
  if (vendor) await assertVendorApprovedForPo(vendor.id);
  const checklist = (input.checklist && typeof input.checklist === 'object' ? input.checklist : {}) as Record<string, unknown>;
  const all = (await checklistItems())[itemType] ?? [];
  const missing = checklistMissing(all, checklist);
  if (missing.length) throw new UserError(`Checklist not complete: ${missing.join('; ')}`);
  const year = istToday().slice(0, 4);
  const n = (await prisma.purchaseProposal.count({ where: { proposalNo: { startsWith: `PP/${year}/` } } })) + 1;
  const r = await prisma.purchaseProposal.create({
    data: {
      proposalNo: `PP/${year}/${String(n).padStart(4, '0')}`,
      category,
      itemType,
      vendorName: vendor?.name ?? vendorName,
      vendorPartyId: vendor?.id ?? null,
      orderId: optNum(input.orderId),
      rmIndentId: optNum(input.rmIndentId),
      items,
      qtyText: optText(input.qtyText),
      value: optNum(input.value),
      checklist: Object.fromEntries(all.map((c) => [c, true])),
      promisedDate: optDate(input.promisedDate),
      remark: optText(input.remark),
      createdByName: user.name,
    },
  });
  await logEdit(user, 'purchase_proposals', r.id, 'created', null, `${r.proposalNo} ${vendorName}: ${items}`);
  return r.id;
}

/** Puja (Admin) approves / rejects a proposed PO. */
export async function decideProposal(id: number, approve: boolean, remark: string, user: AuthUser) {
  const r = await prisma.purchaseProposal.findUnique({ where: { id } });
  if (!r || r.deletedAt || r.status !== 'PROPOSED') throw new UserError('Only a proposed PO can be decided.');
  if (!approve && !remark.trim()) throw new UserError('Give a remark when rejecting.');
  // Re-checked when the PO is approved: the vendor approval / documents may have lapsed since the proposal.
  if (approve) {
    if (!r.vendorPartyId) throw new UserError(`Vendor "${r.vendorName}" is not in the Vendor Master – add and approve it (Admin → Vendor approval) before this PO is approved.`);
    await assertVendorApprovedForPo(r.vendorPartyId);
  }
  await prisma.purchaseProposal.update({ where: { id }, data: { status: approve ? 'APPROVED' : 'REJECTED', approvedByName: user.name, approvedAt: new Date(), remark: optText(remark) ?? r.remark, updatedAt: new Date() } });
  await logEdit(user, 'purchase_proposals', id, 'status', r.status, approve ? 'APPROVED' : 'REJECTED');
}

/** Delivery: received date and rejection % (vendor rating); promised date changes. */
export async function updateProposalDelivery(id: number, input: Record<string, unknown>, user: AuthUser) {
  const r = await prisma.purchaseProposal.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('PO not found.');
  const data: Prisma.PurchaseProposalUpdateInput = { updatedAt: new Date() };
  if ('promisedDate' in input) {
    data.promisedDate = optDate(input.promisedDate);
    await logEdit(user, 'purchase_proposals', id, 'promised_date', ymd(r.promisedDate), txt(input.promisedDate) || null);
  }
  if ('receivedDate' in input) {
    if (r.status !== 'APPROVED' && r.status !== 'RECEIVED') throw new UserError('Only an approved PO can be received.');
    data.receivedDate = optDate(input.receivedDate);
    data.status = data.receivedDate ? 'RECEIVED' : 'APPROVED';
    await logEdit(user, 'purchase_proposals', id, 'received_date', ymd(r.receivedDate), txt(input.receivedDate) || null);
  }
  if ('rejectedPct' in input) {
    const p = optNum(input.rejectedPct);
    if (p !== null && (p < 0 || p > 100)) throw new UserError('Rejection % must be 0–100.');
    data.rejectedPct = p;
    await logEdit(user, 'purchase_proposals', id, 'rejected_pct', num(r.rejectedPct), p);
  }
  await prisma.purchaseProposal.update({ where: { id }, data });
}

export async function addFollowup(id: number, input: Record<string, unknown>, user: AuthUser) {
  const note = txt(input.note);
  if (!note) throw new UserError('Type the follow-up note.');
  const f = await prisma.purchaseFollowup.create({ data: { proposalId: id, note, nextDate: optDate(input.nextDate), createdByName: user.name } });
  await logEdit(user, 'purchase_followups', f.id, 'created', null, note);
}

export async function cancelProposal(id: number, user: AuthUser) {
  const r = await prisma.purchaseProposal.findUnique({ where: { id } });
  if (!r) throw new UserError('PO not found.');
  await prisma.purchaseProposal.update({ where: { id }, data: { status: 'CANCELLED', deletedAt: new Date() } });
  await logEdit(user, 'purchase_proposals', id, 'status', r.status, 'CANCELLED');
}
