import 'server-only';
import { billableDispatches, lcbgSettings, listBgs, listBills, listLcs } from './lcbg';
import { prisma } from '@/lib/prisma';
import { today } from './common';

// LC / BG / BOE triggers on Accounts (Puja 06-12-2026: "lc, bg preparations and entry records, followup on expired bg
// and their returns, triggers for lc expiry to ensure timely dispatch and boe lodgement against lcs"). Read only –
// built from the LC / BG registers (Accounts › LC / BG), where the actions are taken.

export interface LcBgTrigger {
  group: 'BG to submit' | 'BG preparation' | 'BG follow-up' | 'LC expiry / dispatch' | 'BOE / documents';
  level: 'red' | 'amber';
  ref: string;
  order: string | null;
  text: string;
  amount: number | null;
  date: string | null;
}

const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export async function lcBgTriggers(): Promise<{ rows: LcBgTrigger[]; lcWarnDays: number }> {
  const t = today();
  const [s, lcs, bgs, bills, unbilled, orders, secs] = await Promise.all([
    lcbgSettings(),
    listLcs(),
    listBgs(),
    listBills(),
    billableDispatches(),
    prisma.order.findMany({ where: { cancelStatus: null, orderType: { not: 'REWORK' }, OR: [{ pbgPct: { gt: 0 } }, { advancePct: { gt: 0 } }] }, select: { id: true, poNumber: true, client: true, poDate: true, contractValue: true, pbgPct: true, advancePct: true, paymentTerms: true, ldPenalty: true, warranty: true } }),
    prisma.orderSecurity.findMany({ where: { kind: { in: ['PBG', 'ABG'] } }, select: { orderId: true, kind: true } }),
  ]);
  // LC expiry warning = the middle BG alert step (default 30 days).
  const steps = [...s.bgAlertDays].sort((a, b) => a - b);
  const lcWarnDays = steps[Math.floor(steps.length / 2)] ?? 30;
  const rows: LcBgTrigger[] = [];
  const ord = (po: string | null, client: string | null) => [po, client].filter(Boolean).join(' · ') || null;
  // BG to be submitted against an order (Puja 06-12-2026): the PO asks for a PBG (pbg %) or an ABG against the advance,
  // and no BG request / register entry exists for that order and type.
  const hasBg = (orderId: number, type: 'PBG' | 'ABG') =>
    bgs.some((g) => g.orderId === orderId && g.bgType === type && !['CANCELLED', 'CANCELLED_BY_BANK'].includes(g.state)) || secs.some((x) => x.orderId === orderId && x.kind === type);
  for (const o of orders) {
    const value = o.contractValue ? Number(o.contractValue) : null;
    const pbg = o.pbgPct ? Number(o.pbgPct) : 0;
    const age = days(o.poDate.toISOString().slice(0, 10), t);
    if (pbg > 0 && !hasBg(o.id, 'PBG')) rows.push({ group: 'BG to submit', level: age > lcWarnDays ? 'red' : 'amber', ref: `PBG ${pbg}%`, order: ord(o.poNumber, o.client), text: `PO asks for a PBG of ${pbg}% – not submitted (${age} d since PO)${o.warranty ? ` · validity per warranty: ${o.warranty.slice(0, 80)}` : ''}`, amount: value ? Math.round((value * pbg) / 100) : null, date: o.poDate.toISOString().slice(0, 10) });
    const abgAsked = /ABG|ADVANCEs+(BANKs+)?GUARANTEE|AGAINSTs+(As+)?(BG|BANK GUARANTEE)/i.test(o.paymentTerms ?? '');
    const adv = o.advancePct ? Number(o.advancePct) : 0;
    if (adv > 0 && abgAsked && !hasBg(o.id, 'ABG')) rows.push({ group: 'BG to submit', level: 'amber', ref: `ABG ${adv}%`, order: ord(o.poNumber, o.client), text: `Advance ${adv}% is against an ABG – not submitted, advance not released`, amount: value ? Math.round((value * adv) / 100) : null, date: o.poDate.toISOString().slice(0, 10) });
  }
  for (const g of bgs) {
    const ref = `${g.bgType} ${g.bgNo ?? `request #${g.id}`}`;
    if (['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT_TO_BANK'].includes(g.state)) {
      const missing = g.pack.filter((p) => !p.ok).map((p) => p.label);
      rows.push({ group: 'BG preparation', level: g.validityDate && g.validityDate < t ? 'red' : 'amber', ref, order: ord(g.po, g.client), text: `${g.state.replace(/_/g, ' ').toLowerCase()}${missing.length ? ` – missing: ${missing.join(', ')}` : ''}`, amount: g.amount, date: g.validityDate });
    }
    if (g.live && !g.expiryDate && !g.validityDate) rows.push({ group: 'BG follow-up', level: 'amber', ref, order: ord(g.po, g.client), text: 'Validity / expiry date not entered – no follow-up possible', amount: g.amount, date: null });
    if (g.state === 'ISSUED' && !g.sentToClientDate) rows.push({ group: 'BG follow-up', level: 'amber', ref, order: ord(g.po, g.client), text: 'Issued – not yet sent to the client', amount: g.amount, date: g.issueDate });
    if (g.state === 'RETURNED_TO_BANK') rows.push({ group: 'BG follow-up', level: 'amber', ref, order: ord(g.po, g.client), text: 'Original returned – bank cancellation / margin release pending', amount: g.amount, date: g.returnedToBankDate });
    if (g.alert.level === 'red' || g.alert.level === 'amber') rows.push({ group: 'BG follow-up', level: g.alert.level, ref, order: ord(g.po, g.client), text: g.alert.text ?? '', amount: g.amount, date: g.expiryDate });
  }
  for (const l of lcs) {
    const ref = `LC ${l.lcNo ?? `#${l.id}`}`;
    for (const a of l.amendments.filter((x) => x.kind === 'REINSTATEMENT' && x.open)) rows.push({ group: 'LC expiry / dispatch', level: 'red', ref, order: ord(l.po, l.client), text: `Waiting for LC reinstatement (${a.state.replace(/_/g, ' ').toLowerCase()}) – payment pending${a.reason ? `: ${a.reason.slice(0, 120)}` : ''}`, amount: l.balance, date: a.newExpiryDate });
    if (l.status !== 'ACTIVE') continue;
    for (const p of l.problems) rows.push({ group: 'LC expiry / dispatch', level: 'red', ref, order: ord(l.po, l.client), text: p.text, amount: l.balance, date: l.expiryDate });
    if (l.problems.length) continue;
    const end = [l.lastShipmentDate, l.expiryDate].filter((x): x is string => !!x).sort()[0] ?? null;
    if (end && (l.balance ?? 1) > 0) {
      const left = days(t, end);
      if (left <= lcWarnDays) rows.push({ group: 'LC expiry / dispatch', level: left <= steps[0] ? 'red' : 'amber', ref, order: ord(l.po, l.client), text: `${left} d to ${end === l.lastShipmentDate ? 'last shipment' : 'expiry'} (${end}) – dispatch the balance or ask for an extension`, amount: l.balance, date: end });
    }
  }
  for (const b of bills) for (const a of b.alerts) rows.push({ group: 'BOE / documents', level: a.level === 'red' ? 'red' : 'amber', ref: `LC ${b.lcNo ?? b.lcId} · bill ${b.billNo ?? `#${b.id}`}`, order: b.invoiceNo, text: a.text, amount: b.amount, date: b.presentationDeadline ?? b.dueDate });
  for (const d of unbilled) rows.push({ group: 'BOE / documents', level: 'red', ref: `LC #${d.lcId}`, order: null, text: `Dispatch ${d.label.trim()} against an LC – documents / BOE not lodged yet`, amount: null, date: null });
  return { rows: rows.sort((a, b) => (a.level === b.level ? 0 : a.level === 'red' ? -1 : 1)), lcWarnDays };
}
