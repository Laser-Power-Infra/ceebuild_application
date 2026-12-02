import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { archiveFile, cleanFileName } from '@/lib/s3';
import { addDays, monthStart } from '@/lib/accounts/dates';
import { complianceDueDates, expiryAlert, INSURANCE_KINDS, LICENCE_CATEGORIES, parseDaysList, REQUIRED_LICENCES, sumInsuredCheck } from '@/lib/accounts/registers';
import { accSettings, asDate, dec, Form, logCreate, logEdit, sNum, sText, today, ymd } from './common';

// Statutory licences & insurance register (agreed 01-12-2026): copy, owner, renewal steps, alerts 90/60/30,
// management view at 15, red on Home when expired; compliance calendar for returns; insurance sum insured vs
// stock / plant value (monthly), transit limit per consignment, claims.

async function alertCfg() {
  const s = await accSettings();
  return { days: parseDaysList(sText(s, 'LICENCE_ALERT_DAYS')), mgmt: sNum(s, 'MGMT_ALERT_DAYS', 15) ?? 15 };
}

async function upload(f: Form, prefix: string): Promise<{ fileKey: string; fileName: string } | null> {
  const file = f.file('file');
  if (!file) return null;
  if (file.size > 15 * 1024 * 1024) throw new UserError('File over 15 MB.');
  const key = await archiveFile(prefix, cleanFileName(file.name), Buffer.from(await file.arrayBuffer()), file.type || 'application/octet-stream');
  if (!key) throw new UserError('File storage (S3) is not set up – save without the copy and upload later.');
  return { fileKey: key, fileName: file.name };
}

export async function statutoryView() {
  const t = today();
  const cfg = await alertCfg();
  const [lic, pol, checks, claims, items, filings] = await Promise.all([
    prisma.accLicence.findMany({ where: { deletedAt: null }, orderBy: [{ expiryDate: 'asc' }, { name: 'asc' }] }),
    prisma.accInsurancePolicy.findMany({ where: { deletedAt: null }, orderBy: [{ expiryDate: 'asc' }] }),
    prisma.accInsuranceValueCheck.findMany({ orderBy: { month: 'desc' } }),
    prisma.accInsuranceClaim.findMany({ where: { deletedAt: null }, orderBy: { claimDate: 'desc' } }),
    prisma.accComplianceItem.findMany({ orderBy: { dueDay: 'asc' } }),
    prisma.accComplianceFiling.findMany({ where: { dueDate: { gte: asDate(addDays(t, -400))! } } }),
  ]);
  const licences = lic.map((l) => ({ id: l.id, category: l.category, name: l.name, authority: l.authority, licenceNo: l.licenceNo, issueDate: ymd(l.issueDate), expiryDate: ymd(l.expiryDate), owner: l.owner, renewalSteps: l.renewalSteps, fileKey: l.fileKey, fileName: l.fileName, remarks: l.remarks, ...expiryAlert(ymd(l.expiryDate), t, cfg.days, cfg.mgmt) }));
  const onFile = new Set(lic.map((l) => l.name.trim().toLowerCase()));
  const missing = REQUIRED_LICENCES.filter((n) => !onFile.has(n.toLowerCase()));
  const latestCheck = new Map<number, (typeof checks)[number]>();
  for (const c of checks) if (!latestCheck.has(c.policyId)) latestCheck.set(c.policyId, c);
  const thisMonth = monthStart(t);
  const policies = pol.map((p) => {
    const c = latestCheck.get(p.id);
    return {
      id: p.id, kind: p.kind, insurer: p.insurer, policyNo: p.policyNo, sumInsured: dec(p.sumInsured), premium: dec(p.premium), startDate: ymd(p.startDate), expiryDate: ymd(p.expiryDate), location: p.location, transitLimit: dec(p.transitLimit), owner: p.owner, fileKey: p.fileKey, fileName: p.fileName, remarks: p.remarks,
      ...expiryAlert(ymd(p.expiryDate), t, cfg.days, cfg.mgmt),
      check: c ? { month: ymd(c.month)!, value: dec(c.valueAtRisk), basis: c.basis, ...sumInsuredCheck(dec(p.sumInsured), dec(c.valueAtRisk)) } : null,
      checkDue: ['FIRE', 'STOCK', 'STOCK_GALVANISER'].includes(p.kind) && (!c || ymd(c.month)! < thisMonth),
    };
  });
  const filed = new Map(filings.map((x) => [`${x.itemId}|${x.period}`, x]));
  const calendar = items.filter((i) => i.active).flatMap((i) =>
    complianceDueDates({ ...i, estAmount: dec(i.estAmount) }, addDays(t, -60), addDays(t, 90)).map((d) => {
      const fl = filed.get(`${i.id}|${d.period}`);
      return { itemId: i.id, code: i.code, name: i.name, owner: i.owner, period: d.period, due: d.due, estAmount: dec(i.estAmount), filedOn: ymd(fl?.filedOn), ackNo: fl?.ackNo ?? null, amount: dec(fl?.amount), overdue: !fl?.filedOn && d.due < t };
    }),
  ).filter((c) => !c.filedOn || c.due >= addDays(t, -31)).sort((a, b) => a.due.localeCompare(b.due));
  return {
    alertDays: cfg.days, mgmtDays: cfg.mgmt, licences, missing, policies, calendar,
    claims: claims.map((c) => ({ id: c.id, policyId: c.policyId, claimDate: ymd(c.claimDate)!, incident: c.incident, amountClaimed: dec(c.amountClaimed), amountSettled: dec(c.amountSettled), status: c.status, settledDate: ymd(c.settledDate), remarks: c.remarks })),
    items: items.map((i) => ({ id: i.id, code: i.code, name: i.name, frequency: i.frequency, dueDay: i.dueDay, dueMonths: i.dueMonths, owner: i.owner, estAmount: dec(i.estAmount), active: i.active })),
    expired: [...licences.filter((l) => l.level === 'EXPIRED').map((l) => l.name), ...policies.filter((p) => p.level === 'EXPIRED').map((p) => `${p.kind} insurance`)],
  };
}

/** Expired licences / insurance (Home cockpit red strip). */
export async function expiredStatutory(): Promise<string[]> {
  const t = asDate(today())!;
  const [l, p] = await Promise.all([
    prisma.accLicence.findMany({ where: { deletedAt: null, expiryDate: { lt: t } }, select: { name: true } }),
    prisma.accInsurancePolicy.findMany({ where: { deletedAt: null, expiryDate: { lt: t } }, select: { kind: true, policyNo: true } }),
  ]);
  return [...l.map((x) => x.name), ...p.map((x) => `${x.kind} insurance${x.policyNo ? ` ${x.policyNo}` : ''}`)];
}

export async function saveLicence(f: Form, user: AuthUser) {
  const id = f.int('id');
  const file = await upload(f, 'accounts/licences');
  const data = { category: f.oneOf('category', LICENCE_CATEGORIES, 'LICENCE'), name: f.req('name', 'Name', 160), authority: f.str('authority', 160), licenceNo: f.str('licenceNo', 120), issueDate: f.date('issueDate'), expiryDate: f.date('expiryDate'), owner: f.str('owner', 120), renewalSteps: f.str('renewalSteps', 2000), remarks: f.str('remarks'), ...(file ?? {}) };
  if (id) {
    const old = await prisma.accLicence.findUnique({ where: { id } });
    if (!old || old.deletedAt) throw new UserError('Licence not found.');
    await prisma.accLicence.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
    await logEdit('acc_licences', id, 'ALL_FIELDS', old, data, user);
  } else {
    const r = await prisma.accLicence.create({ data: { ...data, createdByName: user.name } });
    await logCreate('acc_licences', r.id, data, user);
  }
}

export async function savePolicy(f: Form, user: AuthUser) {
  const id = f.int('id');
  const file = await upload(f, 'accounts/insurance');
  const data = { kind: f.oneOf('kind', INSURANCE_KINDS), insurer: f.str('insurer', 120), policyNo: f.str('policyNo', 120), sumInsured: f.num('sumInsured', 'Sum insured'), premium: f.num('premium', 'Premium'), startDate: f.date('startDate'), expiryDate: f.date('expiryDate'), location: f.str('location', 160), transitLimit: f.num('transitLimit', 'Transit limit'), owner: f.str('owner', 120), remarks: f.str('remarks'), ...(file ?? {}) };
  if (id) {
    const old = await prisma.accInsurancePolicy.findUnique({ where: { id } });
    if (!old || old.deletedAt) throw new UserError('Policy not found.');
    await prisma.accInsurancePolicy.update({ where: { id }, data });
    await logEdit('acc_insurance_policies', id, 'ALL_FIELDS', old, data, user);
  } else {
    const r = await prisma.accInsurancePolicy.create({ data: { ...data, createdByName: user.name } });
    await logCreate('acc_insurance_policies', r.id, data, user);
  }
}

export async function saveValueCheck(f: Form, user: AuthUser) {
  const policyId = f.id('policyId', 'Policy');
  const month = asDate(monthStart(f.req('month', 'Month', 10).slice(0, 7) + '-01'))!;
  const data = { valueAtRisk: f.reqNum('valueAtRisk', 'Stock / plant value'), basis: f.str('basis', 200), createdByName: user.name };
  const r = await prisma.accInsuranceValueCheck.upsert({ where: { policyId_month: { policyId, month } }, create: { policyId, month, ...data }, update: data });
  await logEdit('acc_insurance_value_checks', r.id, 'value_at_risk', null, { policyId, month: ymd(month), ...data }, user);
}

export async function saveClaim(f: Form, user: AuthUser) {
  const id = f.int('id');
  const data = { policyId: f.id('policyId', 'Policy'), claimDate: f.reqDate('claimDate', 'Claim date'), incident: f.req('incident', 'Incident', 1000), amountClaimed: f.num('amountClaimed'), amountSettled: f.num('amountSettled'), status: f.oneOf('status', ['OPEN', 'SURVEY', 'SUBMITTED', 'SETTLED', 'REJECTED'] as const, 'OPEN'), settledDate: f.date('settledDate'), remarks: f.str('remarks') };
  if (id) {
    const old = await prisma.accInsuranceClaim.findUnique({ where: { id } });
    if (!old) throw new UserError('Claim not found.');
    await prisma.accInsuranceClaim.update({ where: { id }, data });
    await logEdit('acc_insurance_claims', id, 'ALL_FIELDS', old, data, user);
  } else {
    const r = await prisma.accInsuranceClaim.create({ data: { ...data, createdByName: user.name } });
    await logCreate('acc_insurance_claims', r.id, data, user);
  }
}

export async function saveFiling(f: Form, user: AuthUser) {
  const itemId = f.id('itemId', 'Return');
  const period = f.req('period', 'Period', 7);
  const data = { dueDate: f.reqDate('due', 'Due date'), filedOn: f.reqDate('filedOn', 'Filed on'), ackNo: f.str('ackNo', 120), amount: f.num('amount', 'Amount'), remarks: f.str('remarks'), createdByName: user.name };
  const r = await prisma.accComplianceFiling.upsert({ where: { itemId_period: { itemId, period } }, create: { itemId, period, ...data }, update: data });
  await logEdit('acc_compliance_filings', r.id, 'filed_on', null, { itemId, period, filedOn: ymd(data.filedOn), ackNo: data.ackNo, amount: data.amount }, user);
}

export async function saveComplianceItem(f: Form, user: AuthUser) {
  const id = f.int('id');
  const data = { code: f.req('code', 'Code', 30).toUpperCase(), name: f.req('name', 'Name', 160), frequency: f.oneOf('frequency', ['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'] as const), dueDay: f.int('dueDay', 'Due day') ?? 1, dueMonths: f.str('dueMonths', 40), owner: f.str('owner', 120), estAmount: f.num('estAmount', 'Estimated amount'), active: id ? f.bool('active') : true };
  if (data.dueDay < 1 || data.dueDay > 31) throw new UserError('Due day must be 1–31.');
  if (id) {
    const old = await prisma.accComplianceItem.findUnique({ where: { id } });
    await prisma.accComplianceItem.update({ where: { id }, data });
    await logEdit('acc_compliance_items', id, 'ALL_FIELDS', old, data, user);
  } else {
    const r = await prisma.accComplianceItem.create({ data });
    await logCreate('acc_compliance_items', r.id, data, user);
  }
}

export async function deleteStatutory(f: Form, user: AuthUser) {
  const id = f.id('id');
  const table = f.oneOf('table', ['acc_licences', 'acc_insurance_policies', 'acc_insurance_claims'] as const);
  const now = new Date();
  if (table === 'acc_licences') await prisma.accLicence.update({ where: { id }, data: { deletedAt: now } });
  else if (table === 'acc_insurance_policies') await prisma.accInsurancePolicy.update({ where: { id }, data: { deletedAt: now } });
  else await prisma.accInsuranceClaim.update({ where: { id }, data: { deletedAt: now } });
  await logEdit(table.toLowerCase(), id, 'deleted_at', null, now.toISOString(), user);
}
