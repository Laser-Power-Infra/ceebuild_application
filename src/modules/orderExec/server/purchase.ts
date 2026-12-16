import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { PURCHASE_CATEGORIES, categoriesOfVendor, checklistMissing, deliveryFollowUp, isCategory, vendorRating, type SectionTile, type VendorRating } from '@/lib/orderExec/purchase';
import { numSetting } from '@/lib/orderExec/settings';
import { byIndentNo, positionByIndent, purchasePosition, type PosBomLine, type PosIndentLine, type PosReceived } from '@/lib/purchase/position';
import { assertVendorApprovedForPo } from '@/modules/admin/server/masters';
import { execSettings, istToday, logEdit, num, optDate, optNum, optText, txt, ymd } from './common';

const sql = Prisma.sql;

/**
 * Purchase position per order × section (Puja 06-12-2026): required (Issued indents), ordered (PO ref / ordered to a
 * supplier / local purchase / stock; mail POs are booked on indent lines), received (lots not rejected, standard kg), to
 * order (never negative), not indented (BOM of live orders without an issued indent – "Draft indent – not issued" when a
 * draft is waiting, "BOM on hold" for held lines / orders) and legacy (record only). One order, or all live orders.
 * Issued only since Puja 11-12-2026 ("indents not issued, still in Draft, are not to appear under RM indents"): a draft's
 * lines no longer count in Required / To order (06-12-2026 they did); its order's BOM shows under Not indented instead.
 */
export async function purchasePositionData(orderId?: number): Promise<ReturnType<typeof purchasePosition>> {
  const inp = await positionInputs(orderId);
  return purchasePosition(inp.lines, inp.bom, inp.received);
}

/**
 * The Purchase screens' position (Puja 11-12-2026, rule 240 – "tracking only through indent no against clients"): the
 * same figures by indent no. + section, no order / client field; the totals are those of `purchasePositionData` (the
 * Purchase home tiles), so list total = tile.
 */
export async function purchasePositionByIndent(): Promise<ReturnType<typeof positionByIndent>> {
  const inp = await positionInputs();
  return positionByIndent(inp.lines, inp.bom, inp.received);
}

/**
 * Indent nos. that stand for each order on the Purchase screens (rule 240): its Issued indents (primary +
 * supplementary, natural order), else its Legacy ones; an order without either is left out (shown as "no issued indent").
 */
export async function indentNosOfOrders(orderIds: number[]): Promise<Map<number, string[]>> {
  const ids = [...new Set(orderIds.filter((x) => Number.isInteger(x) && x > 0))];
  const out = new Map<number, string[]>();
  if (!ids.length) return out;
  const rows = await prisma.rmIndent.findMany({ where: { orderId: { in: ids }, status: { in: ['ISSUED', 'LEGACY'] } }, select: { orderId: true, indentNo: true, status: true } });
  for (const id of ids) {
    const mine = rows.filter((r) => r.orderId === id);
    const issued = mine.filter((r) => r.status === 'ISSUED');
    const nos = (issued.length ? issued : mine).map((r) => r.indentNo).sort(byIndentNo);
    if (nos.length) out.set(id, nos);
  }
  return out;
}

async function positionInputs(orderId?: number): Promise<{ lines: PosIndentLine[]; bom: PosBomLine[]; received: PosReceived[] }> {
  const live = orderId ? sql`o.id = ${orderId}` : sql`o.cancel_status IS NULL`;
  const legacyScope = orderId ? sql`ri.order_id = ${orderId}` : sql`TRUE`;
  const [lines, rec, bom] = await Promise.all([
    prisma.$queryRaw<{ order_id: number; po_number: string; indent_no: string; status: string; section_key: string; section_label: string | null; wt: number | null; ordered: number | null; po_ref: string | null }[]>(sql`
      SELECT ri.order_id, o.po_number, ri.indent_no, ri.status, l.section_key, l.section_label, coalesce(l.wt_kg, 0)::float AS wt,
        (CASE WHEN l.order_ref IS NOT NULL OR l.ordered_to_kind IN ('SUPPLIER', 'LOCAL_PURCHASE', 'STOCK')
          THEN coalesce(l.wt_kg * coalesce(l.ordered_bars, l.bars)::numeric / nullif(l.bars, 0), l.wt_kg) ELSE 0 END)::float AS ordered,
        coalesce(l.order_ref, CASE l.ordered_to_kind WHEN 'STOCK' THEN 'from stock' WHEN 'LOCAL_PURCHASE' THEN 'local – ' || coalesce(l.ordered_to_name, 'purchase') WHEN 'SUPPLIER' THEN coalesce(l.ordered_to_name, 'supplier') END) AS po_ref
      FROM rm_indent_lines l JOIN rm_indents ri ON ri.id = l.indent_id JOIN orders o ON o.id = ri.order_id
      WHERE l.line_type <> 'STOCK' AND ((ri.status = 'ISSUED' AND ${live}) OR (ri.status = 'LEGACY' AND ${legacyScope}))`),
    // Lot kg = standard kg (measured length × nos × section master kg/m), whatever was typed (Puja 06-12-2026).
    // indent_no = the indent the lot was received against (lot's indent line, else the receipt's indent) – the
    // order × section figures ignore it, the by-indent view (Purchase screens) uses it.
    prisma.$queryRaw<{ order_id: number; po_number: string; section_key: string; indent_no: string | null; label: string | null; kg: number | null }[]>(sql`
      SELECT r.order_id, o.po_number, upper(l.section_key) AS section_key, coalesce(li.indent_no, ri.indent_no) AS indent_no, max(coalesce(sm.label, l.section_label)) AS label,
        sum(CASE WHEN sm.kg_per_m > 0 THEN l.measured_length_mm / 1000.0 * l.nos * sm.kg_per_m ELSE coalesce(l.wt_kg, 0) END)::float AS kg
      FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id JOIN orders o ON o.id = r.order_id LEFT JOIN section_master sm ON sm.section_key = l.section_key
        LEFT JOIN rm_indent_lines il ON il.id = l.indent_line_id LEFT JOIN rm_indents li ON li.id = il.indent_id LEFT JOIN rm_indents ri ON ri.id = r.indent_id
      WHERE l.decision <> 'REJECTED' AND ${live}
      GROUP BY 1, 2, 3, 4`),
    // Live orders whose BOM has no issued indent yet (no Issued / Legacy indent; a Draft does not count – Puja 11-12-2026):
    // BOM kg by steel section (raw material only).
    prisma.$queryRaw<{ order_id: number; po_number: string; section_key: string; label: string | null; kg: number | null; note: string | null }[]>(sql`
      SELECT o.id AS order_id, o.po_number, p.section_key, max(coalesce(sm.label, p.section)) AS label, sum(coalesce(nullif(p.total_wt_kg, 0), sm.kg_per_m * p.length_mm / 1000.0 * p.total_qty, 0))::float AS kg,
        (CASE WHEN o.on_hold OR p.supply_hold THEN 'BOM on hold' WHEN u.status <> 'CORRECT' THEN 'BOM not confirmed'
          WHEN EXISTS (SELECT 1 FROM rm_indents d WHERE d.order_id = o.id AND d.status = 'DRAFT') THEN 'Draft indent – not issued' END) AS note
      FROM orders o JOIN bom_uploads u ON u.id = (SELECT max(x.id) FROM bom_uploads x WHERE x.order_id = o.id)
        JOIN bom_pieces p ON p.upload_id = u.id AND NOT p.scope_removed AND NOT p.client_supply JOIN section_master sm ON sm.section_key = p.section_key AND sm.is_raw_material
      WHERE ${live} AND NOT EXISTS (SELECT 1 FROM rm_indents ri WHERE ri.order_id = o.id AND ri.status IN ('ISSUED', 'LEGACY'))
      GROUP BY 1, 2, 3, 6`),
  ]);
  return {
    lines: lines.map((l) => ({ orderId: l.order_id, poNumber: l.po_number, indentNo: l.indent_no, indentStatus: l.status, sectionKey: l.section_key, sectionLabel: l.section_label, wtKg: l.wt ?? 0, orderedKg: l.ordered ?? 0, poRef: l.po_ref })),
    bom: bom.filter((b) => (b.kg ?? 0) > 0).map((b) => ({ orderId: b.order_id, poNumber: b.po_number, sectionKey: b.section_key, sectionLabel: b.label, kg: b.kg ?? 0, note: b.note })),
    received: rec.map((x) => ({ orderId: x.order_id, poNumber: x.po_number, sectionKey: x.section_key, sectionLabel: x.label, kg: x.kg ?? 0, indentNo: x.indent_no })),
  };
}

/** Section roll-up of the purchase position (the /purchase card, Purchase home tile, order Purchase tab). */
export async function sectionTiles(orderId?: number): Promise<SectionTile[]> {
  return (await purchasePositionData(orderId)).sections.map((s) => ({
    sectionKey: s.sectionKey,
    label: s.label,
    requiredKg: s.requiredKg,
    receivedKg: Math.min(s.receivedKg, s.requiredKg),
    orderedPendingKg: Math.max(0, Math.max(s.orderedKg, s.receivedKg) - s.receivedKg),
    toOrderKg: s.toOrderKg,
    orders: s.orders,
    draftKg: s.draftKg,
    legacyKg: s.legacyKg,
    notIndentedKg: s.notIndentedKg,
  }));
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
