import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planContractorLoad, type CfRate, type ContractorFile } from '../src/lib/vendor/contractorFile';

// Made-up sample in the shape of the contractor master file (the real file holds PAN / GSTIN / phones and stays out of the repo).
const rate = (rate_id: string, contractor_id: string, rate_group: string, uom: string, rate_inr: number, load_status = 'LOAD', needs_confirmation = false): CfRate => ({ rate_id, contractor_id, rate_group, uom, rate_inr, load_status, needs_confirmation, process_description: `${rate_group} item`, source_description: `${rate_group} chart text` });
const file: ContractorFile = {
  meta: { prepared: '2026-12-05' },
  tables: {
    contractor: [
      { contractor_id: 'C1', contractor_code: 'FAB', legal_name: 'Sample Fabrication Works', name_aliases: ['SAMPLE FAB WORKS'], work_type: 'PRODUCTION', bank_name: 'Sample Bank', bank_ifsc: 'SMPL0000001', bank_account_no: null, bill_cycle: 'MONTHLY' },
      { contractor_id: 'C2', contractor_code: 'LDG', legal_name: 'Sample Loaders', work_type: 'LOADING_UNLOADING', bill_cycle: 'MONTHLY' },
    ],
    contractor_worker: [
      { worker_id: 'W1', contractor_id: 'C1', name: 'Worker One', role: 'SUPERVISOR', phone: '0000000000' },
      { worker_id: 'W2', contractor_id: 'C2', name: 'Worker Two' },
      { worker_id: 'W3', contractor_id: 'C9', name: 'Orphan' },
    ],
    contractor_rate: [
      rate('R1', 'C1', 'PLAIN_FAB', 'KG', 1.6),
      rate('R2', 'C1', 'WELDED_FAB', 'KG', 2.5, 'LOAD', true),
      rate('R3', 'C1', 'TUBE_DRILLING', 'PCS', 16, 'HOLD', true),
      rate('R4', 'C1', 'ROD_CUTTING', 'PCS', 0.5),
      rate('R5', 'C2', 'LOADING_UNLOADING', 'MT', 170),
    ],
    contractor_billing_rule: [{ rule_id: 'BR-02', contractor_id: 'C1', rule: 'Kanta difference billed at 1.60/kg' }],
    contractor_bill: [
      { bill_id: 'B1', contractor_id: 'C1', invoice_no: 'S/001', invoice_date: '2026-10-07', period_from: '2026-09-01', period_to: '2026-09-29', total_amount: 1000 },
      { bill_id: 'B2', contractor_id: 'C1', invoice_no: 'S/002', invoice_date: '2026-11-04', period_from: '2026-10-01', total_amount: 900 },
    ],
    contractor_bill_line: [{ line_id: 'B1-L1', bill_id: 'B1', description: 'Normal fabrication', uom: 'KG', qty_printed: 100, rate: 1.6, amount_printed: 160 }],
  },
  open_items: [{ item_id: 'OI-01', severity: 'HIGH', issue: 'Two tube drilling rates', blocks_load: true }],
};

test('contractor load: HOLD waits, TO CONFIRM marked, only plain fabrication is the general per-kg rate', () => {
  const p = planContractorLoad(file);
  const r = (id: string) => p.rates.find((x) => x.rateId === id)!;
  assert.equal(r('R3').load, false);
  assert.equal(p.rates.filter((x) => x.load).length, 4);
  assert.match(r('R2').remarks, /^TO CONFIRM/);
  // finance labour reads KG / PIECE / HOLE / CUT / RM_WELD only: item rates must never be one of those
  assert.deepEqual(p.rates.filter((x) => x.rateBasis === 'KG').map((x) => x.rateId), ['R1']);
  assert.equal(r('R1').process, null);
  assert.equal(r('R2').rateBasis, 'KG_ITEM');
  assert.equal(r('R4').rateBasis, 'PCS_ITEM');
  assert.equal(r('R5').rateBasis, 'MT');
  assert.ok(!p.rates.some((x) => ['PIECE', 'HOLE', 'CUT', 'RM_WELD'].includes(x.rateBasis)));
});

test('contractor load: vendor types, bank details without account no., bills as reference, effective date', () => {
  const p = planContractorLoad(file);
  assert.equal(p.parties.find((x) => x.code === 'FAB')!.vendorType, 'FAB_CONTRACTOR');
  assert.equal(p.parties.find((x) => x.code === 'LDG')!.vendorType, 'LOADING_CONTRACTOR');
  assert.match(p.parties[0].remarks, /IFSC SMPL0000001 \(account no\. via maker-checker\)/);
  assert.match(p.parties[0].remarks, /BR-02/);
  assert.deepEqual(p.parties[0].names, ['Sample Fabrication Works', 'SAMPLE FAB WORKS']);
  assert.equal(p.workers.length, 2);
  assert.ok(p.issues.some((i) => /W3/.test(i)));
  assert.ok(p.issues.some((i) => /OI-01/.test(i)));
  assert.ok(p.bills.every((b) => /not a new payable/.test(b.remarks)));
  assert.equal(p.bills[0].wageMonth, '2026-09-01');
  assert.equal(p.effectiveFrom.C1, '2026-09-01');
  assert.equal(p.effectiveFrom.C2, null);
  assert.ok(p.issues.some((i) => /LDG: no effective-from date/.test(i)));
  assert.equal(planContractorLoad(file, { effectiveFrom: '2025-04-01' }).effectiveFrom.C2, '2025-04-01');
  const withAcct = planContractorLoad({ ...file, tables: { ...file.tables, contractor: [{ ...file.tables.contractor[0], bank_account_no: '123' }] } });
  assert.ok(withAcct.issues.some((i) => /NOT loaded/.test(i)));
  assert.ok(!JSON.stringify(withAcct.parties).includes('123'));
});
