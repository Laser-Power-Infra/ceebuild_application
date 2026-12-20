// Contractor master, rate chart and last bills loader (Puja's mail to Minmoy 05-12-2026, file
// ceebuild_contractor_master_and_rates.json). Re-runnable; DRY RUN by default – writes nothing, makes the
// reconciliation report reports/contractor-load-<date>.xlsx. Take a DB backup before --apply.
//
//   node --env-file=.env --conditions=react-server --import tsx scripts/contractor_load.ts <file.json> [--apply] [--effective-from YYYY-MM-DD]
//
//  contractor            -> party_master (matched by GSTIN, else by name / alias; vendor code kept or V-nnnn), vendor
//                           type FAB_CONTRACTOR (production) / LOADING_CONTRACTOR (loading-unloading), names as aliases
//  contractor_worker     -> contractor_workers (same party + name = kept)
//  contractor_rate       -> vendor_rate_contracts, LOAD rows only (HOLD waits, OI-01); "TO CONFIRM" in remarks;
//                           general per-kg rate = basis KG; item rates = KG_ITEM / PCS_ITEM (never auto-applied, OI-03)
//  contractor_billing_rule -> the party's vendor remarks
//  contractor_bill (+lines) -> acc_contractor_bills as reference history (status APPROVED – bills already passed;
//                           not a new payable); the same party + bill no. is kept
// Every insert / change is written to edit_logs. Bank account numbers are never loaded (maker-checker step).

import fs from 'node:fs';
import * as XLSX from 'xlsx';
import { PrismaClient } from './db';
import { partyKey } from '../src/lib/legacy/masters';
import { planContractorLoad, type ContractorFile } from '../src/lib/vendor/contractorFile';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const arg = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const fileArg = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--effective-from' && args[i - 1] !== '--out');
const prisma = new PrismaClient();
const USER = 'contractor_load script';
const today = new Date().toISOString().slice(0, 10);

async function log(tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) {
  if (!apply) return;
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
  await prisma.editLog.create({ data: { tableName, recordId, fieldName, oldValue: s(oldValue), newValue: s(newValue)?.slice(0, 5000) ?? null, userName: USER } });
}

async function main() {
  if (!fileArg || !fs.existsSync(fileArg)) throw new Error('Usage: scripts/contractor_load.ts <ceebuild_contractor_master_and_rates.json> [--apply] [--effective-from YYYY-MM-DD]');
  const eff = arg('--effective-from');
  if (eff && !/^\d{4}-\d{2}-\d{2}$/.test(eff)) throw new Error('--effective-from must be YYYY-MM-DD');
  const file = JSON.parse(fs.readFileSync(fileArg, 'utf8')) as ContractorFile;
  const plan = planContractorLoad(file, { effectiveFrom: eff });

  const report: Record<string, Record<string, unknown>[]> = { Parties: [], Workers: [], Rates: [], Bills: [], Issues: plan.issues.map((i) => ({ Issue: i })) };
  const partyOf = new Map<string, number | null>();

  // ---- parties
  const all = await prisma.partyMaster.findMany({ select: { id: true, name: true, partyKey: true, gstNo: true, vendorCode: true, vendorTypes: true, vendorRemarks: true, aliases: { select: { alias: true } } } });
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
    const data = { ...p.fields, vendorTypes: types, vendorCode: code, vendorStatus: 'ACTIVE', vendorRemarks: p.remarks };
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

  // ---- reconciliation report
  report.Issues = plan.issues.map((i) => ({ Issue: i }));
  const summary = [
    { Item: 'Mode', Value: apply ? 'APPLIED' : 'DRY RUN – nothing written' },
    { Item: 'Contractors in file / loaded', Value: `${plan.parties.length} / ${report.Parties.filter((p) => !String(p.Action).startsWith('SKIPPED')).length}` },
    { Item: 'Workers in file / new', Value: `${plan.workers.length} / ${report.Workers.filter((w) => w.Action === 'NEW').length}` },
    { Item: 'Rates in file / to load / held', Value: `${plan.rates.length} / ${plan.rates.filter((r) => r.load).length} / ${plan.rates.filter((r) => !r.load).length}` },
    { Item: 'Rates marked TO CONFIRM', Value: plan.rates.filter((r) => r.load && r.toConfirm).map((r) => r.rateId).join(', ') || '–' },
    { Item: 'Effective from', Value: Object.entries(plan.effectiveFrom).map(([k, v]) => `${plan.parties.find((p) => p.contractorId === k)?.code}: ${v ?? 'missing'}`).join(' · ') },
    { Item: 'Bills (reference) in file / new', Value: `${plan.bills.length} / ${report.Bills.filter((b) => String(b.Action).startsWith('NEW')).length}` },
    { Item: 'Bill total in file (Rs)', Value: plan.bills.reduce((a, b) => a + b.amount, 0) },
    { Item: 'Issues', Value: plan.issues.length },
  ];
  fs.mkdirSync('reports', { recursive: true });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), 'Summary');
  for (const [k, v] of Object.entries(report)) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(v.length ? v : [{ '': 'none' }]), k);
  const out = arg('--out') ?? `reports/contractor-load-${today}${apply ? '-apply' : ''}.xlsx`;
  XLSX.writeFile(wb, out);
  for (const s of summary) console.log(`${s.Item}: ${s.Value}`);
  console.log(`Report: ${out}${apply ? '' : '  (dry run – re-run with --apply after a DB backup)'}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
