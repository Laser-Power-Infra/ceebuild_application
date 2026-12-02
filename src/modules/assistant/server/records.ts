import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { MENTION_LABEL, type Mention, type MentionKind } from '@/lib/assistant/mentions';
import type { GuidedAnswer } from '@/lib/assistant/types';
import type { AssistantContext } from './common';

/**
 * @record lookups for Ask Ceebuild (BOT-01 "@record"): each mention becomes one read-only record card
 * (GuidedAnswer). No AI, no writes. Money (contract value) only for roles with money.view; Production
 * (no dockets / money) cannot open docket records. In AI mode the cards are also given to Claude as context.
 */

const ci = (s: string) => ({ contains: s, mode: 'insensitive' as const });
const d = (v: Date | null | undefined) => (v ? v.toISOString().slice(0, 10) : '–');
const n = (v: Prisma.Decimal | number | null | undefined, dp = 0) => (v == null ? null : Number(Number(v).toFixed(dp)));
const LIMIT = 8;

function card(m: Mention, columns: string[], rows: GuidedAnswer['rows'], link: string | null, summary?: string): GuidedAnswer {
  return {
    key: `record_${m.kind}`,
    title: `${MENTION_LABEL[m.kind]} ${m.term}`,
    summary: summary ?? (rows.length ? `${rows.length} record(s) found.` : `No ${MENTION_LABEL[m.kind].toLowerCase()} matches "${m.term}".`),
    columns,
    rows: rows.slice(0, LIMIT),
    more: Math.max(0, rows.length - LIMIT),
    source: { label: `@${m.kind} lookup`, link, dataTime: new Date().toISOString() },
  };
}

export function mentionAllowed(kind: MentionKind, ctx: Pick<AssistantContext, 'dept' | 'money'>): boolean {
  if (kind === 'docket') return ctx.dept !== 'PRODUCTION';
  return true;
}

export async function lookupMention(m: Mention, ctx: Pick<AssistantContext, 'dept' | 'money'>): Promise<GuidedAnswer> {
  if (!mentionAllowed(m.kind, ctx)) return card(m, [], [], null, `${MENTION_LABEL[m.kind]} records are not available for your role.`);
  const t = m.term.trim();
  switch (m.kind) {
    case 'po': {
      const os = await prisma.order.findMany({ where: { poNumber: ci(t) }, orderBy: { poDate: 'desc' }, take: 20, select: { id: true, poNumber: true, poDate: true, client: true, state: true, project: true, deliveryDue: true, contractValue: true, docketNo: true } });
      const cols = ['PO', 'PO date', 'Client', 'State', 'Project', 'Delivery due', ...(ctx.dept === 'PRODUCTION' ? [] : ['Docket']), ...(ctx.money ? ['Contract value Rs'] : [])];
      const rows = os.map((o) => [o.poNumber, d(o.poDate), o.client, o.state, o.project, d(o.deliveryDue), ...(ctx.dept === 'PRODUCTION' ? [] : [o.docketNo]), ...(ctx.money ? [n(o.contractValue)] : [])]);
      return card(m, cols, rows, os.length === 1 ? `/orders/${os[0].id}` : `/orders?q=${encodeURIComponent(t)}`);
    }
    case 'docket': {
      const num = t.replace(/^CEE-?/i, '').replace(/^0+/, '');
      const ds = await prisma.dockerPartyName.findMany({
        where: { OR: [{ docketNoQtnNo: ci(t) }, ...(num ? [{ docketNoQtnNo: { endsWith: num } }] : [])] },
        take: 20,
        select: { id: true, docketNoQtnNo: true, partyName: true, state: true, deliveryState: true, orders: { select: { poNumber: true } } },
      });
      const rows = ds.map((x) => [x.docketNoQtnNo, x.partyName, x.deliveryState ?? x.state, x.orders.map((o) => o.poNumber).join(', ') || '–']);
      return card(m, ['Docket', 'Party', 'Delivery state', 'Orders'], rows, ds.length === 1 ? `/costing/docket/${ds[0].id}` : null);
    }
    case 'mark': {
      const ps = await prisma.bomPiece.findMany({ where: { markNo: { equals: t, mode: 'insensitive' } }, orderBy: { id: 'desc' }, take: 20, select: { orderId: true, markNo: true, description: true, section: true, lengthMm: true, totalQty: true, totalWtKg: true, order: { select: { poNumber: true } } } });
      const rows = ps.map((p) => [p.order.poNumber, p.markNo, p.description, p.section, p.lengthMm, n(p.totalQty), n(p.totalWtKg, 1)]);
      return card(m, ['PO', 'Mark', 'Description', 'Section', 'Length mm', 'Qty', 'Kg'], rows, ps.length ? `/orders/${ps[0].orderId}?tab=production` : null);
    }
    case 'lot': {
      const byLot = await prisma.galvLotNo.findMany({ where: { lotNo: { equals: t, mode: 'insensitive' } }, select: { challanId: true, lotNo: true } });
      const chs = await prisma.galvChallan.findMany({
        where: { direction: 'OUT', OR: [{ id: { in: byLot.map((x) => x.challanId) } }, { challanNo: { equals: t, mode: 'insensitive' } }] },
        take: 20,
        include: { order: { select: { poNumber: true } }, lines: { select: { markNo: true, pieces: true } } },
      });
      const lots = new Map((await prisma.galvLotNo.findMany({ where: { challanId: { in: chs.map((c) => c.id) } } })).map((x) => [x.challanId, x.lotNo]));
      const rows = chs.map((c) => [lots.get(c.id) ?? '–', c.challanNo, d(c.challanDate), c.jobWorker, c.order.poNumber, n(c.blackWtKg, 1), c.lines.reduce((s, l) => s + l.pieces, 0)]);
      return card(m, ['Lot', 'OUT challan', 'Date', 'Galvaniser', 'PO', 'Black kg', 'Pcs'], rows, chs.length === 1 ? `/factory/galvanising/challans?id=${chs[0].id}` : '/factory/galvanising');
    }
    case 'vendor': {
      const vs = await prisma.partyMaster.findMany({ where: { active: true, OR: [{ name: ci(t) }, { vendorCode: ci(t) }] }, take: 20, orderBy: { name: 'asc' }, select: { id: true, name: true, vendorCode: true, vendorTypes: true, state: true, contactPerson: true, mobile: true, vendorStatus: true } });
      const rows = vs.map((v) => [v.name, v.vendorCode, v.vendorTypes.join(', '), v.state, v.contactPerson, v.mobile, v.vendorStatus]);
      return card(m, ['Vendor', 'Code', 'Types', 'State', 'Contact', 'Mobile', 'Status'], rows, '/admin/vendors');
    }
    case 'card': {
      const cs = await prisma.planCard.findMany({ where: { cardNo: ci(t) }, take: 20, orderBy: { cardDate: 'desc' }, select: { cardNo: true, cardDate: true, sectionLabel: true, sectionKey: true, barLengthMm: true, barsUsed: true, pieces: true, status: true } });
      const rows = cs.map((c) => [c.cardNo, d(c.cardDate), c.sectionLabel ?? c.sectionKey, c.barLengthMm, c.barsUsed, c.pieces, c.status]);
      return card(m, ['Card', 'Date', 'Section', 'Bar mm', 'Bars', 'Pieces', 'Status'], rows, '/production/daily');
    }
    case 'indent': {
      const is = await prisma.rmIndent.findMany({ where: { OR: [{ indentNo: ci(t) }, { erpIndentNo: ci(t) }] }, take: 20, orderBy: { id: 'desc' }, select: { indentNo: true, erpIndentNo: true, status: true, totalBars: true, totalWtKg: true, issuedAt: true, supplierPromisedDate: true, order: { select: { id: true, poNumber: true } } } });
      const rows = is.map((x) => [x.indentNo, x.erpIndentNo, x.order.poNumber, x.status, x.totalBars, n(x.totalWtKg, 1), d(x.issuedAt), d(x.supplierPromisedDate)]);
      return card(m, ['Indent', 'ERP indent', 'PO', 'Status', 'Bars', 'Kg', 'Issued', 'Supplier promised'], rows, is.length === 1 ? `/orders/${is[0].order.id}?tab=indents` : null);
    }
  }
}

/** Plain-text form of the record cards (AI context / message text). */
export function recordsText(cards: GuidedAnswer[]): string {
  return cards
    .map((c) => [`${c.title}: ${c.summary}`, ...(c.rows.length ? [c.columns.join(' | '), ...c.rows.map((r) => r.map((x) => (x === null ? '–' : String(x))).join(' | '))] : [])].join('\n'))
    .join('\n\n');
}

/** Suggestions while typing "@kind term" (max 8). */
export async function suggestMentions(kind: MentionKind | null, term: string, ctx: Pick<AssistantContext, 'dept' | 'money'>): Promise<{ kind: MentionKind; term: string; label: string }[]> {
  const t = term.trim();
  if (!kind) {
    const kinds: MentionKind[] = ['po', 'docket', 'mark', 'lot', 'vendor', 'card', 'indent'];
    return kinds.filter((k) => mentionAllowed(k, ctx) && k.startsWith(t.toLowerCase())).map((k) => ({ kind: k, term: '', label: `@${k} – ${MENTION_LABEL[k]}` }));
  }
  if (!mentionAllowed(kind, ctx) || t.length < 2) return [];
  const take = 8;
  switch (kind) {
    case 'po':
      return (await prisma.order.findMany({ where: { poNumber: ci(t) }, take, orderBy: { poDate: 'desc' }, select: { poNumber: true, client: true } })).map((o) => ({ kind, term: o.poNumber, label: `${o.poNumber} – ${o.client ?? ''}` }));
    case 'docket':
      return (await prisma.dockerPartyName.findMany({ where: { docketNoQtnNo: ci(t) }, take, select: { docketNoQtnNo: true, partyName: true } })).filter((x) => x.docketNoQtnNo).map((x) => ({ kind, term: x.docketNoQtnNo!, label: `${x.docketNoQtnNo} – ${x.partyName ?? ''}` }));
    case 'mark': {
      const ps = await prisma.bomPiece.findMany({ where: { markNo: { startsWith: t, mode: 'insensitive' } }, take: 40, distinct: ['markNo'], select: { markNo: true } });
      return ps.filter((p) => p.markNo).slice(0, take).map((p) => ({ kind, term: p.markNo!, label: p.markNo! }));
    }
    case 'lot':
      return (await prisma.galvLotNo.findMany({ where: { lotNo: ci(t) }, take, orderBy: { seq: 'desc' } })).map((x) => ({ kind, term: x.lotNo, label: x.lotNo }));
    case 'vendor':
      return (await prisma.partyMaster.findMany({ where: { active: true, name: ci(t) }, take, orderBy: { name: 'asc' }, select: { name: true } })).map((v) => ({ kind, term: v.name, label: v.name }));
    case 'card':
      return (await prisma.planCard.findMany({ where: { cardNo: ci(t) }, take, orderBy: { cardDate: 'desc' }, select: { cardNo: true } })).map((c) => ({ kind, term: c.cardNo, label: c.cardNo }));
    case 'indent':
      return (await prisma.rmIndent.findMany({ where: { indentNo: ci(t) }, take, orderBy: { id: 'desc' }, select: { indentNo: true } })).map((x) => ({ kind, term: x.indentNo, label: x.indentNo }));
  }
}
