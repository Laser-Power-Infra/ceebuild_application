import 'server-only';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getPlanSettings } from '@/modules/settings/server';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { archiveFile, s3Configured } from '@/lib/s3';
import { GEMINI_MAX_INLINE_BYTES, geminiConfigured, geminiJson, geminiMimeOf, geminiVia, N8N_MAX_INLINE_BYTES } from '@/lib/gemini';
import { AI_READ_TIMEOUT_MS, aiReadPlan, notReadNote, readFailNote, uploadMime, withTimeLimit } from '@/lib/factory/uploadFile';
import { heatKey, heatRowsOf, mergeHeat, normalizeTcExtract, TC_EXTRACT_VERSION, TC_READ_PROMPT, TC_READ_SCHEMA, TC_READING_NOTE, tcDateOf, type TcExtract } from '@/lib/stores/tcExtract';
import { storeFactoryFile, uploadBuffer } from '@/modules/factory/server/photos';
import { addReceipt } from '@/modules/rm/server/receipts';
import { autoPartDrawingsAfterReceipt } from '@/modules/rm/server/receiptDrawings';
import { ordersForPartDrawings } from '@/lib/rm/receiptDrawings';
import { setReceiptNabl } from '@/modules/tmpl/server/rm';
import { generateProductionPlan } from '@/modules/production/server/jobs';
import { checkReceiptAndNotify } from '@/modules/vendor/server/notices';
import { getNotifySettings } from '@/modules/vendor/server/master';
import { checklistFor, checklistState, factoryLotState, groupInwardRows, vendorNameMatches, lotKgShown, mapReceivedRows, weighCheck, openPoGroups, receiptNoteText, vendorMessagesFor, type CheckResult, type InwardRow, type OpenPoLine } from '@/lib/stores/inward';
import { heatClear, heatFlags, isRmReceiptFileKey, itcAllowed, nablAfterTc, parseHeatNos, tcDiff, type TcHeat, type TcLimit } from '@/lib/stores/tc';
import { audit, forbiddenNames, getStoresSettings, num, optDate, optNum, queueWa, reqDate, reqStr, str, ymd } from './common';

const COMPANY = 'Ceebuild Company Private Limited';

export async function rmVendors() {
  return prisma.partyMaster.findMany({ where: { active: true, vendorTypes: { hasSome: ['RM_SUPPLIER', 'BOUGHT_OUT'] } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
}

/** Open PO lines of a vendor: issued indents, lines ordered to the vendor (id, else name), with a balance. */
/**
 * Pending receipt lines of a party (user 04-12-2026: never dependent on Tally). An indent line is pending when an
 * order is placed for it: PO no. on the line, "Ordered to" marked in the office / admin indent screen, an order mail
 * of the order naming the indent, or the supplier routing (rate contract). Local purchases (bought through the
 * purchaser – Avirup / Pandeyji – from any shop) are pending for whichever party delivers. Only issued indents
 * (Fix 18, 06-12-2026: a Draft indent is issued first – see draftLinesFor); Cancelled / Legacy never.
 */
export async function openPoLines(vendorId: number): Promise<OpenPoLine[]> {
  const v = await prisma.partyMaster.findUnique({ where: { id: vendorId }, select: { name: true } });
  if (!v) return [];
  const placed = { OR: [{ orderRef: { not: null } }, { orderedByName: { not: null } }] };
  // Fix 18 (Puja 06-12-2026): only ISSUED indents take a receipt – a Draft indent is issued first (receipts were
  // entered on Draft IND-2-2 / IND-2-3); a LEGACY indent is a record only.
  const lines = (
    await prisma.rmIndentLine.findMany({
      where: { indent: { status: 'ISSUED' }, OR: [...vendorLineOr(vendorId, v.name), { orderedToKind: 'LOCAL_PURCHASE', ...placed }] },
      include: { indent: { select: { id: true, indentNo: true, orderId: true, erpIndentNo: true } } },
      orderBy: [{ indentId: 'asc' }, { sectionKey: 'asc' }, { barLengthMm: 'asc' }],
    })
  ).filter((l) => keepVendorLine(l, vendorId, v.name));
  const recd = await prisma.rmReceiptLot.groupBy({ by: ['indentLineId'], where: { indentLineId: { in: lines.map((l) => l.id) } }, _sum: { nos: true } });
  const got = new Map(recd.map((r) => [r.indentLineId, r._sum.nos ?? 0]));
  // Order mails naming the indent (order mail threads of the order).
  const orderIds = [...new Set(lines.map((l) => l.indent.orderId))];
  const threads = orderIds.length ? await prisma.orderMailThread.findMany({ where: { orderId: { in: orderIds } }, select: { orderId: true, subject: true } }).catch(() => []) : [];
  return lines.map((l) => openPoLineOf(l, got, threads));
}

type IndentLineRow = Prisma.RmIndentLineGetPayload<{ include: { indent: { select: { id: true; indentNo: true; orderId: true; erpIndentNo: true } } } }>;
function openPoLineOf(l: IndentLineRow, got: Map<number | null, number>, threads: { orderId: number; subject: string | null }[]): OpenPoLine {
  const ind = l.indent;
  const mail = threads.find((t) => t.orderId === ind.orderId && t.subject && [ind.indentNo, ind.erpIndentNo].some((k) => k && t.subject!.toUpperCase().includes(k.toUpperCase())))?.subject ?? null;
  const basis = l.orderRef
    ? `PO ${l.orderRef}${l.orderDate ? ` · ${l.orderDate.toISOString().slice(0, 10)}` : ''}`
    : l.orderedToKind === 'LOCAL_PURCHASE'
      ? `Local purchase – ${l.orderedToName ?? 'purchaser'}${l.orderedByName ? ` (marked by ${l.orderedByName})` : ''}`
      : l.orderedByName
        ? `Marked ordered by ${l.orderedByName}`
        : mail
          ? `Order mail naming ${l.indent.indentNo}` // never the mail subject – it can carry client text (rule 240)
          : 'Routed by rule – PO not confirmed';
  return {
    lineId: l.id,
    indentId: l.indentId,
    indentNo: l.indent.indentNo,
    orderId: l.indent.orderId,
    orderRef: l.orderRef,
    sectionKey: l.sectionKey,
    sectionLabel: l.sectionLabel ?? l.sectionKey,
    barLengthMm: l.barLengthMm,
    orderedBars: l.orderedBars ?? l.bars + l.bufferBars,
    receivedBars: got.get(l.id) ?? 0,
    kgPerM: num(l.kgPerM),
    basis,
  };
}

/**
 * Speed 24-12-2026 (Neon ≈ 85 ms a round trip): openPoLines for many vendors in 3 reads in all (was 4 per vendor).
 * Same rules: the per-vendor query filter (vendorLineOr / local purchase placed) is applied in memory on one wider read
 * (same order), then keepVendorLine; receipts and order mails read once for all lines. Keyed by vendor id.
 */
export async function openPoLinesFor(vendors: { id: number; name: string }[]): Promise<Map<number, OpenPoLine[]>> {
  const out = new Map<number, OpenPoLine[]>();
  if (!vendors.length) return out;
  const wide = await prisma.rmIndentLine.findMany({
    where: {
      indent: { status: 'ISSUED' },
      OR: [{ vendorId: { in: vendors.map((v) => v.id) } }, { vendorId: null, orderedToName: { not: null } }, { orderedToKind: 'LOCAL_PURCHASE', OR: [{ orderRef: { not: null } }, { orderedByName: { not: null } }] }],
    },
    include: { indent: { select: { id: true, indentNo: true, orderId: true, erpIndentNo: true } } },
    orderBy: [{ indentId: 'asc' }, { sectionKey: 'asc' }, { barLengthMm: 'asc' }],
  });
  const perVendor = vendors.map((v) => [v, wide.filter((l) => vendorLineMatch(l, v.id, v.name) && keepVendorLine(l, v.id, v.name))] as const);
  const ids = [...new Set(perVendor.flatMap(([, ls]) => ls.map((l) => l.id)))];
  const orderIds = [...new Set(perVendor.flatMap(([, ls]) => ls.map((l) => l.indent.orderId)))];
  const [recd, threads] = await Promise.all([
    prisma.rmReceiptLot.groupBy({ by: ['indentLineId'], where: { indentLineId: { in: ids } }, _sum: { nos: true } }),
    orderIds.length ? prisma.orderMailThread.findMany({ where: { orderId: { in: orderIds } }, select: { orderId: true, subject: true } }).catch(() => []) : Promise.resolve([]),
  ]);
  const got = new Map(recd.map((r) => [r.indentLineId, r._sum.nos ?? 0]));
  for (const [v, ls] of perVendor) out.set(v.id, ls.map((l) => openPoLineOf(l, got, threads)));
  return out;
}

/** In-memory twin of the openPoLines query filter (vendorLineOr + local purchase placed). */
function vendorLineMatch(l: { vendorId: number | null; orderedToName: string | null; orderedToKind: string; orderRef: string | null; orderedByName: string | null }, vendorId: number, vendorName: string) {
  if (l.vendorId === vendorId) return true;
  if (l.orderedToKind === 'LOCAL_PURCHASE' && (l.orderRef !== null || l.orderedByName !== null)) return true;
  if (l.vendorId !== null || l.orderedToName === null) return false;
  const name = l.orderedToName.toLowerCase();
  const first = vendorName.trim().split(/\s+/)[0] ?? '';
  return name === vendorName.toLowerCase() || (first.length >= 3 && name.startsWith(first.toLowerCase()));
}
export async function openPoView(vendorId: number) {
  return openPoGroups(await openPoLines(vendorId));
}

/** Draft indents that have lines of this party (+ section) ordered: named in the "Issue the indent first" message. */
export async function draftIndentsFor(vendorId: number, sectionKey?: string | null): Promise<string[]> {
  const v = await prisma.partyMaster.findUnique({ where: { id: vendorId }, select: { name: true } });
  if (!v) return [];
  const rows = (
    await prisma.rmIndentLine.findMany({
      where: { indent: { status: 'DRAFT' }, ...(sectionKey ? { sectionKey } : {}), OR: [...vendorLineOr(vendorId, v.name), { orderedToKind: 'LOCAL_PURCHASE' }] },
      select: { vendorId: true, orderedToKind: true, orderedToName: true, indent: { select: { indentNo: true } } },
    })
  ).filter((l) => keepVendorLine(l, vendorId, v.name));
  return [...new Set(rows.map((r) => r.indent.indentNo))].sort();
}

/**
 * Lines "ordered to" a vendor: the vendor id on the line, else the supplier name typed / routed on it. The routing
 * rule writes the short name from Planning Settings ("Aanchal") – it must still find "Aanchal Ispat Limited"
 * (RM inward showed "No open PO lines" for Aanchal, Puja 08-12-2026). The name is matched by the party key, one
 * name the start of the other (same rule as resolveVendorByName), never a guess between two vendors.
 */
function vendorLineOr(vendorId: number, vendorName: string) {
  const first = vendorName.trim().split(/\s+/)[0] ?? '';
  return [{ vendorId }, { vendorId: null, orderedToName: { equals: vendorName, mode: 'insensitive' as const } }, ...(first.length >= 3 ? [{ vendorId: null, orderedToName: { startsWith: first, mode: 'insensitive' as const } }] : [])];
}
function keepVendorLine(l: { vendorId: number | null; orderedToKind: string; orderedToName: string | null }, vendorId: number, vendorName: string) {
  if (l.vendorId === vendorId) return true;
  if (l.orderedToKind === 'LOCAL_PURCHASE') return true; // the LOCAL_PURCHASE branch of the query decided it
  if (l.vendorId !== null) return false;
  return vendorNameMatches(vendorName, l.orderedToName);
}

export interface InwardEmptyReason {
  /** Issued lines of this vendor already received in full. */
  received: { lines: number; lastDate: string | null };
  /** Draft indents holding lines of this vendor: issue the indent first (Fix 18). */
  drafts: { indentId: number; indentNo: string; orderId: number; poNumber: string; lines: number; withPo: number }[];
  /** Issued lines of this vendor's sections still "Not ordered" (no PO no. / not marked ordered). */
  notOrdered: { orderId: number; poNumber: string; indentNo: string; lines: number }[];
}

/**
 * Why the RM inward shows no open PO lines for a vendor – in plain words, each with a Fix link (Puja 06-12-2026:
 * every gap gets a Fix button). Read only.
 */
export async function inwardEmptyReason(vendorId: number): Promise<InwardEmptyReason> {
  const v = await prisma.partyMaster.findUnique({ where: { id: vendorId }, select: { name: true } });
  const out: InwardEmptyReason = { received: { lines: 0, lastDate: null }, drafts: [], notOrdered: [] };
  if (!v) return out;
  const mine = (
    await prisma.rmIndentLine.findMany({
      where: { indent: { status: { in: ['ISSUED', 'DRAFT'] } }, OR: vendorLineOr(vendorId, v.name) },
      select: { id: true, sectionKey: true, vendorId: true, orderedToKind: true, orderedToName: true, orderRef: true, bars: true, bufferBars: true, orderedBars: true, indent: { select: { id: true, indentNo: true, status: true, orderId: true, order: { select: { poNumber: true } } } } },
    })
  ).filter((l) => keepVendorLine(l, vendorId, v.name));
  const issued = mine.filter((l) => l.indent.status === 'ISSUED');
  if (issued.length) {
    const recd = await prisma.rmReceiptLot.groupBy({ by: ['indentLineId'], where: { indentLineId: { in: issued.map((l) => l.id) } }, _sum: { nos: true } });
    const got = new Map(recd.map((r) => [r.indentLineId, r._sum.nos ?? 0]));
    out.received.lines = issued.filter((l) => (got.get(l.id) ?? 0) >= (l.orderedBars ?? l.bars + l.bufferBars)).length;
    const last = await prisma.rmReceipt.findFirst({ where: { vendorId }, orderBy: { receiptDate: 'desc' }, select: { receiptDate: true } }).catch(() => null);
    out.received.lastDate = last?.receiptDate ? last.receiptDate.toISOString().slice(0, 10) : null;
  }
  const byDraft = new Map<number, InwardEmptyReason['drafts'][number]>();
  for (const l of mine.filter((x) => x.indent.status === 'DRAFT')) {
    const d = byDraft.get(l.indent.id) ?? { indentId: l.indent.id, indentNo: l.indent.indentNo, orderId: l.indent.orderId, poNumber: l.indent.order.poNumber, lines: 0, withPo: 0 };
    d.lines++;
    if (l.orderRef) d.withPo++;
    byDraft.set(l.indent.id, d);
  }
  out.drafts = [...byDraft.values()].sort((a, b) => a.indentNo.localeCompare(b.indentNo));
  // Sections this vendor supplied before, sitting on issued indents with nobody named yet.
  const sections = [...new Set(mine.map((l) => l.sectionKey))];
  if (sections.length) {
    const open = await prisma.rmIndentLine.findMany({
      where: { indent: { status: 'ISSUED' }, orderedToKind: 'NOT_ORDERED', lineType: { not: 'STOCK' }, sectionKey: { in: sections } },
      select: { indent: { select: { indentNo: true, orderId: true, order: { select: { poNumber: true } } } } },
    });
    const byInd = new Map<string, InwardEmptyReason['notOrdered'][number]>();
    for (const l of open) {
      const r = byInd.get(l.indent.indentNo) ?? { orderId: l.indent.orderId, poNumber: l.indent.order.poNumber, indentNo: l.indent.indentNo, lines: 0 };
      r.lines++;
      byInd.set(l.indent.indentNo, r);
    }
    out.notOrdered = [...byInd.values()].sort((a, b) => a.indentNo.localeCompare(b.indentNo));
  }
  return out;
}

/** Purchase home row – tracked by the indent no. only (Puja 11-12-2026, rule 240): no order id / client PO no. */
export interface InwardPendingRow {
  lineId: number;
  /** The supplier (or "Local purchase – …"), never the client. */
  vendor: string;
  indentNo: string;
  /** Supplier PO no. on the indent line (also in `basis`). */
  supplierPo: string | null;
  section: string;
  lengthMm: number;
  ordered: number;
  received: number;
  balance: number;
  balanceKg: number | null;
  basis: string;
  /** Rolling plan (Puja 08-12-2026): expected arrival of the mill plan row covering the line; null = Pending. */
  expected: string | null;
}

/**
 * Inwards pending (Purchase home, Puja 06-12-2026 Fix 19): issued indent lines ordered to a party (PO no. / marked
 * ordered / routed / local purchase) with bars still to receive – the same lines the factory receives against on
 * Material inwards pending. A local-purchase line shows once (not once per party).
 */
export async function inwardsPending(): Promise<InwardPendingRow[]> {
  const out = new Map<number, InwardPendingRow>();
  // Speed 24-12-2026: every vendor's open lines in one go (openPoLinesFor), same vendor order.
  const vendors = await rmVendors();
  const linesOf = await openPoLinesFor(vendors);
  for (const v of vendors) {
    for (const l of linesOf.get(v.id) ?? []) {
      const balance = l.orderedBars - l.receivedBars;
      if (balance <= 0 || out.has(l.lineId)) continue;
      const local = (l.basis ?? '').startsWith('Local purchase');
      out.set(l.lineId, {
        lineId: l.lineId,
        vendor: local ? (l.basis ?? 'Local purchase') : v.name,
        indentNo: l.indentNo,
        supplierPo: l.orderRef,
        section: l.sectionLabel,
        lengthMm: l.barLengthMm,
        ordered: l.orderedBars,
        received: l.receivedBars,
        balance,
        balanceKg: l.kgPerM ? Math.round((l.barLengthMm / 1000) * balance * l.kgPerM) : null,
        basis: l.basis ?? '–',
        expected: null,
      });
    }
  }
  const exp = await import('@/modules/purchase/server/rolling').then((m) => m.expectedByLine()).catch(() => new Map<number, string>());
  for (const r of out.values()) r.expected = exp.get(r.lineId) ?? null;
  return [...out.values()].sort((a, b) => a.vendor.localeCompare(b.vendor) || a.section.localeCompare(b.section) || a.lengthMm - b.lengthMm);
}

/**
 * Inward entry (vendor -> open PO -> rows). One GRN per indent through the existing receipt module (auto-mapping,
 * reservation, the vendor checks / complaint notice), then the receipt note to the vendor is queued.
 * Nothing is rejected here: auto "reject" lots become "Proposed reject – Puja decides".
 */
export async function saveInward(input: { vendorId: number; date: string; receiptNo: string; vehicleNo?: string | null; invoiceNo?: string | null; remarks?: string | null; rows: InwardRow[] }, user: AuthUser) {
  const lines = await openPoLines(input.vendorId);
  const { byOrder, errors } = groupInwardRows(input.rows, lines);
  if (errors.length) throw new UserError(errors.join(' '));
  if (!byOrder.size) throw new UserError('Enter received nos and measured length on at least one PO line.');
  const receiptNo = reqStr(input.receiptNo, 'Receipt / GRN no', 80).toUpperCase();
  const done: { receiptId: number; orderId: number; warning: string | null }[] = [];
  for (const [orderId, rows] of byOrder) {
    const byIndent = new Map<number, typeof rows>();
    for (const r of rows) byIndent.set(r.line.indentId, [...(byIndent.get(r.line.indentId) ?? []), r]);
    let n = 0;
    for (const [indentId, rs] of byIndent) {
      n++;
      const r = await addReceipt(
        orderId,
        {
          receiptNo: n === 1 ? receiptNo : `${receiptNo}-${n}`,
          indentId,
          vendorId: input.vendorId,
          date: input.date,
          vehicleNo: input.vehicleNo ?? null,
          invoiceNo: input.invoiceNo ?? null,
          remarks: input.remarks ?? 'RM inward (stores)',
          lots: rs.map(({ line, row }) => ({ section: line.sectionKey, orderedLengthMm: line.barLengthMm, measuredLengthMm: row.measuredLengthMm, nos: row.nos, wtKg: row.wtKg ?? null, heatNo: row.heatNo ?? null, location: row.location ?? null, indentLineId: line.lineId })),
        },
        user,
        { partDrawings: false },
      );
      const notes: string[] = [];
      if (r.warning) notes.push(r.warning);
      try {
        await generateProductionPlan(orderId, user, 'INCREMENTAL');
      } catch (e) {
        notes.push(`Reservation not updated: ${(e as Error).message}`);
      }
      try {
        const c = await checkReceiptAndNotify(r.id, user.name);
        if (c.items) notes.push(`Complaint notice raised to the vendor (${c.items} check(s) failed).`);
      } catch (e) {
        notes.push(`Vendor checks did not run: ${(e as Error).message}`);
      }
      await proposeReviews(r.id);
      try {
        await queueReceiptNote(r.id, user.name);
      } catch (e) {
        notes.push(`Receipt note not queued: ${(e as Error).message}`);
      }
      done.push({ receiptId: r.id, orderId, warning: notes.join(' ') || null });
    }
  }
  // Backlog 1.9: material received on an issued indent = the order's missing part drawings, once per order.
  for (const orderId of ordersForPartDrawings(done.map((d) => d.orderId))) {
    const note = await autoPartDrawingsAfterReceipt(orderId, user);
    const row = note ? done.find((d) => d.orderId === orderId) : null;
    if (row) row.warning = [row.warning, note].filter(Boolean).join(' ');
  }
  // User 04-12-2026: material in = the waiting companion sections of planned items are added to the draft plans.
  try {
    const { addCompanionLines } = await import('@/modules/production/server/dailyPlan');
    await addCompanionLines(null, user);
  } catch (e) {
    console.error('[inward] companion sections', e);
  }
  // Rolling plan (Puja 08-12-2026): the plan row of this supplier + section is received; draft cards for approval.
  try {
    const { onRollingReceived } = await import('@/modules/purchase/server/rolling');
    const keys = [...new Set([...byOrder.values()].flat().map((r) => r.line.sectionKey))];
    const note = await onRollingReceived(input.vendorId, keys, input.date, user);
    if (note && done.length) done[0].warning = [done[0].warning, note].filter(Boolean).join(' ');
  } catch (e) {
    console.error('[inward] rolling plan', e);
  }
  // Puja 16-12-2026: the cutting plan is there as soon as the material is in (draft cards, never fails the receipt).
  if (done.length) {
    const { cardsOnReceipt } = await import('@/modules/production/server/cardsOnReceipt');
    const note = await cardsOnReceipt(input.vendorId, input.date, user);
    done[0].warning = [done[0].warning, note].filter(Boolean).join(' ') || null;
  }
  return done;
}

/** Every lot the auto-mapping rejected becomes a review for Puja (the factory does not reject). */
export async function proposeReviews(receiptId: number) {
  const lots = await prisma.rmReceiptLot.findMany({ where: { receiptId, decision: 'REJECTED' }, select: { id: true, decision: true, decisionReason: true } });
  for (const l of lots) {
    await prisma.rmLotReview.upsert({ where: { lotId: l.id }, create: { lotId: l.id, proposed: 'REJECT', proposedReason: l.decisionReason }, update: {} });
  }
}

/** Receipt note to the vendor (every receipt): indented vs received, no client names. Queued; flag decides sending. */
export async function queueReceiptNote(receiptId: number, byName: string, opts: { refreshUnsent?: boolean } = {}) {
  const r = await prisma.rmReceipt.findUnique({ where: { id: receiptId }, include: { lots: true, indent: { select: { indentNo: true } } } });
  if (!r) throw new UserError('Receipt not found.');
  // Fix 16: the note shows the weighed kg only when it is plausible against the standard weight, else the standard kg.
  const { receiptWtLimitPct, kgPerMOf } = await import('@/modules/rm/server/receiptWeight');
  const [wtLimit, kgm] = await Promise.all([receiptWtLimitPct(), kgPerMOf(r.lots.map((l) => l.sectionKey))]);
  const [s, ns, vendor] = await Promise.all([getStoresSettings(), getNotifySettings(), r.vendorId ? prisma.partyMaster.findUnique({ where: { id: r.vendorId }, select: { name: true, whatsapp: true, mobile: true, tolPlusMaxMm: true } }) : null]);
  const lineIds = r.lots.map((l) => l.indentLineId).filter((x): x is number => !!x);
  const lines = await prisma.rmIndentLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, bars: true, bufferBars: true, orderedBars: true, orderRef: true } });
  const lm = new Map(lines.map((l) => [l.id, l]));
  const forbidden = await forbiddenNames([r.orderId]);
  const poRef = lines.find((l) => l.orderRef)?.orderRef ?? r.indent?.indentNo ?? null;
  const body = receiptNoteText(
    {
      company: COMPANY,
      vendorName: vendor?.name ?? r.supplier ?? 'Supplier',
      receiptNo: r.receiptNo,
      date: ymd(r.receiptDate)!,
      poRef,
      vehicleNo: r.vehicleNo,
      lines: r.lots.map((l) => {
        const pl = l.indentLineId ? lm.get(l.indentLineId) : null;
        return { sectionLabel: l.sectionLabel ?? l.sectionKey, orderedLengthMm: l.orderedLengthMm, measuredLengthMm: l.measuredLengthMm, indentedNos: pl ? (pl.orderedBars ?? pl.bars + pl.bufferBars) : null, receivedNos: l.nos, receivedKg: lotKgShown({ wtKg: num(l.wtKg), lengthMm: l.measuredLengthMm, nos: l.nos, kgPerM: kgm.get(l.sectionKey) ?? null, limitPct: wtLimit }) };
      }),
    },
    forbidden,
  );
  const tol = vendor?.tolPlusMaxMm ?? ns.defaultTolPlusMaxMm;
  const kinds = vendorMessagesFor(r.lots, tol);
  const existing = await prisma.waOutbox.findFirst({ where: { refTable: 'rm_receipts', refId: receiptId, kind: 'RM_RECEIPT_NOTE', status: { not: 'CANCELLED' } } });
  if (existing) {
    // A note not sent yet is rebuilt with the corrected figures (recompute job); a sent note is never changed.
    if (opts.refreshUnsent && existing.status !== 'SENT' && existing.body !== body) {
      await prisma.waOutbox.update({ where: { id: existing.id }, data: { body } });
      await audit(prisma, { name: byName }, 'wa_outbox', existing.id, 'body (receipt note rebuilt – corrected kg)', existing.body, body);
    }
    return { id: existing.id, status: existing.status, complaint: kinds.complaint };
  }
  const row = await queueWa(prisma, { kind: 'RM_RECEIPT_NOTE', to: vendor?.whatsapp || vendor?.mobile || null, toName: vendor?.name ?? null, body, refTable: 'rm_receipts', refId: receiptId, autoSend: s.receiptNoteAutoSend, byName });
  await audit(prisma, { name: byName }, 'wa_outbox', row.id, 'ALL_FIELDS', 'NONE (New Record)', { kind: 'RM_RECEIPT_NOTE', receiptId, status: row.status, complaint: kinds.complaint });
  return { id: row.id, status: row.status, complaint: kinds.complaint };
}

/** Recent receipts with note / complaint / checklist / TC state (inward screen). */
export async function recentReceipts(limit = 40) {
  const rs = await prisma.rmReceipt.findMany({ orderBy: { id: 'desc' }, take: limit, include: { lots: { select: { id: true, sectionKey: true, sectionLabel: true, orderedLengthMm: true, measuredLengthMm: true, nos: true, decision: true, heatNo: true, wtKg: true } }, order: { select: { poNumber: true } }, indent: { select: { indentNo: true } } } });
  const ids = rs.map((r) => r.id);
  const [notes, notices, checks, tcs, reviews] = await Promise.all([
    prisma.waOutbox.findMany({ where: { refTable: 'rm_receipts', refId: { in: ids } }, select: { refId: true, status: true } }),
    prisma.vendorNotice.findMany({ where: { receiptId: { in: ids } }, select: { receiptId: true, noticeNo: true, status: true } }),
    prisma.rmIncomingCheck.groupBy({ by: ['receiptId'], where: { receiptId: { in: ids } }, _count: { _all: true } }),
    prisma.rmTcDoc.findMany({ where: { receiptId: { in: ids }, active: true }, select: { receiptId: true, status: true } }),
    prisma.rmLotReview.findMany({ where: { lotId: { in: rs.flatMap((r) => r.lots.map((l) => l.id)) } } }),
  ]);
  const rv = new Map(reviews.map((x) => [x.lotId, x]));
  const edits = await import('@/modules/rm/server/receipts').then((x) => x.lastLotEdits(rs.flatMap((r) => r.lots.map((l) => l.id)))).catch(() => new Map());
  return rs.map((r) => ({
    id: r.id,
    receiptNo: r.receiptNo,
    date: ymd(r.receiptDate),
    supplier: r.supplier,
    // Factory record page (/factory/rm-inward) only; the Purchase menu's Material inwards pending shows the indent no.
    // (Puja 11-12-2026, rule 240).
    poNumber: r.order.poNumber,
    orderId: r.orderId,
    indentNo: r.indent?.indentNo ?? null,
    lots: r.lots.map((l) => ({ ...l, state: factoryLotState(l.decision, rv.get(l.id) ?? null), lastEdit: (edits.get(l.id) ?? null) as { at: Date; by: string | null; field: string; from: string | null; to: string | null } | null })),
    note: notes.find((n) => n.refId === r.id)?.status ?? null,
    complaint: notices.find((n) => n.receiptId === r.id) ?? null,
    checks: checks.find((c) => c.receiptId === r.id)?._count._all ?? 0,
    tcs: tcs.filter((t) => t.receiptId === r.id).map((t) => t.status),
  }));
}

// ---------------------------------------------------------------- Puja decides rejections

export async function pendingLotReviews() {
  const rv = await prisma.rmLotReview.findMany({ where: { pujaDecision: null }, orderBy: { id: 'asc' } });
  const lots = await prisma.rmReceiptLot.findMany({ where: { id: { in: rv.map((r) => r.lotId) } }, include: { receipt: { select: { receiptNo: true, supplier: true, orderId: true } } } });
  const lm = new Map(lots.map((l) => [l.id, l]));
  return rv.map((r) => ({ ...r, lot: lm.get(r.lotId) ?? null }));
}

/** Puja (Admin): ACCEPT or REJECT the whole lot. The lot decision changes with an override remark (audited). */
export async function decideLotReview(lotId: number, decision: 'ACCEPT' | 'REJECT', remark: string | null, user: AuthUser) {
  if (decision === 'ACCEPT' && !remark) throw new UserError('Give a remark for accepting a lot the auto-mapping would reject.');
  return prisma.$transaction(async (tx) => {
    const lot = await tx.rmReceiptLot.findUnique({ where: { id: lotId } });
    if (!lot) throw new UserError('Lot not found.');
    const rv = await tx.rmLotReview.upsert({ where: { lotId }, create: { lotId, proposed: 'REJECT' }, update: {} });
    await tx.rmLotReview.update({ where: { id: rv.id }, data: { pujaDecision: decision, remark, decidedByName: user.name, decidedAt: new Date() } });
    const newDecision = decision === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED';
    if (lot.decision !== newDecision) {
      await tx.rmReceiptLot.update({ where: { id: lotId }, data: { decision: newDecision, overrideRemark: remark ?? 'Puja: reject confirmed', overrideByName: user.name } });
      await audit(tx, user, 'rm_receipt_lots', lotId, 'decision', lot.decision, newDecision);
    }
    await audit(tx, user, 'rm_lot_reviews', rv.id, 'puja_decision', null, { decision, remark });
    return { orderId: (await tx.rmReceipt.findUnique({ where: { id: lot.receiptId }, select: { orderId: true } }))!.orderId };
  });
}

// ---------------------------------------------------------------- incoming checklist per IS

export async function checklistOf(receiptId: number) {
  const r = await prisma.rmReceipt.findUnique({ where: { id: receiptId }, include: { lots: { select: { sectionKey: true } } } });
  if (!r) throw new UserError('Receipt not found.');
  const types = (await prisma.sectionMaster.findMany({ where: { sectionKey: { in: r.lots.map((l) => l.sectionKey) } }, select: { sectionType: true } })).map((s) => s.sectionType ?? '').filter(Boolean);
  const items = (await prisma.rmIncomingCheckItem.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } })).map((i) => ({ code: i.code, label: i.label, isRef: i.isRef, appliesTo: i.appliesTo, mandatory: i.mandatory }));
  const mine = checklistFor(items, types);
  const results = await prisma.rmIncomingCheck.findMany({ where: { receiptId } });
  const res: Record<string, CheckResult> = Object.fromEntries(results.map((x) => [x.code, x.result as CheckResult]));
  return { receipt: { id: r.id, receiptNo: r.receiptNo, supplier: r.supplier }, items: mine, results, state: checklistState(mine, res) };
}

export async function saveChecklist(receiptId: number, input: Record<string, unknown>, user: AuthUser) {
  const { items } = await checklistOf(receiptId);
  await prisma.$transaction(async (tx) => {
    for (const it of items) {
      const v = String(input[`r_${it.code}`] ?? '');
      if (!['OK', 'NOT_OK', 'NA'].includes(v)) continue;
      const remark = str(input[`m_${it.code}`], 300);
      const prev = await tx.rmIncomingCheck.findUnique({ where: { receiptId_code: { receiptId, code: it.code } } });
      if (prev && prev.result === v && prev.remark === remark) continue;
      const row = await tx.rmIncomingCheck.upsert({ where: { receiptId_code: { receiptId, code: it.code } }, create: { receiptId, code: it.code, result: v, remark, checkedByName: user.name }, update: { result: v, remark, checkedByName: user.name, checkedAt: new Date() } });
      await audit(tx, user, 'rm_incoming_checks', row.id, it.code, prev?.result ?? null, { result: v, remark });
    }
  });
}

// ---------------------------------------------------------------- mill TCs

export async function limits(): Promise<TcLimit[]> {
  return (await prisma.tcLimit.findMany({ where: { active: true } })).map((l) => ({ grade: l.grade, param: l.param, min: num(l.minValue), max: num(l.maxValue) }));
}
const heatOf = (h: { heatNo: string; grade: string | null; sectionLabel: string | null; qtyKg: Prisma.Decimal | null; chem: unknown; mech: unknown }): TcHeat => ({
  heatNo: h.heatNo,
  grade: h.grade,
  sectionLabel: h.sectionLabel,
  qtyKg: num(h.qtyKg),
  chem: (h.chem ?? {}) as TcHeat['chem'],
  mech: (h.mech ?? {}) as TcHeat['mech'],
});

/** A TC file checked once and stored once – for one receipt, or every GRN of one purchase entry (one GRN per indent). */
export interface TcFile {
  fileKey: string | null;
  fileName: string;
  fileHash: string | null;
  mime: string | null;
  buf: Buffer | null;
}

/**
 * Puja 10-12-2026 ("when the factory person adds the TC, it is not added"): the TC file is a PDF or a photo up to 20 MB
 * (src/lib/factory/uploadFile.ts), stored content-addressed under rm-tc/ – or a file already staged under rm-receipts/
 * by the upload route (one file per request; the form then sends only its key). No file store on this server = kept
 * nowhere (fileKey null), never an error.
 */
export async function prepareTcFile(src: File | { key: string; name: string }): Promise<TcFile> {
  if ('arrayBuffer' in src) {
    const up = await uploadBuffer(src);
    const fileName = (src.name || 'mill-tc').slice(0, 200);
    const fileKey = await storeFactoryFile('rm-tc', { name: fileName, ...up });
    return { fileKey, fileName, fileHash: up.hash, mime: up.mime, buf: up.buf };
  }
  if (!isRmReceiptFileKey(src.key)) throw new UserError('The TC file reference is not valid – attach the file again.');
  return storedTcFile(src.key, src.name);
}

/** A file already in storage (staged upload, receipt mill TC, QA record): its bytes, hash (AI cache) and type. */
async function storedTcFile(key: string, name: string | null | undefined): Promise<TcFile> {
  const fileName = (String(name ?? '').trim() || key.split('/').pop() || 'mill-tc').slice(0, 200);
  const { getObject } = await import('@/lib/s3');
  const obj = await getObject(key).catch(() => null);
  const buf = obj ? Buffer.from(obj.body) : null;
  return { fileKey: key, fileName, fileHash: buf ? createHash('sha256').update(buf).digest('hex') : null, mime: uploadMime(fileName, obj?.contentType), buf };
}

export interface UploadTcResult {
  docId: number;
  receiptNo: string;
  /** The file is stored and is now the receipt's mill TC (rm_receipts.mill_tc_key). */
  linked: boolean;
  /** "TC not received" (rm_receipt_nabl TO_BE_ARRANGED) closed by this TC. */
  nablClosed: boolean;
  /** Open-market receipt: the NABL report is still to be arranged (a mill TC does not close it). */
  nablStillOpen: boolean;
}

/**
 * Upload a TC (or a corrected TC = new version of an earlier one) for a receipt. File in S3, hash kept for the AI cache.
 * Puja 10-12-2026: the stored file becomes the receipt's mill TC (rm_receipts.mill_tc_key – what the order's RM receipts,
 * the QA "TO BE ARRANGED" list, the Tally TC status, the material trail and the QA dossier read) and closes the receipt's
 * "TC not received" flag (nablAfterTc); before, only the TC record was made and every screen still said "TC pending".
 */
export async function uploadTc(receiptId: number, file: File | TcFile | null, input: Record<string, unknown>, user: AuthUser): Promise<UploadTcResult> {
  const r = await prisma.rmReceipt.findUnique({ where: { id: receiptId }, select: { id: true, receiptNo: true, millTcKey: true, millTcMake: true } });
  if (!r) throw new UserError('Receipt not found.');
  const f: TcFile | null = !file ? null : 'arrayBuffer' in file ? (file.size > 0 ? await prepareTcFile(file) : null) : file;
  const fileKey = f?.fileKey ?? null;
  const fileName = f?.fileName ?? null;
  const fileHash = f?.fileHash ?? null;
  const supersedesId = Number(input.supersedesId) || null;
  const header = { tcNo: str(input.tcNo, 60), tcDate: str(input.tcDate, 10), customerName: str(input.customerName, 120), consignee: str(input.consignee, 120), poRef: str(input.poRef, 60), invoiceNo: str(input.invoiceNo, 60), vehicleNo: str(input.vehicleNo, 30), grade: str(input.grade, 20), mill: str(input.mill, 100) };
  if (!f && !header.tcNo && !parseHeatNos(String(input.heats ?? '')).length && !supersedesId) throw new UserError('Choose the TC file (photo / PDF), or type the TC no. / heat nos.');
  return prisma.$transaction(async (tx) => {
    let version = 1;
    if (supersedesId) {
      const prev = await tx.rmTcDoc.findUnique({ where: { id: supersedesId } });
      if (!prev || prev.receiptId !== receiptId) throw new UserError('The earlier TC is not on this receipt.');
      version = prev.version + 1;
    }
    const doc = await tx.rmTcDoc.create({ data: { receiptId, fileKey, fileName, fileHash, version, supersedesId, mill: header.mill, tcNo: header.tcNo, tcDate: optDate(header.tcDate, 'TC date'), header, createdByName: user.name } });
    // Heats typed in one box; the lot's heat nos are linked by equal heat no.
    const typed = parseHeatNos(String(input.heats ?? ''));
    if (supersedesId && !typed.length) {
      // corrected TC without re-typed heats: copy the heats of the earlier version
      const prevHeats = await tx.rmTcHeat.findMany({ where: { tcId: supersedesId } });
      for (const h of prevHeats) await tx.rmTcHeat.create({ data: { tcId: doc.id, heatNo: h.heatNo, grade: h.grade, sectionLabel: h.sectionLabel, qtyKg: h.qtyKg, chem: h.chem as Prisma.InputJsonValue, mech: h.mech as Prisma.InputJsonValue, flags: h.flags as Prisma.InputJsonValue, clear: h.clear, lotId: h.lotId } });
    } else {
      const lots = await tx.rmReceiptLot.findMany({ where: { receiptId }, select: { id: true, heatNo: true } });
      for (const hn of typed) await tx.rmTcHeat.create({ data: { tcId: doc.id, heatNo: hn, grade: header.grade, lotId: lots.find((l) => (l.heatNo ?? '').toUpperCase().replace(/\s+/g, '') === hn)?.id ?? null } });
    }
    await audit(tx, user, 'rm_tc_docs', doc.id, 'ALL_FIELDS', 'NONE (New Record)', { receiptId, version, supersedesId, header, heats: typed, file: fileName });
    if (supersedesId) await settleCorrectedTc(tx, doc.id, user);
    // The stored file is the receipt's mill TC (the latest TC wins; the make stays as typed on the receipt).
    let linked = false;
    if (fileKey) {
      const make = r.millTcMake ?? header.mill ?? null;
      await tx.rmReceipt.update({ where: { id: receiptId }, data: { millTcKey: fileKey, millTcName: fileName, millTcMake: make } });
      await audit(tx, user, 'rm_receipts', receiptId, 'mill_tc_key', r.millTcKey, { key: fileKey, name: fileName, tcDoc: doc.id });
      linked = true;
    }
    // "TC not received" closes once the TC file is on the receipt (open market: the NABL report is still needed).
    let nablClosed = false;
    let nablStillOpen = false;
    const nb = await tx.rmReceiptNabl.findUnique({ where: { receiptId } });
    if (linked && nb) {
      const next = nablAfterTc(nb, header.tcNo ?? fileName);
      if (next) {
        await tx.rmReceiptNabl.update({ where: { receiptId }, data: { ...next, updatedByName: user.name, updatedAt: new Date() } });
        await audit(tx, user, 'rm_receipt_nabl', receiptId, 'nabl', { openMarket: nb.openMarket, nablStatus: nb.nablStatus, nablRef: nb.nablRef }, { openMarket: nb.openMarket, ...next, by: `TC upload (TC record ${doc.id})` });
        nablClosed = true;
      } else nablStillOpen = nb.openMarket && nb.nablStatus === 'TO_BE_ARRANGED';
    }
    return { docId: doc.id, receiptNo: r.receiptNo, linked, nablClosed, nablStillOpen };
  });
}

const tcMaxReadBytes = () => (geminiVia() === 'key' ? GEMINI_MAX_INLINE_BYTES : N8N_MAX_INLINE_BYTES);
/** A record of the same file (hash) already read with the current extract version – its answer is reused, no AI call. */
const readSameFile = (fileHash: string) => prisma.rmTcDoc.findFirst({ where: { fileHash, aiExtract: { path: ['v'], equals: TC_EXTRACT_VERSION } }, select: { id: true, aiExtract: true, aiModel: true } });

/**
 * "Read TC (AI)" on Mill TCs (a person pressed it and waits for the answer): at most AI_READ_TIMEOUT_MS (20 s), never
 * throwing – AI not set up / file it cannot read / failed / no answer in time = the note "Saved – could not read
 * automatically, enter the values (…)"; the hourly `tc-read` job tries the file again. An upload never waits for a read
 * (Puja 11-12-2026: always on, read on upload – queueTcRead); a file read before is never sent again (cache by file hash).
 */
export async function readTcCapped(tcId: number, user: AuthUser, file?: Pick<TcFile, 'buf' | 'mime'> | null): Promise<{ heats: number; lotsFilled: number; cached: boolean; note: string | null }> {
  const none = (note: string) => ({ heats: 0, lotsFilled: 0, cached: false, note });
  if (file?.buf) {
    const plan = aiReadPlan({ mime: file.mime, sizeBytes: file.buf.length, aiConfigured: geminiConfigured(), maxReadBytes: tcMaxReadBytes() });
    if (!plan.read) {
      // a file read before (same hash) still fills at once from the cache
      const d = await prisma.rmTcDoc.findUnique({ where: { id: tcId }, select: { fileHash: true } });
      const hit = d?.fileHash ? await readSameFile(d.fileHash) : null;
      if (!hit) return none(plan.note);
    }
  }
  const r = await withTimeLimit(readTcWithAi(tcId, user, { file: file?.buf ? { buf: file.buf, mime: file.mime } : null, timeoutMs: AI_READ_TIMEOUT_MS - 2_000 }), AI_READ_TIMEOUT_MS);
  if (!r.ok) return none(readFailNote(r));
  return { heats: r.value.heats, lotsFilled: r.value.lotsFilled, cached: r.value.cached, note: r.value.heats ? null : notReadNote('no heat no. found on the TC') };
}

/**
 * Puja 11-12-2026 ("remove any switch and keep it auto on – as soon as a TC is uploaded, data is extracted from the
 * TC"): after a TC upload has committed, the read of its file starts in the background (tcReadHook – Next `after`); the
 * screen gets one sentence at once and never waits. The file is read when it can be (PDF / photo within the AI size, AI
 * set up), or when the same file was read before (cache). Returns the sentence for the screen.
 */
export async function queueTcRead(tcIds: number[], user: AuthUser, file: Pick<TcFile, 'buf' | 'mime' | 'fileHash'> | null): Promise<string> {
  if (!tcIds.length) return '';
  const ai = geminiConfigured();
  const plan = file?.buf ? aiReadPlan({ mime: file.mime, sizeBytes: file.buf.length, aiConfigured: ai, maxReadBytes: tcMaxReadBytes() }) : ai ? ({ read: true } as const) : ({ read: false, note: notReadNote('automatic reading is not set up') } as const);
  if (!plan.read && !(file?.fileHash && (await readSameFile(file.fileHash)))) return plan.note;
  const { readTcOnUpload } = await import('./tcReadHook');
  readTcOnUpload({ tcIds, file: file ? { buf: file.buf, mime: file.mime } : null }, user);
  return TC_READING_NOTE;
}

/** One TC file read; a failure is logged (edit_logs ai_read_failed) – AI not set up is not the file's fault, not logged. */
export async function readTcLogged(tcId: number, user: AuthUser, file?: { buf: Buffer | null; mime: string | null } | null): Promise<{ ok: true; heats: number } | { ok: false; error: string; notSetUp: boolean }> {
  try {
    const r = await readTcWithAi(tcId, user, { file: file?.buf ? { buf: file.buf, mime: file.mime } : null });
    return { ok: true, heats: r.heats };
  } catch (e) {
    const error = (e as Error)?.message ?? String(e);
    const notSetUp = /AI is not set up|automatic reading is not set up/i.test(error);
    if (!notSetUp) await audit(prisma, user, 'rm_tc_docs', tcId, 'ai_read_failed', null, error.slice(0, 500)).catch(() => null);
    return { ok: false, error, notSetUp };
  }
}

/** The receipt's mill TC (rm_receipts.mill_tc_key, RM Receipt tab) as a TC record – made once per file – to be read. */
async function receiptTcDoc(receiptId: number, user: AuthUser): Promise<{ id: number; file: TcFile } | null> {
  const r = await prisma.rmReceipt.findUnique({ where: { id: receiptId }, select: { millTcKey: true, millTcName: true, millTcMake: true } });
  if (!r?.millTcKey) return null;
  const f = await storedTcFile(r.millTcKey, r.millTcName);
  const have = await prisma.rmTcDoc.findFirst({ where: { receiptId, fileKey: r.millTcKey }, select: { id: true }, orderBy: { id: 'desc' } });
  if (have) return { id: have.id, file: f };
  const doc = await prisma.rmTcDoc.create({ data: { receiptId, fileKey: r.millTcKey, fileName: f.fileName, fileHash: f.fileHash, mill: r.millTcMake, header: { source: 'receipt mill TC' }, createdByName: user.name } });
  await audit(prisma, user, 'rm_tc_docs', doc.id, 'ALL_FIELDS', 'NONE (New Record)', { receiptId, file: f.fileName, by: 'mill TC attached on the receipt – read on upload' });
  return { id: doc.id, file: f };
}

/** A QA "Mill test certificate" record on an RM lot: its file as a TC record of the lot's receipt (once per file). */
async function qaRecordTcDoc(recordId: number, user: AuthUser): Promise<{ id: number; file: TcFile } | null> {
  const q = await prisma.qaRecord.findUnique({ where: { id: recordId }, select: { id: true, form: true, lotType: true, lotId: true, fileKey: true, fileName: true, data: true } });
  if (!q || q.form !== 'MILL_TC' || q.lotType !== 'RM_LOT' || !q.lotId || !q.fileKey) return null;
  const lot = await prisma.rmReceiptLot.findUnique({ where: { id: q.lotId }, select: { receiptId: true } });
  if (!lot) return null;
  const f = await storedTcFile(q.fileKey, q.fileName);
  const have = await prisma.rmTcDoc.findFirst({ where: { receiptId: lot.receiptId, fileKey: q.fileKey }, select: { id: true }, orderBy: { id: 'desc' } });
  if (have) return { id: have.id, file: f };
  const make = str(((q.data ?? {}) as { header?: Record<string, unknown> }).header?.make, 100);
  const doc = await prisma.rmTcDoc.create({ data: { receiptId: lot.receiptId, fileKey: q.fileKey, fileName: f.fileName, fileHash: f.fileHash, mill: make, header: { source: `QA record #${q.id} (mill test certificate)` }, createdByName: user.name } });
  await audit(prisma, user, 'rm_tc_docs', doc.id, 'ALL_FIELDS', 'NONE (New Record)', { receiptId: lot.receiptId, qaRecord: q.id, file: f.fileName, by: 'mill TC uploaded as a QA record – read on upload' });
  return { id: doc.id, file: f };
}

/**
 * The read on upload (tcReadHook, after the response): TC records of the receipts / QA records are made first, then
 * every file is read once – the same file on several records (one purchase entry, several GRNs) = one AI call, the rest
 * from the cache. Failures are logged; the hourly `tc-read` job is the catch-up.
 */
export async function readTcsNow(t: { tcIds: number[]; receiptIds: number[]; qaRecordIds: number[]; file: { buf: Buffer | null; mime: string | null } | null }, user: AuthUser): Promise<{ read: number; failed: string[] }> {
  const todo = new Map<number, { buf: Buffer | null; mime: string | null } | null>(t.tcIds.map((id) => [id, t.file]));
  for (const [ids, make] of [[t.receiptIds, receiptTcDoc], [t.qaRecordIds, qaRecordTcDoc]] as const) {
    for (const id of ids) {
      const d = await make(id, user).catch((e) => (console.error('[tc read on upload] TC record', id, (e as Error)?.message), null));
      if (d && !todo.has(d.id)) todo.set(d.id, d.file);
    }
  }
  let read = 0;
  const failed: string[] = [];
  for (const [id, file] of todo) {
    const r = await readTcLogged(id, user, file);
    if (r.ok) read++;
    else {
      failed.push(`TC #${id}: ${r.error}`);
      if (r.notSetUp) break;
    }
  }
  return { read, failed };
}

/**
 * Puja 10-12-2026: TCs uploaded before this fix made only the TC record – the receipt kept "no mill TC" and "TC not
 * received". Run by the hourly `tc-read` job (no laptop step): the latest active TC record with a stored file is put on
 * its receipt when the receipt has no mill TC, and a (non open-market) "TC not received" flag of a receipt that has a
 * mill TC file is closed – the same rule as a new upload (nablAfterTc). Every change in edit_logs.
 */
export async function linkStoredTcs(user: AuthUser): Promise<{ linked: number; closed: number }> {
  const docs = await prisma.$queryRaw<{ id: number; receiptId: number; fileKey: string; fileName: string | null; mill: string | null }[]>(Prisma.sql`
    SELECT DISTINCT ON (d.receipt_id) d.id, d.receipt_id AS "receiptId", d.file_key AS "fileKey", d.file_name AS "fileName", d.mill
    FROM rm_tc_docs d JOIN rm_receipts r ON r.id = d.receipt_id
    WHERE d.active AND d.file_key IS NOT NULL AND r.mill_tc_key IS NULL
    ORDER BY d.receipt_id, d.version DESC, d.id DESC`);
  let linked = 0;
  for (const d of docs) {
    await prisma.$transaction(async (tx) => {
      const r = await tx.rmReceipt.findUnique({ where: { id: d.receiptId }, select: { millTcKey: true, millTcMake: true } });
      if (!r || r.millTcKey) return;
      await tx.rmReceipt.update({ where: { id: d.receiptId }, data: { millTcKey: d.fileKey, millTcName: d.fileName, millTcMake: r.millTcMake ?? d.mill } });
      await audit(tx, user, 'rm_receipts', d.receiptId, 'mill_tc_key', null, { key: d.fileKey, name: d.fileName, tcDoc: d.id, by: 'TC uploaded on Mill TCs / purchase entry – put on the receipt (tc-read job)' });
      linked++;
    });
  }
  const open = await prisma.$queryRaw<{ receiptId: number; openMarket: boolean; nablStatus: string; nablRef: string | null; tcRef: string | null }[]>(Prisma.sql`
    SELECT n.receipt_id AS "receiptId", n.open_market AS "openMarket", n.nabl_status AS "nablStatus", n.nabl_ref AS "nablRef",
           coalesce((SELECT d.tc_no FROM rm_tc_docs d WHERE d.receipt_id = r.id AND d.active AND d.tc_no IS NOT NULL ORDER BY d.version DESC, d.id DESC LIMIT 1), r.mill_tc_name) AS "tcRef"
    FROM rm_receipt_nabl n JOIN rm_receipts r ON r.id = n.receipt_id
    WHERE n.nabl_status = 'TO_BE_ARRANGED' AND NOT n.open_market AND r.mill_tc_key IS NOT NULL`);
  let closed = 0;
  for (const n of open) {
    const next = nablAfterTc(n, n.tcRef);
    if (!next) continue;
    await prisma.$transaction(async (tx) => {
      await tx.rmReceiptNabl.update({ where: { receiptId: n.receiptId }, data: { ...next, updatedByName: user.name, updatedAt: new Date() } });
      await audit(tx, user, 'rm_receipt_nabl', n.receiptId, 'nabl', { openMarket: n.openMarket, nablStatus: n.nablStatus, nablRef: n.nablRef }, { openMarket: n.openMarket, ...next, by: 'mill TC on the receipt (tc-read job)' });
    });
    closed++;
  }
  return { linked, closed };
}

/** Screen sentence after a TC upload (+ what happens with its read – queueTcRead). */
export function tcSavedText(u: UploadTcResult, readNote: string | null): string {
  const parts = [`TC saved on ${u.receiptNo}${u.linked ? ' – attached as the receipt’s mill TC' : ' (no file kept – file storage not set up on this server)'}.`];
  if (u.nablClosed) parts.push('"TC not received" is closed.');
  if (u.nablStillOpen) parts.push('Open-market purchase – the NABL report is still to be arranged.');
  if (readNote) parts.push(readNote);
  return parts.filter(Boolean).join(' ');
}

/**
 * One TC on one receipt (TC box on Mill TCs / RM inward "TC pending"): store + link + close the flag; the read of the
 * file starts in the background at once (Puja 11-12-2026 – always on, read on upload; the screen does not wait).
 */
export async function addTcToReceipt(receiptId: number, file: File | TcFile | null, input: Record<string, unknown>, user: AuthUser): Promise<{ message: string; docId: number; reading: boolean }> {
  // A TC already stored (the purchase-line TC, Puja 17-12-2026) comes as a TcFile; a new upload as a File.
  const f = !file ? null : 'arrayBuffer' in file ? (file.size > 0 ? await prepareTcFile(file) : null) : file;
  const u = await uploadTc(receiptId, f, input, user);
  const note = f?.fileKey ? await queueTcRead([u.docId], user, f) : null;
  return { message: tcSavedText(u, note), docId: u.docId, reading: note === TC_READING_NOTE };
}

/** Corrected TC: auto-approve when only clerical fields changed; the earlier version is superseded either way. */
async function settleCorrectedTc(tx: Prisma.TransactionClient, docId: number, user: AuthUser) {
  const doc = await tx.rmTcDoc.findUnique({ where: { id: docId }, include: { heats: true } });
  if (!doc?.supersedesId) return;
  const prev = await tx.rmTcDoc.findUnique({ where: { id: doc.supersedesId }, include: { heats: true } });
  if (!prev) return;
  const d = tcDiff({ header: prev.header as Record<string, string>, heats: prev.heats.map(heatOf) }, { header: doc.header as Record<string, string>, heats: doc.heats.map(heatOf) });
  const status = d.clericalOnly && (prev.status === 'APPROVED' || prev.status === 'AUTO_APPROVED_CLERICAL') ? 'AUTO_APPROVED_CLERICAL' : 'PENDING_REVIEW';
  await tx.rmTcDoc.update({ where: { id: docId }, data: { diff: d, status, reviewedByName: status === 'AUTO_APPROVED_CLERICAL' ? 'auto (clerical change only)' : null, reviewedAt: status === 'AUTO_APPROVED_CLERICAL' ? new Date() : null } });
  await tx.rmTcDoc.update({ where: { id: prev.id }, data: { status: 'SUPERSEDED', active: false } });
  await audit(tx, user, 'rm_tc_docs', docId, 'status', 'NEW', { status, diff: d });
}

/** Heat values (chemistry / mechanical) typed or corrected; flags re-computed (internal only). */
export async function saveHeat(heatId: number, input: Record<string, unknown>, user: AuthUser) {
  const s = await getStoresSettings();
  const lim = await limits();
  const h = await prisma.rmTcHeat.findUnique({ where: { id: heatId } });
  if (!h) throw new UserError('Heat not found.');
  // Puja 11-12-2026: the other elements / mechanical values read from the TC (Cr, Ni, Cu …, YS/UTS ratio, hardness) stay
  // on the heat – the screen corrects the nine values it shows.
  const chem: Record<string, number | null> = { ...((h.chem ?? {}) as Record<string, number | null>) };
  const mech: Record<string, number | null> = { ...((h.mech ?? {}) as Record<string, number | null>) };
  for (const p of ['C', 'Mn', 'S', 'P', 'Si', 'CE']) chem[p] = optNum(input[`c_${p}`], p, 0, 10);
  for (const p of ['YS', 'UTS', 'EL']) mech[p] = optNum(input[`m_${p}`], p, 0, 2000);
  const heat: TcHeat = { heatNo: h.heatNo, grade: str(input.grade, 20) ?? h.grade, chem, mech };
  const flags = heatFlags(heat, lim, s.tcDefaultGrade);
  const clear = heatClear(flags);
  const lotId = Number(input.lotId) || h.lotId;
  await prisma.$transaction(async (tx) => {
    await tx.rmTcHeat.update({ where: { id: heatId }, data: { grade: heat.grade, chem, mech, flags: flags as unknown as Prisma.InputJsonValue, clear, lotId, sectionLabel: str(input.sectionLabel, 60) ?? h.sectionLabel } });
    await audit(tx, user, 'rm_tc_heats', heatId, 'values', { chem: h.chem, mech: h.mech, clear: h.clear }, { chem, mech, clear });
  });
  return { clear, flags };
}

/** Review of a TC (Admin / office): APPROVED or REJECTED. */
export async function reviewTc(tcId: number, status: 'APPROVED' | 'REJECTED', user: AuthUser) {
  const d = await prisma.rmTcDoc.findUnique({ where: { id: tcId } });
  if (!d) throw new UserError('TC not found.');
  await prisma.$transaction([
    prisma.rmTcDoc.update({ where: { id: tcId }, data: { status, reviewedByName: user.name, reviewedAt: new Date() } }),
    prisma.editLog.create({ data: { tableName: 'rm_tc_docs', recordId: tcId, fieldName: 'status', oldValue: d.status, newValue: status, userId: user.id, userName: user.name } }),
  ]);
}

/**
 * Read EVERYTHING printed on the TC file with the existing Gemini helper (Puja 11-12-2026: "not just heat no – ALL data
 * will be extracted from the TC"; always on, no switch): header, every heat / size line with its full chemistry and
 * mechanical values, footer (src/lib/stores/tcExtract.ts – prompt, schema, version). One AI call per file: a file (hash)
 * already read with the current extract version is never sent again; an answer of an older version is read again once.
 * Stored: ai_extract (all values, read-only on Mill TCs) + tc no. / mill / TC date where empty + one rm_tc_heats row per
 * heat (grade, section, kg, chem / mech numbers; flags only where tc_limits has a limit). A TC read before keeps the values
 * on its heats (hand corrections / confirmed values) – the read only fills the blanks; the Admin confirmation is unchanged.
 * Puja 10-12-2026: `opts.file` = the bytes just uploaded (not fetched again); `opts.timeoutMs` = per-try limit of the
 * AI call (the Read button uses readTcCapped – 20 s in all; the read on upload and the hourly job keep the long default).
 */
export async function readTcWithAi(tcId: number, user: AuthUser, opts: { file?: { buf: Buffer; mime: string | null } | null; timeoutMs?: number } = {}) {
  const s = await getStoresSettings();
  const d = await prisma.rmTcDoc.findUnique({ where: { id: tcId } });
  if (!d?.fileKey || !d.fileName) throw new UserError('No TC file on this record.');
  const cached = d.fileHash ? await readSameFile(d.fileHash) : null;
  let ex: TcExtract;
  let model: string | null = cached?.aiModel ?? null;
  if (cached?.aiExtract) ex = normalizeTcExtract(cached.aiExtract);
  else {
    if (!geminiConfigured()) throw new UserError('AI is not set up on this server.');
    let data = opts.file?.buf ?? null;
    let mime = opts.file?.mime ?? geminiMimeOf(d.fileName);
    if (!data) {
      const { getObject } = await import('@/lib/s3');
      const obj = await getObject(d.fileKey);
      if (!obj) throw new UserError('TC file not found in storage.');
      data = Buffer.from(obj.body);
      mime = mime ?? uploadMime(d.fileName, obj.contentType);
    }
    const plan = aiReadPlan({ mime, sizeBytes: data.length, aiConfigured: true, maxReadBytes: tcMaxReadBytes() });
    if (!plan.read) throw new UserError(plan.note);
    const r = await geminiJson<unknown>({
      ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
      files: [{ name: d.fileName, mimeType: mime!, data }],
      prompt: TC_READ_PROMPT,
      schema: TC_READ_SCHEMA,
      purpose: 'tc_read',
    });
    ex = normalizeTcExtract(r.data, true);
    model = r.model;
  }
  // Read before (an older extract version, or Read again): the values on the heats win, the read fills the blanks.
  const readBefore = d.aiExtract !== null;
  const rows = heatRowsOf(ex);
  const lim = await limits();
  const lots = await prisma.rmReceiptLot.findMany({ where: { receiptId: d.receiptId }, select: { id: true, heatNo: true } });
  const printedDate = tcDateOf(ex.header.tcDate);
  await prisma.$transaction(async (tx) => {
    await tx.rmTcDoc.update({
      where: { id: tcId },
      data: { aiExtract: ex as unknown as Prisma.InputJsonValue, aiModel: model, aiAt: new Date(), tcNo: d.tcNo ?? ex.header.tcNo?.slice(0, 60) ?? null, mill: d.mill ?? ex.header.mill?.slice(0, 100) ?? null, tcDate: d.tcDate ?? (printedDate ? new Date(`${printedDate}T00:00:00Z`) : null) },
    });
    for (const h of rows) {
      const prev = await tx.rmTcHeat.findFirst({ where: { tcId, heatNo: h.heatNo } });
      const v = mergeHeat(prev ? { grade: prev.grade, sectionLabel: prev.sectionLabel, qtyKg: prev.qtyKg === null ? null : Number(prev.qtyKg), chem: prev.chem, mech: prev.mech } : null, h, readBefore ? 'prev' : 'read');
      const flags = heatFlags({ heatNo: h.heatNo, grade: v.grade, chem: v.chem, mech: v.mech }, lim, s.tcDefaultGrade);
      const data = { grade: v.grade?.slice(0, 40) ?? null, sectionLabel: v.sectionLabel, qtyKg: v.qtyKg, chem: v.chem, mech: v.mech, flags: flags as unknown as Prisma.InputJsonValue, clear: heatClear(flags), lotId: prev?.lotId ?? lots.find((l) => heatKey(l.heatNo) === h.heatNo)?.id ?? null };
      if (prev) await tx.rmTcHeat.update({ where: { id: prev.id }, data });
      else await tx.rmTcHeat.create({ data: { tcId, heatNo: h.heatNo, ...data } });
    }
    await audit(tx, user, 'rm_tc_docs', tcId, 'ai_extract', d.aiExtract ? `read before (version ${normalizeTcExtract(d.aiExtract).v})` : null, { version: ex.v, heats: rows.length, lines: ex.lines.length, header: Object.keys(ex.header).length, notReadable: ex.unreadable.length + ex.lines.reduce((a, l) => a + l.unreadable.length, 0), cached: !!cached?.aiExtract, heatValues: readBefore ? 'kept – read filled the blanks' : 'from the read' });
  });
  // Template FAC-02: the heat nos read from the TC go back into the inward lots that have none.
  const { fillHeatsFromTc } = await import('@/modules/tmpl/server/rm');
  const filled = await fillHeatsFromTc(tcId, user);
  return { heats: rows.length, cached: !!cached?.aiExtract, lotsFilled: filled.filled };
}

/** TC screen: receipts with their TCs and heats (flags are internal). */
export async function tcRegister(filter: { q?: string; /** Works order no. typed (rule 241): that order's receipts. */ orderId?: number | null } = {}) {
  const q = (filter.q ?? '').trim();
  const receipts = await prisma.rmReceipt.findMany({
    where: filter.orderId ? { orderId: filter.orderId } : q ? { OR: [{ receiptNo: { contains: q, mode: 'insensitive' } }, { supplier: { contains: q, mode: 'insensitive' } }, { order: { poNumber: { contains: q, mode: 'insensitive' } } }] } : {},
    orderBy: { id: 'desc' },
    take: 60,
    include: { order: { select: { id: true, poNumber: true } }, lots: { select: { id: true, sectionLabel: true, sectionKey: true, heatNo: true, nos: true, measuredLengthMm: true } } },
  });
  const tcs = await prisma.rmTcDoc.findMany({ where: { receiptId: { in: receipts.map((r) => r.id) } }, include: { heats: { orderBy: { id: 'asc' } } }, orderBy: [{ receiptId: 'asc' }, { version: 'asc' }] });
  return receipts.map((r) => ({ ...r, tcs: tcs.filter((t) => t.receiptId === r.id) }));
}

/** Client internal TC per order: allowed only when every heat of its lots is clear (and every lot has a heat). */
export async function itcStatus(orderId: number) {
  const lots = await prisma.rmReceiptLot.findMany({ where: { receipt: { orderId }, decision: { not: 'REJECTED' } }, select: { id: true, heatNo: true } });
  const heats = await prisma.rmTcHeat.findMany({ where: { tc: { active: true, status: { in: ['APPROVED', 'AUTO_APPROVED_CLERICAL', 'PENDING_REVIEW'] }, receiptId: { in: (await prisma.rmReceipt.findMany({ where: { orderId }, select: { id: true } })).map((r) => r.id) } } }, select: { heatNo: true, clear: true, lotId: true } });
  const covered = new Set(heats.map((h) => h.lotId).filter(Boolean));
  const heatNos = new Set(heats.map((h) => h.heatNo));
  const without = lots.filter((l) => !covered.has(l.id) && !(l.heatNo && heatNos.has(l.heatNo.toUpperCase().replace(/\s+/g, '')))).length;
  return { ...itcAllowed(heats, without), heats: heats.length, lots: lots.length };
}

export async function ordersWithReceipts() {
  return prisma.order.findMany({ where: { rmReceipts: { some: {} } }, select: { id: true, poNumber: true }, orderBy: { id: 'desc' }, take: 200 });
}
export { reqDate };

// ---------------------------------------------------------------- factory purchase entry (Puja 04-12-2026, FAC-PUR)

/**
 * Order sequence for incoming material (user 04-12-2026): the date each order's MC (manufacturing clearance) was received –
 * earliest of the planning register MC date and the first MC document filed on the order – else the order date.
 */
export async function orderMcRank(orderIds: number[]): Promise<Map<number, number>> {
  if (!orderIds.length) return new Map();
  const [reg, docs, orders] = await Promise.all([
    prisma.$queryRaw<{ orderId: number; d: Date | null }[]>(Prisma.sql`SELECT order_id AS "orderId", min(mc_date) AS d FROM register_planning_lots WHERE order_id IN (${Prisma.join(orderIds)}) GROUP BY 1`).catch(() => []),
    prisma.orderDocument.groupBy({ by: ['orderId'], where: { orderId: { in: orderIds }, kind: 'MC' }, _min: { createdAt: true } }).catch(() => []),
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, createdAt: true } }),
  ]);
  const out = new Map<number, number>();
  for (const o of orders) {
    const cands = [reg.find((r) => r.orderId === o.id)?.d, docs.find((d) => d.orderId === o.id)?._min.createdAt].filter((x): x is Date => !!x).map((d) => d.getTime());
    out.set(o.id, cands.length ? Math.min(...cands) : o.createdAt.getTime() + 1e12);
  }
  return out;
}

/** Parties with open PO lines (issued indent lines ordered to them with a balance). */
/**
 * "Material in (n)" tab count on the other Factory entry tabs (speed 23-12-2026): sections on open POs, kept 60 s in
 * memory so the Stage entry screen does not read every vendor's PO lines on each open. The Material in tab itself
 * always reads fresh (vendorsWithOpenPo).
 */
let secCount: { at: number; n: Promise<number> } | null = null;
export function openPoSectionCount(): Promise<number> {
  if (!secCount || Date.now() - secCount.at > 60_000) {
    const n = vendorsWithOpenPo().then((vs) => vs.reduce((t, v) => t + v.sections.length, 0));
    secCount = { at: Date.now(), n };
    n.catch(() => (secCount = null));
  }
  return secCount.n;
}

export async function vendorsWithOpenPo() {
  const vendors = await rmVendors();
  const out: { id: number; name: string; sections: { sectionKey: string; label: string; lengths: number[]; balance: number }[]; onOrder: { sectionLabel: string; lengthMm: number; indentNo: string; ordered: number; received: number; balance: number; basis: string }[] }[] = [];
  // Speed (23-12-2026, Neon ≈ 85 ms a round trip): every vendor's open lines read together; the list keeps the vendor order.
  // Speed 24-12-2026: now in 3 reads for all vendors (openPoLinesFor).
  const linesOf = await openPoLinesFor(vendors);
  for (const v of vendors) {
    const lines = (linesOf.get(v.id) ?? []).filter((l) => l.orderedBars - l.receivedBars > 0);
    if (!lines.length) continue;
    const bySec = new Map<string, { sectionKey: string; label: string; lengths: Set<number>; balance: number }>();
    for (const l of lines) {
      const c = bySec.get(l.sectionKey) ?? { sectionKey: l.sectionKey, label: l.sectionLabel, lengths: new Set<number>(), balance: 0 };
      c.lengths.add(l.barLengthMm);
      c.balance += l.orderedBars - l.receivedBars;
      bySec.set(l.sectionKey, c);
    }
    const onOrder = lines
      .map((l) => ({ sectionLabel: l.sectionLabel, lengthMm: l.barLengthMm, indentNo: l.indentNo, ordered: l.orderedBars, received: l.receivedBars, balance: l.orderedBars - l.receivedBars, basis: l.basis ?? '–' }))
      .sort((a, b) => a.sectionLabel.localeCompare(b.sectionLabel) || a.lengthMm - b.lengthMm);
    out.push({ id: v.id, name: v.name, onOrder, sections: [...bySec.values()].map((c) => ({ sectionKey: c.sectionKey, label: c.label, lengths: [...c.lengths].sort((a, b) => a - b), balance: c.balance })).sort((a, b) => a.label.localeCompare(b.label)) });
  }
  return out;
}

/**
 * Factory purchase entry: party -> section -> rows (length received + pcs) -> TC file or "TC not received".
 * No PO / client order is picked: the rows are mapped to the party's open PO lines in the background
 * (mapReceivedRows), then saved through saveInward (one GRN per indent, reservation, vendor checks, receipt
 * note; out-of-tolerance lots = "Proposed reject – Puja decides"). No TC = NABL test to be arranged (not blocked).
 */
/**
 * Invoice / e-way bill photo or PDF read by AI (user 04-12-2026: picked by OCR, never typed). One cached call per file.
 * Puja 10-12-2026: the file may come staged (rm-receipts/ key, one file per request); the read waits at most 20 s and
 * never stops the entry – `reason` says why nothing was read (the file is kept with the receipt either way).
 */
async function readInvoiceDoc(src: File | { key: string; name: string }): Promise<{ invoiceNo: string | null; invoiceDate: string | null; ewayBillNo: string | null; vehicleNo: string | null; fileKey: string | null; reason: string | null }> {
  let name: string;
  let buf: Buffer | null;
  let mime: string | null;
  let fileKey: string | null;
  if ('arrayBuffer' in src) {
    const up = await uploadBuffer(src);
    name = (src.name || 'invoice').slice(0, 200);
    buf = up.buf;
    mime = up.mime;
    fileKey = s3Configured ? await archiveFile('rm-receipts/invoice', name, buf, mime).catch(() => null) : null;
  } else {
    if (!isRmReceiptFileKey(src.key)) throw new UserError('The invoice file reference is not valid – attach the file again.');
    name = (String(src.name ?? '').trim() || 'invoice').slice(0, 200);
    fileKey = src.key;
    const { getObject } = await import('@/lib/s3');
    const obj = await getObject(src.key).catch(() => null);
    buf = obj ? Buffer.from(obj.body) : null;
    mime = uploadMime(name, obj?.contentType);
  }
  const none = (reason: string) => ({ invoiceNo: null, invoiceDate: null, ewayBillNo: null, vehicleNo: null, fileKey, reason });
  if (!buf) return none('file not found in storage');
  const plan = aiReadPlan({ mime, sizeBytes: buf.length, aiConfigured: geminiConfigured(), maxReadBytes: geminiVia() === 'key' ? GEMINI_MAX_INLINE_BYTES : N8N_MAX_INLINE_BYTES });
  if (!plan.read) return none(plan.note.replace(/^.*\((.*)\)\.?$/, '$1'));
  type Ex = { invoiceNo?: string; invoiceDate?: string; ewayBillNo?: string; vehicleNo?: string };
  const r = await withTimeLimit(
    geminiJson<Ex>({
      files: [{ name, mimeType: mime!, data: buf }],
      prompt: 'This is a supplier tax invoice and / or an e-way bill for steel delivered to our factory. Return the invoice number, the invoice date (YYYY-MM-DD), the e-way bill number (12 digits) and the vehicle number exactly as printed. Leave a field out when it is not printed.',
      schema: { type: 'object', properties: { invoiceNo: { type: 'string' }, invoiceDate: { type: 'string' }, ewayBillNo: { type: 'string' }, vehicleNo: { type: 'string' } } },
      purpose: 'invoice_read',
      timeoutMs: AI_READ_TIMEOUT_MS - 2_000,
    }),
    AI_READ_TIMEOUT_MS,
  );
  if (!r.ok) return none(r.timedOut ? 'reading took too long' : `reading failed: ${r.error}`);
  const t = (v: string | undefined, n: number) => (String(v ?? '').trim() ? String(v).trim().slice(0, n) : null);
  return { invoiceNo: t(r.value.data.invoiceNo, 100), invoiceDate: t(r.value.data.invoiceDate, 10), ewayBillNo: t(r.value.data.ewayBillNo, 20), vehicleNo: t(r.value.data.vehicleNo, 30)?.toUpperCase() ?? null, fileKey, reason: null };
}

type StagedFile = { key: string; name: string };

/** Live orders whose latest BOM has the section (manual entry, WO not picked): the receipt is booked on the first, the lot allocation then spreads the bars by priority. */
async function orderWithSection(sectionKey: string): Promise<number | null> {
  const r = await prisma.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT o.id FROM orders o
    WHERE o.cancel_status IS NULL AND EXISTS (SELECT 1 FROM bom_pieces p WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = o.id)
      AND p.section_key = ${sectionKey} AND NOT p.scope_removed AND NOT p.client_supply)
    ORDER BY ((SELECT u.status FROM bom_uploads u WHERE u.order_id = o.id ORDER BY u.id DESC LIMIT 1) = 'CORRECT') DESC,
      (SELECT sum(p.total_wt_kg) FROM bom_pieces p WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = o.id) AND p.section_key = ${sectionKey} AND NOT p.scope_removed) DESC NULLS LAST, o.id DESC LIMIT 1`);
  return r[0]?.id ?? null;
}

/**
 * Manual purchase entry (user 14-12-2026, "RM inward me manually option"): party, section, length received, pcs and kg
 * typed by hand – no open PO line needed. One GRN on the picked works order (else a live order whose BOM has the
 * section); ordered length = length received; the lot allocation then gives the bars to the orders by priority.
 */
/** Section typed or picked on the manual entry (key, label or plain text like "75x6 flat") -> section master key. */
export async function resolveSectionText(text: string, user: AuthUser): Promise<string> {
  const t = String(text ?? '').trim();
  if (!t) throw new UserError('Section is required on every row.');
  const { sectionKey: toKey } = await import('@/lib/bom/parse');
  const { typedSectionKey } = await import('@/lib/bom/itemStdWeight');
  const typed = typedSectionKey(t).key;
  const cand = [t, t.toUpperCase().replace(/\s+/g, ''), toKey(t) ?? '', typed ?? ''].filter(Boolean);
  const hit = await prisma.sectionMaster.findFirst({ where: { OR: [{ sectionKey: { in: cand } }, { label: { equals: t, mode: 'insensitive' } }] }, select: { sectionKey: true } });
  if (hit) return hit.sectionKey;
  // User 15-12-2026 ("Flat / plate 145x6" had no weight): a formula section (flat W × T × 0.00785, round d² × 0.00617,
  // square a² × 0.00785) missing from the master is added with its formula weight – locked, logged – as the single-piece
  // BOM does (autoBom pieceSection). Angles / channels (IS 808), pipes (IS 1239) and plates by thickness are never guessed.
  // Angles / ISMC from the IS 808 table (user 15-12-2026 "sab section ka weight"); an angle outside the table, pipes
  // (IS 1239) and plates by thickness are never guessed.
  const { keyStandard } = await import('@/lib/legacy/sectionWeights');
  const { is808Kgm } = await import('@/lib/bom/itemStdWeight');
  const std = typed ? keyStandard(typed) : null;
  const is808 = typed && (std?.family === 'ANGLE' || std?.family === 'CHANNEL') ? is808Kgm(typed) : null;
  const kgm = is808 ?? (std && (std.family === 'FLAT' || std.family === 'ROUND' || std.family === 'SQUARE') ? std.formulaKgm : null);
  if (typed && std && kgm) {
    const dims = typed.replace(/^[A-Z]+/, '').toLowerCase();
    const label = { FLAT: `Flat / plate ${dims}`, ROUND: `Round bar ${dims} dia`, SQUARE: `Square bar ${dims}`, ANGLE: `Angle ${dims}`, CHANNEL: `ISMC ${dims}` }[std.family as string] ?? typed;
    const basis = is808 ? `${std.basis} table` : std.basis;
    const made = await prisma.sectionMaster.upsert({
      where: { sectionKey: typed },
      create: { sectionKey: typed, label, kgPerM: kgm, approved: true, sectionType: std.family, stdBasis: basis, kgLocked: true, isRawMaterial: true, source: `auto: RM inward manual entry (${is808 ? 'IS 808 table' : 'formula weight'})` },
      update: {},
      select: { id: true, sectionKey: true },
    });
    await prisma.editLog.create({
      data: { tableName: 'section_master', recordId: made.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ sectionKey: typed, kgPerM: kgm, basis, reason: `auto: RM inward manual entry ("${t}")` }), ...auditUser(user) },
    });
    return made.sectionKey;
  }
  throw new UserError(`Section "${t}" is not in the section master – type it as on the list (e.g. Flat 75x6, ISA75X75X6) or ask Admin to add it with its standard kg/m.`);
}

async function saveManualRows(input: { vendorId: number; sectionKey: string; orderId: number | null; date: string; receiptNo: string; invoiceNo: string | null; vehicleNo: string | null; remarks: string; rows: { lengthMm: number; pcs: number; actualKg?: number | null; sectionKey?: string | null }[] }, user: AuthUser) {
  const rows = input.rows.filter((r) => r.pcs > 0 || r.lengthMm > 0);
  if (!rows.length) throw new UserError('Enter at least one row: length received and pieces.');
  rows.forEach((r, n) => {
    if (!Number.isInteger(r.pcs) || r.pcs <= 0) throw new UserError(`Row ${n + 1}: pieces must be a whole number above 0.`);
    if (!Number.isInteger(r.lengthMm) || r.lengthMm < 1 || r.lengthMm > 20000) throw new UserError(`Row ${n + 1}: length must be 1–20000 mm.`);
  });
  // One invoice, several sections (user 14-12-2026): one GRN per section (+ order), rows keep their own section.
  const bySec = new Map<string, typeof rows>();
  for (const r of rows) { const k = r.sectionKey ?? input.sectionKey; bySec.set(k, [...(bySec.get(k) ?? []), r]); }
  const out: { receiptId: number; orderId: number; warning: string | null }[] = [];
  let n = 0;
  for (const [sec, rs] of bySec) {
    const inBom = input.orderId ? await prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int n FROM bom_pieces p WHERE p.upload_id = (SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = ${input.orderId}) AND p.section_key = ${sec} AND NOT p.scope_removed`) : [{ n: 0 }];
    // No works order picked (Puja 16-12-2026): the issued indent whose open lines have these lengths decides, then a live
    // order with the section in its BOM (✓ Correct BOM first) – never just the newest order.
    const [{ pickReceiptOrder }, { openIndentLines }, { supplyStepMm }] = await Promise.all([import('@/lib/rm/receiptOrderPick'), import('@/modules/rm/server/openIndentLines'), import('@/modules/rm/server/receiptWeight')]);
    const openLines = await openIndentLines([sec]);
    const own = input.orderId && inBom[0].n > 0 ? input.orderId : null;
    const pick = pickReceiptOrder(rs.map((x) => ({ sectionKey: sec, lengthMm: x.lengthMm, pcs: x.pcs })), own ? openLines.filter((l) => l.orderId === own) : openLines, (await getPlanSettings()).tolPlusMm, await supplyStepMm().catch(() => 0));
    const orderId = own ?? pick?.orderId ?? (await orderWithSection(sec));
    const lineOf = (k: number) => pick?.lines[k] ?? null;
    const indentIds = [...new Set(rs.map((_, k) => lineOf(k)?.indentId).filter((x): x is number => !!x))];
    const onIndent = indentIds.length === 1;
    if (!orderId) throw new UserError(`No live order has ${sec} in its BOM – pick the works order (WO) the material is for.`);
    n++;
    const r = await addReceipt(orderId, { receiptNo: n === 1 ? input.receiptNo : `${input.receiptNo}-${n}`, indentId: onIndent ? indentIds[0] : null, vendorId: input.vendorId, date: input.date, vehicleNo: input.vehicleNo, invoiceNo: input.invoiceNo, remarks: `${input.remarks} · Manual entry (${onIndent ? 'matched to the indent by length' : 'no PO line'})`.slice(0, 1000), lots: rs.map((x, k) => ({ section: sec, orderedLengthMm: (onIndent ? lineOf(k)?.lengthMm : null) ?? x.lengthMm, measuredLengthMm: x.lengthMm, nos: x.pcs, wtKg: x.actualKg ?? null, indentLineId: onIndent ? (lineOf(k)?.lineId ?? null) : null })) }, user, { partDrawings: false });
    const notes: string[] = r.warning ? [r.warning] : [];
    try {
      await generateProductionPlan(orderId, user, 'INCREMENTAL');
    } catch (e) {
      notes.push(`Reservation not updated: ${(e as Error).message}`);
    }
    await proposeReviews(r.id);
    out.push({ receiptId: r.id, orderId, warning: notes.join(' ') || null });
  }
  return out;
}

export async function savePurchaseEntry(input: { vendorId: number; sectionKey: string; date?: string | null; rows: { lengthMm: number; pcs: number; actualKg?: number | null; sectionText?: string | null; sectionKey?: string | null }[]; tcNotReceived: boolean; tcFile: File | null; tcStored?: StagedFile | null; invoiceFile?: File | null; invoiceStored?: StagedFile | null; manual?: { orderId: number | null } | null }, user: AuthUser) {
  if (!input.vendorId) throw new UserError('Pick the party.');
  // Manual entry: each row's section typed / picked (several sections on one invoice); the first one is the entry's section.
  if (input.manual) {
    for (const r of input.rows) if (r.pcs > 0 || r.lengthMm > 0) r.sectionKey = await resolveSectionText(String(r.sectionText ?? '').trim() || input.sectionKey, user);
    input.sectionKey = input.rows.find((r) => r.sectionKey)?.sectionKey ?? input.sectionKey;
  }
  if (!input.sectionKey) throw new UserError('Pick the section.');
  // Puja 10-12-2026: the TC comes staged (uploaded on its own when picked, the form sends its key) or as a form file.
  const tcSrc: File | StagedFile | null = input.tcStored ?? (input.tcFile && input.tcFile.size > 0 ? input.tcFile : null);
  const hasTc = !!tcSrc;
  if (!hasTc && !input.tcNotReceived) throw new UserError('Upload the TC, or tick "TC not received".');
  const ist = new Date(Date.now() + 5.5 * 3600_000).toISOString();
  // Material received date (Puja 06-12-2026: "all 101.7 MT received on 04–05 Dec"): the day the material came, typed
  // by the factory (back-entry allowed, never future) – no longer the day the entry was made.
  const recvDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input.date ?? '')) ? String(input.date) : ist.slice(0, 10);
  if (recvDate > ist.slice(0, 10)) throw new UserError('The received date cannot be in the future.');
  const [lines, ns, vendor] = await Promise.all([input.manual ? Promise.resolve([] as OpenPoLine[]) : openPoLines(input.vendorId), getNotifySettings(), prisma.partyMaster.findUnique({ where: { id: input.vendorId }, select: { tolPlusMaxMm: true } })]);
  if (!input.manual && !lines.some((l) => l.sectionKey === input.sectionKey)) {
    const drafts = await draftIndentsFor(input.vendorId, input.sectionKey).catch(() => []);
    if (drafts.length) throw new UserError(`Indent ${drafts.join(', ')} is still a Draft – issue the indent first, then enter the receipt.`);
  }
  const tol = vendor?.tolPlusMaxMm ?? ns.defaultTolPlusMaxMm;
  const { supplyStepMm } = await import('@/modules/rm/server/receiptWeight');
  const m = input.manual ? { rows: [] as InwardRow[], outOfTol: 0, errors: [] as string[] } : mapReceivedRows(input.sectionKey, input.rows, lines, tol, await orderMcRank([...new Set(lines.map((l) => l.orderId))]), await supplyStepMm().catch(() => 0));
  if (m.errors.length) throw new UserError(m.errors.join(' '));
  if (!input.manual && !m.rows.length) throw new UserError('Enter at least one row: length received and pieces.');
  // Fix 16: each row's weight against its standard weight (MT typed as kg, a truck total typed on every row …).
  const { assertPlausibleWeights } = await import('@/modules/rm/server/receiptWeight');
  await assertPlausibleWeights(input.rows.filter((r) => r.pcs > 0).map((r, n) => ({ label: `Row ${n + 1} (${r.pcs} nos × ${r.lengthMm} mm)`, sectionKey: r.sectionKey ?? input.sectionKey, lengthMm: r.lengthMm, nos: r.pcs, wtKg: r.actualKg ?? null })));
  const receiptNo = `RCV-${ist.slice(2, 10).replace(/-/g, '')}-${ist.slice(11, 19).replace(/:/g, '')}`;
  // Actual weight averaged to kg/m against the section standard (user 05-12-2026) – checked before any file is read.
  if (input.rows.some((r) => r.pcs > 0 && !(r.actualKg && r.actualKg > 0))) throw new UserError('Enter the actual weight (kg) of every row – weighed at incoming.');
  // The TC file is checked and stored once, before anything is saved: a bad file is refused with its reason (the entry
  // is never saved with the TC silently dropped); all GRNs of the entry link the same stored file.
  const tc = tcSrc ? await prepareTcFile(tcSrc) : null;
  // GRN no. is generated (above); invoice / e-way bill / vehicle nos are read from the uploaded document, never typed.
  const invSrc: File | StagedFile | null = input.invoiceStored ?? (input.invoiceFile && input.invoiceFile.size > 0 ? input.invoiceFile : null);
  const doc = invSrc
    ? await readInvoiceDoc(invSrc).catch((e) => {
        console.error('[purchase entry] invoice', e);
        return { invoiceNo: null, invoiceDate: null, ewayBillNo: null, vehicleNo: null, fileKey: null, reason: (e as Error)?.message ?? 'not kept' };
      })
    : null;
  // Same invoice may be entered more than once (user 05-12-2026: several entries per invoice) – not blocked, only noted.
  let dupNote: string | null = null;
  if (doc?.invoiceNo) {
    const { normNo, normSql } = await import('@/lib/dedupe');
    const d = await prisma.$queryRaw<{ id: number; receipt_no: string }[]>(Prisma.sql`SELECT r.id, r.receipt_no FROM rm_receipts r JOIN rm_receipt_lots l ON l.receipt_id = r.id
      WHERE ${Prisma.raw(normSql('r.invoice_no'))} = ${normNo(doc.invoiceNo)} AND l.section_key = ${input.sectionKey} AND (r.vendor_id = ${input.vendorId} OR r.vendor_id IS NULL) LIMIT 1`);
    if (d.length) dupNote = `Invoice ${doc.invoiceNo} also has earlier entry ${d[0].receipt_no}.`;
  }
  // Actual weight averaged to kg/m against the section standard (user 05-12-2026) – goes on the receipt and the internal TC.
  const [sm, rates] = await Promise.all([prisma.sectionMaster.findUnique({ where: { sectionKey: input.sectionKey }, select: { kgPerM: true } }), import('@/modules/costing/server/master').then((x) => x.allRates()).catch(() => [])]);
  const { pickRate } = await import('@/lib/costing/calc');
  const wc = weighCheck(input.rows.filter((r) => !r.sectionKey || r.sectionKey === input.sectionKey), sm ? Number(sm.kgPerM) : null, pickRate(rates, 'BOM_CHECK', 'KGM_TOL_PCT', ist.slice(0, 10), false)?.value ?? null);
  const remarks = ['Factory purchase entry', `Weight check: ${wc.text}`, doc?.ewayBillNo ? `E-way bill ${doc.ewayBillNo}` : null, doc?.invoiceDate ? `invoice date ${doc.invoiceDate}` : null, doc?.fileKey ? `invoice file ${doc.fileKey}` : null].filter(Boolean).join(' · ');
  const done = input.manual
    ? await saveManualRows({ vendorId: input.vendorId, sectionKey: input.sectionKey, orderId: input.manual.orderId, date: recvDate, receiptNo, invoiceNo: doc?.invoiceNo ?? null, vehicleNo: doc?.vehicleNo ?? null, remarks: remarks.slice(0, 900), rows: input.rows }, user)
    : await saveInward({ vendorId: input.vendorId, date: recvDate, receiptNo, invoiceNo: doc?.invoiceNo ?? null, vehicleNo: doc?.vehicleNo ?? null, remarks: remarks.slice(0, 1000), rows: m.rows }, user);
  const notes: string[] = [];
  const tcDocs: number[] = [];
  for (const d of done) {
    try {
      if (tc) tcDocs.push((await uploadTc(d.receiptId, tc, {}, user)).docId);
      else await setReceiptNabl(d.receiptId, { openMarket: false, nablStatus: 'TO_BE_ARRANGED' }, user);
    } catch (e) {
      notes.push(`TC step: ${(e as Error).message}`);
      // Never lost: a TC that could not be put on the GRN leaves it under "TC pending" (attach it there).
      if (tc) await setReceiptNabl(d.receiptId, { openMarket: false, nablStatus: 'TO_BE_ARRANGED' }, user).catch(() => null);
    }
    if (d.warning) notes.push(d.warning);
  }
  if (tc && !tc.fileKey) notes.push('TC: file storage is not set up on this server – the TC file was not kept.');
  // Puja 11-12-2026: the TC is read in the background right after the save (the entry never waits); the first GRN's
  // record is read with the AI, the other GRNs of the entry fill from the cache (same file, no second call).
  if (tc?.fileKey && tcDocs.length) {
    const note = await queueTcRead(tcDocs, user, tc);
    notes.push(`TC attached. ${note}${note === TC_READING_NOTE ? '' : ' Type the heat nos on Mill TCs.'}`);
  }
  if (invSrc) notes.push(doc?.invoiceNo || doc?.ewayBillNo ? `Read from the document: invoice ${doc?.invoiceNo ?? '–'}, e-way bill ${doc?.ewayBillNo ?? '–'}, vehicle ${doc?.vehicleNo ?? '–'}.` : doc?.fileKey ? `Invoice / e-way bill kept with the receipt – not read automatically (${doc.reason ?? 'nothing found'}).` : `Invoice / e-way bill not kept: ${doc?.reason ?? 'file storage not set up on this server'}.`);
  notes.unshift(`Weight check: ${wc.text}.`);
  if (dupNote) notes.push(dupNote);
  return { receiptNo, receipts: done.length, receiptIds: done.map((d) => d.receiptId), outOfTol: m.outOfTol, notes: notes.join(' ') || null };
}

/** Receipts whose TC was not received: "NABL test to be arranged" (closed by a TC / NABL upload). */
export async function tcPendingReceipts() {
  const rows = await prisma.rmReceiptNabl.findMany({ where: { nablStatus: 'TO_BE_ARRANGED' }, orderBy: { receiptId: 'desc' }, take: 100, select: { receiptId: true, updatedAt: true } });
  const rs = await prisma.rmReceipt.findMany({ where: { id: { in: rows.map((r) => r.receiptId) } }, select: { id: true, receiptNo: true, receiptDate: true, supplier: true, lots: { select: { sectionLabel: true, sectionKey: true, measuredLengthMm: true, nos: true } } } });
  return rs.sort((a, b) => b.id - a.id).map((r) => ({ id: r.id, receiptNo: r.receiptNo, date: ymd(r.receiptDate), supplier: r.supplier, lots: r.lots.map((l) => `${l.sectionLabel ?? l.sectionKey} × ${l.measuredLengthMm} × ${l.nos}`).join('; ') }));
}

/** Receipt log (user 05-12-2026): one row per received lot with the same columns as the production log. */
export async function receiptLog(limit = 500): Promise<import('@/lib/ui/entryLog').EntryLogRow[]> {
  const lots = await prisma.rmReceiptLot.findMany({
    orderBy: { id: 'desc' },
    take: limit,
    select: { id: true, receiptId: true, sectionKey: true, sectionLabel: true, measuredLengthMm: true, nos: true, wtKg: true, heatNo: true, decision: true, decisionReason: true, indentLineId: true, receipt: { select: { receiptNo: true, createdAt: true, createdByName: true, supplier: true, orderId: true, order: { select: { poNumber: true } } } } },
  });
  const lines = await prisma.rmIndentLine.findMany({ where: { id: { in: lots.map((l) => l.indentLineId).filter((x): x is number => !!x) } }, select: { id: true, barLengthMm: true, indent: { select: { indentNo: true } } } });
  const L = new Map(lines.map((l) => [l.id, l]));
  // Rule 218: the receipt's kanta slips shown with every lot of it.
  const { kantaTextsByRef } = await import('@/modules/factory/server/kantaSlips');
  const K = await kantaTextsByRef('RM_RECEIPT', [...new Set(lots.map((l) => l.receiptId))]);
  return lots.map((l) => {
    const il = l.indentLineId ? L.get(l.indentLineId) : undefined;
    return {
      id: `RL-${l.id}`,
      at: l.receipt.createdAt.toISOString(),
      by: l.receipt.createdByName,
      orderId: l.receipt.orderId,
      order: l.receipt.order.poNumber,
      section: l.sectionLabel ?? l.sectionKey,
      lengthMm: l.measuredLengthMm,
      mark: il ? `${il.indent.indentNo} · ${il.barLengthMm} mm` : null,
      partCode: null,
      stage: 'Material receipt',
      pcs: l.nos,
      kg: l.wtKg === null ? null : Number(l.wtKg),
      cardNo: l.receipt.receiptNo,
      mappedTo: il ? `${l.receipt.order.poNumber} · indent ${il.indent.indentNo} (${il.barLengthMm} mm)` : null,
      remark: [l.receipt.supplier, l.heatNo ? `heat ${l.heatNo}` : null, l.decision !== 'ACCEPTED' ? `${l.decision}${l.decisionReason ? ` – ${l.decisionReason}` : ''}` : null].filter(Boolean).join(' · ') || null,
      kanta: K.get(l.receiptId) ?? null,
      status: il ? ('MAPPED' as const) : ('TO_BE_MAPPED' as const),
    };
  });
}
