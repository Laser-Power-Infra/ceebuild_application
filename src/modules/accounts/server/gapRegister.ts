import 'server-only';
import { steelReconView } from '@/modules/finance/server/steelRecon';
import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { tableToCode } from '@/lib/finance/tally';
import { GAP_OF_TABLE } from '@/lib/finance/tallyEntries';
import { ageGaps, CHECK_REPORTS, GK, gapMail, markKey, steelGapsFrom, summariseGaps, type GapItem, type GapMark, type GapOpts } from '@/lib/finance/gapMarks';
import { stockFromSetting } from '@/lib/satya/stockCheck';
import { allFlowGaps, FLOWS, stockGaps } from '@/modules/finance/server/flowGaps';
import { cashTriggerList, wrongHeadEntries } from './accountChecks';
import { bankGaps } from './banking';
import { statChecksView } from './statChecks';
import { accSettings, Form, logEdit, sNum, sText, today } from './common';

// Accounts gaps: ageing / escalation, "Fixed in Tally" tick with a remark, the register behind the summary strip and
// the monthly gap mail (Puja 06-12-2026 "include all u suggested"). Rules in src/lib/finance/gapMarks.ts.

const MIGRATION = 'Gap tick table missing – apply migration 20261207200000_tally_payments_gap_marks on the server (after a DB backup).';
const missing = (e: unknown) => /acc_gap_marks/.test((e as Error)?.message ?? '') && /does not exist|relation/i.test((e as Error)?.message ?? '');

/** Cached per request: the Accounts page and the register read the same checks once. */
export const cachedChecks = {
  wrong: cache(() => wrongHeadEntries()),
  cash: cache(() => cashTriggerList()),
  bank: cache(() => bankGaps()),
  stat: cache(() => statChecksView({ month: null })),
};

export interface GapCtx extends GapOpts {
  ready: boolean;
  marks: Map<string, GapMark>;
  settings: Awaited<ReturnType<typeof accSettings>>;
  /** Steel gaps are compared from this date (acc_settings STEEL_STOCK_FROM, default 24-11-2026). */
  steelFrom: string;
}

const FLOW_TABLE = new Map(Object.entries(GAP_OF_TABLE).flatMap(([t, g]) => (g.kind === 'FLOW' ? [[g.flow, t] as const] : [])));

/**
 * Checks that compare steel (fix list 14): steel stock Tally ↔ factory / store and the Tally ↔ execution flows counted
 * in kg (steel receipts, job-work out / bills, delivery notes, invoices).
 */
export const STEEL_CHECKS = new Set<string>(['steel', 'tl_stock', ...FLOWS.filter((f) => f.unit === 'kg').map((f) => FLOW_TABLE.get(f.key)).filter((t): t is string => !!t)]);

/** A steel gap dated before the opening-stock date: not a gap, not listed (fix list 14). */
export const beforeSteelFrom = (ctx: Pick<GapCtx, 'steelFrom'>, check: string, date: string | null | undefined) => STEEL_CHECKS.has(check) && !!date && date.slice(0, 10) < ctx.steelFrom;

export const gapCtx = cache(async (): Promise<GapCtx> => {
  const [s, marks, runs] = await Promise.all([
    accSettings(),
    prisma.accGapMark
      .findMany({ where: { clearedAt: null } })
      .then((r) => ({ ok: true, r }))
      .catch(() => ({ ok: false, r: [] as { checkKey: string; gapKey: string; status: string; remark: string; markedByName: string | null; markedAt: Date }[] })),
    prisma.tlLoadRun.groupBy({ by: ['reportCode'], where: { dryRun: false }, _max: { startedAt: true } }).catch(() => [] as { reportCode: string; _max: { startedAt: Date | null } }[]),
  ]);
  const lastBy = new Map(runs.map((r) => [r.reportCode, r._max.startedAt?.toISOString() ?? null]));
  const maxOf = (codes: string[]) => codes.map((c) => lastBy.get(c) ?? null).filter((x): x is string => !!x).sort().at(-1) ?? null;
  const lastLoadOf = (check: string) => {
    const codes = CHECK_REPORTS[check] ?? (tableToCode(check) ? [tableToCode(check)!] : check === 'tl_stock' ? ['T13'] : null);
    return codes ? maxOf(codes) : maxOf([...lastBy.keys()]);
  };
  return {
    ready: marks.ok,
    settings: s,
    // Fix list 14 (Puja 06-12-2026): the same opening-stock date as the stock check.
    steelFrom: stockFromSetting(sText(s, 'STEEL_STOCK_FROM')),
    marks: new Map(marks.r.map((m) => [markKey(m.checkKey, m.gapKey), { status: m.status, remark: m.remark, markedBy: m.markedByName, markedAt: m.markedAt.toISOString() }])),
    lastLoadOf,
    today: today(),
    warnDays: sNum(s, 'GAP_WARN_DAYS', 7) ?? 7,
    escalateDays: sNum(s, 'GAP_ESCALATE_DAYS', 30) ?? 30,
  };
});

const CHECK_RX = /^[a-z0-9_]{2,40}$/;

/** "Fixed in Tally" tick with a remark (accounts.edit). Re-ticking replaces the remark; edit_logs keeps the history. */
export async function markGap(f: Form, user: AuthUser) {
  const check = f.req('check', 'Check', 40);
  if (!CHECK_RX.test(check)) throw new UserError('Unknown check.');
  const key = f.req('key', 'Gap', 200);
  const remark = f.req('remark', 'Remark (what was corrected in Tally)', 300);
  const data = { status: 'FIXED', remark, gapText: f.str('text', 300), gapDate: f.date('date', 'Date'), amount: f.num('amount', 'Amount'), markedByName: user.name, markedAt: new Date(), clearedAt: null, clearedByName: null };
  const old = await prisma.accGapMark.findUnique({ where: { checkKey_gapKey: { checkKey: check, gapKey: key } } }).catch((e) => {
    if (missing(e)) throw new UserError(MIGRATION);
    throw e;
  });
  const row = await prisma.accGapMark.upsert({ where: { checkKey_gapKey: { checkKey: check, gapKey: key } }, create: { checkKey: check, gapKey: key, ...data }, update: data });
  await logEdit('acc_gap_marks', row.id, 'FIXED_IN_TALLY', old && !old.clearedAt ? { remark: old.remark, by: old.markedByName } : null, { check, key, remark }, user);
}

/** Undo a tick (the gap counts as open again). */
export async function unmarkGap(f: Form, user: AuthUser) {
  const check = f.req('check', 'Check', 40);
  const key = f.req('key', 'Gap', 200);
  const old = await prisma.accGapMark.findUnique({ where: { checkKey_gapKey: { checkKey: check, gapKey: key } } }).catch((e) => {
    if (missing(e)) throw new UserError(MIGRATION);
    throw e;
  });
  if (!old || old.clearedAt) throw new UserError('This gap is not ticked.');
  await prisma.accGapMark.update({ where: { id: old.id }, data: { clearedAt: new Date(), clearedByName: user.name } });
  await logEdit('acc_gap_marks', old.id, 'FIXED_IN_TALLY', { remark: old.remark, by: old.markedByName }, 'UNDONE', user);
}

/** Every open gap of the Accounts page as one list (Tally ↔ execution, stock, tax portals, bank, wrong heads, cash). */
export const gapRegister = cache(async () => {
  // Speed 24-12-2026: steel recon starts with the other checks (was read after them, one after another).
  const steelP = steelReconView().catch(() => null);
  const [ctx, wh, cash, bank, stat, flows, stock] = await Promise.all([
    gapCtx(),
    cachedChecks.wrong().catch(() => null),
    cachedChecks.cash().catch(() => null),
    cachedChecks.bank().catch(() => null),
    cachedChecks.stat().catch(() => null),
    allFlowGaps().catch(() => []),
    stockGaps().catch(() => null),
  ]);
  const items: GapItem[] = [];
  const notLoaded: string[] = [];
  const href = (t: string) => `/accounts/tally?t=${t}`;
  for (const f of flows) {
    const table = FLOW_TABLE.get(f.def.key);
    if (!table) continue;
    const check = table;
    const label = `${f.def.title} (Tally ↔ execution)`;
    const amt = (v: number | null) => (f.def.unit === '₹' ? v : null);
    const qty = (v: number | null) => (v !== null && f.def.unit === 'kg' ? ` · ${Math.round(v).toLocaleString('en-IN')} kg` : '');
    if (f.note && /not loaded/i.test(f.note)) notLoaded.push(f.def.title);
    for (const t of f.r.tallyOnly) items.push({ check, checkLabel: label, key: GK.flowTally(t.key), date: t.date || null, party: t.party, ref: t.label, text: `In Tally, not in execution${qty(t.kg)}`, amount: amt(t.kg), href: href(table) });
    for (const a of f.r.appOnly) if (!a.waiting) items.push({ check, checkLabel: label, key: GK.flowApp(a.key), date: a.date || null, party: a.party, ref: a.label, text: `In execution, not in Tally${qty(a.kg)}`, amount: amt(a.kg), href: href(table) });
    for (const p of f.r.pairs) if (p.status === 'SHORT' || p.status === 'OVER') items.push({ check, checkLabel: label, key: GK.flowDiff(p.tally.key), date: p.tally.date || null, party: p.tally.party, ref: p.tally.label, text: `${f.def.unit ?? 'Figure'} differs ${p.diffPct}%`, amount: f.def.unit === '₹' && p.tallyKg !== null && p.appKg !== null ? p.tallyKg - p.appKg : null, href: href(table) });
  }
  // Steel stock Tally vs factory gap lines (Puja 06-12-2026).
  const steel = await steelP;
  // Lines before the opening-stock date are for information only, never gaps.
  if (steel) for (const l of steel.lines) if (!l.beforeApp) items.push({ check: 'steel', checkLabel: 'Steel stock (Tally ↔ factory)', key: `${l.kind}|${l.doc}`, date: l.date, party: l.party, ref: l.doc, text: `${l.letter}. ${l.label} – ${l.kg} kg (owner ${l.owner}). ${l.note}`, amount: l.valueRs, href: href('steel') });
  if (stock?.loaded) for (const r of stock.rows) if (r.status !== 'OK') items.push({ check: 'tl_stock', checkLabel: 'Steel stock (Tally ↔ store)', key: GK.stock(r.sectionKey), date: stock.asOn, party: null, ref: r.sectionKey, text: `${r.status === 'TALLY_ONLY' ? 'In Tally, not in store' : r.status === 'APP_ONLY' ? 'In store, not in Tally' : 'kg differs'} (Tally ${r.tallyKg ?? '–'} / store ${r.appKg ?? '–'} kg)`, amount: null, href: href('tl_stock') });
  if (wh?.loaded) for (const r of wh.rows) items.push({ check: 'wronghead', checkLabel: 'Wrong head', key: GK.wronghead(r), date: r.date, party: r.party, ref: r.voucherNo, text: `${r.label}: ${r.item ?? r.ledger ?? ''}`, amount: r.amount, href: href('wronghead') });
  else notLoaded.push('Wrong head (Tally purchases)');
  if (cash) for (const r of cash.rows) items.push({ check: 'cash', checkLabel: 'Cash', key: GK.cash(r), date: r.date, party: r.who, ref: r.ref, text: `${r.label}: ${r.what}`, amount: r.amount, href: href('cash') });
  if (bank?.loaded) {
    for (const x of bank.stmtOnly) items.push({ check: 'bank', checkLabel: 'Bank statement vs books', key: GK.bankStmt(x.id), date: x.date, party: null, ref: x.ref, text: `In bank, not in books: ${x.narration ?? ''}`, amount: x.amount, href: href('bank') });
    for (const x of bank.bookOnly) items.push({ check: 'bank', checkLabel: 'Bank statement vs books', key: GK.bankBook(x.key), date: x.date, party: x.party, ref: x.ref, text: `In books, not in bank: ${x.label}`, amount: x.amount, href: href('bank') });
  } else notLoaded.push('Bank statement');
  if (stat) {
    const inv = (check: string, label: string, loaded: boolean, rows: typeof stat.purchases2B) => {
      if (!loaded) return notLoaded.push(label);
      for (const r of rows) if (r.status !== 'MATCHED') items.push({ check, checkLabel: label, key: GK.inv(r), date: r.date, party: r.party, ref: r.invoiceNo, text: r.label, amount: r.diff ?? r.books ?? r.portal, href: href(check) });
    };
    const cr = (check: string, label: string, loaded: boolean, rows: typeof stat.tds26) => {
      if (!loaded) return notLoaded.push(label);
      for (const r of rows) if (r.status !== 'MATCHED') items.push({ check, checkLabel: label, key: GK.credit(r), date: null, party: r.party, ref: r.partyId, text: r.label, amount: r.diff ?? r.books ?? r.portal, href: href(check) });
    };
    inv('gstr1', 'GSTR-1 vs Tally sales', stat.gstr1Loaded, stat.salesGstr1);
    inv('gstr2b', 'GSTR-2B vs Tally purchases', stat.twoBLoaded, stat.purchases2B);
    cr('gstr7', 'GSTR-7 GST-TDS', stat.gstTdsLoaded, stat.gstTds);
    cr('as26', '26AS TDS', stat.as26Loaded, stat.tds26);
    cr('tdsret', 'TDS return vs TDS due', stat.tdsReturnLoaded, stat.tdsReturn);
  }
  // Fix list 14 (Puja 06-12-2026): steel gaps only from the opening-stock date; older ones are noise – not listed,
  // not counted, not mailed.
  const kept = steelGapsFrom(items, ctx.steelFrom, (g) => STEEL_CHECKS.has(g.check));
  const aged = ageGaps(kept, ctx.marks, ctx);
  return { gaps: aged, summary: summariseGaps(aged), notLoaded, ctx, steelFrom: ctx.steelFrom, steelOlder: items.length - kept.length };
});

/** Scheduler job accounts-gaps-monthly (5th): the plain-text mail; sent only when the job's auto-send is ON. */
export async function gapMonthlyRun(o: { baseUrl: string }) {
  const r = await gapRegister();
  const t = today();
  const d = new Date(`${t.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  const month = d.toISOString().slice(0, 7);
  const m = gapMail(r.gaps, { month, baseUrl: o.baseUrl, escalateDays: r.ctx.escalateDays, notLoaded: r.notLoaded, steelFrom: r.steelFrom });
  return { month, subject: m.subject, text: m.text, open: m.open, escalated: m.escalated, marked: m.summary.marked, stillOpen: m.summary.stillOpen };
}

