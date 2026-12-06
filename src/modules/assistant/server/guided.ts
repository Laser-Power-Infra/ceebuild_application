import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { QUESTION_BY_KEY, type QuestionKey } from '@/lib/assistant/questions';
import type { GuidedAnswer } from '@/lib/assistant/types';

/**
 * Guided mode (no AI): the fixed, parameterised, read-only database query behind each quick question.
 * The same functions are Claude's tools in AI mode. Role / department checks happen before these run
 * (questionAllowed); money questions only run for roles with money.view.
 */

const ci = (search: string) => ({ contains: search, mode: 'insensitive' as const });
const d = (v: Date | null | undefined) => (v ? v.toISOString().slice(0, 10) : '–');
const rs = (v: Prisma.Decimal | number | null | undefined) => (v == null ? '–' : `Rs ${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`);
const num = (v: Prisma.Decimal | number | null | undefined, dp = 0) => (v == null ? null : Number(Number(v).toFixed(dp)));
const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

function answer(key: QuestionKey, rows: GuidedAnswer['rows'], columns: string[], limit: number, summary: string, dataTime: Date | null = new Date(), linkOverride?: string): GuidedAnswer {
  const q = QUESTION_BY_KEY[key];
  return {
    key,
    title: q.label,
    summary,
    columns,
    rows: rows.slice(0, limit),
    more: Math.max(0, rows.length - limit),
    source: { label: q.label, link: linkOverride ?? q.link, dataTime: dataTime ? dataTime.toISOString() : null },
  };
}

type Run = (search: string, limit: number) => Promise<GuidedAnswer>;

const RUNNERS: Record<QuestionKey, Run> = {
  async ready_for_cutting(search, limit) {
    const where: Prisma.PlanCardWhereInput = {
      status: { in: ['OPEN', 'IN_PROGRESS'] },
      plan: { status: 'RELEASED' },
      ...(search ? { OR: [{ cardNo: ci(search) }, { sectionLabel: ci(search) }, { sectionKey: ci(search) }, { lines: { some: { OR: [{ poNumber: ci(search) }, { markNo: ci(search) }, { client: ci(search) }] } } }] } : {}),
    };
    const cards = await prisma.planCard.findMany({ where, include: { lines: { select: { poNumber: true, markNo: true, plannedPcs: true } } }, orderBy: [{ cardDate: 'asc' }, { cardNo: 'asc' }], take: 200 });
    const rows = cards.map((c) => [c.cardNo, d(c.cardDate), c.sectionLabel ?? c.sectionKey, c.barLengthMm, c.barsUsed, c.pieces, c.status, [...new Set(c.lines.map((l) => `${l.poNumber} ${l.markNo}`))].slice(0, 4).join(', ')]);
    return answer('ready_for_cutting', rows, ['Card', 'Date', 'Section', 'Bar mm', 'Bars', 'Pieces', 'Status', 'PO / marks'], limit, rows.length ? `${rows.length} open card(s) on released plans.` : 'No open card on a released plan.');
  },

  async my_pending_cards(search, limit) {
    const lines = await prisma.planCardLine.findMany({
      where: {
        status: 'OPEN',
        card: { plan: { status: 'RELEASED' } },
        ...(search ? { OR: [{ cardNo: ci(search) }, { poNumber: ci(search) }, { markNo: ci(search) }, { client: ci(search) }] } : {}),
      },
      orderBy: [{ cardNo: 'asc' }, { id: 'asc' }],
      take: 300,
    });
    const made = lines.length
      ? await prisma.cardEntry.groupBy({ by: ['cardLineId'], where: { cardLineId: { in: lines.map((l) => l.id) }, operation: { in: ['CROPPING', 'SHEARING'] } }, _sum: { qtyMade: true } })
      : [];
    const cut = new Map(made.map((m) => [m.cardLineId, m._sum.qtyMade ?? 0]));
    const rows = lines.map((l) => {
      const c = cut.get(l.id) ?? 0;
      return [l.cardNo, l.poNumber, l.markNo, l.cutLengthMm, l.plannedPcs, c, Math.max(0, l.plannedPcs - c), l.priority ?? '–'];
    });
    return answer('my_pending_cards', rows, ['Card', 'PO', 'Mark', 'Cut mm', 'Planned', 'Cut done', 'Balance', 'Priority'], limit, rows.length ? `${rows.length} open card line(s).` : 'No open card line.');
  },

  async machine_plan_vs_actual(search, limit) {
    const day = new Date(`${todayIst()}T00:00:00Z`);
    const machines = await prisma.machine.findMany({
      where: { active: true, ...(search ? { OR: [{ code: ci(search) }, { name: ci(search) }, { operation: ci(search) }] } : {}) },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    });
    const done = await prisma.cardEntry.groupBy({ by: ['machineId'], where: { entryDate: day }, _sum: { qtyMade: true }, _count: { _all: true } });
    const doneBy = new Map(done.map((x) => [x.machineId, x]));
    // Planned = open card lines of released plans whose route has the machine's operation (pieces not yet made at that operation).
    const planned = await prisma.$queryRaw<{ op: string; pcs: number }[]>(Prisma.sql`
      SELECT r.op AS op, coalesce(sum(greatest(l.planned_pcs - coalesce((SELECT sum(e.qty_made) FROM production_entry e WHERE e.card_line_id = l.card_line_id AND e.operation = r.op), 0), 0)), 0)::int AS pcs
      FROM production_card_line l
      JOIN production_card c ON c.card_id = l.card_id
      JOIN daily_plan p ON p.plan_id = c.plan_id
      CROSS JOIN LATERAL (SELECT coalesce(x->>'op', '') AS op FROM jsonb_array_elements(CASE WHEN jsonb_typeof(l.process_route) = 'array' THEN l.process_route ELSE '[]'::jsonb END) x) r
      WHERE l.status = 'OPEN' AND p.status = 'RELEASED'
      GROUP BY r.op`);
    const planBy = new Map(planned.map((p) => [p.op, Number(p.pcs)]));
    const rows = machines.map((m) => {
      const a = doneBy.get(m.id);
      return [m.code, m.name, m.operation, planBy.get(m.operation) ?? 0, a?._sum.qtyMade ?? 0, a?._count._all ?? 0, m.machineStatus ?? (m.active ? 'Working' : 'Off')];
    });
    return answer('machine_plan_vs_actual', rows, ['Machine', 'Name', 'Operation', 'Pending pcs (operation)', 'Made today', 'Entries today', 'Status'], limit, `Today (${todayIst()}): ${rows.reduce((s, r) => s + Number(r[4] ?? 0), 0)} pieces entered.`);
  },

  async section_stock(search, limit) {
    const stock = await prisma.rmStoreStock.findMany({
      where: { active: true, qty: { gt: 0 }, ...(search ? { OR: [{ section: ci(search) }, { sectionKey: ci(search.replace(/\s+/g, '')) }, { location: ci(search) }] } : {}) },
      orderBy: [{ sectionKey: 'asc' }, { lengthMm: 'desc' }],
      take: 500,
    });
    const { indentLabeller } = await import('@/modules/orders/server/indentLabel');
    const lbl = await indentLabeller();
    const rows = stock.map((s) => [s.section, s.kind === 'FULL' ? 'Full bar' : 'Offcut', s.lengthMm, s.qty, s.location ?? '–', s.notToCut ? `Not to be cut: ${s.notToCut}` : s.reservedIndentNo ? `Reserved ${lbl(s.reservedIndentNo)}` : 'Free']);
    const free = stock.filter((s) => !s.notToCut).reduce((n, s) => n + s.qty, 0);
    return answer('section_stock', rows, ['Section', 'Kind', 'Length mm', 'Nos', 'Location', 'Status'], limit, rows.length ? `${free} bar(s) / piece(s) usable in ${new Set(stock.map((s) => s.sectionKey)).size} section(s).` : 'No stock found.');
  },

  async order_status(search, limit) {
    const orders = await prisma.order.findMany({
      where: {
        cancelStatus: null,
        ...(search ? { OR: [{ poNumber: ci(search) }, { client: ci(search) }, { project: ci(search) }, { docketNo: ci(search) }, { state: ci(search) }] } : {}),
      },
      orderBy: [{ deliveryDue: { sort: 'asc', nulls: 'last' } }, { poDate: 'desc' }],
      take: 300,
      select: { id: true, poNumber: true, client: true, project: true, state: true, poDate: true, deliveryDue: true, onHold: true, holdReason: true, jobStatus: true, docketNo: true },
    });
    const today = todayIst();
    const rows = orders.map((o) => [
      o.poNumber,
      o.client ?? '–',
      [o.state, o.project].filter(Boolean).join(' – ') || '–',
      d(o.poDate),
      d(o.deliveryDue),
      o.onHold ? `On hold: ${o.holdReason ?? ''}` : o.deliveryDue && d(o.deliveryDue) < today ? 'Overdue' : 'Open',
      o.jobStatus ?? '–',
    ]);
    const one = orders.length === 1 ? `/orders/${orders[0].id}` : undefined;
    return answer('order_status', rows, ['PO', 'Client', 'State – project', 'PO date', 'Delivery due', 'Status', 'Indent job'], limit, rows.length ? `${rows.length} open order(s)${search ? ` matching "${search}"` : ''}.` : `No open order${search ? ` matching "${search}"` : ''}.`, new Date(), one);
  },

  async bills_due(search, limit) {
    const latest = await prisma.tlPayable.aggregate({ _max: { asOnDate: true, loadedAt: true } });
    const asOn = latest._max.asOnDate;
    if (!asOn) return answer('bills_due', [], [], limit, 'Tally T11 (payables) not loaded.', null);
    const until = new Date(Date.now() + 7 * 86_400_000);
    const bills = await prisma.tlPayable.findMany({
      where: { asOnDate: asOn, pendingAmount: { gt: 0 }, OR: [{ dueDate: { lte: until } }, { dueDate: null }], ...(search ? { AND: [{ OR: [{ partyName: ci(search) }, { billRef: ci(search) }, { orderRef: ci(search) }] }] } : {}) },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }],
      take: 300,
    });
    const today = todayIst();
    const rows = bills.map((b) => [b.partyName, b.billRef, d(b.billDate), d(b.dueDate), rs(b.pendingAmount), b.dueDate && d(b.dueDate) < today ? 'Overdue' : 'Due ≤ 7 days']);
    const total = bills.reduce((s, b) => s + Number(b.pendingAmount ?? 0), 0);
    return answer('bills_due', rows, ['Supplier', 'Bill', 'Bill date', 'Due date', 'Pending', 'Status'], limit, `${rows.length} bill(s) due within 7 days or overdue, ${rs(total)} pending (Tally as on ${d(asOn)}).`, latest._max.loadedAt ?? asOn);
  },

  async invoices_pending(search, limit) {
    const invoices = await prisma.invoice.findMany({
      where: search ? { OR: [{ invoiceNo: ci(search) }, { order: { OR: [{ poNumber: ci(search) }, { client: ci(search) }] } }] } : {},
      include: { order: { select: { poNumber: true, client: true } }, collections: { select: { amount: true } } },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { invoiceDate: 'asc' }],
      take: 500,
    });
    const today = todayIst();
    const open = invoices
      .map((i) => ({ i, bal: Number(i.totalAmount) - i.collections.reduce((s, c) => s + Number(c.amount), 0) }))
      .filter((x) => x.bal > 0.5);
    const rows = open.map(({ i, bal }) => [i.invoiceNo, d(i.invoiceDate), i.order.poNumber, i.order.client ?? '–', rs(i.totalAmount), rs(bal), d(i.dueDate), i.dueDate && d(i.dueDate) < today ? 'Overdue' : 'Open']);
    return answer('invoices_pending', rows, ['Invoice', 'Date', 'PO', 'Client', 'Total', 'Balance', 'Due', 'Status'], limit, `${rows.length} invoice(s) not fully collected, balance ${rs(open.reduce((s, x) => s + x.bal, 0))}.`);
  },

  async due_dates(search, limit) {
    const latest = await prisma.tlReceivable.aggregate({ _max: { asOnDate: true, loadedAt: true } });
    const asOn = latest._max.asOnDate;
    if (!asOn) return answer('due_dates', [], [], limit, 'Tally T10 (receivables) not loaded.', null);
    const bills = await prisma.tlReceivable.findMany({
      where: { asOnDate: asOn, pendingAmount: { gt: 0 }, ...(search ? { OR: [{ partyName: ci(search) }, { billRef: ci(search) }, { orderRef: ci(search) }] } : {}) },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }],
      take: 300,
    });
    const today = todayIst();
    const rows = bills.map((b) => [b.partyName, b.billRef, d(b.billDate), d(b.dueDate), rs(b.pendingAmount), b.dueDate && d(b.dueDate) < today ? 'Overdue' : 'Not yet due']);
    return answer('due_dates', rows, ['Customer', 'Bill', 'Bill date', 'Due date', 'Pending', 'Status'], limit, `${rows.filter((r) => r[5] === 'Overdue').length} overdue of ${rows.length} pending bill(s) (Tally as on ${d(asOn)}).`, latest._max.loadedAt ?? asOn);
  },

  async open_indents(search, limit) {
    const lines = await prisma.rmIndentLine.findMany({
      where: {
        orderedToKind: 'NOT_ORDERED',
        indent: { status: 'ISSUED', ...(search ? { OR: [{ indentNo: ci(search) }, { erpIndentNo: ci(search) }, { order: { poNumber: ci(search) } }] } : {}) },
      },
      include: { indent: { select: { indentNo: true, issuedAt: true, order: { select: { poNumber: true } } } } },
      orderBy: [{ indentId: 'asc' }, { sectionKey: 'asc' }],
      take: 500,
    });
    const rows = lines.map((l) => [l.indent.indentNo, l.indent.order.poNumber, d(l.indent.issuedAt), l.sectionLabel ?? l.sectionKey, l.barLengthMm, l.bars + l.bufferBars, num(l.wtKg)]);
    return answer('open_indents', rows, ['Indent', 'PO', 'Issued', 'Section', 'Bar mm', 'Bars', 'Kg'], limit, `${rows.length} indent line(s) not yet ordered in ${new Set(lines.map((l) => l.indentId)).size} issued indent(s).`);
  },

  async pos_pending(search, limit) {
    const [toPo, toGrn] = await Promise.all([
      prisma.erpIndentLine.findMany({ where: { balToPo: { gt: 0 }, ...(search ? { OR: [{ indentNo: ci(search) }, { itemName: ci(search) }] } : {}) }, orderBy: [{ requireDate: { sort: 'asc', nulls: 'last' } }], take: 200 }),
      prisma.erpPoLine.findMany({ where: { balToGrn: { gt: 0 }, ...(search ? { OR: [{ indentNo: ci(search) }, { poNo: ci(search) }, { itemName: ci(search) }, { party: ci(search) }] } : {}) }, orderBy: [{ orderDate: 'asc' }], take: 200 }),
    ]);
    const rows = [
      ...toPo.map((l) => ['PO to raise', l.indentNo ?? '–', '–', l.itemName ?? '–', `${num(l.balToPo, 3)} ${l.uom ?? ''}`.trim(), d(l.requireDate)]),
      ...toGrn.map((l) => ['GRN pending', l.indentNo ?? '–', `${l.poNo ?? '–'} (${l.party ?? '–'})`, l.itemName ?? '–', `${num(l.balToGrn, 3)} ${l.uom ?? ''}`.trim(), d(l.orderDate)]),
    ];
    const last = await prisma.erpPoLine.aggregate({ _max: { createdAt: true } });
    return answer('pos_pending', rows, ['Stage', 'ERP indent', 'PO (party)', 'Item', 'Balance', 'Required / PO date'], limit, `${toPo.length} ERP indent line(s) without PO, ${toGrn.length} PO line(s) waiting for GRN.`, last._max.createdAt ?? null);
  },

  async vendor_followups(search, limit) {
    const today = new Date(`${todayIst()}T00:00:00Z`);
    const [notices, late] = await Promise.all([
      prisma.vendorNotice.findMany({ where: { status: { in: ['OPEN', 'ACKNOWLEDGED'] }, ...(search ? { noticeNo: ci(search) } : {}) }, orderBy: { createdAt: 'asc' }, take: 100 }),
      prisma.erpIndentLine.findMany({ where: { balToPo: { gt: 0 }, requireDate: { lt: today }, ...(search ? { OR: [{ indentNo: ci(search) }, { itemName: ci(search) }] } : {}) }, orderBy: { requireDate: 'asc' }, take: 100 }),
    ]);
    const rows = [
      ...notices.map((n) => ['Vendor notice', n.noticeNo, n.decision ?? '–', n.status, d(n.createdAt), `${n.reminders} reminder(s)`]),
      ...late.map((l) => ['Late indent line', l.indentNo ?? '–', l.itemName ?? '–', 'Balance to PO', d(l.requireDate), `${num(l.balToPo, 3)} ${l.uom ?? ''}`.trim()]),
    ];
    return answer('vendor_followups', rows, ['Kind', 'Ref', 'What', 'Status', 'Since / required', 'Note'], limit, `${notices.length} open vendor notice(s), ${late.length} ERP indent line(s) past the required date.`);
  },

  async pending_approvals(_search, limit) {
    const [reqs, ask, fb] = await Promise.all([
      prisma.approvalRequest.findMany({ where: { status: 'PENDING' }, orderBy: { requestedAt: 'asc' }, take: 100 }),
      prisma.assistantAdminQueue.count({ where: { status: 'OPEN', deletedAt: null } }),
      prisma.feedbackItem.count({ where: { status: 'SUBMITTED', deletedAt: null } }),
    ]);
    const rows = reqs.map((r) => [`#${r.id}`, r.type, r.summary ?? '–', r.requestedByName ?? '–', d(r.requestedAt)]);
    return answer('pending_approvals', rows, ['Request', 'Type', 'Summary', 'By', 'Asked on'], limit, `${reqs.length} approval request(s) pending; ${ask} Ask-admin question(s) and ${fb} feedback report(s) waiting for Admin.`);
  },
};

/** Run one quick question (caller has checked the role / department may ask it). */
export function runQuestion(key: QuestionKey, search: string, limit: number): Promise<GuidedAnswer> {
  return RUNNERS[key](search.trim().slice(0, 100), Math.max(1, Math.min(limit, 50)));
}
