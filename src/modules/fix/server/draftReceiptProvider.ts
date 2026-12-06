import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import type { FixModel } from '@/lib/fix/core';
import { fixStates, saveFix } from './records';
import type { FixInput, FixProvider } from './types';

// Receipts on Draft indents (Puja 06-12-2026, fix list 18: receipts were entered against the Draft indents IND-2-2 /
// IND-2-3 of Lanarsy). New receipts on a Draft indent are refused ("Issue the indent first"); the ones already in are
// listed here, never deleted. The flag clears by itself once the indent is issued; "Keep as is" needs a reason and
// waits for Admin. Row key = "r<receipt id>".

export const DRAFT_RCPT_LIST = 'rcptdraft';
const BACK = '/purchase/home#draft-receipts';
const dmy = (d: Date | null) => (d ? d.toISOString().slice(0, 10).split('-').reverse().join('-') : '–');

export interface DraftReceiptRow {
  key: string;
  receiptId: number;
  receiptNo: string;
  date: string;
  supplier: string | null;
  orderId: number;
  poNumber: string;
  indents: string[];
  lots: number;
  kg: number;
  state: string | null;
  fixHref: string;
}

export const draftReceiptFixHref = (key: string) => `/fix?list=${DRAFT_RCPT_LIST}&k=${encodeURIComponent(key)}&back=${encodeURIComponent(BACK)}`;

/** Receipts whose indent (or the indent of a lot's line) is still a Draft. */
export async function receiptsOnDraftIndents(): Promise<DraftReceiptRow[]> {
  // Lots received on a line of a Draft indent (the lot has no relation to its line – raw SQL).
  const viaLine = await prisma.$queryRaw<{ receipt_id: number; indent_no: string }[]>`
    SELECT DISTINCT l.receipt_id, i.indent_no FROM rm_receipt_lots l JOIN rm_indent_lines il ON il.id = l.indent_line_id JOIN rm_indents i ON i.id = il.indent_id WHERE i.status = 'DRAFT'`.catch(() => []);
  const lineIndents = new Map<number, string[]>();
  for (const v of viaLine) lineIndents.set(v.receipt_id, [...(lineIndents.get(v.receipt_id) ?? []), v.indent_no]);
  const rs = await prisma.rmReceipt.findMany({
    where: { OR: [{ indent: { status: 'DRAFT' } }, { id: { in: [...lineIndents.keys()] } }] },
    orderBy: { receiptDate: 'desc' },
    select: { id: true, receiptNo: true, receiptDate: true, supplier: true, orderId: true, order: { select: { poNumber: true } }, indent: { select: { indentNo: true, status: true } }, lots: { select: { wtKg: true } } },
  });
  const states = await fixStates(DRAFT_RCPT_LIST);
  return rs.map((r) => {
    const key = `r${r.id}`;
    const st = states.get(key);
    const indents = [...new Set([r.indent?.status === 'DRAFT' ? r.indent.indentNo : null, ...(lineIndents.get(r.id) ?? [])].filter((x): x is string => !!x))];
    return { key, receiptId: r.id, receiptNo: r.receiptNo, date: dmy(r.receiptDate), supplier: r.supplier, orderId: r.orderId, poNumber: r.order.poNumber, indents, lots: r.lots.length, kg: Math.round(r.lots.reduce((t, l) => t + (l.wtKg === null ? 0 : Number(l.wtKg)), 0)), state: st ? `${st.state === 'CLOSED' ? 'Kept' : st.state === 'WAITING_ADMIN' ? 'Waiting for Admin' : st.state}: ${st.text}` : null, fixHref: draftReceiptFixHref(key) };
  });
}

async function load(rowKey: string): Promise<FixModel | null> {
  const id = Number(rowKey.replace(/^r/, ''));
  const row = Number.isInteger(id) ? (await receiptsOnDraftIndents()).find((r) => r.receiptId === id) : null;
  if (!row) return null;
  return {
    listKey: DRAFT_RCPT_LIST,
    rowKey,
    title: `Receipt ${row.receiptNo} on Draft indent ${row.indents.join(', ')}`,
    owner: 'Purchase',
    whatsWrong: `Material was received against ${row.indents.join(', ')} while the indent is still a Draft. Issue the indent (the flag then clears by itself), or keep it as is with a reason.`,
    facts: [
      { label: 'Receipt', value: `${row.receiptNo} dt ${row.date}` },
      { label: 'Supplier', value: row.supplier ?? '–' },
      { label: 'Order', value: row.poNumber },
      { label: 'Draft indent', value: row.indents.join(', ') },
      { label: 'Lots / kg', value: `${row.lots} lot(s) · ${row.kg.toLocaleString('en-IN')} kg` },
    ],
    suggestions: [],
    creates: [{ label: 'Open the indent and issue it', href: `/orders/${row.orderId}?tab=indent`, note: 'Issue the Draft indent – the receipt then stands against an issued indent.' }],
    notApplicable: { label: 'Keep as is', ruleOk: false, ruleNote: 'A receipt on a Draft indent is against the rule – Admin decides.', placeholder: 'Why the receipt stays on the Draft indent' },
    state: (await fixStates(DRAFT_RCPT_LIST)).get(rowKey),
    back: BACK,
  };
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  const row = await load(rowKey);
  if (!row) throw new UserError('This receipt is no longer on a Draft indent.');
  if (input.kind === 'na') {
    if (!input.reason) throw new UserError('Give the reason.');
    await saveFix({ listKey: DRAFT_RCPT_LIST, rowKey, action: 'NOT_APPLICABLE', ruleOk: false, ruleNote: 'Receipt kept on a Draft indent', reason: input.reason, targetLabel: row.title, owner: 'Purchase' }, user);
    return 'Sent to Admin: keep the receipt on the Draft indent.';
  }
  throw new UserError('Issue the indent (link above), or Keep as is with a reason.');
}

export const draftReceiptProvider: FixProvider = {
  listKey: DRAFT_RCPT_LIST,
  title: 'Receipts on Draft indents',
  caps: ['purchase.edit', 'receipt.edit'],
  load,
  apply,
};
