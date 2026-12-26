import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { familyOf } from '@/lib/costing/calc';
import { sameSupplier } from '@/lib/planning/indentView';
import { makeText, type ApprovedSource } from '@/lib/vendor/supplyConditions';
import { appPoNo, dueFollowups, leaksClient, needsRateApproval, pickSupplier, poRefKey, supplierScore, type PoFollowupStep, type RateCandidate } from '@/lib/purchase/appPo';
import { getPlanSettings } from '@/modules/settings/server';
import { execSettings } from '@/modules/orderExec/server/common';
import { numSetting, textSetting, boolSetting } from '@/lib/orderExec/settings';

// Purchase PO made in our app (Puja 25-12-2026, rule 372): issued indent → our PO (detailed instructions) → mailed to
// the supplier from Puja's Laser mailbox (switch PURCHASE_PO_AUTOSEND, off = "would send") → Purchase makes the same PO in
// Tally with the SAME PO no. (linked from tl_po_lines; not in Tally in PO_TALLY_LINK_DAYS = flag to Purchase) → supplier
// follow-up (ack, pre-dispatch, daily late reminder, call by the purchaser, escalation via Arpan) → supplier score.

type Who = { id: number | null; name: string };
const sql = Prisma.sql;
const ist = () => new Date(Date.now() + 5.5 * 3600_000);
const todayIst = () => ist().toISOString().slice(0, 10);
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const log = (recordId: number, field: string, oldValue: unknown, newValue: unknown, who: Who) =>
  prisma.editLog.create({ data: { tableName: 'purchase_pos', recordId, fieldName: field.slice(0, 100), oldValue: oldValue == null ? null : typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue), newValue: typeof newValue === 'string' ? newValue.slice(0, 4000) : JSON.stringify(newValue).slice(0, 4000), userId: who.id || null, userName: who.name } }).catch(() => null);

async function cfg() {
  const ex = await execSettings();
  return {
    autoSend: boolSetting(ex, 'PURCHASE_PO_AUTOSEND'),
    maxAgeDays: numSetting(ex, 'PO_RATE_MAX_AGE_DAYS') || 30,
    bandPct: numSetting(ex, 'PO_RATE_BAND_PCT'),
    minScore: numSetting(ex, 'PO_SUPPLIER_MIN_SCORE') || 60,
    tallyDays: numSetting(ex, 'PO_TALLY_LINK_DAYS') || 2,
    deliveryDays: numSetting(ex, 'PO_DELIVERY_DAYS') || 7,
    deliveryPlace: textSetting(ex, 'PO_DELIVERY_PLACE'),
    paymentTerms: textSetting(ex, 'PO_PAYMENT_TERMS'),
    otherTerms: textSetting(ex, 'PO_OTHER_TERMS'),
    toleranceText: textSetting(ex, 'PO_TOLERANCE_TEXT'),
    follow: {
      ackDays: numSetting(ex, 'PO_ACK_DAYS') || 1,
      preDispatchDays: numSetting(ex, 'PO_PRE_DISPATCH_DAYS') || 2,
      lateCallDays: numSetting(ex, 'PO_LATE_CALL_DAYS') || 2,
      lateEscalateDays: numSetting(ex, 'PO_LATE_ESCALATE_DAYS') || 5,
      sendHour: numSetting(ex, 'PO_FOLLOWUP_HOUR') || 11,
    },
  };
}

// ---------------------------------------------------------------- supplier score

/** Score per supplier name (lower case first word) from our POs and receipts of the last 180 days. */
export async function supplierScores(): Promise<Map<string, number>> {
  const pos = await prisma.$queryRaw<{ vendor_name: string; promised_on: Date | null; first_rcpt: Date | null; kg: number | null; rkg: number | null }[]>(sql`
    SELECT p.vendor_name, p.promised_on,
      (SELECT min(r.receipt_date) FROM rm_receipts r WHERE r.indent_id = p.indent_id) AS first_rcpt,
      p.total_kg::float AS kg,
      (SELECT sum(l.wt_kg)::float FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id WHERE r.indent_id = p.indent_id) AS rkg
    FROM purchase_pos p WHERE p.sent_at > now() - interval '180 days'`).catch(() => []);
  const lots = await prisma.$queryRaw<{ supplier: string; n: number; rej: number }[]>(sql`
    SELECT coalesce(r.supplier, '') AS supplier, count(*)::int AS n, count(*) FILTER (WHERE l.decision IN ('REJECTED','DEBIT_NOTE'))::int AS rej
    FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id WHERE r.receipt_date > now() - interval '180 days' GROUP BY 1`).catch(() => []);
  const key = (s: string) => s.trim().toLowerCase().split(/\s+/)[0] ?? '';
  const facts = new Map<string, { pos: number; late: number; lotsReceived: number; lotsRejected: number; dev: number[] }>();
  const f = (k: string) => facts.get(k) ?? (facts.set(k, { pos: 0, late: 0, lotsReceived: 0, lotsRejected: 0, dev: [] }), facts.get(k)!);
  for (const p of pos) {
    const x = f(key(p.vendor_name));
    x.pos++;
    if (p.promised_on && p.first_rcpt && p.first_rcpt > p.promised_on) x.late++;
    if (p.kg && p.rkg) x.dev.push(Math.abs(p.rkg - p.kg) / p.kg * 100);
  }
  for (const l of lots) {
    const x = f(key(l.supplier));
    x.lotsReceived += l.n;
    x.lotsRejected += l.rej;
  }
  const out = new Map<string, number>();
  for (const [k, x] of facts) out.set(k, supplierScore({ pos: x.pos, late: x.late, lotsReceived: x.lotsReceived, lotsRejected: x.lotsRejected, qtyDevPct: x.dev.length ? x.dev.reduce((a, b) => a + b, 0) / x.dev.length : 0 }));
  return out;
}

// ---------------------------------------------------------------- make POs from an issued indent

interface RateRow { supplier: string | null; subject: string; value: number; on: string; rate_type: string | null }

async function rmRates(): Promise<RateRow[]> {
  const rows = await prisma.$queryRaw<{ supplier: string | null; subject: string; value: number; on: string; rate_type: string | null }[]>(sql`
    SELECT supplier, upper(subject) AS subject, value::float AS value, to_char(effective_from, 'YYYY-MM-DD') AS on, rate_type
    FROM cost_rates WHERE kind = 'RM_RATE' ORDER BY effective_from DESC, id DESC`);
  return rows;
}

const forSection = (rows: RateRow[], key: string) => {
  const k = key.toUpperCase();
  const fam = familyOf(k);
  return rows.filter((r) => r.subject === k || (fam !== null && r.subject === fam));
};

/**
 * Makes our PO(s) for an ISSUED indent – one per supplier – for lines not on an app PO yet (stock / held lines skipped).
 * Never fails the caller; returns what it did.
 */
export async function makePosForIndent(indentId: number, who: Who): Promise<string[]> {
  const out: string[] = [];
  const ind = await prisma.rmIndent.findUnique({ where: { id: indentId }, include: { lines: true } });
  if (!ind || ind.status !== 'ISSUED') return [`indent ${indentId}: not issued – no PO`];
  const done = new Set((await prisma.$queryRaw<{ indent_line_id: number }[]>(sql`SELECT l.indent_line_id FROM purchase_po_lines l JOIN purchase_pos p ON p.id = l.po_id WHERE p.indent_id = ${indentId} AND p.status <> 'CANCELLED'`)).map((r) => r.indent_line_id));
  const lines = ind.lines.filter((l) => !done.has(l.id) && l.orderedToKind !== 'STOCK' && !/held/i.test(l.orderNote ?? '') && l.bars + l.bufferBars > 0);
  if (!lines.length) return [`${ind.indentNo}: nothing left to order`];
  const [ps, c, rates, scores] = await Promise.all([getPlanSettings(), cfg(), rmRates(), supplierScores()]);
  const blocked = (name: string) => ps.rmBlockedSuppliers.split(/[,;\n]/).some((b) => b.trim() && sameSupplier(b.trim(), name));
  const today = todayIst();
  const scoreOf = (s: string) => scores.get(s.trim().toLowerCase().split(/\s+/)[0] ?? '') ?? 70;
  // Client / party names never go on a supplier PO.
  const order = await prisma.order.findUnique({ where: { id: ind.orderId }, select: { client: true, project: true, poNumber: true } }).catch(() => null);
  const secret = [order?.client, order?.project, order?.poNumber].filter((x): x is string => !!x);

  type Picked = { line: (typeof lines)[number]; supplier: string; purchaser: string | null; rate: number | null; source: string; approve: boolean; master: number | null };
  const picked: Picked[] = [];
  for (const l of lines) {
    const rows = forSection(rates, l.sectionKey);
    const master = rows.find((r) => r.rate_type !== 'QUOTE')?.value ?? rows[0]?.value ?? null;
    const cands: RateCandidate[] = rows.filter((r) => r.supplier).map((r) => ({ supplier: r.supplier!, rate: r.value, on: r.on, score: scoreOf(r.supplier!) }));
    const named = l.orderedToName && ['SUPPLIER', 'LOCAL_PURCHASE'].includes(l.orderedToKind) ? l.orderedToName : null;
    const best = pickSupplier(named ? cands.filter((x) => sameSupplier(x.supplier, named)) : cands, { today, maxAgeDays: c.maxAgeDays, minScore: c.minScore, blocked, preferred: ps.rmRouteSupplier });
    const kg = n(l.wtKg) ?? 0;
    const small = ps.rmSplitMinKg > 0 && kg < ps.rmSplitMinKg;
    const supplier = best?.supplier ?? named ?? (small ? ps.rmSmallLotPurchaser : ps.rmLocalPurchaser);
    const purchaser = best ? null : small ? ps.rmSmallLotPurchaser : ps.rmLocalPurchaser;
    const rate = best?.rate ?? (n(l.orderRate) && l.orderDate && (Date.parse(today) - l.orderDate.getTime()) / 86_400_000 <= c.maxAgeDays ? n(l.orderRate) : null);
    picked.push({ line: l, supplier, purchaser, rate, source: best ? `${best.supplier} ${best.on}` : rate ? 'indent line rate' : 'rate awaited – steel rate enquiry', approve: rate !== null && needsRateApproval(rate, master, c.bandPct), master });
  }
  if (picked.some((p) => p.rate === null)) {
    // No firm rate <= the age limit: the steel rate enquiry asks the regular suppliers (stale families, once per open enquiry).
    const { runRmRateEnquiry } = await import('@/modules/costing/server/rmEnquiry');
    await runRmRateEnquiry('Purchase PO (rate older than limit)').catch(() => null);
  }
  const groups = new Map<string, Picked[]>();
  for (const p of picked) groups.set(p.supplier, [...(groups.get(p.supplier) ?? []), p]);
  for (const [supplier, ps2] of groups) {
    const vendor = await prisma.partyMaster.findFirst({ where: { name: { startsWith: supplier.split(/\s+/)[0], mode: 'insensitive' }, vendorTypes: { isEmpty: false } }, select: { id: true, name: true, emailPo: true, paymentTerms: true } }).catch(() => null);
    const sources = vendor ? ((await prisma.vendorApprovedSource.findMany({ where: { vendorId: vendor.id, active: true }, select: { material: true, makes: true, active: true } }).catch(() => [])) as ApprovedSource[]) : [];
    const awaiting = ps2.some((p) => p.rate === null);
    const approve = ps2.some((p) => p.approve);
    const status = awaiting ? 'RATE_AWAITED' : approve ? 'PENDING_APPROVAL' : 'APPROVED';
    const totalKg = ps2.reduce((a, p) => a + (n(p.line.wtKg) ?? 0), 0);
    const totalValue = ps2.reduce((a, p) => a + (n(p.line.wtKg) ?? 0) * (p.rate ?? 0), 0);
    const delivery = new Date(Date.parse(`${today}T00:00:00Z`) + c.deliveryDays * 86_400_000);
    const po = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw(sql`SELECT pg_advisory_xact_lock(4737001)`);
      const [{ seq }] = await tx.$queryRaw<{ seq: number }[]>(sql`SELECT count(*)::int + 1 AS seq FROM purchase_pos`);
      const poNo = appPoNo(seq, today);
      const [row] = await tx.$queryRaw<{ id: number }[]>(sql`
        INSERT INTO purchase_pos (po_no, indent_id, indent_no, vendor_id, vendor_name, purchaser, status, rate_note, total_kg, total_value, delivery_date, delivery_place, payment_terms, other_terms, to_email, created_by_name)
        VALUES (${poNo}, ${indentId}, ${ind.indentNo}, ${vendor?.id ?? null}, ${vendor?.name ?? supplier}, ${ps2[0].purchaser}, ${status},
          ${ps2.map((p) => `${p.line.sectionKey}: ${p.source}${p.approve ? ` (above master ${p.master})` : ''}`).join('; ').slice(0, 1000)},
          ${totalKg}, ${Math.round(totalValue * 100) / 100}, ${delivery}, ${c.deliveryPlace}, ${vendor?.paymentTerms || c.paymentTerms}, ${c.otherTerms}, ${vendor?.emailPo ?? null}, ${who.name})
        RETURNING id`);
      for (const p of ps2)
        await tx.$executeRaw(sql`INSERT INTO purchase_po_lines (po_id, indent_line_id, section_key, section_label, length_mm, bars, kg, rate, rate_source, makes)
          VALUES (${row.id}, ${p.line.id}, ${p.line.sectionKey}, ${p.line.sectionLabel}, ${p.line.barLengthMm}, ${p.line.orderedBars ?? p.line.bars + p.line.bufferBars}, ${n(p.line.wtKg)}, ${p.rate}, ${p.source.slice(0, 200)}, ${makeText(p.line.sectionLabel ?? p.line.sectionKey, sources)})`);
      // The indent line carries our PO no. as its order ref (the same ref Purchase uses in Tally).
      await tx.rmIndentLine.updateMany({ where: { id: { in: ps2.map((p) => p.line.id) } }, data: { orderRef: poNo, orderedToKind: 'SUPPLIER', orderedToName: vendor?.name ?? supplier, orderDate: new Date(`${today}T00:00:00Z`), vendorId: vendor?.id ?? undefined, deliveryDate: delivery, orderedByName: who.name, orderedAt: new Date() } });
      return { id: row.id, poNo };
    });
    const leak = leaksClient(ps2.map((p) => `${p.line.sectionLabel} ${p.line.forMark ?? ''}`).join(' '), secret);
    if (leak) await log(po.id, 'client_name_check', null, `client / site word "${leak}" found in a line – it is left out of the PO print`, who);
    await log(po.id, 'ALL_FIELDS', 'NONE (New Record)', { poNo: po.poNo, indent: ind.indentNo, supplier: vendor?.name ?? supplier, status, lines: ps2.length, kg: Math.round(totalKg) }, who);
    if (status === 'PENDING_APPROVAL') {
      const { submitForApproval } = await import('@/modules/controls/server/approvalQueue');
      const r = await submitForApproval({ source: 'purchasepo', approvalType: 'PUJA_PURCHASE_PO_RATE', title: `PO ${po.poNo} to ${vendor?.name ?? supplier}: rate above the master`, detail: ps2.filter((p) => p.approve).map((p) => `${p.line.sectionLabel ?? p.line.sectionKey}: Rs ${p.rate}/kg vs master Rs ${p.master}/kg`).join('; '), refTable: 'purchase_pos', refId: po.id, amount: Math.round(totalValue), href: '/purchase/home#app-po' }, { id: who.id ?? 0, name: who.name });
      await prisma.$executeRaw(sql`UPDATE purchase_pos SET approval_item_id = ${r.id} WHERE id = ${po.id}`);
    }
    out.push(`${po.poNo} → ${vendor?.name ?? supplier}: ${ps2.length} line(s), ${Math.round(totalKg)} kg – ${status.replace(/_/g, ' ').toLowerCase()}`);
  }
  return out;
}

// ---------------------------------------------------------------- PDF + send

export async function poForPdf(id: number) {
  const [po] = await prisma.$queryRaw<Record<string, unknown>[]>(sql`SELECT * FROM purchase_pos WHERE id = ${id}`);
  if (!po) throw new UserError('PO not found.');
  const lines = await prisma.$queryRaw<{ section_key: string; section_label: string | null; length_mm: number | null; bars: number | null; kg: number | null; rate: number | null; makes: string | null }[]>(sql`
    SELECT section_key, section_label, length_mm, bars, kg::float AS kg, rate::float AS rate, makes FROM purchase_po_lines WHERE po_id = ${id} ORDER BY id`);
  const c = await cfg();
  return { po, lines, cfg: c };
}

export async function poPdfBytes(id: number): Promise<{ bytes: Uint8Array; fileName: string }> {
  const { po, lines, cfg: c } = await poForPdf(id);
  const { buildAppPoPdf } = await import('@/lib/purchase/appPoPdf');
  const bytes = await buildAppPoPdf({
    poNo: String(po.po_no),
    date: (po.created_at as Date).toISOString().slice(0, 10),
    vendor: String(po.vendor_name),
    indentNo: po.indent_no ? String(po.indent_no) : null,
    deliveryDate: po.delivery_date ? (po.delivery_date as Date).toISOString().slice(0, 10) : null,
    lines: lines.map((l) => ({ section: l.section_label ?? l.section_key, lengthMm: l.length_mm, bars: l.bars, kg: l.kg, rate: l.rate, makes: l.makes })),
    toleranceText: c.toleranceText,
    deliveryPlace: String(po.delivery_place ?? c.deliveryPlace),
    paymentTerms: String(po.payment_terms ?? c.paymentTerms),
    otherTerms: String(po.other_terms ?? ''),
  });
  return { bytes, fileName: `${String(po.po_no).replace(/[^A-Za-z0-9-]+/g, '_')}.pdf` };
}

/** Sends an APPROVED PO from Puja's Laser mailbox (switch off / no mail / test = "would send", logged). */
export async function sendPo(id: number, who: Who): Promise<string> {
  const [po] = await prisma.$queryRaw<{ id: number; po_no: string; status: string; vendor_name: string; to_email: string | null; approval_item_id: number | null }[]>(sql`SELECT id, po_no, status, vendor_name, to_email, approval_item_id FROM purchase_pos WHERE id = ${id}`);
  if (!po) throw new UserError('PO not found.');
  if (po.status === 'PENDING_APPROVAL') {
    const { queueItemDecision } = await import('@/modules/controls/server/approvalQueue');
    const d = await queueItemDecision('purchasepo', 'purchase_pos', id);
    if (d?.status === 'APPROVED') await prisma.$executeRaw(sql`UPDATE purchase_pos SET status = 'APPROVED' WHERE id = ${id}`);
    else if (d?.status === 'REJECTED') {
      await prisma.$executeRaw(sql`UPDATE purchase_pos SET status = 'CANCELLED', send_note = ${`rate rejected: ${d.remark ?? ''}`} WHERE id = ${id}`);
      return `${po.po_no}: rate rejected – PO cancelled`;
    } else return `${po.po_no}: waiting for Puja's approval (via Arpan)`;
  } else if (po.status !== 'APPROVED') return `${po.po_no}: ${po.status.toLowerCase()} – not sent`;
  const c = await cfg();
  // Puja 25-12-2026: the vendor master's PO mail is read again at send time (filled after the PO was made).
  if (!po.to_email) {
    const [v] = await prisma.$queryRaw<{ email_po: string | null }[]>(sql`SELECT pm.email_po FROM purchase_pos p JOIN party_master pm ON pm.id = p.vendor_id WHERE p.id = ${id}`).catch(() => []);
    if (v?.email_po) {
      await prisma.$executeRaw(sql`UPDATE purchase_pos SET to_email = ${v.email_po}, updated_at = now() WHERE id = ${id}`);
      po.to_email = v.email_po;
    } else if (c.autoSend) {
      const open = await prisma.adminTask.findFirst({ where: { source: 'VENDOR_PO_EMAIL', refTable: 'purchase_pos', refId: id, status: 'OPEN' }, select: { id: true } });
      if (!open)
        await prisma.adminTask.create({ data: { title: `${po.po_no}: add the PO mail of ${po.vendor_name} in the vendor master`, details: 'The PO is approved and auto-send is on, but the supplier has no PO email in the vendor master, so it was not mailed. Add the email (Vendor master) – the PO goes on the next run.', assignedToName: 'Purchase', source: 'VENDOR_PO_EMAIL', refTable: 'purchase_pos', refId: id, createdByName: 'system' } });
    }
  }
  const why = !c.autoSend ? 'PURCHASE_PO_AUTOSEND off' : !po.to_email ? 'no PO mail of the supplier in the vendor master' : process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test' ? 'test' : null;
  const { n8nConfigured, callN8n } = await import('@/lib/n8n');
  if (why || !n8nConfigured()) {
    await prisma.$executeRaw(sql`UPDATE purchase_pos SET send_status = 'WOULD_SEND', send_note = ${why ?? 'n8n not set up'}, updated_at = now() WHERE id = ${id}`);
    await log(id, 'send_status', null, `would send – ${why ?? 'n8n not set up'}`, who);
    return `${po.po_no}: would send (${why ?? 'n8n not set up'})`;
  }
  const { bytes, fileName } = await poPdfBytes(id);
  const body = `Dear Sir / Madam,\n\nPlease find attached our Purchase Order ${po.po_no}. Kindly acknowledge it within 1 day with your dispatch date, quote our PO no. on the invoice, challan and e-way bill, and send the mill TC with every lot.\n\nRegards,\nPuja Agarwal\nCeebuild Company Private Limited`;
  try {
    const res = await callN8n<{ ok?: boolean; messageId?: string; threadId?: string; error?: string }>(
      'ceebuild-send-mail-laser',
      { from: 'puja.agarwal@laserpowerinfra.com', mailbox: 'laser', to: po.to_email!.split(/[,;\s]+/).filter(Boolean), cc: '', subject: `Purchase Order ${po.po_no} – Ceebuild Company`, body, attachments: [{ fileName, mimeType: 'application/pdf', base64: Buffer.from(bytes).toString('base64') }], ref: { kind: 'PURCHASE_PO', poId: id } },
      AbortSignal.timeout(120_000),
    );
    if (!res || res.ok === false) throw new Error(res?.error || 'n8n did not send');
    await prisma.$executeRaw(sql`UPDATE purchase_pos SET status = 'SENT', send_status = 'SENT', sent_at = now(), thread_id = ${res.threadId ?? null}, message_id = ${res.messageId ?? null}, updated_at = now() WHERE id = ${id}`);
    await log(id, 'send_status', null, `SENT to ${po.to_email}`, who);
    return `${po.po_no}: sent to ${po.vendor_name}`;
  } catch (e) {
    await prisma.$executeRaw(sql`UPDATE purchase_pos SET send_status = 'FAILED', send_note = ${(e as Error).message.slice(0, 500)} WHERE id = ${id}`);
    return `${po.po_no}: not sent – ${(e as Error).message.slice(0, 200)}`;
  }
}

/** Supplier acknowledged (hand entry or n8n): ack date + promised delivery date (also on the indent for the cockpit). */
export async function markAck(id: number, promisedOn: string | null, who: Who): Promise<string> {
  if (promisedOn && !/^\d{4}-\d{2}-\d{2}$/.test(promisedOn)) throw new UserError('Promised date as yyyy-mm-dd.');
  const [po] = await prisma.$queryRaw<{ po_no: string; indent_id: number | null; status: string }[]>(sql`SELECT po_no, indent_id, status FROM purchase_pos WHERE id = ${id}`);
  if (!po) throw new UserError('PO not found.');
  await prisma.$executeRaw(sql`UPDATE purchase_pos SET ack_on = ${new Date(`${todayIst()}T00:00:00Z`)}, promised_on = ${promisedOn ? new Date(`${promisedOn}T00:00:00Z`) : null}, status = CASE WHEN status IN ('SENT','APPROVED') THEN 'ACKNOWLEDGED' ELSE status END, updated_at = now() WHERE id = ${id}`);
  if (promisedOn && po.indent_id) await prisma.rmIndent.update({ where: { id: po.indent_id }, data: { supplierPromisedDate: new Date(`${promisedOn}T00:00:00Z`) } }).catch(() => null);
  await log(id, 'ack', null, `acknowledged; promised ${promisedOn ?? '–'}`, who);
  return `${po.po_no}: acknowledged${promisedOn ? `, promised ${promisedOn}` : ''}`;
}

// ---------------------------------------------------------------- daily job

async function personMobile(name: string | null): Promise<string | null> {
  if (!name) return null;
  const p = await prisma.person.findFirst({ where: { name: { startsWith: name.split(/\s+/)[0], mode: 'insensitive' }, status: 'ACTIVE' }, select: { whatsapp: true, mobile: true } }).catch(() => null);
  return p?.whatsapp?.trim() || p?.mobile?.trim() || null;
}

async function followupMail(po: { id: number; po_no: string; to_email: string | null; thread_id: string | null }, text: string, autoSend: boolean): Promise<string> {
  if (!autoSend || !po.to_email || process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test') return 'would send';
  const { n8nConfigured, callN8n } = await import('@/lib/n8n');
  if (!n8nConfigured()) return 'would send (n8n not set up)';
  const res = await callN8n<{ ok?: boolean; error?: string }>('ceebuild-send-mail-laser', { from: 'puja.agarwal@laserpowerinfra.com', mailbox: 'laser', to: po.to_email.split(/[,;\s]+/).filter(Boolean), cc: '', subject: `Re: Purchase Order ${po.po_no} – Ceebuild Company`, body: text, threadId: po.thread_id, ref: { kind: 'PURCHASE_PO_FOLLOWUP', poId: po.id } }, AbortSignal.timeout(60_000)).catch((e: Error) => ({ ok: false, error: e.message }));
  return res?.ok === false ? `failed: ${res.error}` : 'sent';
}

/** Hourly job `purchase-po-daily`: POs for issued indents, approvals decided → send, Tally link, supplier follow-up. */
export async function runPurchasePoDaily(who: Who = { id: null, name: 'Scheduler (automatic)' }) {
  const out = { made: [] as string[], sent: [] as string[], linked: 0, flagged: 0, followups: [] as string[] };
  const c = await cfg();
  // 1. Issued indents (last 60 days) with lines not on an app PO.
  const inds = await prisma.$queryRaw<{ id: number }[]>(sql`
    SELECT i.id FROM rm_indents i WHERE i.status = 'ISSUED' AND i.issued_at > now() - interval '60 days'
      AND EXISTS (SELECT 1 FROM rm_indent_lines l WHERE l.indent_id = i.id AND l.ordered_to_kind <> 'STOCK'
        AND NOT EXISTS (SELECT 1 FROM purchase_po_lines pl JOIN purchase_pos p ON p.id = pl.po_id WHERE pl.indent_line_id = l.id AND p.status <> 'CANCELLED'))`).catch(() => []);
  for (const i of inds) out.made.push(...(await makePosForIndent(i.id, who).catch((e: Error) => [`indent ${i.id}: ${e.message}`])));
  // 2. Approved (or decided) POs not sent yet.
  const toSend = await prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM purchase_pos WHERE status IN ('APPROVED','PENDING_APPROVAL') AND coalesce(send_status, '') <> 'SENT'`).catch(() => []);
  for (const p of toSend) out.sent.push(await sendPo(p.id, who).catch((e: Error) => `PO ${p.id}: ${e.message}`));
  // 3. Tally link by the same PO no.; not in Tally within the days = flag to Purchase (once).
  const open = await prisma.$queryRaw<{ id: number; po_no: string; created_at: Date; purchaser: string | null }[]>(sql`SELECT id, po_no, created_at, purchaser FROM purchase_pos WHERE tally_voucher_no IS NULL AND status NOT IN ('CANCELLED','RATE_AWAITED','PENDING_APPROVAL')`).catch(() => []);
  if (open.length) {
    const tl = await prisma.$queryRaw<{ voucher_no: string | null; order_ref: string | null }[]>(sql`SELECT DISTINCT voucher_no, order_ref FROM tl_po_lines WHERE voucher_date > now() - interval '120 days'`).catch(() => []);
    const byKey = new Map<string, string>();
    for (const t of tl) for (const k of [t.voucher_no, t.order_ref]) if (k) byKey.set(poRefKey(k), t.voucher_no ?? k);
    for (const p of open) {
      const v = byKey.get(poRefKey(p.po_no));
      if (v) {
        await prisma.$executeRaw(sql`UPDATE purchase_pos SET tally_voucher_no = ${v}, tally_linked_at = now() WHERE id = ${p.id}`);
        await log(p.id, 'tally_voucher_no', null, `linked to Tally PO ${v}`, who);
        out.linked++;
      } else if ((Date.now() - p.created_at.getTime()) / 86_400_000 >= c.tallyDays) {
        const r = await prisma.$executeRaw(sql`UPDATE purchase_pos SET tally_flagged_at = now() WHERE id = ${p.id} AND tally_flagged_at IS NULL`);
        if (r) {
          await prisma.adminTask.create({ data: { title: `PO ${p.po_no}: not in Tally yet – make the Tally PO with the same PO no.`, details: `Our PO ${p.po_no} was made ${p.created_at.toISOString().slice(0, 10)}; no Tally PO with this no. after ${c.tallyDays} day(s).`, status: 'OPEN', source: 'PURCHASE_PO_TALLY', refTable: 'purchase_pos', refId: p.id, createdByName: who.name } }).catch(() => null);
          out.flagged++;
        }
      }
    }
  }
  // 4. Supplier follow-up.
  const now = ist();
  const today = todayIst();
  const live = await prisma.$queryRaw<{ id: number; po_no: string; vendor_name: string; vendor_id: number | null; purchaser: string | null; to_email: string | null; thread_id: string | null; sent_at: Date | null; ack_on: Date | null; promised_on: Date | null; indent_id: number | null; total_kg: number | null }[]>(sql`
    SELECT id, po_no, vendor_name, vendor_id, purchaser, to_email, thread_id, sent_at, ack_on, promised_on, indent_id, total_kg::float AS total_kg
    FROM purchase_pos WHERE status IN ('SENT','ACKNOWLEDGED') AND closed_at IS NULL`).catch(() => []);
  const { waQueue } = await import('@/lib/wa/outbox');
  for (const p of live) {
    const rkg = p.indent_id ? (await prisma.$queryRaw<{ kg: number | null }[]>(sql`SELECT sum(l.wt_kg)::float AS kg FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id WHERE r.indent_id = ${p.indent_id}`))[0]?.kg ?? 0 : 0;
    const full = !!p.total_kg && rkg >= p.total_kg * 0.98;
    if (full) {
      await prisma.$executeRaw(sql`UPDATE purchase_pos SET status = 'CLOSED', closed_at = now() WHERE id = ${p.id}`);
      continue;
    }
    const done = new Set((await prisma.$queryRaw<{ step: string; day: Date }[]>(sql`SELECT step, day FROM purchase_po_followups WHERE po_id = ${p.id}`)).flatMap((r) => [r.step, `${r.step}:${r.day.toISOString().slice(0, 10)}`]));
    const steps = dueFollowups({ today, hourIst: now.getUTCHours(), sentOn: p.sent_at ? new Date(p.sent_at.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10) : null, ackOn: p.ack_on?.toISOString().slice(0, 10) ?? null, promisedOn: p.promised_on?.toISOString().slice(0, 10) ?? null, fullyReceived: full, done }, c.follow);
    const vendor = p.vendor_id ? await prisma.partyMaster.findUnique({ where: { id: p.vendor_id }, select: { whatsapp: true, mobile: true } }).catch(() => null) : null;
    const vMobile = vendor?.whatsapp || vendor?.mobile || null;
    for (const step of steps) {
      const note = await doStep(step, p, vMobile, c.autoSend, waQueue);
      await prisma.$executeRaw(sql`INSERT INTO purchase_po_followups (po_id, step, day, channel, status, note) VALUES (${p.id}, ${step}, ${new Date(`${today}T00:00:00Z`)}, ${note.channel}, ${note.status}, ${note.text.slice(0, 1000)}) ON CONFLICT (po_id, step, day) DO NOTHING`);
      out.followups.push(`${p.po_no} ${step}: ${note.status}`);
    }
  }
  return out;
}

async function doStep(
  step: PoFollowupStep,
  p: { id: number; po_no: string; vendor_name: string; purchaser: string | null; to_email: string | null; thread_id: string | null; promised_on: Date | null },
  vMobile: string | null,
  autoSend: boolean,
  waQueue: (to: (string | null)[], text: string, o: { kind: string; toName?: string | null; refTable?: string | null; refId?: number | null }) => Promise<unknown>,
): Promise<{ channel: string; status: string; text: string }> {
  const promised = p.promised_on?.toISOString().slice(0, 10) ?? '–';
  const wa = async (to: string | null, name: string, text: string) => (to && autoSend ? (await waQueue([to], text, { kind: 'PURCHASE_PO', toName: name, refTable: 'purchase_pos', refId: p.id }), 'queued') : 'would send');
  if (step === 'ACK_REMIND') {
    const text = `Dear Sir / Madam, kindly acknowledge our Purchase Order ${p.po_no} sent yesterday and confirm your dispatch date. – Ceebuild Company`;
    return { channel: 'mail+whatsapp', status: `${await followupMail(p, text, autoSend)} / ${await wa(vMobile, p.vendor_name, text)}`, text };
  }
  if (step === 'PRE_DISPATCH') {
    const text = `Dear Sir / Madam, against our PO ${p.po_no} (delivery ${promised}) please confirm the dispatch date and vehicle no., and send the mill TC copy in advance. – Ceebuild Company`;
    return { channel: 'mail+whatsapp', status: `${await followupMail(p, text, autoSend)} / ${await wa(vMobile, p.vendor_name, text)}`, text };
  }
  if (step === 'LATE_DAILY') {
    const text = `Dear Sir / Madam, material against our PO ${p.po_no} was due on ${promised} and has not reached us. Please dispatch at once and share the vehicle details. – Ceebuild Company`;
    return { channel: 'mail+whatsapp', status: `${await followupMail(p, text, autoSend)} / ${await wa(vMobile, p.vendor_name, text)}`, text };
  }
  if (step === 'CALL_PURCHASE') {
    const who = p.purchaser || (await getPlanSettings()).rmLocalPurchaser;
    const text = `PO ${p.po_no} to ${p.vendor_name}: material due ${promised}, still not received. Please call the supplier today and update the dispatch date in the app.`;
    return { channel: 'whatsapp', status: await wa(await personMobile(who), who, text), text };
  }
  // ESCALATE – to Puja via Arpan, with other suppliers quoting the same sections.
  const alt = await prisma.$queryRaw<{ supplier: string }[]>(sql`
    SELECT DISTINCT r.supplier FROM cost_rates r JOIN purchase_po_lines l ON upper(r.subject) = upper(l.section_key)
    WHERE l.po_id = ${p.id} AND r.kind = 'RM_RATE' AND r.supplier IS NOT NULL AND r.effective_from > now() - interval '60 days'`).catch(() => []);
  const others = alt.map((a) => a.supplier).filter((s) => !sameSupplier(s, p.vendor_name));
  const { submitForApproval } = await import('@/modules/controls/server/approvalQueue');
  await submitForApproval({ source: 'purchasepo', approvalType: 'PUJA_PURCHASE_PO_LATE', title: `PO ${p.po_no} to ${p.vendor_name}: 5+ days late (due ${promised})`, detail: `Approve = keep waiting for ${p.vendor_name}; Return = order the balance elsewhere. Other suppliers quoting these sections: ${others.join(', ') || 'none on record'}.`, refTable: 'purchase_po_late', refId: p.id, href: '/purchase/home#app-po' }, { id: 0, name: 'Purchase PO follow-up' });
  return { channel: 'approval', status: 'to Puja via Arpan', text: `escalated; alternates: ${others.join(', ') || 'none'}` };
}

/** Purchase home panel. */
export async function appPoPanel() {
  return prisma.$queryRaw<{ id: number; po_no: string; indent_no: string | null; vendor_name: string; status: string; send_status: string | null; send_note: string | null; total_kg: number | null; total_value: number | null; promised_on: Date | null; tally_voucher_no: string | null; created_at: Date }[]>(sql`
    SELECT id, po_no, indent_no, vendor_name, status, send_status, send_note, total_kg::float AS total_kg, total_value::float AS total_value, promised_on, tally_voucher_no, created_at
    FROM purchase_pos WHERE status <> 'CANCELLED' AND (closed_at IS NULL OR closed_at > now() - interval '15 days') ORDER BY id DESC LIMIT 100`).catch(() => null);
}

export async function runForUser(user: AuthUser) {
  return runPurchasePoDaily({ id: user.id, name: user.name });
}
