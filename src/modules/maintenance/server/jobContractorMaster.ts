// Contractor master + rate chart load (Puja 20-12-2026: "contractor ka rate chart Satya ne email kia h"): the JSON of
// Puja's mail to Minmoy 05-12-2026 (ceebuild_contractor_master_and_rates.json), same rules as scripts/contractor_load.ts,
// run on the server. LOAD rates only (HOLD waits, OI-01), "TO CONFIRM" kept in remarks; effective-from from the box
// (effective_from=YYYY-MM-DD) as the chart has no dates (OI-09). An existing party only gets blank fields filled.
// Undo = rates / workers / bills of the run deleted.
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { partyKey } from '@/lib/legacy/masters';
import { planContractorLoad, type ContractorFile } from '@/lib/vendor/contractorFile';

export const CONTRACTOR_MASTER_FILES = { json: 'ceebuild_contractor_master_and_rates.json' } as const;

export async function runContractorMaster(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply;
  const buf = ctx.files[CONTRACTOR_MASTER_FILES.json];
  if (!buf) throw new Error(`Upload ${CONTRACTOR_MASTER_FILES.json} first.`);
  const { prisma } = await import('@/lib/prisma');
  const USER = user?.name ?? 'dry run';
  const eff = String(ctx.input?.effective_from ?? ctx.input?.effectiveFrom ?? '').trim() || null;
  if (eff && !/^\d{4}-\d{2}-\d{2}$/.test(eff)) throw new Error('effective_from must be YYYY-MM-DD');
  const file = JSON.parse(buf.toString('utf8')) as ContractorFile;
  const plan = planContractorLoad(file, { effectiveFrom: eff });
  const log = async (tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) => {
    if (!apply) return;
    const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
    await prisma.editLog.create({ data: { tableName, recordId, fieldName, oldValue: s(oldValue), newValue: s(newValue)?.slice(0, 5000) ?? null, userId: user?.id ?? null, userName: USER } });
  };
  const report: Record<string, Record<string, unknown>[]> = { Parties: [], Workers: [], Rates: [], Bills: [], Issues: plan.issues.map((i) => ({ Issue: i })) };
  const partyOf = new Map<string, number | null>();

  // ---- parties
  const all = await prisma.partyMaster.findMany({ select: { id: true, name: true, partyKey: true, gstNo: true, panNo: true, address: true, state: true, contactPerson: true, whatsapp: true, mobile: true, billCycle: true, paymentTerms: true, vendorCode: true, vendorTypes: true, vendorRemarks: true, aliases: { select: { alias: true } } } });
  let nextCode = Math.max(0, ...all.map((p) => Number(/^V-(\d+)$/.exec(p.vendorCode ?? '')?.[1] ?? 0))) + 1;
  for (const p of plan.parties) {
    const keys = new Set(p.names.map((n) => partyKey(n)).filter(Boolean));
    const aliasSet = new Set(p.names.map((n) => n.toUpperCase()));
    const byGst = p.fields.gstNo ? all.filter((x) => (x.gstNo ?? '').toUpperCase() === p.fields.gstNo) : [];
    const byName = all.filter((x) => keys.has(x.partyKey) || x.aliases.some((a) => aliasSet.has(a.alias.toUpperCase())));
    const hits = byGst.length ? byGst : byName;
    if (hits.length > 1) {
      plan.issues.push(`${p.code}: ${hits.length} parties match (${hits.map((h) => `#${h.id} ${h.name}`).join(', ')}) – merge them first; not loaded.`);
      report.Parties.push({ Contractor: p.code, Name: p.name, Action: 'SKIPPED – several matches', Match: hits.map((h) => h.name).join(' / ') });
      partyOf.set(p.contractorId, null);
      continue;
    }
    const hit = hits[0];
    const types = [...new Set([...(hit?.vendorTypes ?? []), p.vendorType])].sort();
    const code = hit?.vendorCode ?? `V-${String(nextCode++).padStart(4, '0')}`;
    const blanks = Object.fromEntries(Object.entries(p.fields).filter(([k, v]) => v != null && (!hit || (hit as Record<string, unknown>)[k] == null || (hit as Record<string, unknown>)[k] === '')));
    const data = { ...(hit ? blanks : p.fields), vendorTypes: types, vendorCode: code, ...(hit ? {} : { vendorStatus: 'ACTIVE' }), vendorRemarks: hit?.vendorRemarks ? `${hit.vendorRemarks}\n${p.remarks}`.slice(0, 4000) : p.remarks };
    report.Parties.push({ Contractor: p.code, Name: p.name, Action: hit ? `UPDATE #${hit.id} (${hit.name}, matched by ${byGst.length ? 'GSTIN' : 'name / alias'})` : 'NEW', 'Vendor code': code, Types: types.join(', '), GSTIN: p.fields.gstNo, State: p.fields.state, 'Bill cycle': p.fields.billCycle });
    let id = hit?.id ?? null;
    if (apply) {
      if (hit) {
        await prisma.partyMaster.update({ where: { id: hit.id }, data });
        await log('party_master', hit.id, 'contractor master (file 05-12-2026)', { name: hit.name, gstNo: hit.gstNo, vendorCode: hit.vendorCode, vendorTypes: hit.vendorTypes }, data);
      } else {
        const key = partyKey(p.name) || p.code;
        const row = await prisma.partyMaster.create({ data: { name: p.name, partyKey: key, partyTypes: ['Job work'], source: 'contractor master file 05-12-2026', ...data } });
        await log('party_master', row.id, 'ALL_FIELDS', 'NONE (New Record)', { name: p.name, ...data });
        id = row.id;
      }
      for (const n of p.names) {
        const alias = n.toUpperCase().replace(/\s+/g, ' ').trim();
        const ex = await prisma.partyAlias.findUnique({ where: { alias } });
        if (ex && ex.partyId !== id) plan.issues.push(`${p.code}: alias "${alias}" already belongs to party #${ex.partyId} – left there.`);
        if (!ex) {
          const a = await prisma.partyAlias.create({ data: { partyId: id!, alias, sources: ['contractor master file 05-12-2026'] } });
          await log('party_aliases', a.id, 'ALL_FIELDS', 'NONE (New Record)', { partyId: id, alias });
        }
      }
    }
    partyOf.set(p.contractorId, id ?? (hit ? hit.id : -1));
  }

  // ---- workers
  for (const w of plan.workers) {
    const pid = partyOf.get(w.contractorId);
    const ex = pid && pid > 0 ? await prisma.contractorWorker.findFirst({ where: { partyId: pid, name: { equals: w.name, mode: 'insensitive' } } }) : null;
    report.Workers.push({ Contractor: plan.parties.find((p) => p.contractorId === w.contractorId)?.code, Name: w.name, Role: w.processes.join(', '), Action: pid === null ? 'SKIPPED – party not loaded' : ex ? 'KEPT (exists)' : 'NEW', Remarks: w.remarks });
    if (apply && pid && pid > 0 && !ex) {
      const row = await prisma.contractorWorker.create({ data: { partyId: pid, name: w.name, processes: w.processes, remarks: w.remarks, createdByName: USER } });
      await log('contractor_workers', row.id, 'ALL_FIELDS', 'NONE (New Record)', w);
    }
  }

  // ---- rates
  for (const r of plan.rates) {
    const pid = partyOf.get(r.contractorId);
    const from = plan.effectiveFrom[r.contractorId];
    const ex = pid && pid > 0 ? await prisma.vendorRateContract.findFirst({ where: { partyId: pid, remarks: { contains: `(${r.rateId})` } } }) : null;
    const action = !r.load ? `NOT LOADED – ${r.why}` : pid === null ? 'SKIPPED – party not loaded' : !from ? 'SKIPPED – no effective-from date' : ex ? (Number(ex.rate) === r.rate ? 'KEPT (same rate)' : `RATE CHANGE ${ex.rate} -> ${r.rate}`) : 'NEW';
    report.Rates.push({ Rate: r.rateId, Contractor: plan.parties.find((p) => p.contractorId === r.contractorId)?.code, Item: r.item, Rate_Rs: r.rate, Unit: r.unit, Basis: r.rateBasis, Process: r.process ?? 'ALL (general)', 'To confirm': r.toConfirm ? 'YES' : '', 'Effective from': from, Action: action, Why: r.why });
    if (!apply || !r.load || !pid || pid < 0 || !from) continue;
    if (ex && Number(ex.rate) !== r.rate) {
      // A changed rate closes the old line the day before and opens a new one (dated masters, never overwritten).
      const end = new Date(`${from}T00:00:00Z`);
      end.setUTCDate(end.getUTCDate() - 1);
      await prisma.vendorRateContract.update({ where: { id: ex.id }, data: { validTo: end } });
      await log('vendor_rate_contracts', ex.id, 'valid_to', null, end.toISOString().slice(0, 10));
    }
    if (!ex || Number(ex.rate) !== r.rate) {
      const row = await prisma.vendorRateContract.create({ data: { partyId: pid, item: r.item, rate: r.rate, unit: r.unit, basis: r.why, rateBasis: r.rateBasis, process: r.process, effectiveFrom: new Date(`${from}T00:00:00Z`), remarks: r.remarks, createdByName: USER } });
      await log('vendor_rate_contracts', row.id, 'ALL_FIELDS', 'NONE (New Record)', { ...r, effectiveFrom: from });
    }
  }

  // ---- bills (reference history)
  for (const b of plan.bills) {
    const pid = partyOf.get(b.contractorId);
    const name = plan.parties.find((p) => p.contractorId === b.contractorId)?.name ?? '';
    const ex = pid && pid > 0 ? await prisma.accContractorBill.findUnique({ where: { partyId_billNo: { partyId: pid, billNo: b.billNo } } }) : null;
    report.Bills.push({ Bill: b.billId, Contractor: plan.parties.find((p) => p.contractorId === b.contractorId)?.code, 'Bill no': b.billNo, Date: b.billDate, Month: b.wageMonth.slice(0, 7), Amount: b.amount, Action: pid === null ? 'SKIPPED – party not loaded' : ex ? `KEPT (exists, Rs ${ex.amount})` : 'NEW (reference, approved)', Remarks: b.remarks });
    if (apply && pid && pid > 0 && !ex) {
      const row = await prisma.accContractorBill.create({ data: { partyId: pid, partyName: name, billNo: b.billNo, billDate: new Date(`${b.billDate}T00:00:00Z`), wageMonth: new Date(`${b.wageMonth}T00:00:00Z`), amount: b.amount, status: 'APPROVED', decidedByName: 'Contractor master file 05-12-2026 (bill already passed)', decidedAt: new Date(), remarks: b.remarks, createdByName: USER } });
      await log('acc_contractor_bills', row.id, 'ALL_FIELDS', 'NONE (New Record)', b);
    }
  }

  const summary = [
    { Item: 'Mode', Value: apply ? 'APPLIED' : 'DRY RUN – nothing written' },
    { Item: 'Contractors in file / loaded', Value: `${plan.parties.length} / ${report.Parties.filter((p) => !String(p.Action).startsWith('SKIPPED')).length}` },
    { Item: 'Workers in file / new', Value: `${plan.workers.length} / ${report.Workers.filter((w) => w.Action === 'NEW').length}` },
    { Item: 'Rates in file / to load / held', Value: `${plan.rates.length} / ${plan.rates.filter((r) => r.load).length} / ${plan.rates.filter((r) => !r.load).length}` },
    { Item: 'Rates new / kept / changed', Value: `${report.Rates.filter((r) => r.Action === 'NEW').length} / ${report.Rates.filter((r) => String(r.Action).startsWith('KEPT')).length} / ${report.Rates.filter((r) => String(r.Action).startsWith('RATE CHANGE')).length}` },
    { Item: 'Rates marked TO CONFIRM', Value: plan.rates.filter((r) => r.load && r.toConfirm).map((r) => r.rateId).join(', ') || '–' },
    { Item: 'Effective from', Value: Object.entries(plan.effectiveFrom).map(([k, v]) => `${plan.parties.find((p) => p.contractorId === k)?.code}: ${v ?? 'missing – type effective_from=YYYY-MM-DD'}`).join(' · ') },
    { Item: 'Issues', Value: plan.issues.length },
  ];
  return { Summary: summary, ...report, Issues: plan.issues.map((i) => ({ Issue: i })) };
}
