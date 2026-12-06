import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import {
  ASSET_CATEGORIES,
  ASSET_COST_KINDS,
  DISPOSAL_METHODS,
  belongsInRegister,
  breakdownHours,
  capexBudgetCheck,
  capexStatus,
  costPerMt,
  fyOf,
  paybackMonths,
  repairOrReplace,
  verificationDue,
  type Decision,
} from '@/lib/admin/assets';
import { emailList } from '@/lib/admin/vault';
import { d10, isoDate, logEdit, numOf, obj, optNum, reqDate, reqNum, str } from '@/modules/registers/server/parse';
import { getSettings, numSetting, userEmail } from './settings';

// Asset register (linked to the machine master) and capex (spec 7D, agreed 01-12-2026).

const sql = Prisma.sql;
const todayStr = () => new Date().toISOString().slice(0, 10);
const YEAR_MS = 365 * 86_400_000;

export async function assetRegister() {
  const s = await getSettings();
  const since = new Date(Date.now() - YEAR_MS);
  const [assets, machines, instruments, verifs, costs, disposals, breakdowns, output] = await Promise.all([
    prisma.fixedAsset.findMany({ where: { deletedAt: null }, orderBy: { assetTag: 'asc' } }),
    prisma.machine.findMany({ select: { id: true, code: true, name: true, shiftsPerDay: true, hoursPerShift: true, machineStatus: true }, orderBy: { code: 'asc' } }),
    prisma.qaInstrument.findMany({ select: { id: true, name: true, instrumentNo: true, dueDate: true }, orderBy: { instrumentNo: 'asc' } }),
    prisma.assetVerification.findMany({ orderBy: { verifiedOn: 'desc' } }),
    prisma.assetCostEntry.findMany({ where: { deletedAt: null }, orderBy: { entryDate: 'desc' } }),
    prisma.assetDisposal.findMany({ orderBy: { id: 'desc' } }),
    prisma.machineBreakdown.findMany({ where: { OR: [{ toAt: null }, { toAt: { gte: since } }] }, select: { machineId: true, fromAt: true, toAt: true } }),
    // kg processed per machine in 12 months = pieces × cut length × standard kg/m (section master)
    prisma.$queryRaw<{ machine_id: number; kg: number }[]>(sql`
      SELECT pe.machine_id, coalesce(sum(pe.pieces * pe.length_mm / 1000.0 * sm.kg_per_m), 0)::float AS kg
      FROM production_entries pe JOIN section_master sm ON sm.section_key = pe.section_key
      WHERE pe.entry_date >= ${since} AND pe.length_mm IS NOT NULL GROUP BY pe.machine_id`).catch(() => []),
  ]);
  const rules = {
    repairReplacePct: numSetting(s, 'ASSET_REPAIR_REPLACE_PCT'),
    breakdownHoursFlag: numSetting(s, 'ASSET_BREAKDOWN_HOURS_FLAG'),
    verifyIntervalDays: numSetting(s, 'ASSET_VERIFY_INTERVAL_DAYS') ?? 365,
    valueThresholdRs: numSetting(s, 'ASSET_VALUE_THRESHOLD_RS'),
  };
  const M = new Map(machines.map((m) => [m.id, m]));
  const I = new Map(instruments.map((i) => [i.id, i]));
  const OUT = new Map(output.map((o) => [o.machine_id, o.kg]));
  const t = todayStr();
  return {
    rules,
    thresholdPending: s.ASSET_VALUE_THRESHOLD_RS === '',
    machines: machines.map((m) => ({ id: m.id, label: `${m.code} – ${m.name}` })),
    instruments: instruments.map((i) => ({ id: i.id, label: `${i.instrumentNo} – ${i.name}` })),
    unregisteredMachines: machines.filter((m) => !assets.some((a) => a.machineId === m.id)).map((m) => `${m.code} – ${m.name}`),
    rows: assets.map((a) => {
      const cost = numOf(a.costRs);
      const ce = costs.filter((c) => c.assetId === a.id);
      const maint12 = ce.filter((c) => c.entryDate >= since).reduce((x, c) => x + (numOf(c.amountRs) ?? 0), 0);
      const bdHours = a.machineId ? breakdownHours(breakdowns.filter((b) => b.machineId === a.machineId), since.getTime(), Date.now()) : 0;
      const kg = a.machineId ? OUT.get(a.machineId) ?? 0 : 0;
      const lastV = verifs.find((v) => v.assetId === a.id);
      const vd = verificationDue(d10(lastV?.verifiedOn), t, rules.verifyIntervalDays);
      const rr = repairOrReplace({ costRs: cost, maint12mRs: maint12, breakdownHours12m: bdHours }, rules);
      const m = a.machineId ? M.get(a.machineId) : null;
      const inst = a.instrumentId ? I.get(a.instrumentId) : null;
      return {
        id: a.id,
        assetTag: a.assetTag,
        name: a.name,
        category: a.category,
        machineId: a.machineId,
        machine: m ? `${m.code} – ${m.name}` : null,
        machineStatus: m?.machineStatus ?? null,
        instrumentId: a.instrumentId,
        instrument: inst ? `${inst.instrumentNo} (calibration due ${d10(inst.dueDate) ?? '–'})` : null,
        location: a.location,
        make: a.make,
        model: a.model,
        serialNo: a.serialNo,
        invoiceNo: a.invoiceNo,
        invoiceDate: d10(a.invoiceDate),
        costRs: cost,
        tallyFaRef: a.tallyFaRef,
        insuranceRef: a.insuranceRef,
        commissionedOn: d10(a.commissionedOn),
        status: a.status,
        remarks: a.remarks,
        maint12mRs: maint12,
        breakdownHours12m: bdHours,
        outputMt12m: Math.round(kg / 10) / 100,
        costPerMt: costPerMt(maint12, kg),
        repairReplace: rr,
        lastVerified: d10(lastV?.verifiedOn),
        lastVerifiedFound: lastV?.found ?? null,
        lastVerifiedPhoto: lastV?.photoKey ?? null,
        verificationDue: vd.due,
        nextVerification: vd.nextDue,
        inRegisterRule: belongsInRegister(a.category, cost, rules.valueThresholdRs),
        costs: ce.slice(0, 20).map((c) => ({ id: c.id, date: d10(c.entryDate), kind: c.kind, amountRs: numOf(c.amountRs), remarks: c.remarks })),
        disposals: disposals.filter((d) => d.assetId === a.id).map((d) => ({ id: d.id, method: d.method, reason: d.reason, expectedValueRs: numOf(d.expectedValueRs), status: d.status, requestedByName: d.requestedByName, decidedByName: d.decidedByName, decisionRemark: d.decisionRemark })),
      };
    }),
  };
}

const ASSET_TEXT = ['name', 'location', 'make', 'model', 'serialNo', 'invoiceNo', 'tallyFaRef', 'insuranceRef', 'remarks'] as const;

export async function saveAsset(input: unknown, user: AuthUser) {
  const o = obj(input);
  const id = Number(o.id) || null;
  const assetTag = str(o.assetTag, 40)?.toUpperCase();
  if (!assetTag) throw new UserError('Give the asset tag no.');
  const category = String(o.category ?? '');
  if (!(ASSET_CATEGORIES as readonly string[]).includes(category)) throw new UserError('Choose the category.');
  const data: Record<string, unknown> = { assetTag, category };
  for (const f of ASSET_TEXT) data[f] = str(o[f], f === 'remarks' ? 1000 : 200);
  if (!data.name) throw new UserError('Give the asset name.');
  data.machineId = Number(o.machineId) || null;
  data.instrumentId = Number(o.instrumentId) || null;
  data.costRs = optNum(o.costRs, 'Cost');
  for (const f of ['invoiceDate', 'commissionedOn'] as const) {
    const d = isoDate(o[f]);
    data[f] = d ? new Date(`${d}T00:00:00Z`) : null;
  }
  if (o.status && ['ACTIVE', 'UNDER_REPAIR'].includes(String(o.status))) data.status = String(o.status);
  return prisma.$transaction(async (tx) => {
    if (id) {
      const before = await tx.fixedAsset.findUnique({ where: { id } });
      if (!before || before.deletedAt) throw new UserError('Not found.');
      if (before.status === 'DISPOSED') throw new UserError('A disposed asset cannot be changed.');
      await tx.fixedAsset.update({ where: { id }, data });
      for (const [k, v] of Object.entries(data)) {
        const a = (before as Record<string, unknown>)[k];
        const av = a instanceof Date ? d10(a) : a === null || a === undefined ? '' : String(a);
        const bv = v instanceof Date ? d10(v) : v === null || v === undefined ? '' : String(v);
        if (av !== bv) await logEdit(tx, user, 'fixed_assets', id, k, av || null, bv || null);
      }
      return id;
    }
    const a = await tx.fixedAsset.create({ data: { ...(data as object), createdByName: user.name } as never });
    await logEdit(tx, user, 'fixed_assets', a.id, 'ALL_FIELDS', 'NONE (New Record)', { assetTag, category, name: data.name, costRs: data.costRs });
    return a.id;
  });
}

export async function addAssetCost(assetId: number, input: unknown, user: AuthUser) {
  const o = obj(input);
  const kind = String(o.kind ?? '');
  if (!(ASSET_COST_KINDS as readonly string[]).includes(kind)) throw new UserError('Choose PM / repair / spares / other.');
  const amount = reqNum(o.amountRs, 'Amount');
  const date = reqDate(o.date, 'Date');
  await prisma.$transaction(async (tx) => {
    const c = await tx.assetCostEntry.create({ data: { assetId, kind, amountRs: amount, entryDate: date, remarks: str(o.remarks, 500), createdByName: user.name } });
    await logEdit(tx, user, 'asset_cost_entries', c.id, 'ALL_FIELDS', 'NONE (New Record)', { assetId, kind, amount, date: d10(date) });
  });
}

/** Yearly physical verification with photo (photo uploaded to S3 by the page via /api/upload; key stored here). */
export async function addVerification(assetId: number, input: unknown, user: AuthUser) {
  const o = obj(input);
  const date = reqDate(o.date, 'Verification date');
  if (d10(date)! > todayStr()) throw new UserError('Verification date cannot be in the future.');
  const found = o.found !== false && o.found !== 'false';
  const photoKey = str(o.photoKey, 500);
  if (found && !photoKey) throw new UserError('Attach the photo of the asset (with its tag).');
  await prisma.$transaction(async (tx) => {
    const v = await tx.assetVerification.create({ data: { assetId, verifiedOn: date, found, condition: str(o.condition, 200), photoKey, remarks: str(o.remarks, 500), verifiedByName: user.name } });
    await logEdit(tx, user, 'asset_verifications', v.id, 'ALL_FIELDS', 'NONE (New Record)', { assetId, date: d10(date), found });
  });
}

export async function requestDisposal(assetId: number, input: unknown, user: AuthUser) {
  const o = obj(input);
  const method = String(o.method ?? '');
  if (!(DISPOSAL_METHODS as readonly string[]).includes(method)) throw new UserError('Choose how it is disposed.');
  const reason = str(o.reason, 500);
  if (!reason) throw new UserError('Give the reason.');
  const a = await prisma.fixedAsset.findUnique({ where: { id: assetId } });
  if (!a || a.deletedAt) throw new UserError('Asset not found.');
  if (a.status === 'DISPOSED' || a.status === 'DISPOSAL_PENDING') throw new UserError('A disposal is already pending / done.');
  await prisma.$transaction(async (tx) => {
    const d = await tx.assetDisposal.create({ data: { assetId, method, reason, expectedValueRs: optNum(o.expectedValueRs, 'Expected value'), requestedByName: user.name } });
    await tx.fixedAsset.update({ where: { id: assetId }, data: { status: 'DISPOSAL_PENDING' } });
    await logEdit(tx, user, 'asset_disposals', d.id, 'ALL_FIELDS', 'NONE (New Record)', { assetId, method, reason });
    await logEdit(tx, user, 'fixed_assets', assetId, 'status', a.status, 'DISPOSAL_PENDING');
  });
}

/** Disposal approval: only DISPOSAL_APPROVER_EMAILS (default Puja). */
export async function decideDisposal(disposalId: number, approve: boolean, remark: unknown, user: AuthUser) {
  const s = await getSettings();
  if (!emailList(s.DISPOSAL_APPROVER_EMAILS).includes(await userEmail(user.id))) throw new UserError('Only the disposal approver (Puja) can decide a disposal.');
  const d = await prisma.assetDisposal.findUnique({ where: { id: disposalId } });
  if (!d || d.status !== 'PENDING') throw new UserError('No pending disposal.');
  const rm = str(remark, 500);
  if (!approve && !rm) throw new UserError('Give the reason for rejecting.');
  await prisma.$transaction(async (tx) => {
    await tx.assetDisposal.update({ where: { id: disposalId }, data: { status: approve ? 'APPROVED' : 'REJECTED', decidedByName: user.name, decidedAt: new Date(), decisionRemark: rm } });
    await tx.fixedAsset.update({ where: { id: d.assetId }, data: { status: approve ? 'DISPOSED' : 'ACTIVE' } });
    await logEdit(tx, user, 'asset_disposals', disposalId, 'status', 'PENDING', approve ? 'APPROVED' : 'REJECTED');
    await logEdit(tx, user, 'fixed_assets', d.assetId, 'status', 'DISPOSAL_PENDING', approve ? 'DISPOSED' : 'ACTIVE');
  });
}

// ---------- capex
export async function capexView(user: AuthUser) {
  const [s, budgets, proposals, email] = await Promise.all([getSettings(), prisma.capexBudget.findMany({ orderBy: [{ fy: 'desc' }, { category: 'asc' }] }), prisma.capexProposal.findMany({ orderBy: { id: 'desc' } }), userEmail(user.id)]);
  const committed = (fy: string, exceptId?: number) =>
    proposals.filter((p) => p.fy === fy && p.id !== exceptId && (p.status === 'APPROVED' || p.status === 'COMMISSIONED')).reduce((x, p) => x + (numOf(p.amountRs) ?? 0), 0);
  const budgetOf = (fy: string) => {
    const b = budgets.find((x) => x.fy === fy && x.category === 'ALL');
    return b ? numOf(b.amountRs) : null;
  };
  const a1 = emailList(s.CAPEX_APPROVER1_EMAIL);
  const a2 = emailList(s.CAPEX_APPROVER2_EMAIL);
  return {
    currentFy: fyOf(todayStr()),
    approver2Pending: a2.length === 0,
    iAmApprover1: a1.includes(email),
    iAmApprover2: a2.includes(email),
    budgets: budgets.map((b) => ({ id: b.id, fy: b.fy, category: b.category, amountRs: numOf(b.amountRs), committedRs: committed(b.fy), remarks: b.remarks })),
    proposals: proposals.map((p) => {
      const amt = numOf(p.amountRs) ?? 0;
      return {
        id: p.id,
        proposalNo: p.proposalNo,
        fy: p.fy,
        title: p.title,
        category: p.category,
        needEvidence: p.needEvidence,
        quotes: (Array.isArray(p.quotes) ? p.quotes : []) as { vendor: string; amountRs: number; note?: string }[],
        amountRs: amt,
        outputGain: p.outputGain,
        annualBenefitRs: numOf(p.annualBenefitRs),
        paybackMonths: numOf(p.paybackMonths),
        status: p.status,
        approver1: p.approver1Decision ? `${p.approver1Decision} – ${p.approver1Name}` : null,
        approver2: p.approver2Decision ? `${p.approver2Decision} – ${p.approver2Name}` : null,
        decisionRemark: p.decisionRemark,
        assetId: p.assetId,
        commissionedOn: d10(p.commissionedOn),
        review6mActual: p.review6mActual,
        review6mDue: !!p.commissionedOn && Date.now() - p.commissionedOn.getTime() > 182 * 86_400_000 && !p.review6mActual,
        budget: capexBudgetCheck(budgetOf(p.fy), committed(p.fy, p.id), p.status === 'REJECTED' || p.status === 'WITHDRAWN' ? 0 : amt),
        createdByName: p.createdByName,
      };
    }),
  };
}

export async function saveCapexBudget(input: unknown, user: AuthUser) {
  const o = obj(input);
  const fy = String(o.fy ?? '').trim();
  if (!/^\d{4}-\d{2}$/.test(fy)) throw new UserError('Financial year like 2026-27.');
  const amount = reqNum(o.amountRs, 'Budget');
  const before = await prisma.capexBudget.findUnique({ where: { fy_category: { fy, category: 'ALL' } } });
  await prisma.$transaction(async (tx) => {
    const b = await tx.capexBudget.upsert({ where: { fy_category: { fy, category: 'ALL' } }, create: { fy, category: 'ALL', amountRs: amount, remarks: str(o.remarks, 300), updatedByName: user.name }, update: { amountRs: amount, remarks: str(o.remarks, 300), updatedByName: user.name } });
    await logEdit(tx, user, 'capex_budgets', b.id, 'amount_rs', before ? String(numOf(before.amountRs)) : null, String(amount));
  });
}

export async function saveCapexProposal(input: unknown, user: AuthUser, submit: boolean) {
  const o = obj(input);
  const id = Number(o.id) || null;
  const title = str(o.title, 200);
  if (!title) throw new UserError('Give the proposal title.');
  const amount = reqNum(o.amountRs, 'Amount');
  const annual = optNum(o.annualBenefitRs, 'Annual benefit');
  const quotes = (Array.isArray(o.quotes) ? o.quotes : [])
    .map((q) => obj(q))
    .map((q) => ({ vendor: str(q.vendor, 120) ?? '', amountRs: Number(q.amountRs) || 0, note: str(q.note, 200) ?? '' }))
    .filter((q) => q.vendor);
  if (submit && !str(o.needEvidence, 2000)) throw new UserError('Give the need evidence before submitting.');
  if (submit && quotes.length === 0) throw new UserError('Add at least one quote before submitting.');
  const data = {
    title,
    category: String(o.category ?? 'PLANT'),
    needEvidence: str(o.needEvidence, 2000),
    quotes,
    amountRs: amount,
    outputGain: str(o.outputGain, 1000),
    annualBenefitRs: annual,
    paybackMonths: paybackMonths(amount, annual),
    status: submit ? 'PENDING' : 'DRAFT',
  };
  return prisma.$transaction(async (tx) => {
    if (id) {
      const b = await tx.capexProposal.findUnique({ where: { id } });
      if (!b) throw new UserError('Not found.');
      if (!['DRAFT', 'PENDING'].includes(b.status) || b.approver1Decision || b.approver2Decision) throw new UserError('A decided proposal cannot be edited.');
      await tx.capexProposal.update({ where: { id }, data });
      await logEdit(tx, user, 'capex_proposals', id, 'ALL_FIELDS', { status: b.status, amountRs: numOf(b.amountRs) }, { status: data.status, amountRs: amount });
      return id;
    }
    const fy = fyOf(todayStr());
    const n = await tx.capexProposal.count({ where: { fy } });
    const p = await tx.capexProposal.create({ data: { ...data, fy, proposalNo: `CAPEX/${fy}/${String(n + 1).padStart(3, '0')}`, createdByName: user.name } });
    await logEdit(tx, user, 'capex_proposals', p.id, 'ALL_FIELDS', 'NONE (New Record)', { proposalNo: p.proposalNo, title, amount });
    return p.id;
  });
}

/**
 * Approval (Puja + Deepakji). Approver 1 / 2 by login email (admin settings). While Deepakji's login email is
 * pending, an Admin may record his decision given offline ("recorded by …"), logged.
 */
export async function decideCapex(id: number, slot: 1 | 2, approve: boolean, remark: unknown, user: AuthUser) {
  const s = await getSettings();
  const email = await userEmail(user.id);
  const list = emailList(slot === 1 ? s.CAPEX_APPROVER1_EMAIL : s.CAPEX_APPROVER2_EMAIL);
  const onBehalf = slot === 2 && list.length === 0 && isAdminRole(user.role);
  if (!list.includes(email) && !onBehalf) throw new UserError(slot === 1 ? 'Only Puja can give approval 1.' : 'Only Deepakji can give approval 2.');
  const p = await prisma.capexProposal.findUnique({ where: { id } });
  if (!p || p.status !== 'PENDING') throw new UserError('Only a submitted (pending) proposal can be decided.');
  const rm = str(remark, 500);
  if (!approve && !rm) throw new UserError('Give the reason for rejecting.');
  const decision: Decision = approve ? 'APPROVED' : 'REJECTED';
  const name = onBehalf ? `Deepakji (recorded by ${user.name})` : user.name;
  const d1 = slot === 1 ? decision : (p.approver1Decision as Decision);
  const d2 = slot === 2 ? decision : (p.approver2Decision as Decision);
  const status = capexStatus(d1, d2);
  await prisma.$transaction(async (tx) => {
    await tx.capexProposal.update({
      where: { id },
      data: slot === 1 ? { approver1Decision: decision, approver1Name: name, approver1At: new Date(), status, decisionRemark: rm ?? p.decisionRemark } : { approver2Decision: decision, approver2Name: name, approver2At: new Date(), status, decisionRemark: rm ?? p.decisionRemark },
    });
    await logEdit(tx, user, 'capex_proposals', id, `approver${slot}`, null, { decision, name, remark: rm });
    if (status !== p.status) await logEdit(tx, user, 'capex_proposals', id, 'status', p.status, status);
  });
}

/** Post-commissioning: link the new asset (added to the register / machine master) and later the 6-month review. */
export async function commissionCapex(id: number, input: unknown, user: AuthUser) {
  const o = obj(input);
  const p = await prisma.capexProposal.findUnique({ where: { id } });
  if (!p) throw new UserError('Not found.');
  const review = str(o.review6mActual, 2000);
  if (p.status === 'COMMISSIONED' && review) {
    await prisma.$transaction(async (tx) => {
      await tx.capexProposal.update({ where: { id }, data: { review6mActual: review } });
      await logEdit(tx, user, 'capex_proposals', id, 'review_6m_actual', p.review6mActual, review);
    });
    return;
  }
  if (p.status !== 'APPROVED') throw new UserError('Only an approved proposal can be commissioned.');
  const assetId = Number(o.assetId) || null;
  if (!assetId) throw new UserError('Choose the asset (add it to the asset register first).');
  const date = reqDate(o.date, 'Commissioning date');
  await prisma.$transaction(async (tx) => {
    await tx.capexProposal.update({ where: { id }, data: { status: 'COMMISSIONED', assetId, commissionedOn: date } });
    await tx.fixedAsset.update({ where: { id: assetId }, data: { capexProposalId: id, commissionedOn: date } });
    await logEdit(tx, user, 'capex_proposals', id, 'status', 'APPROVED', { status: 'COMMISSIONED', assetId, date: d10(date) });
  });
}
