import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { monthStart } from '@/lib/accounts/dates';
import { groupCompanyOf, groupPriceCheck, groupReconDiffs } from '@/lib/accounts/matching';
import { bucketOf, daysBetween } from '@/lib/finance/ageing';
import { getFinanceOverview } from '@/modules/finance/server/profit';
import { tallyLoaded } from '@/modules/finance/server/tally';
import { accSettings, asDate, dec, Form, logCreate, logEdit, sNum, today, ymd } from './common';

// Inter-company (agreed 01-12-2026): group company master (Laser, GMD, UIC, Dailmer) with GSTIN + agreed pricing
// basis; group prices checked against basis and minimum VA; monthly group ledger reconciliation with Tally both
// ways; group share, ageing and margin. Group movements (challan / invoice) are made by the dispatch / outside
// job-work screens – linked here, not duplicated.

export async function groupView() {
  const t = today();
  // Speed 24-12-2026: the finance roll-up and the latest receivable / payable dates start with the first reads (were
  // read one after another after them).
  const ovP = getFinanceOverview().then((ov) => ({ ov }), () => null);
  const [cos, recons, checks, loaded, s, recvMax, payMax] = await Promise.all([
    prisma.accGroupCompany.findMany({ orderBy: { id: 'asc' } }),
    prisma.accGroupRecon.findMany({ orderBy: { month: 'desc' }, take: 60 }),
    prisma.accGroupPriceCheck.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
    tallyLoaded(),
    accSettings(),
    prisma.tlReceivable.aggregate({ _max: { asOnDate: true } }),
    prisma.tlPayable.aggregate({ _max: { asOnDate: true } }),
  ]);
  const fyStart = asDate(`${Number(t.slice(5, 7)) >= 4 ? t.slice(0, 4) : Number(t.slice(0, 4)) - 1}-04-01`)!;
  const [sales, recv, pays] = await Promise.all([
    prisma.tlSales.findMany({ where: { voucherDate: { gte: fyStart } }, select: { partyName: true, taxableValue: true } }),
    prisma.tlReceivable.findMany({ where: { asOnDate: recvMax._max.asOnDate ?? new Date(0) }, select: { partyName: true, pendingAmount: true, billDate: true } }),
    prisma.tlPayable.findMany({ where: { asOnDate: payMax._max.asOnDate ?? new Date(0) }, select: { partyName: true, pendingAmount: true } }),
  ]);
  const totalSales = sales.reduce((a, x) => a + (dec(x.taxableValue) ?? 0), 0);
  const per = new Map<number, { sales: number; recv: number; pay: number; buckets: Record<string, number> }>();
  const get = (id: number) => per.get(id) ?? per.set(id, { sales: 0, recv: 0, pay: 0, buckets: { '0-30': 0, '31-60': 0, '61-90': 0, '>90': 0 } }).get(id)!;
  for (const x of sales) {
    const c = groupCompanyOf(x.partyName, cos);
    if (c) get(c.id).sales += dec(x.taxableValue) ?? 0;
  }
  for (const x of recv) {
    const c = groupCompanyOf(x.partyName, cos);
    if (!c) continue;
    const amt = Math.abs(dec(x.pendingAmount) ?? 0);
    get(c.id).recv += amt;
    get(c.id).buckets[bucketOf(x.billDate ? daysBetween(ymd(x.billDate)!, t) : 9999)] += amt;
  }
  for (const x of pays) {
    const c = groupCompanyOf(x.partyName, cos);
    if (c) get(c.id).pay += Math.abs(dec(x.pendingAmount) ?? 0);
  }
  // margin by client from the finance roll-up (client names are master names)
  let margin = new Map<number, { vaPct: number | null; profit: number }>();
  try {
    const r = await ovP;
    if (!r) throw new Error('finance overview failed');
    const { ov } = r;
    margin = new Map(
      cos.map((c) => {
        const rows = (ov.rollups?.client ?? []).filter((r) => groupCompanyOf(r.key, [c]));
        const rev = rows.reduce((a, r) => a + r.revenue, 0);
        const cost = rows.reduce((a, r) => a + r.cost, 0);
        return [c.id, { vaPct: rows.length && cost ? Math.round(((rev - cost) / cost) * 1000) / 10 : null, profit: rows.reduce((a, r) => a + r.profit, 0) }];
      }),
    );
  } catch {
    /* profit roll-up unavailable – margin shows "–" */
  }
  const minVa = sNum(s, 'GROUP_MIN_VA_PCT', 8) ?? 8;
  return {
    loaded: { T01: loaded.T01, T10: loaded.T10, T11: loaded.T11 },
    minVa,
    companies: cos.map((c) => {
      const p = per.get(c.id);
      return {
        id: c.id, code: c.code, name: c.name, gstin: c.gstin, pricingBasis: c.pricingBasis, minVaPct: dec(c.minVaPct), aliases: c.aliases, active: c.active, remarks: c.remarks,
        pending: !c.gstin || !c.pricingBasis,
        sales: p?.sales ?? 0, sharePct: totalSales ? Math.round(((p?.sales ?? 0) / totalSales) * 1000) / 10 : null, receivable: p?.recv ?? 0, payable: p?.pay ?? 0, buckets: p?.buckets ?? null,
        vaPct: margin.get(c.id)?.vaPct ?? null, profit: margin.get(c.id)?.profit ?? null,
      };
    }),
    recons: recons.map((r) => ({ id: r.id, companyId: r.companyId, month: ymd(r.month)!.slice(0, 7), app: dec(r.appBalance), tally: dec(r.tallyBalance), theirs: dec(r.theirBalance), status: r.status, remarks: r.remarks, by: r.createdByName, ...groupReconDiffs({ app: dec(r.appBalance), tally: dec(r.tallyBalance), theirs: dec(r.theirBalance) }) })),
    checks: checks.map((c) => ({ id: c.id, companyId: c.companyId, ref: c.ref, item: c.item, rate: dec(c.rate), cost: dec(c.costPerUnit), basis: dec(c.basisRate), vaPct: dec(c.vaPct), result: c.result, remarks: c.remarks, by: c.createdByName, at: c.createdAt.toISOString().slice(0, 10) })),
  };
}

export async function saveCompany(f: Form, user: AuthUser) {
  const id = f.id('id', 'Company');
  const gstin = f.str('gstin', 15)?.toUpperCase() ?? null;
  if (gstin && !/^\d{2}[A-Z0-9]{13}$/.test(gstin)) throw new UserError('GSTIN must be 15 characters (2 digits + 13 letters / digits).');
  const data = { name: f.req('name', 'Name', 160), gstin, pricingBasis: f.str('pricingBasis', 500), minVaPct: f.num('minVaPct', 'Min VA %'), aliases: f.str('aliases', 500), remarks: f.str('remarks'), active: f.bool('active'), updatedByName: user.name, updatedAt: new Date() };
  const old = await prisma.accGroupCompany.findUnique({ where: { id } });
  if (!old) throw new UserError('Company not found.');
  await prisma.accGroupCompany.update({ where: { id }, data });
  await logEdit('acc_group_companies', id, 'ALL_FIELDS', old, data, user);
}

export async function saveGroupRecon(f: Form, user: AuthUser) {
  const companyId = f.id('companyId', 'Company');
  const month = asDate(monthStart(`${f.req('month', 'Month', 7)}-01`))!;
  const data = { appBalance: f.num('app', 'App balance'), tallyBalance: f.num('tally', 'Tally balance'), theirBalance: f.num('theirs', 'Their balance'), remarks: f.str('remarks'), createdByName: user.name, updatedAt: new Date() };
  const d = groupReconDiffs({ app: data.appBalance, tally: data.tallyBalance, theirs: data.theirBalance });
  const status = d.matched ? 'MATCHED' : data.remarks ? 'DIFFERENCE_EXPLAINED' : 'OPEN';
  const r = await prisma.accGroupRecon.upsert({ where: { companyId_month: { companyId, month } }, create: { companyId, month, ...data, status }, update: { ...data, status } });
  await logEdit('acc_group_recons', r.id, 'balances', null, { companyId, month: ymd(month), ...data, status }, user);
}

export async function savePriceCheck(f: Form, user: AuthUser) {
  const companyId = f.id('companyId', 'Company');
  const c = await prisma.accGroupCompany.findUnique({ where: { id: companyId } });
  if (!c) throw new UserError('Company not found.');
  const s = await accSettings();
  const rate = f.reqNum('rate', 'Rate');
  const cost = f.num('cost', 'Cost');
  const basisRate = f.num('basisRate', 'Basis rate');
  const minVaPct = dec(c.minVaPct) ?? sNum(s, 'GROUP_MIN_VA_PCT', 8) ?? 8;
  const r = groupPriceCheck({ rate, cost, basisRate, minVaPct });
  const data = { companyId, ref: f.str('ref', 120), item: f.str('item', 200), rate, costPerUnit: cost, basisRate, vaPct: r.vaPct, result: r.result, remarks: f.str('remarks') ?? r.note, createdByName: user.name };
  const row = await prisma.accGroupPriceCheck.create({ data });
  await logCreate('acc_group_price_checks', row.id, data, user);
}
