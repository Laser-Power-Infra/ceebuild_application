import 'server-only';
import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { TALLY_FROM_DATE } from '@/lib/finance/tally';
import { kgOfQty } from '@/lib/finance/takeover';
import { findDocKey } from '@/lib/finance/docMatch';
import { categoryLabel, genericFamily, saleItems, type PackingRow, type SaleItemLine } from '@/lib/fix/genericSteel';
import { tallyHref } from '@/modules/finance/server/tally';
import { fixStates, saveFix } from './records';
import type { FixModel } from '@/lib/fix/core';
import type { FixInput, FixProvider } from './types';

// Tally sales vouchers with a generic steel item ("MS FLAT", "MS Angle" …), Puja 06-12-2026: routed like purchases –
// app invoice (same no., else the number part within 7 days, or linked by hand) -> dispatch / DI -> packing & weight
// list -> order item / drawing. Fabricated items map to their order item / drawing, never to a raw section size.
// Scrap sales are by weight only (no size). Nothing found = "Size pending" with Billing / Dispatch, still in MT totals.

export const SALE_MAP_MIGRATION = '20261208170000_tally_sale_map';
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const num = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const kgTxt = (n: number) => `${Math.round(n).toLocaleString('en-IN')} kg`;
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');

export interface SaleSizeRow {
  key: string;
  firstId: string;
  voucherNo: string | null;
  date: string;
  party: string | null;
  item: string;
  category: string;
  kg: number;
  href: string;
  status: 'FOUND' | 'PENDING';
  invoice: { id: number; no: string; orderId: number; po: string; linked: boolean } | null;
  source: 'PACKING' | 'ORDER' | null;
  how: string;
  lines: SaleItemLine[];
}

export const saleSizeView = cache(async (): Promise<{ migrated: boolean; rows: SaleSizeRow[]; kg: number; pendingKg: number }> => {
  const sales = await prisma.tlSales
    .findMany({ where: { voucherDate: { gte: new Date(TALLY_FROM_DATE) } }, select: { id: true, guid: true, voucherNo: true, voucherDate: true, voucherType: true, partyName: true, itemName: true, qty: true, uom: true }, orderBy: { voucherDate: 'asc' } })
    .catch(() => []);
  const byGuid = new Map<string, { firstId: bigint; voucherNo: string | null; date: string; party: string | null; items: Set<string>; family: string; kg: number }>();
  for (const s of sales) {
    if (/credit/i.test(s.voucherType ?? '')) continue;
    const fam = genericFamily(s.itemName);
    if (!fam) continue;
    const c = byGuid.get(s.guid) ?? { firstId: s.id, voucherNo: s.voucherNo, date: ymd(s.voucherDate)!, party: s.partyName, items: new Set<string>(), family: fam, kg: 0 };
    c.items.add(s.itemName!);
    c.kg += kgOfQty(s.qty == null ? null : Number(s.qty), s.uom) ?? 0;
    byGuid.set(s.guid, c);
  }
  const links = await prisma.$queryRaw<{ guid: string; invoice_id: number }[]>`SELECT tl_sales_guid AS guid, invoice_id FROM tally_sale_map`.catch(() => null);
  if (!byGuid.size) return { migrated: links !== null, rows: [], kg: 0, pendingKg: 0 };
  const linkOf = new Map((links ?? []).map((l) => [l.guid, Number(l.invoice_id)]));
  const invoices = await prisma.invoice.findMany({ select: { id: true, invoiceNo: true, invoiceDate: true, orderId: true, dispatchId: true, order: { select: { poNumber: true } } } });
  const invById = new Map(invoices.map((i) => [i.id, i]));
  const cands = invoices.map((i) => ({ key: String(i.id), no: i.invoiceNo, date: ymd(i.invoiceDate) }));

  const matched = new Map<string, { inv: (typeof invoices)[number]; linked: boolean }>();
  for (const [guid, v] of byGuid) {
    const lid = linkOf.get(guid);
    let inv = lid ? invById.get(lid) : undefined;
    if (!inv) {
      const k = findDocKey(v.voucherNo, v.date, cands, new Set());
      inv = k ? invById.get(Number(k.key)) : undefined;
    }
    if (inv) matched.set(guid, { inv, linked: !!lid && inv.id === lid });
  }

  // Packing & weight lists of the matched invoices: by the invoice's dispatch, else the dispatch's DI.
  const dispIds = [...new Set([...matched.values()].map((m) => m.inv.dispatchId).filter((x): x is number => !!x))];
  const disps = dispIds.length ? await prisma.dispatch.findMany({ where: { id: { in: dispIds } }, select: { id: true, diId: true } }) : [];
  const diOf = new Map(disps.map((d) => [d.id, d.diId]));
  const diIds = [...new Set(disps.map((d) => d.diId).filter((x): x is number => !!x))];
  const pls =
    dispIds.length || diIds.length
      ? await prisma.packingList
          .findMany({
            where: { OR: [{ dispatchId: { in: dispIds } }, { diId: { in: diIds } }] },
            select: { dispatchId: true, diId: true, lines: { select: { drawingNo: true, markNo: true, partNo: true, pieces: true, unitWtKg: true, blackKg: true, galvKg: true } } },
          })
          .catch(() => [])
      : [];
  const orderIds = [...new Set([...matched.values()].map((m) => m.inv.orderId))];
  const oLines = orderIds.length ? await prisma.orderLine.findMany({ where: { orderId: { in: orderIds } }, select: { orderId: true, itemName: true, ourItemName: true, qty: true, weightPerPiece: true } }).catch(() => []) : [];

  const rows: SaleSizeRow[] = [];
  for (const [guid, v] of byGuid) {
    const m = matched.get(guid);
    const base = { key: guid, firstId: String(v.firstId), voucherNo: v.voucherNo, date: v.date, party: v.party, item: [...v.items].join(', '), category: categoryLabel(v.family), kg: v.kg, href: tallyHref('tl_sales', v.firstId) };
    if (!m) {
      rows.push({ ...base, status: 'PENDING', invoice: null, source: null, how: 'No app invoice with this no. – Billing / Dispatch links the invoice or enters it', lines: [] });
      continue;
    }
    const di = m.inv.dispatchId ? diOf.get(m.inv.dispatchId) : null;
    const pl = pls.filter((p) => (m.inv.dispatchId && p.dispatchId === m.inv.dispatchId) || (!!di && p.diId === di));
    const packing: PackingRow[] = pl.flatMap((p) =>
      p.lines.map((l) => ({ drawingNo: l.drawingNo, markNo: l.markNo, partNo: l.partNo, kg: Number(l.galvKg ?? l.blackKg ?? 0) || Number(l.unitWtKg ?? 0) * l.pieces })),
    );
    const items = oLines
      .filter((o) => o.orderId === m.inv.orderId)
      .map((o) => {
        const q = num(o.qty);
        const w = num(o.weightPerPiece);
        return { name: o.ourItemName || o.itemName || 'item', kg: q && w ? q * w : null };
      });
    const r = saleItems(v.kg, `PO ${m.inv.order.poNumber}`, packing, items);
    rows.push({
      ...base,
      status: 'FOUND',
      invoice: { id: m.inv.id, no: m.inv.invoiceNo, orderId: m.inv.orderId, po: m.inv.order.poNumber, linked: m.linked },
      source: r.source,
      how: `Invoice ${m.inv.invoiceNo}${m.linked ? ' (linked by hand)' : ''} → ${r.source === 'PACKING' ? 'packing & weight list' : 'order items'}`,
      lines: r.lines,
    });
  }
  return { migrated: links !== null, rows, kg: rows.reduce((t, r) => t + r.kg, 0), pendingKg: rows.filter((r) => r.status === 'PENDING').reduce((t, r) => t + r.kg, 0) };
});

// ------------------------------------------------------------------ Fix screen (Billing / Dispatch)

export const ssizeRowKey = (guid: string) => `ts:${guid}`;

async function load(rowKey: string): Promise<FixModel | null> {
  const v = await saleSizeView();
  const r = v.rows.find((x) => ssizeRowKey(x.key) === rowKey);
  if (!r) return null;
  const near = await prisma.invoice.findMany({
    where: { invoiceDate: { gte: new Date(Date.parse(r.date) - 30 * 86_400_000), lte: new Date(Date.parse(r.date) + 30 * 86_400_000) } },
    select: { id: true, invoiceNo: true, invoiceDate: true, wtKg: true, order: { select: { poNumber: true } } },
    orderBy: { invoiceDate: 'asc' },
  });
  return {
    listKey: 'ssize',
    rowKey,
    title: `Sale of a generic steel item – order item / drawing (${r.category})`,
    owner: 'Billing / Dispatch',
    whatsWrong:
      r.status === 'FOUND'
        ? `Mapped: ${r.lines.map((l) => `${l.label} ${kgTxt(l.kg)}`).join(' + ')} – ${r.how}.`
        : `Tally sale "${r.item}" names no item. ${r.how}. The kg is already counted in the MT totals.`,
    facts: [
      { label: 'Category (auto)', value: r.category },
      { label: 'Tally voucher', value: `${r.voucherNo ?? '?'} · ${dmy(r.date)}` },
      { label: 'Party', value: r.party ?? 'not given' },
      { label: 'Tally item', value: r.item },
      { label: 'Quantity', value: kgTxt(r.kg) },
    ],
    suggestions: [],
    creates: [{ label: 'Enter the invoice / dispatch', href: '/billing', note: 'If the sale is not in the app yet, Billing enters it; the voucher maps by itself when the no. matches.' }],
    state: (await fixStates('ssize')).get(rowKey),
    back: '/billing',
    map: {
      label: 'App invoice of this Tally sale',
      options: near.map((i) => ({ value: String(i.id), label: `${i.invoiceNo} · ${dmy(ymd(i.invoiceDate))} · PO ${i.order.poNumber}${i.wtKg ? ` · ${kgTxt(Number(i.wtKg))}` : ''}` })),
      suggested: r.invoice ? String(r.invoice.id) : null,
      suggestedBy: r.invoice ? 'rule' : null,
      help: 'The item is then read from the dispatch / DI and its packing & weight list (order item / drawing). Invoices dated within 30 days are offered.',
    },
  };
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  const v = await saleSizeView();
  const r = v.rows.find((x) => ssizeRowKey(x.key) === rowKey);
  if (!r) throw new UserError('This sale is no longer in the list.');
  if (input.kind !== 'map') throw new UserError('Choose the app invoice.');
  const id = Number(input.value);
  const inv = Number.isInteger(id) ? await prisma.invoice.findUnique({ where: { id }, select: { id: true, invoiceNo: true } }) : null;
  if (!inv) throw new UserError('Invoice not found.');
  const ok = await prisma.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('tally_sale_map')::text AS t`.catch(() => [{ t: null }]);
  if (!ok[0]?.t) throw new UserError(`Linking needs migration ${SALE_MAP_MIGRATION} on the server.`);
  await prisma.$executeRaw`INSERT INTO tally_sale_map (tl_sales_guid, invoice_id, set_by_name) VALUES (${r.key}, ${inv.id}, ${user.name})
    ON CONFLICT (tl_sales_guid) DO UPDATE SET invoice_id = EXCLUDED.invoice_id, set_by_name = EXCLUDED.set_by_name, set_at = now()`;
  await prisma.editLog.create({
    data: { tableName: 'tally_sale_map', recordId: Number(r.firstId), fieldName: 'invoice', oldValue: r.invoice?.no ?? null, newValue: `Tally ${r.voucherNo ?? '?'} → invoice ${inv.invoiceNo}`, ...auditUser(user) },
  });
  await saveFix({ listKey: 'ssize', rowKey, action: 'MAP', ruleOk: true, targetLabel: `Invoice ${inv.invoiceNo}`, owner: 'Billing / Dispatch' }, user);
  return `Linked to invoice ${inv.invoiceNo} – the item is read from its dispatch and packing list.`;
}

export const ssizeProvider: FixProvider = {
  listKey: 'ssize',
  title: 'Sales of generic steel items – order item / drawing',
  caps: ['billing.edit', 'dispatch.edit'],
  load,
  apply,
};
