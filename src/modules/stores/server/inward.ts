import 'server-only';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { archiveFile, s3Configured } from '@/lib/s3';
import { geminiConfigured, geminiJson, geminiMimeOf } from '@/lib/gemini';
import { addReceipt } from '@/modules/rm/server/receipts';
import { autoPartDrawingsAfterReceipt } from '@/modules/rm/server/receiptDrawings';
import { ordersForPartDrawings } from '@/lib/rm/receiptDrawings';
import { setReceiptNabl } from '@/modules/tmpl/server/rm';
import { generateProductionPlan } from '@/modules/production/server/jobs';
import { checkReceiptAndNotify } from '@/modules/vendor/server/notices';
import { getNotifySettings } from '@/modules/vendor/server/master';
import { checklistFor, checklistState, factoryLotState, groupInwardRows, vendorNameMatches, lotKgShown, mapReceivedRows, weighCheck, openPoGroups, receiptNoteText, vendorMessagesFor, type CheckResult, type InwardRow, type OpenPoLine } from '@/lib/stores/inward';
import { heatClear, heatFlags, itcAllowed, parseHeatNos, tcDiff, type TcHeat, type TcLimit } from '@/lib/stores/tc';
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
  const mailFor = (ind: { orderId: number; indentNo: string; erpIndentNo: string | null }) =>
    threads.find((t) => t.orderId === ind.orderId && t.subject && [ind.indentNo, ind.erpIndentNo].some((k) => k && t.subject!.toUpperCase().includes(k.toUpperCase())))?.subject ?? null;
  return lines.map((l) => {
    const mail = mailFor(l.indent);
    const basis = l.orderRef
      ? `PO ${l.orderRef}${l.orderDate ? ` · ${l.orderDate.toISOString().slice(0, 10)}` : ''}`
      : l.orderedToKind === 'LOCAL_PURCHASE'
        ? `Local purchase – ${l.orderedToName ?? 'purchaser'}${l.orderedByName ? ` (marked by ${l.orderedByName})` : ''}`
        : l.orderedByName
          ? `Marked ordered by ${l.orderedByName}`
          : mail
            ? `Order mail: ${mail.slice(0, 80)}`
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
  });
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

export interface InwardPendingRow {
  lineId: number;
  vendor: string;
  indentNo: string;
  orderId: number;
  poRef: string | null;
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
  for (const v of await rmVendors()) {
    for (const l of await openPoLines(v.id)) {
      const balance = l.orderedBars - l.receivedBars;
      if (balance <= 0 || out.has(l.lineId)) continue;
      const local = (l.basis ?? '').startsWith('Local purchase');
      out.set(l.lineId, {
        lineId: l.lineId,
        vendor: local ? (l.basis ?? 'Local purchase') : v.name,
        indentNo: l.indentNo,
        orderId: l.orderId,
        poRef: l.orderRef,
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
          lots: rs.map(({ line, row }) => ({ section: line.sectionKey, orderedLengthMm: line.barLengthMm, measuredLengthMm: row.measuredLengthMm, nos: row.nos, wtKg: row.wtKg ?? null, heatNo: row.heatNo ?? null, indentLineId: line.lineId })),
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
  const rs = await prisma.rmReceipt.findMany({ orderBy: { id: 'desc' }, take: limit, include: { lots: { select: { id: true, sectionKey: true, sectionLabel: true, orderedLengthMm: true, measuredLengthMm: true, nos: true, decision: true, heatNo: true, wtKg: true } }, order: { select: { poNumber: true } } } });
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
    poNumber: r.order.poNumber,
    orderId: r.orderId,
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
  const lots = await prisma.rmReceiptLot.findMany({ where: { id: { in: rv.map((r) => r.lotId) } }, include: { receipt: { select: { receiptNo: true, supplier: true, order: { select: { poNumber: true } } } } } });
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

async function limits(): Promise<TcLimit[]> {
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

/** Upload a TC (or a corrected TC = new version of an earlier one) for a receipt. File in S3, hash kept for the AI cache. */
export async function uploadTc(receiptId: number, file: File | null, input: Record<string, unknown>, user: AuthUser) {
  const r = await prisma.rmReceipt.findUnique({ where: { id: receiptId }, select: { id: true, receiptNo: true } });
  if (!r) throw new UserError('Receipt not found.');
  let fileKey: string | null = null;
  let fileName: string | null = null;
  let fileHash: string | null = null;
  if (file && file.size > 0) {
    if (file.size > 15 * 1024 * 1024) throw new UserError('TC file is larger than 15 MB.');
    const buf = Buffer.from(await file.arrayBuffer());
    fileHash = createHash('sha256').update(buf).digest('hex');
    fileName = file.name.slice(0, 200);
    if (s3Configured) fileKey = await archiveFile(`rm-tc/${receiptId}`, fileName, buf, file.type || 'application/octet-stream');
  }
  const supersedesId = Number(input.supersedesId) || null;
  const header = { tcNo: str(input.tcNo, 60), tcDate: str(input.tcDate, 10), customerName: str(input.customerName, 120), consignee: str(input.consignee, 120), poRef: str(input.poRef, 60), invoiceNo: str(input.invoiceNo, 60), vehicleNo: str(input.vehicleNo, 30), grade: str(input.grade, 20), mill: str(input.mill, 100) };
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
    return doc.id;
  });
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
  const chem: Record<string, number | null> = {};
  const mech: Record<string, number | null> = {};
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
 * Read heat nos (+ chemistry / mechanical) from the TC file with the existing Gemini helper. Optional
 * (stores_settings.tc_ai_enabled), cached per file hash: a file already read is never sent again.
 */
export async function readTcWithAi(tcId: number, user: AuthUser) {
  const s = await getStoresSettings();
  if (!s.tcAiEnabled) throw new UserError('AI reading of TCs is off (Stores settings). Type the heat nos.');
  const d = await prisma.rmTcDoc.findUnique({ where: { id: tcId } });
  if (!d?.fileKey || !d.fileName) throw new UserError('No TC file on this record.');
  const cached = d.fileHash ? await prisma.rmTcDoc.findFirst({ where: { fileHash: d.fileHash, aiExtract: { not: Prisma.DbNull } }, select: { aiExtract: true, aiModel: true } }) : null;
  type Ex = { tcNo?: string; mill?: string; heats: { heatNo: string; grade?: string; section?: string; C?: number; Mn?: number; S?: number; P?: number; Si?: number; CE?: number; YS?: number; UTS?: number; EL?: number }[] };
  let ex: Ex;
  let model: string | null = cached?.aiModel ?? null;
  if (cached?.aiExtract) ex = cached.aiExtract as unknown as Ex;
  else {
    if (!geminiConfigured()) throw new UserError('AI is not set up on this server.');
    const mime = geminiMimeOf(d.fileName);
    if (!mime) throw new UserError('TC file type cannot be read (PDF / image only).');
    const { getObject } = await import('@/lib/s3');
    const obj = await getObject(d.fileKey);
    if (!obj) throw new UserError('TC file not found in storage.');
    const r = await geminiJson<Ex>({
      files: [{ name: d.fileName, mimeType: mime, data: Buffer.from(obj.body) }],
      prompt: 'This is a steel mill test certificate. Return the TC number, the mill name and every heat / cast number with its grade, section and the chemical (C, Mn, S, P, Si, CE in %) and mechanical (YS, UTS in MPa, EL in %) values exactly as printed. Leave a value out when it is not printed.',
      schema: { type: 'object', properties: { tcNo: { type: 'string' }, mill: { type: 'string' }, heats: { type: 'array', items: { type: 'object', properties: { heatNo: { type: 'string' }, grade: { type: 'string' }, section: { type: 'string' }, C: { type: 'number' }, Mn: { type: 'number' }, S: { type: 'number' }, P: { type: 'number' }, Si: { type: 'number' }, CE: { type: 'number' }, YS: { type: 'number' }, UTS: { type: 'number' }, EL: { type: 'number' } }, required: ['heatNo'] } } }, required: ['heats'] },
      purpose: 'tc_read',
    });
    ex = r.data;
    model = r.model;
  }
  const lim = await limits();
  const lots = await prisma.rmReceiptLot.findMany({ where: { receiptId: d.receiptId }, select: { id: true, heatNo: true } });
  await prisma.$transaction(async (tx) => {
    await tx.rmTcDoc.update({ where: { id: tcId }, data: { aiExtract: ex as unknown as Prisma.InputJsonValue, aiModel: model, aiAt: new Date(), tcNo: d.tcNo ?? ex.tcNo ?? null, mill: d.mill ?? ex.mill ?? null } });
    for (const h of ex.heats ?? []) {
      const heatNo = String(h.heatNo ?? '').toUpperCase().replace(/\s+/g, '');
      if (!heatNo) continue;
      const chem = { C: h.C ?? null, Mn: h.Mn ?? null, S: h.S ?? null, P: h.P ?? null, Si: h.Si ?? null, CE: h.CE ?? null };
      const mech = { YS: h.YS ?? null, UTS: h.UTS ?? null, EL: h.EL ?? null };
      const flags = heatFlags({ heatNo, grade: h.grade, chem, mech }, lim, s.tcDefaultGrade);
      const prev = await tx.rmTcHeat.findFirst({ where: { tcId, heatNo } });
      const data = { grade: h.grade ?? null, sectionLabel: h.section ?? null, chem, mech, flags: flags as unknown as Prisma.InputJsonValue, clear: heatClear(flags), lotId: prev?.lotId ?? lots.find((l) => (l.heatNo ?? '').toUpperCase().replace(/\s+/g, '') === heatNo)?.id ?? null };
      if (prev) await tx.rmTcHeat.update({ where: { id: prev.id }, data });
      else await tx.rmTcHeat.create({ data: { tcId, heatNo, ...data } });
    }
    await audit(tx, user, 'rm_tc_docs', tcId, 'ai_extract', null, { heats: (ex.heats ?? []).length, cached: !!cached?.aiExtract });
  });
  // Template FAC-02: the heat nos read from the TC go back into the inward lots that have none.
  const { fillHeatsFromTc } = await import('@/modules/tmpl/server/rm');
  const filled = await fillHeatsFromTc(tcId, user);
  return { heats: (ex.heats ?? []).length, cached: !!cached?.aiExtract, lotsFilled: filled.filled };
}

/** TC screen: receipts with their TCs and heats (flags are internal). */
export async function tcRegister(filter: { q?: string } = {}) {
  const q = (filter.q ?? '').trim();
  const receipts = await prisma.rmReceipt.findMany({
    where: q ? { OR: [{ receiptNo: { contains: q, mode: 'insensitive' } }, { supplier: { contains: q, mode: 'insensitive' } }, { order: { poNumber: { contains: q, mode: 'insensitive' } } }] } : {},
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
export async function vendorsWithOpenPo() {
  const vendors = await rmVendors();
  const out: { id: number; name: string; sections: { sectionKey: string; label: string; lengths: number[]; balance: number }[]; onOrder: { sectionLabel: string; lengthMm: number; indentNo: string; ordered: number; received: number; balance: number; basis: string }[] }[] = [];
  for (const v of vendors) {
    const lines = (await openPoLines(v.id)).filter((l) => l.orderedBars - l.receivedBars > 0);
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
/** Invoice / e-way bill photo or PDF read by AI (user 04-12-2026: picked by OCR, never typed). One cached call per file. */
async function readInvoiceDoc(file: File): Promise<{ invoiceNo: string | null; invoiceDate: string | null; ewayBillNo: string | null; vehicleNo: string | null; fileKey: string | null }> {
  const buf = Buffer.from(await file.arrayBuffer());
  const mime = geminiMimeOf(file.name);
  const fileKey = s3Configured ? await archiveFile('rm-receipts/invoice', file.name.slice(0, 200), buf, file.type || 'application/octet-stream').catch(() => null) : null;
  if (!mime || !geminiConfigured()) return { invoiceNo: null, invoiceDate: null, ewayBillNo: null, vehicleNo: null, fileKey };
  type Ex = { invoiceNo?: string; invoiceDate?: string; ewayBillNo?: string; vehicleNo?: string };
  const r = await geminiJson<Ex>({
    files: [{ name: file.name, mimeType: mime, data: buf }],
    prompt: 'This is a supplier tax invoice and / or an e-way bill for steel delivered to our factory. Return the invoice number, the invoice date (YYYY-MM-DD), the e-way bill number (12 digits) and the vehicle number exactly as printed. Leave a field out when it is not printed.',
    schema: { type: 'object', properties: { invoiceNo: { type: 'string' }, invoiceDate: { type: 'string' }, ewayBillNo: { type: 'string' }, vehicleNo: { type: 'string' } } },
    purpose: 'invoice_read',
  });
  const t = (v: string | undefined, n: number) => (String(v ?? '').trim() ? String(v).trim().slice(0, n) : null);
  return { invoiceNo: t(r.data.invoiceNo, 100), invoiceDate: t(r.data.invoiceDate, 10), ewayBillNo: t(r.data.ewayBillNo, 20), vehicleNo: t(r.data.vehicleNo, 30)?.toUpperCase() ?? null, fileKey };
}

export async function savePurchaseEntry(input: { vendorId: number; sectionKey: string; date?: string | null; rows: { lengthMm: number; pcs: number; actualKg?: number | null }[]; tcNotReceived: boolean; tcFile: File | null; invoiceFile?: File | null }, user: AuthUser) {
  if (!input.vendorId) throw new UserError('Pick the party.');
  if (!input.sectionKey) throw new UserError('Pick the section.');
  const hasTc = !!input.tcFile && input.tcFile.size > 0;
  if (!hasTc && !input.tcNotReceived) throw new UserError('Upload the TC, or tick "TC not received".');
  const ist = new Date(Date.now() + 5.5 * 3600_000).toISOString();
  // Material received date (Puja 06-12-2026: "all 101.7 MT received on 04–05 Dec"): the day the material came, typed
  // by the factory (back-entry allowed, never future) – no longer the day the entry was made.
  const recvDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input.date ?? '')) ? String(input.date) : ist.slice(0, 10);
  if (recvDate > ist.slice(0, 10)) throw new UserError('The received date cannot be in the future.');
  const [lines, ns, vendor] = await Promise.all([openPoLines(input.vendorId), getNotifySettings(), prisma.partyMaster.findUnique({ where: { id: input.vendorId }, select: { tolPlusMaxMm: true } })]);
  if (!lines.some((l) => l.sectionKey === input.sectionKey)) {
    const drafts = await draftIndentsFor(input.vendorId, input.sectionKey).catch(() => []);
    if (drafts.length) throw new UserError(`Indent ${drafts.join(', ')} is still a Draft – issue the indent first, then enter the receipt.`);
  }
  const tol = vendor?.tolPlusMaxMm ?? ns.defaultTolPlusMaxMm;
  const { supplyStepMm } = await import('@/modules/rm/server/receiptWeight');
  const m = mapReceivedRows(input.sectionKey, input.rows, lines, tol, await orderMcRank([...new Set(lines.map((l) => l.orderId))]), await supplyStepMm().catch(() => 0));
  if (m.errors.length) throw new UserError(m.errors.join(' '));
  if (!m.rows.length) throw new UserError('Enter at least one row: length received and pieces.');
  // Fix 16: each row's weight against its standard weight (MT typed as kg, a truck total typed on every row …).
  const { assertPlausibleWeights } = await import('@/modules/rm/server/receiptWeight');
  await assertPlausibleWeights(input.rows.filter((r) => r.pcs > 0).map((r, n) => ({ label: `Row ${n + 1} (${r.pcs} nos × ${r.lengthMm} mm)`, sectionKey: input.sectionKey, lengthMm: r.lengthMm, nos: r.pcs, wtKg: r.actualKg ?? null })));
  const receiptNo = `RCV-${ist.slice(2, 10).replace(/-/g, '')}-${ist.slice(11, 19).replace(/:/g, '')}`;
  // GRN no. is generated (above); invoice / e-way bill / vehicle nos are read from the uploaded document, never typed.
  const doc = input.invoiceFile && input.invoiceFile.size > 0 ? await readInvoiceDoc(input.invoiceFile).catch((e) => { console.error('[purchase entry] invoice read', e); return null; }) : null;
  // Same invoice may be entered more than once (user 05-12-2026: several entries per invoice) – not blocked, only noted.
  let dupNote: string | null = null;
  if (doc?.invoiceNo) {
    const { normNo, normSql } = await import('@/lib/dedupe');
    const d = await prisma.$queryRaw<{ id: number; receipt_no: string }[]>(Prisma.sql`SELECT r.id, r.receipt_no FROM rm_receipts r JOIN rm_receipt_lots l ON l.receipt_id = r.id
      WHERE ${Prisma.raw(normSql('r.invoice_no'))} = ${normNo(doc.invoiceNo)} AND l.section_key = ${input.sectionKey} AND (r.vendor_id = ${input.vendorId} OR r.vendor_id IS NULL) LIMIT 1`);
    if (d.length) dupNote = `Invoice ${doc.invoiceNo} also has earlier entry ${d[0].receipt_no}.`;
  }
  // Actual weight averaged to kg/m against the section standard (user 05-12-2026) – goes on the receipt and the internal TC.
  const missingKg = input.rows.filter((r) => r.pcs > 0 && !(r.actualKg && r.actualKg > 0)).length;
  if (missingKg) throw new UserError('Enter the actual weight (kg) of every row – weighed at incoming.');
  const [sm, rates] = await Promise.all([prisma.sectionMaster.findUnique({ where: { sectionKey: input.sectionKey }, select: { kgPerM: true } }), import('@/modules/costing/server/master').then((x) => x.allRates()).catch(() => [])]);
  const { pickRate } = await import('@/lib/costing/calc');
  const wc = weighCheck(input.rows, sm ? Number(sm.kgPerM) : null, pickRate(rates, 'BOM_CHECK', 'KGM_TOL_PCT', ist.slice(0, 10), false)?.value ?? null);
  const remarks = ['Factory purchase entry', `Weight check: ${wc.text}`, doc?.ewayBillNo ? `E-way bill ${doc.ewayBillNo}` : null, doc?.invoiceDate ? `invoice date ${doc.invoiceDate}` : null, doc?.fileKey ? `invoice file ${doc.fileKey}` : null].filter(Boolean).join(' · ');
  const done = await saveInward({ vendorId: input.vendorId, date: recvDate, receiptNo, invoiceNo: doc?.invoiceNo ?? null, vehicleNo: doc?.vehicleNo ?? null, remarks: remarks.slice(0, 1000), rows: m.rows }, user);
  const notes: string[] = [];
  for (const d of done) {
    try {
      if (hasTc) await uploadTc(d.receiptId, input.tcFile, {}, user);
      else await setReceiptNabl(d.receiptId, { openMarket: false, nablStatus: 'TO_BE_ARRANGED' }, user);
    } catch (e) {
      notes.push(`TC step: ${(e as Error).message}`);
    }
    if (d.warning) notes.push(d.warning);
  }
  if (input.invoiceFile && input.invoiceFile.size > 0) notes.push(doc?.invoiceNo || doc?.ewayBillNo ? `Read from the document: invoice ${doc?.invoiceNo ?? '–'}, e-way bill ${doc?.ewayBillNo ?? '–'}, vehicle ${doc?.vehicleNo ?? '–'}.` : 'Invoice / e-way bill could not be read – the file is kept with the receipt.');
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
