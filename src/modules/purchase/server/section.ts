import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { isBoughtOut } from '@/lib/bom/checks';
import { sectionKey as toSectionKey } from '@/lib/bom/parse';
import { familyOf, pickRate, standardKgm } from '@/lib/costing/calc';
import { allRates } from '@/modules/costing/server/master';
import { getPlanSettings } from '@/modules/settings/server';
import { leaksIn } from '@/lib/vendor/messages';
import { boReceivedByLine } from '@/lib/rm/boughtOut';
import { SUPPLY_CONDITIONS, makeText, type ApprovedSource } from '@/lib/vendor/supplyConditions';
import { getNotifySettings } from '@/modules/vendor/server/master';
import { COMPANY, notifyBlockedReason, sendEmail } from '@/modules/vendor/server/notices';
import { putObject, s3Configured } from '@/lib/s3';
import { renderAnnexurePdf, type AnnexureLine } from '@/lib/purchase/annexurePdf';
import {
  ADMIN_BASIS, AUTO_BASIS, enquiryLine, linesWithoutSize, CLOSE_KINDS, allocateReceived, altWeight, annexureNo, autoCloseReason, comparative, enquiryNo, followUpDue,
  groupOf, itemText, pendingState, purchaseSection, recKey, targetPrice, type CloseKind, type CompareRow, type LineSrc, type PendingState, type PurchaseGroup,
} from '@/lib/purchase/section';
import { autoPartDrawingsOnEvent } from '@/modules/drawingmap/server/autoPartDrawingsHook';

// Purchase section (Puja Agarwal, GM, 05-12-2026). The purchaser's side of the indents: what is to be bought, from whom,
// at what price, what is pending. Tally makes the PO (its number is recorded here); the supplier gets the app's PO
// annexure. Client / order names stay inside: never on an enquiry, annexure or mail to a vendor.

const sql = Prisma.sql;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const r2 = (x: number) => Math.round(x * 100) / 100;
const clip = (v: unknown, max = 300) => {
  const t = String(v ?? '').trim();
  return t ? t.slice(0, max) : null;
};
const optDate = (v: unknown, what: string) => {
  const t = String(v ?? '').trim();
  if (!t) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new UserError(`${what}: give a date (yyyy-mm-dd).`);
  return t;
};
const optNum = (v: unknown, what: string) => {
  const t = String(v ?? '').replace(/,/g, '').trim();
  if (!t) return null;
  const x = Number(t);
  if (!Number.isFinite(x) || x < 0) throw new UserError(`${what} must be a positive number.`);
  return x;
};

async function log(tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown, user: AuthUser, db: Prisma.TransactionClient | typeof prisma = prisma) {
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
  if (s(oldValue) === s(newValue)) return;
  await db.editLog.create({ data: { tableName, recordId, fieldName, oldValue: s(oldValue), newValue: s(newValue), ...auditUser(user) } });
}

/** The section's tables exist only after migration 20261207090000; say so instead of a raw SQL error. */
async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const m = (e as Error).message ?? '';
    if (/purchase_|bo_indent_lines/.test(m) && /does not exist|relation/i.test(m)) {
      throw new UserError('Purchase section tables are missing – apply migration 20261207090000_purchase_section on the server (after a DB backup).');
    }
    throw e;
  }
}

export async function purchaseSettings() {
  return guard(async () => {
    const s = await prisma.purchaseSettings.findUnique({ where: { id: 1 } });
    return { closeTolPct: s ? s.closeTolPct.toNumber() : 2, enquiryReplyDays: s?.enquiryReplyDays ?? 3, followupDays: s?.followupDays ?? 2 };
  });
}

export async function savePurchaseSettings(input: Record<string, unknown>, user: AuthUser) {
  const tol = optNum(input.closeTolPct, 'Close tolerance %');
  const reply = optNum(input.enquiryReplyDays, 'Enquiry reply days');
  const fu = optNum(input.followupDays, 'Follow-up days');
  if (tol !== null && tol > 20) throw new UserError('Close tolerance above 20 % is not allowed.');
  const old = await purchaseSettings();
  const next = { closeTolPct: tol ?? old.closeTolPct, enquiryReplyDays: Math.round(reply ?? old.enquiryReplyDays), followupDays: Math.round(fu ?? old.followupDays) };
  await prisma.purchaseSettings.upsert({ where: { id: 1 }, create: { id: 1, ...next, updatedByName: user.name }, update: { ...next, updatedByName: user.name, updatedAt: new Date() } });
  await log('purchase_settings', 1, 'settings', old, next, user);
  return 'Purchase settings saved.';
}

// ---------------------------------------------------------------- bought-out lines from the BOM

const BO_BY = { id: 0, username: 'system', name: 'Bought-out items from the BOM (auto)', role: 'Admin' } as AuthUser;

/**
 * Bought-out BOM lines (latest BOM) -> bo_indent_lines, by itself on every read of the purchase lists and the RM indent
 * register (Puja 17-12-2026; before, only a button made them and the list stayed empty). Orders: live ones (not
 * dispatched / billed / closed) with an ISSUED indent (LCC PO 42008150 has a supplementary one only) – a draft indent buys nothing – and orders whose ✓ Correct
 * BOM has bought-outs only (they never get a bar indent). Writes only what changed. A line no longer wanted is
 * superseded; one with a Tally PO or a receipt on it stays.
 */
export async function syncBoLines(): Promise<number> {
  return guard(async () => {
    const pieces = await prisma.$queryRaw<{ id: number; upload_id: number; order_id: number; mark_no: string | null; part_no: string | null; description: string | null; section: string | null; qty: number | null; wt: number | null; raw: unknown; issued: boolean; correct: boolean }[]>(sql`
      WITH latest AS (SELECT DISTINCT ON (u.order_id) u.order_id, u.id, u.status FROM bom_uploads u JOIN orders o ON o.id = u.order_id WHERE o.cancel_status IS NULL ORDER BY u.order_id, u.id DESC)
      SELECT p.id, p.upload_id, p.order_id, p.mark_no, p.part_no, p.description, p.section,
        coalesce(p.total_qty, p.qty_per_set * p.sets, p.qty_per_set)::float AS qty, p.total_wt_kg::float AS wt, p.raw,
        EXISTS (SELECT 1 FROM rm_indents i WHERE i.order_id = p.order_id AND i.status = 'ISSUED') AS issued, l.status = 'CORRECT' AS correct
      FROM bom_pieces p JOIN latest l ON l.id = p.upload_id
      WHERE NOT p.scope_removed AND NOT p.client_supply`);
    // Rule 228: removed / client-supply rows are never bought by us; the Bought-out <-> Fabricated switch decides (isBoughtOut reads it first).
    const fabricated = new Set(pieces.filter((p) => !isBoughtOut(p.raw)).map((p) => p.order_id));
    const cand = pieces.filter((p) => isBoughtOut(p.raw) && (p.issued || (p.correct && !fabricated.has(p.order_id))));
    const [{ orderOpenFacts }, { orderEligibility }, { CLOSED_STATUSES }] = await Promise.all([import('@/modules/production/server/openNeed'), import('@/lib/satya/openNeed'), import('@/modules/orders/columns')]);
    const live = new Set((await orderOpenFacts([...new Set(cand.map((p) => p.order_id))])).filter((o) => orderEligibility(o, CLOSED_STATUSES).ok).map((o) => o.id));
    const bo = cand.filter((p) => live.has(p.order_id));
    const old = new Map((await prisma.boIndentLine.findMany()).map((b) => [b.bomPieceId, b]));
    const wanted = new Set(bo.map((p) => p.id));
    let added = 0;
    for (const p of bo) {
      const data = { description: clip(p.description, 300) ?? clip(p.section, 300) ?? `Mark ${p.mark_no ?? p.id}`, spec: clip(p.section, 200), qty: p.qty ?? 0, wtKg: p.wt };
      let b = old.get(p.id);
      if (!b) {
        // A newer BOM: the same mark's line keeps its supplier, PO no. and receipt instead of starting again as "to buy".
        const same = [...old.values()].filter((x) => x.orderId === p.order_id && !wanted.has(x.bomPieceId) && (x.orderRef || x.orderedToName || x.receivedQty.toNumber() > 0) && !!p.mark_no && x.markNo === p.mark_no && x.description === data.description);
        if (same.length === 1) {
          old.delete(same[0].bomPieceId);
          b = await prisma.boIndentLine.update({ where: { id: same[0].id }, data: { bomPieceId: p.id, bomUploadId: p.upload_id } });
          old.set(p.id, b);
          await log('bo_indent_lines', b.id, 'bom_piece_id (newer BOM)', same[0].bomPieceId, p.id, BO_BY);
        }
      }
      if (!b) {
        // Two readers at once: the second finds the line made and changes nothing.
        const r = await prisma.boIndentLine.createMany({ data: [{ orderId: p.order_id, bomUploadId: p.upload_id, bomPieceId: p.id, markNo: p.mark_no, partNo: p.part_no, unit: 'Nos', ...data }], skipDuplicates: true });
        if (!r.count) continue;
        added++;
        const made = await prisma.boIndentLine.findUnique({ where: { bomPieceId: p.id }, select: { id: true } });
        if (made) await log('bo_indent_lines', made.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId: p.order_id, mark: p.mark_no, ...data }, BO_BY);
      } else {
        const was = { description: b.description, spec: b.spec, qty: b.qty.toNumber(), wtKg: b.wtKg?.toNumber() ?? null };
        const now = { ...data, qty: r3(data.qty), wtKg: data.wtKg === null ? null : r3(data.wtKg) };
        if (!b.superseded && JSON.stringify(was) === JSON.stringify(now)) continue;
        await prisma.boIndentLine.update({ where: { id: b.id }, data: { ...now, superseded: false } });
        await log('bo_indent_lines', b.id, 'from BOM', was, now, BO_BY);
      }
    }
    const gone = [...old.values()].filter((b) => !b.superseded && !wanted.has(b.bomPieceId) && b.receivedQty.toNumber() === 0);
    for (const b of gone) {
      await prisma.boIndentLine.update({ where: { id: b.id }, data: { superseded: true } });
      await log('bo_indent_lines', b.id, 'superseded', 'false', 'true – not on the latest BOM / order supplied or indent not issued', BO_BY);
    }
    return added;
  });
}

// ---------------------------------------------------------------- the purchase lines

export interface PLine {
  key: string; // RM:12 | BO:4
  src: LineSrc;
  id: number;
  group: PurchaseGroup;
  orderId: number;
  poNumber: string; // client order (internal only)
  client: string | null; // internal only
  orderCancelled: boolean;
  indentNo: string | null;
  indentStatus: string | null;
  sectionKey: string | null;
  section: string; // label / description
  purchaseSection: string;
  item: string; // vendor-safe text
  lengthMm: number | null;
  qty: number; // bars (RM) / qty (BO)
  qtyUnit: string;
  kg: number | null;
  kgPerM: number | null;
  markNo: string | null;
  orderedToKind: string;
  vendorId: number | null;
  vendorName: string | null;
  tallyPo: string | null;
  poDate: string | null;
  rate: number | null;
  rateUnit: string; // KG | NOS | SET
  deliveryDate: string | null;
  ordered: boolean;
  orderedQty: number; // kg (RM) / qty (BO)
  receivedQty: number;
  balance: number;
  value: number | null; // ordered value at the PO rate
  status: 'TO_ORDER' | 'ORDERED' | 'RECEIVED' | 'CLOSED' | 'SHORT_CLOSED' | 'CANCELLED' | 'FROM_STOCK' | 'QUOTE_AWAITED';
  state: {
    annexureId: number | null;
    closeBasis: string | null;
    closeReason: string | null;
    closedBy: string | null;
    closeReq: { kind: string; reason: string | null; by: string | null; at: string | null } | null;
    alt: { section: string | null; kgPerM: number | null; status: string; reason: string | null; by: string | null; remark: string | null; oldSection: string | null } | null;
  };
  superseded: boolean;
  autoClose: string | null; // reason the line may close within Puja's rules
}

type StateRow = Prisma.PurchaseLineStateGetPayload<object>;

let boSyncedAt = 0;
/** At most once a minute per server (the order status read behind it is heavy). */
async function refreshBoLines() {
  if (Date.now() - boSyncedAt < 60_000) return;
  boSyncedAt = Date.now();
  await syncBoLines().catch((e) => console.error('[bought-out lines]', e));
}

/** Bought-out items on an order's latest BOM, whatever the indent's status (the order's RM Indent tab before issue). */
export async function boughtOutOnBom(orderId: number): Promise<{ id: number; mark: string | null; item: string; qty: number; kg: number | null }[]> {
  const up = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!up) return [];
  const ps = await prisma.bomPiece.findMany({ where: { uploadId: up.id, scopeRemoved: false, clientSupply: false }, select: { id: true, markNo: true, description: true, section: true, totalQty: true, qtyPerSet: true, sets: true, totalWtKg: true, raw: true }, orderBy: { id: 'asc' } });
  return ps
    .filter((p) => isBoughtOut(p.raw))
    .map((p) => ({ id: p.id, mark: p.markNo, item: [...new Set([p.description, p.section].map((x) => x?.trim()).filter(Boolean))].join(' · ') || `Mark ${p.markNo ?? p.id}`, qty: n(p.totalQty) ?? (n(p.qtyPerSet) ?? 0) * (n(p.sets) ?? 1), kg: n(p.totalWtKg) }));
}

export async function purchaseLines(opts: { includeClosed?: boolean } = {}): Promise<PLine[]> {
  // Bought-out items follow the BOMs by themselves; a failed refresh never hides the list.
  await refreshBoLines();
  return guard(async () => {
    const [plan, ps, rm, rec, bo, states, boIn] = await Promise.all([
      getPlanSettings(),
      purchaseSettings(),
      prisma.$queryRaw<{ id: number; order_id: number; po_number: string; client: string | null; cancel_status: string | null; indent_no: string; indent_status: string; section_key: string; section_label: string | null; bar_length_mm: number; line_type: string; for_mark: string | null; bars: number; buffer_bars: number; kg_per_m: number | null; wt_kg: number | null; ordered_to_kind: string; ordered_to_name: string | null; vendor_id: number | null; order_ref: string | null; order_date: Date | null; order_rate: number | null; ordered_bars: number | null; delivery_date: Date | null }[]>(sql`
        SELECT l.id, ri.order_id, o.po_number, o.client, o.cancel_status, ri.indent_no, ri.status AS indent_status, l.section_key, l.section_label, l.bar_length_mm,
          l.line_type, l.for_mark, l.bars, l.buffer_bars, l.kg_per_m::float AS kg_per_m, l.wt_kg::float AS wt_kg, l.ordered_to_kind, l.ordered_to_name, l.vendor_id,
          l.order_ref, l.order_date, l.order_rate::float AS order_rate, l.ordered_bars, l.delivery_date
        FROM rm_indent_lines l JOIN rm_indents ri ON ri.id = l.indent_id JOIN orders o ON o.id = ri.order_id
        WHERE l.line_type <> 'STOCK' AND (ri.status = 'ISSUED' OR (ri.status = 'CANCELLED' AND l.order_ref IS NOT NULL))`),
      // ^ Issued indents only (Puja 11-12-2026: "indents not issued, still in Draft, are not to appear under RM indents"): a
      //   Draft line – even one carrying a mail PO no. (06-12-2026: Aanchal R-PO-138 on Lanarsy IND-2-2) – shows here once
      //   its indent is issued; until then it is on its order's RM Indent tab only. Cancelled lines with a PO no. stay.
      // Received = standard kg (measured length × nos × section master kg/m), never the typed weight.
      prisma.$queryRaw<{ order_id: number; section_key: string; kg: number | null }[]>(sql`
        SELECT r.order_id, upper(l.section_key) AS section_key,
          sum(CASE WHEN sm.kg_per_m > 0 THEN l.measured_length_mm / 1000.0 * l.nos * sm.kg_per_m ELSE coalesce(l.wt_kg, 0) END)::float AS kg
        FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id LEFT JOIN section_master sm ON sm.section_key = l.section_key
        WHERE l.decision <> 'REJECTED' GROUP BY 1, 2`),
      prisma.$queryRaw<{ id: number; order_id: number; po_number: string; client: string | null; cancel_status: string | null; mark_no: string | null; part_no: string | null; description: string; spec: string | null; qty: number; unit: string; wt_kg: number | null; superseded: boolean; vendor_id: number | null; ordered_to_name: string | null; order_ref: string | null; order_date: Date | null; order_rate: number | null; rate_unit: string | null; order_qty: number | null; delivery_date: Date | null; received_qty: number; indent_no: string | null }[]>(sql`
        SELECT b.id, b.order_id, o.po_number, o.client, o.cancel_status, b.mark_no, b.part_no, b.description, b.spec, b.qty::float AS qty, b.unit, b.wt_kg::float AS wt_kg, b.superseded,
          b.vendor_id, b.ordered_to_name, b.order_ref, b.order_date, b.order_rate::float AS order_rate, b.rate_unit, b.order_qty::float AS order_qty, b.delivery_date, b.received_qty::float AS received_qty,
          (SELECT i.indent_no FROM rm_indents i WHERE i.order_id = b.order_id AND i.status = 'ISSUED' ORDER BY (i.kind = 'PRIMARY') DESC, i.id DESC LIMIT 1) AS indent_no
        FROM bo_indent_lines b JOIN orders o ON o.id = b.order_id WHERE NOT b.superseded OR b.order_ref IS NOT NULL`),
      prisma.purchaseLineState.findMany(),
      // Bought-outs typed by hand at RM inward (stores record) count on the line they name.
      prisma.$queryRaw<{ orderId: number | null; item: string; qty: number }[]>(sql`SELECT m.order_id AS "orderId", i.name AS item, m.qty::float AS qty FROM store_moves m JOIN store_items i ON i.id = m.item_id WHERE m.direction = 'IN' AND m.deleted_at IS NULL AND m.order_id IS NOT NULL AND i.category = 'BOUGHT_OUT'`),
    ]);
    const byHand = boReceivedByLine(bo.filter((b) => !b.superseded).map((b) => ({ id: b.id, orderId: b.order_id, markNo: b.mark_no, description: b.description, spec: b.spec })), boIn);
    const st = new Map<string, StateRow>(states.map((s) => [`${s.src}:${s.lineId}`, s]));
    const receivedMap = new Map(rec.map((r) => [recKey(r.order_id, r.section_key), r.kg ?? 0]));
    // GRN kg goes to the ordered lines of the order + section first (line id order).
    const recvd = allocateReceived(
      rm.filter((l) => l.ordered_to_kind !== 'NOT_ORDERED' && l.ordered_to_kind !== 'STOCK').map((l) => ({ id: l.id, orderId: l.order_id, sectionKey: l.section_key, wtKg: l.wt_kg ?? 0 })),
      receivedMap,
    );
    const stateOf = (s: StateRow | undefined): PLine['state'] => ({
      annexureId: s?.annexureId ?? null,
      closeBasis: s?.closeBasis ?? null,
      closeReason: s?.closeReason ?? null,
      closedBy: s?.closedByName ?? null,
      closeReq: s?.closeReqStatus ? { kind: s.closeReqStatus, reason: s.closeReqReason, by: s.closeReqByName, at: s.closeReqAt?.toISOString() ?? null } : null,
      alt: s?.altStatus ? { section: s.altSectionLabel, kgPerM: s.altKgPerM?.toNumber() ?? null, status: s.altStatus, reason: s.altReason, by: s.altByName, remark: s.altRemark, oldSection: s.altOldSection } : null,
    });
    const out: PLine[] = [];
    for (const l of rm) {
      const s = st.get(`RM:${l.id}`);
      const label = l.section_label ?? l.section_key;
      const ordered = !!l.order_ref || l.ordered_to_kind === 'SUPPLIER' || l.ordered_to_kind === 'LOCAL_PURCHASE';
      const orderedKg = ordered ? r3((l.wt_kg ?? 0) * ((l.ordered_bars ?? l.bars) / Math.max(1, l.bars))) : 0;
      const received = recvd.get(l.id) ?? 0;
      const closed = s?.purchaseStatus ?? null;
      const status: PLine['status'] = closed
        ? (closed as PLine['status'])
        : l.ordered_to_kind === 'QUOTE_AWAITED'
          ? 'QUOTE_AWAITED'
          : !ordered
            ? 'TO_ORDER'
            : received >= orderedKg && orderedKg > 0
              ? 'RECEIVED'
              : 'ORDERED';
      const line: PLine = {
        key: `RM:${l.id}`, src: 'RM', id: l.id, group: groupOf({ src: 'RM', lineType: l.line_type, barLengthMm: l.bar_length_mm }, plan.stdBarMm),
        orderId: l.order_id, poNumber: l.po_number, client: l.client, orderCancelled: !!l.cancel_status, indentNo: l.indent_no, indentStatus: l.indent_status,
        sectionKey: l.section_key, section: label, purchaseSection: purchaseSection(label), item: itemText(label, l.bar_length_mm), lengthMm: l.bar_length_mm,
        qty: (l.ordered_bars ?? l.bars + l.buffer_bars), qtyUnit: 'Bars', kg: l.wt_kg, kgPerM: l.kg_per_m, markNo: l.for_mark,
        orderedToKind: l.ordered_to_kind, vendorId: l.vendor_id, vendorName: l.ordered_to_name, tallyPo: l.order_ref, poDate: ymd(l.order_date), rate: l.order_rate, rateUnit: 'KG',
        deliveryDate: ymd(l.delivery_date), ordered, orderedQty: orderedKg, receivedQty: received, balance: r3(Math.max(0, orderedKg - received - (s?.closeQty?.toNumber() ?? 0))),
        value: ordered && l.order_rate ? r2(orderedKg * l.order_rate) : null, status, state: stateOf(s), superseded: false, autoClose: null,
      };
      if (!closed && ordered) line.autoClose = autoCloseReason({ orderedQty: orderedKg, receivedQty: received, tolPct: ps.closeTolPct, indentCancelled: l.indent_status === 'CANCELLED', orderCancelled: !!l.cancel_status });
      out.push(line);
    }
    for (const b of bo) {
      const s = st.get(`BO:${b.id}`);
      const ordered = !!b.order_ref;
      const recdQty = r3(Math.max(b.received_qty, byHand.get(b.id) ?? 0));
      const orderedQty = ordered ? (b.order_qty ?? b.qty) : 0;
      const closed = s?.purchaseStatus ?? null;
      const status: PLine['status'] = closed ? (closed as PLine['status']) : recdQty >= (orderedQty || b.qty) && b.qty > 0 ? 'RECEIVED' : ordered ? 'ORDERED' : 'TO_ORDER';
      const unit = b.rate_unit ?? 'NOS';
      const line: PLine = {
        key: `BO:${b.id}`, src: 'BO', id: b.id, group: 'BOUGHT_OUT', orderId: b.order_id, poNumber: b.po_number, client: b.client, orderCancelled: !!b.cancel_status,
        indentNo: b.indent_no, indentStatus: b.indent_no ? 'ISSUED' : null, sectionKey: null, section: b.description, purchaseSection: b.description.toUpperCase(),
        item: `${b.description}${b.spec && b.spec !== b.description ? ` (${b.spec})` : ''}`, lengthMm: null, qty: b.qty, qtyUnit: b.unit, kg: b.wt_kg, kgPerM: null,
        markNo: [b.part_no, b.mark_no].filter(Boolean).join(' · ') || null, orderedToKind: ordered ? 'SUPPLIER' : 'NOT_ORDERED', vendorId: b.vendor_id, vendorName: b.ordered_to_name,
        tallyPo: b.order_ref, poDate: ymd(b.order_date), rate: b.order_rate, rateUnit: unit, deliveryDate: ymd(b.delivery_date), ordered, orderedQty, receivedQty: recdQty,
        balance: r3(Math.max(0, orderedQty - recdQty - (s?.closeQty?.toNumber() ?? 0))),
        value: ordered && b.order_rate ? r2((unit === 'KG' ? (b.wt_kg ?? 0) : orderedQty) * b.order_rate) : null, status, state: stateOf(s), superseded: b.superseded, autoClose: null,
      };
      if (!closed && ordered) line.autoClose = autoCloseReason({ orderedQty, receivedQty: recdQty, tolPct: ps.closeTolPct, orderCancelled: !!b.cancel_status });
      out.push(line);
    }
    const shown = opts.includeClosed ? out : out.filter((l) => !['CLOSED', 'SHORT_CLOSED', 'CANCELLED'].includes(l.status));
    return shown.sort((a, b) => a.group.localeCompare(b.group) || a.purchaseSection.localeCompare(b.purchaseSection) || (a.lengthMm ?? 0) - (b.lengthMm ?? 0) || a.id - b.id);
  });
}

function parseRefs(raw: unknown): { src: LineSrc; id: number }[] {
  const list = (Array.isArray(raw) ? raw : String(raw ?? '').split(/[,\s]+/)).map((x) => String(x).trim()).filter(Boolean);
  const out = list.map((k) => {
    const m = k.match(/^(RM|BO):(\d+)$/);
    if (!m) throw new UserError(`Bad line reference ${k}.`);
    return { src: m[1] as LineSrc, id: Number(m[2]) };
  });
  if (!out.length) throw new UserError('Tick at least one line.');
  return [...new Map(out.map((r) => [`${r.src}:${r.id}`, r])).values()];
}

// ---------------------------------------------------------------- vendors

export async function vendorOptions() {
  const v = await prisma.partyMaster.findMany({
    where: { OR: [{ vendorTypes: { isEmpty: false } }, { partyTypes: { hasSome: ['VENDOR', 'SUPPLIER'] } }] },
    select: { id: true, name: true, state: true, emailPo: true, vendorTypes: true },
    orderBy: { name: 'asc' },
  });
  return v.map((x) => ({ id: x.id, name: x.name, state: x.state, email: x.emailPo, types: x.vendorTypes }));
}

async function vendorOf(id: number) {
  const v = await prisma.partyMaster.findUnique({ where: { id }, select: { id: true, name: true, address: true, gstNo: true, emailPo: true } });
  if (!v) throw new UserError('Vendor not found in the party master.');
  // Supplier routing (Puja): nothing is ordered to Sanjay Steel.
  if (/sanjay\s*steel/i.test(v.name)) throw new UserError('Nothing is ordered to Sanjay Steel (Puja\'s routing rule).');
  return v;
}

/** Client / project / order names that must never reach a vendor. */
async function forbiddenFor(orderIds: number[]) {
  if (!orderIds.length) return [];
  const o = await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { client: true, endClient: true, project: true, poNumber: true, docket: { select: { partyName: true } } } });
  return o.flatMap((x) => [x.client, x.endClient, x.project, x.poNumber, x.docket?.partyName]).filter((s): s is string => !!s && s.trim().length >= 4);
}

// ---------------------------------------------------------------- Tally PO no. against indent lines

export async function recordTallyPo(input: Record<string, unknown>, user: AuthUser) {
  return guard(async () => {
    const refs = parseRefs(input.refs);
    const vendorId = Number(input.vendorId);
    if (!Number.isInteger(vendorId) || vendorId <= 0) throw new UserError('Choose the vendor.');
    const po = clip(input.tallyPoNo, 60);
    if (!po) throw new UserError('Give the Tally PO no.');
    const poDate = optDate(input.poDate, 'PO date') ?? today();
    const delivery = optDate(input.deliveryDate, 'Delivery date');
    const rate = optNum(input.rate, 'Rate');
    const rateUnit = ['KG', 'NOS', 'SET'].includes(String(input.rateUnit)) ? String(input.rateUnit) : 'KG';
    const v = await vendorOf(vendorId);
    await prisma.$transaction(async (tx) => {
      for (const r of refs) {
        const closed = await tx.purchaseLineState.findUnique({ where: { src_lineId: { src: r.src, lineId: r.id } }, select: { purchaseStatus: true } });
        if (closed?.purchaseStatus) throw new UserError(`${r.src}:${r.id} is ${closed.purchaseStatus.toLowerCase()} – reopen is not allowed here.`);
        if (r.src === 'RM') {
          const l = await tx.rmIndentLine.findUnique({ where: { id: r.id }, include: { indent: { select: { status: true } } } });
          if (!l) throw new UserError(`Indent line ${r.id} not found.`);
          if (l.indent.status !== 'ISSUED') throw new UserError(`Indent line ${r.id}: the indent is not issued.`);
          const data = { orderedToKind: 'SUPPLIER', orderedToName: v.name, vendorId: v.id, orderRef: po, orderDate: new Date(`${poDate}T00:00:00Z`), orderRate: rate ?? l.orderRate, deliveryDate: delivery ? new Date(`${delivery}T00:00:00Z`) : l.deliveryDate, orderedByName: user.name, orderedAt: new Date() };
          await tx.rmIndentLine.update({ where: { id: r.id }, data });
          await log('rm_indent_lines', r.id, 'tally_po', { vendor: l.orderedToName, po: l.orderRef, rate: l.orderRate?.toNumber() ?? null }, { vendor: v.name, po, rate: data.orderRate === null ? null : Number(data.orderRate), delivery }, user, tx);
        } else {
          const b = await tx.boIndentLine.findUnique({ where: { id: r.id } });
          if (!b) throw new UserError(`Bought-out line ${r.id} not found.`);
          const data = { orderedToName: v.name, vendorId: v.id, orderRef: po, orderDate: new Date(`${poDate}T00:00:00Z`), orderRate: rate ?? b.orderRate, rateUnit: rate !== null ? rateUnit : (b.rateUnit ?? rateUnit), orderQty: b.orderQty ?? b.qty, deliveryDate: delivery ? new Date(`${delivery}T00:00:00Z`) : b.deliveryDate, orderedByName: user.name, orderedAt: new Date() };
          await tx.boIndentLine.update({ where: { id: r.id }, data });
          await log('bo_indent_lines', r.id, 'tally_po', { vendor: b.orderedToName, po: b.orderRef }, { vendor: v.name, po, rate, rateUnit, delivery }, user, tx);
        }
      }
    });
    autoPartDrawingsOnEvent({ kind: 'PO_PLACED_LINES', indentLineIds: refs.filter((r) => r.src === 'RM').map((r) => r.id) }); // backlog 1.9
    return `Tally PO ${po} recorded on ${refs.length} line(s) – ${v.name}. Make the PO annexure next.`;
  });
}

/** Bought-out receipt (qty received to date) – RM lines take their receipts from the GRN lots. */
export async function recordBoReceipt(input: Record<string, unknown>, user: AuthUser) {
  return guard(async () => {
    const id = Number(input.id);
    const qty = optNum(input.receivedQty, 'Received qty');
    if (qty === null) throw new UserError('Give the qty received to date.');
    const b = await prisma.boIndentLine.findUnique({ where: { id } });
    if (!b) throw new UserError('Line not found.');
    await prisma.boIndentLine.update({ where: { id }, data: { receivedQty: qty, receivedNote: clip(input.note, 300) } });
    await log('bo_indent_lines', id, 'received_qty', b.receivedQty.toNumber(), qty, user);
    return 'Receipt saved.';
  });
}

/** Several bought-out lines at once: qty received now is ADDED to the qty received to date (never above ordered + 0). */
export async function recordBoReceipts(rows: { id: number; qty: number }[], note: string, user: AuthUser) {
  return guard(async () => {
    const ok = rows.filter((r) => Number.isInteger(r.id) && r.id > 0);
    if (!ok.length) throw new UserError('Type the qty received now on at least one bought-out line.');
    const done: string[] = [];
    for (const r of ok) {
      if (!Number.isFinite(r.qty) || r.qty <= 0) throw new UserError('Received qty must be above 0.');
      const b = await prisma.boIndentLine.findUnique({ where: { id: r.id } });
      if (!b) throw new UserError(`Line ${r.id} not found.`);
      const to = Math.round((b.receivedQty.toNumber() + r.qty) * 1000) / 1000;
      const d = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
      await prisma.boIndentLine.update({ where: { id: r.id }, data: { receivedQty: to, receivedNote: clip(`${d}: +${r.qty}${note.trim() ? ` – ${note.trim()}` : ''}`, 300) } });
      await log('bo_indent_lines', r.id, 'received_qty', b.receivedQty.toNumber(), to, user);
      done.push(`${b.markNo ?? r.id} +${r.qty}`);
    }
    return `Received saved: ${done.join(', ')}.`;
  });
}

// ---------------------------------------------------------------- PO annexure

async function approvedSources(vendorId: number): Promise<ApprovedSource[]> {
  const r = await prisma.vendorApprovedSource.findMany({ where: { vendorId, active: true }, select: { material: true, makes: true, active: true } });
  return r;
}

export async function makeAnnexure(input: Record<string, unknown>, user: AuthUser) {
  return guard(async () => {
    const po = clip(input.tallyPoNo, 60);
    const vendorId = Number(input.vendorId);
    if (!po || !Number.isInteger(vendorId)) throw new UserError('Choose the Tally PO no. and vendor.');
    const v = await vendorOf(vendorId);
    const lines = (await purchaseLines({ includeClosed: true })).filter((l) => l.tallyPo === po && l.vendorId === vendorId && l.status !== 'CANCELLED');
    if (!lines.length) throw new UserError(`No indent line carries Tally PO ${po} for ${v.name}.`);
    const sources = await approvedSources(vendorId);
    const al: AnnexureLine[] = lines.map((l) => {
      const kg = l.src === 'RM' ? l.orderedQty : l.kg;
      const value = l.rate == null ? null : r2(l.rate * (l.rateUnit === 'KG' ? (kg ?? 0) : l.src === 'RM' ? l.qty : l.orderedQty));
      return { item: l.item, section: l.purchaseSection, lengthMm: l.lengthMm, qty: l.src === 'RM' ? l.qty : l.orderedQty, qtyUnit: l.src === 'RM' ? 'Bars' : l.qtyUnit, kg, rate: l.rate, rateUnit: l.rateUnit, value, make: l.src === 'RM' ? makeText(l.section, sources) : '-' };
    });
    const forbidden = await forbiddenFor([...new Set(lines.map((l) => l.orderId))]);
    const terms = clip(input.terms, 1500);
    const leaks = leaksIn([...al.map((a) => `${a.item} ${a.section}`), terms ?? ''], forbidden);
    if (leaks.length) throw new UserError(`The annexure would show client / order names (${leaks.join(', ')}) – remove them first.`);
    const date = today();
    const fy = annexureNo(1, date).split('/')[2];
    const seq = (await prisma.purchaseAnnexure.count({ where: { annexureNo: { startsWith: `CB/PA/${fy}/` } } })) + 1;
    const no = annexureNo(seq, date);
    const delivery = optDate(input.deliveryDate, 'Delivery date') ?? lines.map((l) => l.deliveryDate).filter((x): x is string => !!x).sort()[0] ?? null;
    const totalKg = r3(al.reduce((t, a) => t + (a.kg ?? 0), 0));
    const totalValue = r2(al.reduce((t, a) => t + (a.value ?? 0), 0));
    const poDate = lines.map((l) => l.poDate).find(Boolean) ?? null;
    const pdf = await renderAnnexurePdf({ annexureNo: no, date, company: COMPANY, vendor: { name: v.name, address: v.address, gstNo: v.gstNo }, tallyPoNo: po, tallyPoDate: poDate, deliveryDate: delivery, lines: al, conditions: SUPPLY_CONDITIONS, terms, totalKg, totalValue });
    let key: string | null = null;
    if (s3Configured) {
      key = `purchase/annexure/${no.replace(/\//g, '-')}.pdf`;
      await putObject(key, Buffer.from(pdf), 'application/pdf');
    }
    const a = await prisma.$transaction(async (tx) => {
      // A new annexure for the same Tally PO + vendor replaces the older draft / sent one (kept as CANCELLED).
      await tx.purchaseAnnexure.updateMany({ where: { tallyPoNo: po, vendorId, status: { not: 'CANCELLED' } }, data: { status: 'CANCELLED' } });
      const row = await tx.purchaseAnnexure.create({
        data: { annexureNo: no, vendorId, tallyPoNo: po, tallyPoDate: poDate ? new Date(`${poDate}T00:00:00Z`) : null, deliveryDate: delivery ? new Date(`${delivery}T00:00:00Z`) : null, terms, lines: al as unknown as Prisma.InputJsonValue, totalKg, totalValue, pdfS3Key: key, createdByName: user.name },
      });
      for (const l of lines) await tx.purchaseLineState.upsert({ where: { src_lineId: { src: l.src, lineId: l.id } }, create: { src: l.src, lineId: l.id, annexureId: row.id }, update: { annexureId: row.id } });
      await log('purchase_annexures', row.id, 'created', null, { no, po, vendor: v.name, lines: al.length, totalKg, totalValue }, user, tx);
      return row;
    });
    return `PO annexure ${a.annexureNo} made (${al.length} lines, ${totalKg.toLocaleString('en-IN')} kg). Open the PDF, then Send to the supplier.`;
  });
}

export async function annexurePdf(id: number): Promise<{ fileName: string; bytes: Uint8Array }> {
  const a = await prisma.purchaseAnnexure.findUnique({ where: { id } });
  if (!a) throw new UserError('Annexure not found.');
  const v = await prisma.partyMaster.findUnique({ where: { id: a.vendorId }, select: { name: true, address: true, gstNo: true } });
  const bytes = await renderAnnexurePdf({
    annexureNo: a.annexureNo, date: ymd(a.createdAt)!, company: COMPANY, vendor: { name: v?.name ?? '-', address: v?.address ?? null, gstNo: v?.gstNo ?? null }, tallyPoNo: a.tallyPoNo,
    tallyPoDate: ymd(a.tallyPoDate), deliveryDate: ymd(a.deliveryDate), lines: a.lines as unknown as AnnexureLine[], conditions: SUPPLY_CONDITIONS, terms: a.terms,
    totalKg: a.totalKg?.toNumber() ?? 0, totalValue: a.totalValue?.toNumber() ?? 0,
  });
  return { fileName: `${a.annexureNo.replace(/\//g, '-')}.pdf`, bytes };
}

const splitMails = (s: string | null | undefined) => String(s ?? '').split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /@/.test(x));

/** Mail the annexure to the vendor (PO e-mail). Blocked unless vendor messages are switched on (VENDOR_NOTIFY + settings). */
export async function sendAnnexure(id: number, user: AuthUser) {
  return guard(async () => {
    const a = await prisma.purchaseAnnexure.findUnique({ where: { id } });
    if (!a) throw new UserError('Annexure not found.');
    if (a.status === 'CANCELLED') throw new UserError('This annexure was replaced by a newer one.');
    const v = await vendorOf(a.vendorId);
    const s = await getNotifySettings();
    const pdf = await annexurePdf(id);
    const subject = `PO ${a.tallyPoNo} – annexure ${a.annexureNo} – ${COMPANY}`;
    const text = `Dear Sir,\n\nPlease find attached annexure ${a.annexureNo} to our PO no. ${a.tallyPoNo}: sizes, lengths, quantities, rates, delivery and supply conditions.\nKindly confirm the delivery date by reply.\n\nRegards,\nPurchase, ${COMPANY}`;
    const r = await sendEmail({ to: splitMails(v.emailPo), cc: splitMails(s.purchaseCc), subject, text, from: s.fromEmail, attachments: [{ fileName: pdf.fileName, mimeType: 'application/pdf', base64: Buffer.from(pdf.bytes).toString('base64') }], ref: { kind: 'PURCHASE_ANNEXURE', annexureId: id } }, notifyBlockedReason(s));
    await prisma.purchaseAnnexure.update({ where: { id }, data: { sendStatus: r.status, sendError: 'error' in r ? (r.error ?? null) : null, ...(r.status === 'SENT' ? { status: 'SENT', sentAt: new Date(), sentByName: user.name } : {}) } });
    await log('purchase_annexures', id, 'send', a.sendStatus, r.status, user);
    return r.status === 'SENT' ? `Annexure ${a.annexureNo} mailed to ${v.name}.` : `Not mailed (${r.status}): ${'error' in r ? r.error : ''}. Download the PDF and send it by hand if needed.`;
  });
}

export async function listAnnexures() {
  return guard(async () => {
    const [rows, vendors] = await Promise.all([prisma.purchaseAnnexure.findMany({ orderBy: { id: 'desc' }, take: 200 }), prisma.partyMaster.findMany({ select: { id: true, name: true } })]);
    const vn = new Map(vendors.map((v) => [v.id, v.name]));
    return rows.map((a) => ({ id: a.id, no: a.annexureNo, vendor: vn.get(a.vendorId) ?? `#${a.vendorId}`, tallyPo: a.tallyPoNo, poDate: ymd(a.tallyPoDate), delivery: ymd(a.deliveryDate), lines: (a.lines as unknown[]).length, totalKg: a.totalKg?.toNumber() ?? 0, totalValue: a.totalValue?.toNumber() ?? 0, status: a.status, sendStatus: a.sendStatus, sendError: a.sendError, sentAt: a.sentAt?.toISOString() ?? null, by: a.createdByName, at: a.createdAt.toISOString() }));
  });
}

// ---------------------------------------------------------------- target price

/** Target price per purchase section: latest approved PO rate (Tally PO on an indent line), else Costing Master rate today. */
export async function targetPrices(sections: { sectionKey: string | null; label: string }[]) {
  const keys = [...new Set(sections.map((s) => s.sectionKey).filter((k): k is string => !!k))];
  const [last, rates] = await Promise.all([
    keys.length
      ? prisma.$queryRaw<{ section_key: string; rate: number; order_date: Date; order_ref: string | null }[]>(sql`
          SELECT DISTINCT ON (upper(section_key)) upper(section_key) AS section_key, order_rate::float AS rate, order_date, order_ref
          FROM rm_indent_lines WHERE order_rate > 0 AND order_date IS NOT NULL AND upper(section_key) IN (${Prisma.join(keys.map((k) => k.toUpperCase()))})
          ORDER BY upper(section_key), order_date DESC, id DESC`)
      : Promise.resolve([]),
    allRates(),
  ]);
  const lastBy = new Map(last.map((l) => [l.section_key, l]));
  const d = today();
  const out = new Map<string, { rate: number; source: string } | null>();
  for (const k of keys) {
    const lp = lastBy.get(k.toUpperCase());
    const row = pickRate(rates, 'RM_RATE', k, d, false) ?? (familyOf(k) ? pickRate(rates, 'RM_RATE', familyOf(k)!, d, false) : null);
    out.set(k.toUpperCase(), targetPrice(lp ? { rate: lp.rate, date: ymd(lp.order_date)!, ref: lp.order_ref } : null, row ? { rate: row.value, from: row.effectiveFrom } : null));
  }
  return out;
}

// ---------------------------------------------------------------- enquiries + quotes + comparative

/** Part drawing no. per enquiry line (its mark's latest generated part drawing on the order), by line key. */
async function partDrawingNos(lines: PLine[]): Promise<Map<string, string>> {
  const want = lines.filter((l) => l.markNo);
  if (!want.length) return new Map();
  const rows = await prisma.generatedDrawing
    .findMany({ where: { supersededAt: null, orderId: { in: [...new Set(want.map((l) => l.orderId))] }, markNo: { in: [...new Set(want.map((l) => l.markNo!))] } }, select: { orderId: true, markNo: true, drawingNo: true, kind: true }, orderBy: { id: 'desc' } })
    .catch(() => []);
  const out = new Map<string, string>();
  for (const l of want) {
    const r = rows.find((x) => x.orderId === l.orderId && x.markNo === l.markNo && /PART/i.test(x.kind)) ?? rows.find((x) => x.orderId === l.orderId && x.markNo === l.markNo);
    if (r) out.set(l.key, r.drawingNo);
  }
  return out;
}

export async function createEnquiry(input: Record<string, unknown>, user: AuthUser) {
  return guard(async () => {
    const refs = parseRefs(input.refs);
    const vendorIds = [...new Set((Array.isArray(input.vendorIds) ? input.vendorIds : String(input.vendorIds ?? '').split(',')).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
    if (!vendorIds.length) throw new UserError('Tick the vendors the enquiry goes to (all suitable vendors at once).');
    const ps = await purchaseSettings();
    const replyBy = optDate(input.replyBy, 'Reply by') ?? new Date(Date.now() + 5.5 * 3600_000 + ps.enquiryReplyDays * 86400_000).toISOString().slice(0, 10);
    const all = await purchaseLines();
    const byKey = new Map(all.map((l) => [l.key, l]));
    const lines = refs.map((r) => byKey.get(`${r.src}:${r.id}`)).filter((l): l is PLine => !!l);
    if (lines.length !== refs.length) throw new UserError('Some ticked lines are closed or no longer open – reload the page.');
    const vendors = await Promise.all(vendorIds.map(vendorOf));
    const forbidden = await forbiddenFor([...new Set(lines.map((l) => l.orderId))]);
    const note = clip(input.note, 1000);
    const leaks = leaksIn([...lines.map((l) => l.item), note ?? ''], forbidden);
    if (leaks.length) throw new UserError(`The enquiry would show client / order names (${leaks.join(', ')}).`);
    // Puja 25-12-2026: full size on every line, and the part drawing no. of the mark when there is one.
    const noSize = linesWithoutSize(lines.map((l) => l.item));
    if (noSize.length) throw new UserError(`Every enquiry line needs its full size: ${noSize.slice(0, 5).join(', ')} – write the dimensions first.`);
    const drg = await partDrawingNos(lines);
    const date = today();
    const fy = enquiryNo(1, date).split('/')[2];
    const seq = (await prisma.purchaseEnquiry.count({ where: { enquiryNo: { startsWith: `CB/PE/${fy}/` } } })) + 1;
    const no = enquiryNo(seq, date);
    const e = await prisma.purchaseEnquiry.create({
      data: {
        enquiryNo: no, replyBy: new Date(`${replyBy}T00:00:00Z`), note, createdByName: user.name,
        lines: { create: lines.map((l) => ({ src: l.src, lineId: l.id, item: l.item, sectionKey: l.sectionKey, lengthMm: l.lengthMm, qtyNos: l.src === 'RM' ? l.qty : l.qty, qtyKg: l.kg, unit: l.src === 'RM' ? 'KG' : 'NOS' })) },
        vendors: { create: vendors.map((v) => ({ vendorId: v.id })) },
      },
    });
    await log('purchase_enquiries', e.id, 'created', null, { no, lines: lines.length, vendors: vendors.map((v) => v.name) }, user);
    // Mail each vendor (blocked unless vendor messages are switched on).
    const s = await getNotifySettings();
    const blocked = notifyBlockedReason(s);
    const body = (vn: string) =>
      `Dear Sir,\n\n${vn}: please quote your best rate (Rs/kg excl. GST, or per no. for bought-out items), delivery days and validity for the items below by ${replyBy.split('-').reverse().join('-')}.\nRef: our enquiry ${no}.\n\n${lines.map((l, i) => `${i + 1}. ${enquiryLine(l.item, drg.get(l.key))} – ${l.src === 'RM' ? `${l.qty} bars, about ${Math.round(l.kg ?? 0).toLocaleString('en-IN')} kg` : `${l.qty} ${l.qtyUnit}`}`).join('\n')}\n\n${SUPPLY_CONDITIONS.map((c, i) => `${i + 1}) ${c}`).join('\n')}\n${note ? `\n${note}\n` : ''}\nRegards,\nPurchase, ${COMPANY}`;
    let sent = 0;
    for (const v of vendors) {
      const r = await sendEmail({ to: splitMails(v.emailPo), cc: splitMails(s.purchaseCc), subject: `Enquiry ${no} – ${COMPANY}`, text: body(v.name), from: s.fromEmail, ref: { kind: 'PURCHASE_ENQUIRY', enquiryId: e.id } }, blocked);
      if (r.status === 'SENT') sent++;
      await prisma.purchaseEnquiryVendor.update({ where: { enquiryId_vendorId: { enquiryId: e.id, vendorId: v.id } }, data: { sendStatus: r.status, sendError: 'error' in r ? (r.error ?? null) : null, sentAt: r.status === 'SENT' ? new Date() : null } });
    }
    for (const l of lines) if (l.src === 'RM' && l.orderedToKind === 'NOT_ORDERED') await prisma.rmIndentLine.update({ where: { id: l.id }, data: { orderedToKind: 'QUOTE_AWAITED' } });
    return `Enquiry ${no} made for ${lines.length} line(s) to ${vendors.length} vendor(s); mailed ${sent}${sent < vendors.length ? ` (others: ${blocked ?? 'see status'})` : ''}. Enter the quotes as they come.`;
  });
}

export async function saveQuote(input: Record<string, unknown>, user: AuthUser) {
  return guard(async () => {
    const lineId = Number(input.enquiryLineId);
    const vendorId = Number(input.vendorId);
    const rate = optNum(input.rate, 'Rate');
    if (!Number.isInteger(lineId) || !Number.isInteger(vendorId)) throw new UserError('Choose the line and vendor.');
    if (rate === null || rate <= 0) throw new UserError('Give the quoted rate.');
    const rateUnit = ['KG', 'NOS', 'SET'].includes(String(input.rateUnit)) ? String(input.rateUnit) : 'KG';
    const days = optNum(input.deliveryDays, 'Delivery days');
    const data = { rate, rateUnit, deliveryDays: days === null ? null : Math.round(days), validTill: (() => { const d = optDate(input.validTill, 'Valid till'); return d ? new Date(`${d}T00:00:00Z`) : null; })(), remarks: clip(input.remarks, 300), enteredByName: user.name, enteredAt: new Date() };
    const old = await prisma.purchaseQuote.findUnique({ where: { enquiryLineId_vendorId: { enquiryLineId: lineId, vendorId } } });
    const q = await prisma.purchaseQuote.upsert({ where: { enquiryLineId_vendorId: { enquiryLineId: lineId, vendorId } }, create: { enquiryLineId: lineId, vendorId, ...data }, update: data });
    await log('purchase_quotes', q.id, 'rate', old?.rate.toNumber() ?? null, rate, user);
    return 'Quote saved.';
  });
}

export async function listEnquiries() {
  return guard(async () => {
    const [rows, vendors] = await Promise.all([
      prisma.purchaseEnquiry.findMany({ orderBy: { id: 'desc' }, take: 100, include: { lines: { include: { quotes: true }, orderBy: { id: 'asc' } }, vendors: true } }),
      prisma.partyMaster.findMany({ select: { id: true, name: true } }),
    ]);
    const vn = new Map(vendors.map((v) => [v.id, v.name]));
    const targets = await targetPrices(rows.flatMap((e) => e.lines.map((l) => ({ sectionKey: l.sectionKey, label: l.item }))));
    return rows.map((e) => {
      const compare: CompareRow[] = comparative(
        e.lines.map((l) => ({ id: l.id, item: l.item, qtyKg: l.qtyKg?.toNumber() ?? null, qtyNos: l.qtyNos?.toNumber() ?? null })),
        e.lines.flatMap((l) => l.quotes.map((q) => ({ enquiryLineId: l.id, vendorId: q.vendorId, vendorName: vn.get(q.vendorId) ?? `#${q.vendorId}`, rate: q.rate.toNumber(), rateUnit: q.rateUnit, deliveryDays: q.deliveryDays, remarks: q.remarks }))),
        new Map(e.lines.map((l) => [l.id, l.sectionKey ? (targets.get(l.sectionKey.toUpperCase()) ?? null) : null])),
      );
      return {
        id: e.id, no: e.enquiryNo, replyBy: ymd(e.replyBy), status: e.status, note: e.note, by: e.createdByName, at: e.createdAt.toISOString(),
        vendors: e.vendors.map((v) => ({ id: v.vendorId, name: vn.get(v.vendorId) ?? `#${v.vendorId}`, sendStatus: v.sendStatus, sendError: v.sendError })),
        lines: e.lines.map((l) => ({ id: l.id, key: `${l.src}:${l.lineId}`, item: l.item })),
        compare,
      };
    });
  });
}

export async function closeEnquiry(id: number, user: AuthUser) {
  return guard(async () => {
    await prisma.purchaseEnquiry.update({ where: { id }, data: { status: 'CLOSED' } });
    await log('purchase_enquiries', id, 'status', 'OPEN', 'CLOSED', user);
    return 'Enquiry closed.';
  });
}

// ---------------------------------------------------------------- alternate size (Admin approves)

export async function proposeAlternate(input: Record<string, unknown>, user: AuthUser) {
  return guard(async () => {
    const [ref] = parseRefs(input.ref);
    if (ref.src !== 'RM') throw new UserError('Alternate size applies to RM indent lines.');
    const label = clip(input.altSection, 80);
    if (!label) throw new UserError('Give the alternate section (e.g. ISA 50x50x6).');
    const reason = clip(input.reason, 500);
    if (!reason) throw new UserError('Give the reason (e.g. size not available, mill rolling date).');
    const key = toSectionKey(label);
    if (!key) throw new UserError('Alternate section not understood.');
    const sm = await prisma.sectionMaster.findUnique({ where: { sectionKey: key }, select: { kgPerM: true, label: true } });
    const kgm = sm?.kgPerM.toNumber() ?? standardKgm(key);
    if (!kgm) throw new UserError(`No standard kg/m for ${label} – add it to the section master first.`);
    const l = await prisma.rmIndentLine.findUnique({ where: { id: ref.id }, select: { sectionLabel: true, sectionKey: true } });
    if (!l) throw new UserError('Line not found.');
    const data = { altSectionKey: key, altSectionLabel: sm?.label ?? label, altKgPerM: kgm, altStatus: 'PROPOSED', altReason: reason, altByName: user.name, altAt: new Date(), altDecidedByName: null, altDecidedAt: null, altRemark: null };
    await prisma.purchaseLineState.upsert({ where: { src_lineId: { src: 'RM', lineId: ref.id } }, create: { src: 'RM', lineId: ref.id, ...data }, update: data });
    await log('rm_indent_lines', ref.id, 'alternate_proposed', l.sectionLabel ?? l.sectionKey, `${data.altSectionLabel} (${reason})`, user);
    return `Alternate ${data.altSectionLabel} proposed for Admin approval.`;
  });
}

export async function decideAlternate(input: Record<string, unknown>, approve: boolean, admin: AuthUser) {
  return guard(async () => {
    const [ref] = parseRefs(input.ref);
    const remark = clip(input.remark, 300);
    if (!approve && !remark) throw new UserError('Give a remark for the rejection.');
    const s = await prisma.purchaseLineState.findUnique({ where: { src_lineId: { src: ref.src, lineId: ref.id } } });
    if (!s || s.altStatus !== 'PROPOSED') throw new UserError('No alternate size waits for approval on this line.');
    await prisma.$transaction(async (tx) => {
      const l = await tx.rmIndentLine.findUniqueOrThrow({ where: { id: ref.id } });
      if (approve) {
        const kgm = s.altKgPerM!.toNumber();
        const wt = altWeight(l.bars + l.bufferBars, l.barLengthMm, kgm);
        await tx.rmIndentLine.update({ where: { id: ref.id }, data: { sectionKey: s.altSectionKey!, sectionLabel: s.altSectionLabel, kgPerM: kgm, wtKg: wt } });
        await log('rm_indent_lines', ref.id, 'section', `${l.sectionLabel ?? l.sectionKey} ${l.kgPerM?.toNumber() ?? ''} kg/m ${l.wtKg?.toNumber() ?? ''} kg`, `${s.altSectionLabel} ${kgm} kg/m ${wt} kg (alternate approved)`, admin, tx);
      }
      await tx.purchaseLineState.update({ where: { id: s.id }, data: { altStatus: approve ? 'APPROVED' : 'REJECTED', altDecidedByName: admin.name, altDecidedAt: new Date(), altRemark: remark, altOldSection: approve ? (l.sectionLabel ?? l.sectionKey) : s.altOldSection } });
      await log('purchase_line_state', s.id, 'alt_status', 'PROPOSED', approve ? 'APPROVED' : `REJECTED: ${remark}`, admin, tx);
    });
    return approve ? 'Alternate size approved – the indent line now carries the new section and weight.' : 'Alternate size rejected.';
  });
}

// ---------------------------------------------------------------- close / short-close

async function closeLine(ref: { src: LineSrc; id: number }, kind: string, reason: string, basis: string, balance: number, user: AuthUser) {
  const data = { purchaseStatus: kind, closeQty: balance, closeReason: reason, closeBasis: basis, closedByName: user.name, closedAt: new Date(), closeReqStatus: null, closeReqReason: null, closeReqByName: null, closeReqAt: null };
  const s = await prisma.purchaseLineState.upsert({ where: { src_lineId: { src: ref.src, lineId: ref.id } }, create: { src: ref.src, lineId: ref.id, ...data }, update: data });
  await log('purchase_line_state', s.id, 'purchase_status', null, `${kind} – ${reason} (${basis}, balance ${balance})`, user);
}

/** Purchaser asks to close / short-close: within Puja's rules it closes at once ("Auto - within Puja rules"), else it waits for Admin. */
export async function requestClose(input: Record<string, unknown>, user: AuthUser) {
  return guard(async () => {
    const refs = parseRefs(input.refs);
    const kind = String(input.kind ?? 'SHORT_CLOSED');
    if (!(CLOSE_KINDS as readonly string[]).includes(kind)) throw new UserError('Choose Close or Short-close.');
    const reason = clip(input.reason, 500);
    const all = new Map((await purchaseLines()).map((l) => [l.key, l]));
    let auto = 0;
    let waiting = 0;
    for (const r of refs) {
      const l = all.get(`${r.src}:${r.id}`);
      if (!l) throw new UserError(`${r.src}:${r.id} is not open.`);
      const altOk = l.state.alt?.status === 'APPROVED' && input.altReplaced === 'on';
      const why = l.autoClose ?? (altOk ? 'Replaced by an approved alternate size' : null) ?? (!l.ordered && l.orderCancelled ? 'Client order cancelled – not ordered' : null);
      if (why) {
        await closeLine(r, kind as CloseKind, `${why}${reason ? ` – ${reason}` : ''}`, AUTO_BASIS, l.balance, user);
        auto++;
        continue;
      }
      if (!reason) throw new UserError(`${l.item}: outside Puja's rules – give the reason; Admin will decide.`);
      const data = { closeReqStatus: kind, closeReqReason: reason, closeReqByName: user.name, closeReqAt: new Date() };
      const s = await prisma.purchaseLineState.upsert({ where: { src_lineId: { src: r.src, lineId: r.id } }, create: { src: r.src, lineId: r.id, ...data }, update: data });
      await log('purchase_line_state', s.id, 'close_request', null, `${kind}: ${reason}`, user);
      waiting++;
    }
    return [auto ? `${auto} line(s) closed – ${AUTO_BASIS}.` : '', waiting ? `${waiting} line(s) sent to Admin for approval.` : ''].filter(Boolean).join(' ');
  });
}

export async function decideClose(input: Record<string, unknown>, approve: boolean, admin: AuthUser) {
  return guard(async () => {
    const [ref] = parseRefs(input.ref);
    const remark = clip(input.remark, 300);
    const s = await prisma.purchaseLineState.findUnique({ where: { src_lineId: { src: ref.src, lineId: ref.id } } });
    if (!s?.closeReqStatus) throw new UserError('No close request waits on this line.');
    if (approve) {
      const l = (await purchaseLines()).find((x) => x.key === `${ref.src}:${ref.id}`);
      await closeLine(ref, s.closeReqStatus, `${s.closeReqReason ?? ''}${remark ? ` – ${remark}` : ''}`, ADMIN_BASIS, l?.balance ?? 0, admin);
      return 'Close approved.';
    }
    if (!remark) throw new UserError('Give a remark for the rejection.');
    await prisma.purchaseLineState.update({ where: { id: s.id }, data: { closeReqStatus: null, closeReqReason: null, closeReqByName: null, closeReqAt: null } });
    await log('purchase_line_state', s.id, 'close_request', s.closeReqStatus, `REJECTED: ${remark}`, admin);
    return 'Close request rejected.';
  });
}

/** Close every open line that is within Puja's rules today (button on the Close view). */
export async function applyAutoClose(user: AuthUser) {
  return guard(async () => {
    const due = (await purchaseLines()).filter((l) => l.autoClose);
    for (const l of due) await closeLine({ src: l.src, id: l.id }, l.balance > 0 ? 'SHORT_CLOSED' : 'CLOSED', l.autoClose!, AUTO_BASIS, l.balance, user);
    return due.length ? `${due.length} line(s) closed – ${AUTO_BASIS}.` : 'No line is within the auto-close rules today.';
  });
}

// ---------------------------------------------------------------- pending as on date + follow-up

export interface PendingPo {
  tallyPo: string;
  vendorId: number | null;
  vendor: string;
  poDate: string | null;
  deliveryDate: string | null;
  state: PendingState;
  lines: PLine[];
  orderedKg: number;
  receivedKg: number;
  balanceKg: number;
  value: number;
  annexure: { id: number; no: string; sendStatus: string | null } | null;
  lastNote: { note: string; on: string; by: string | null; promised: string | null; next: string | null } | null;
  followUpDue: boolean;
}

/** Tally POs pending as on a date. `pre` = lines already loaded by the caller (monthly purchase MIS) – same result. */
export async function pendingAsOn(asOf: string, pre?: PLine[]): Promise<PendingPo[]> {
  return guard(async () => {
    const [lines, ps, notes, ann] = await Promise.all([
      pre ?? purchaseLines(),
      purchaseSettings(),
      prisma.purchaseLineFollowup.findMany({ where: { tallyPoNo: { not: null } }, orderBy: { id: 'desc' } }),
      prisma.purchaseAnnexure.findMany({ where: { status: { not: 'CANCELLED' } }, select: { id: true, annexureNo: true, tallyPoNo: true, vendorId: true, sendStatus: true } }),
    ]);
    const open = lines.filter((l) => l.ordered && l.tallyPo && (l.poDate ?? '') <= asOf && l.balance > 0 && l.status === 'ORDERED');
    const by = new Map<string, PLine[]>();
    for (const l of open) {
      const k = `${l.tallyPo}|${l.vendorId ?? l.vendorName}`;
      by.set(k, [...(by.get(k) ?? []), l]);
    }
    const t = today();
    return [...by.values()].map((ls) => {
      const f = ls[0];
      const delivery = ls.map((l) => l.deliveryDate).filter((x): x is string => !!x).sort()[0] ?? null;
      const n0 = notes.find((x) => x.tallyPoNo === f.tallyPo);
      const a = ann.find((x) => x.tallyPoNo === f.tallyPo && x.vendorId === f.vendorId);
      const lastNote = n0 ? { note: n0.note, on: ymd(n0.createdAt)!, by: n0.byName, promised: ymd(n0.promisedDate), next: ymd(n0.nextDate) } : null;
      const effDelivery = lastNote?.promised ?? delivery;
      return {
        tallyPo: f.tallyPo!, vendorId: f.vendorId, vendor: f.vendorName ?? '-', poDate: f.poDate, deliveryDate: effDelivery, state: pendingState(effDelivery, asOf, ps.followupDays), lines: ls,
        orderedKg: r3(ls.reduce((s, l) => s + (l.src === 'RM' ? l.orderedQty : (l.kg ?? 0)), 0)), receivedKg: r3(ls.reduce((s, l) => s + (l.src === 'RM' ? l.receivedQty : 0), 0)),
        balanceKg: r3(ls.reduce((s, l) => s + (l.src === 'RM' ? l.balance : 0), 0)), value: r2(ls.reduce((s, l) => s + (l.value ?? 0), 0)),
        annexure: a ? { id: a.id, no: a.annexureNo, sendStatus: a.sendStatus } : null, lastNote,
        followUpDue: followUpDue({ poDate: f.poDate, deliveryDate: effDelivery, lastNoteOn: lastNote?.on ?? null, nextDate: lastNote?.next ?? null }, t, ps.followupDays),
      };
    }).sort((a, b) => (a.deliveryDate ?? '9999').localeCompare(b.deliveryDate ?? '9999'));
  });
}

export async function addFollowup(input: Record<string, unknown>, user: AuthUser) {
  return guard(async () => {
    const po = clip(input.tallyPoNo, 60);
    const note = clip(input.note, 1000);
    if (!po) throw new UserError('Choose the Tally PO.');
    if (!note) throw new UserError('Write what the supplier said.');
    const promised = optDate(input.promisedDate, 'Promised date');
    const next = optDate(input.nextDate, 'Next follow-up');
    const f = await prisma.purchaseLineFollowup.create({ data: { tallyPoNo: po, note, promisedDate: promised ? new Date(`${promised}T00:00:00Z`) : null, nextDate: next ? new Date(`${next}T00:00:00Z`) : null, byName: user.name } });
    await log('purchase_line_followups', f.id, 'note', null, { po, note, promised, next }, user);
    return 'Follow-up saved.';
  });
}

// The indent <-> client order mapping (orderMapping) was replaced by indentMapping (src/lib/purchase/section.ts) –
// Purchase screens track the client side by the indent no. only (Puja 11-12-2026, rule 240).
