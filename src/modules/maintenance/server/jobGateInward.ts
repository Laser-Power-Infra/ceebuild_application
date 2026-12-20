// Gate inward register (Puja 20-12-2026: "mere Laser AC me GSheet hai Ceebuild related, wo check karo"): the IN-OUT tab of
// the "AD Report Ceebuild" Google Sheet (gate arrivals since Apr 2024: date, party, goods, unit, bill / received qty,
// weight slip) exported as CSV / xlsx, loaded as-is into gate_inward_lines. kind by the party master: galvaniser =
// GALV_IN, job worker / fabricator = OUTSOURCED (made pieces), else RM when the goods carry a size, else OTHER.
// Used only by the contractor bill stock check; never stock. A row already loaded is skipped. Undo = rows of the run.
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { sizeNums } from '@/lib/accounts/contractorBillMap';
import { gateDate, gateKg } from '@/lib/accounts/gateInward';

export const GATE_INWARD_FILES = { inOut: 'AD Report Ceebuild IN-OUT.csv', out: 'AD Report Ceebuild OUT.csv' } as const;
const sql = Prisma.sql;
const txt = (v: unknown) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v).trim());

export async function runGateInward(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const file = ctx.files[GATE_INWARD_FILES.inOut];
  const outFile = ctx.files[GATE_INWARD_FILES.out];
  if (!file && !outFile) throw new Error(`Upload ${GATE_INWARD_FILES.inOut} and / or ${GATE_INWARD_FILES.out} first.`);
  const { prisma } = await import('@/lib/prisma');
  const sheetRows = (buf: Buffer) => {
    const wb = XLSX.read(buf, { type: 'buffer', raw: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: null, raw: false }).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.replace(/\s+/g, ' ').trim().toUpperCase(), v])));
  };
  const rows = !file ? [] : XLSX.utils.sheet_to_json<Record<string, unknown>>(XLSX.read(file, { type: 'buffer', raw: true }).Sheets[XLSX.read(file, { type: 'buffer', raw: true }).SheetNames[0]], { defval: null, raw: false }).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.replace(/\s+/g, ' ').trim().toUpperCase(), v])));
  const parties = await prisma.partyMaster.findMany({ select: { id: true, name: true, partyTypes: true, vendorTypes: true, aliases: { select: { alias: true } } } });
  const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const byName = new Map<string, (typeof parties)[number]>();
  for (const p of parties) for (const n of [p.name, ...p.aliases.map((a) => a.alias)]) byName.set(norm(n), p);
  const have = new Set((await prisma.$queryRaw<{ k: string }[]>(sql`SELECT row_key AS k FROM gate_inward_lines WHERE source = 'AD_REPORT_IN_OUT'`).catch(() => [])).map((r) => r.k));
  const haveOut = new Set((await prisma.$queryRaw<{ k: string }[]>(sql`SELECT row_key AS k FROM gate_inward_lines WHERE source = 'AD_REPORT_OUT'`).catch(() => [])).map((r) => r.k));
  const out: Record<string, unknown>[] = [];
  const skipped: Record<string, unknown>[] = [];
  const kinds: Record<string, number> = {};
  let added = 0;
  for (const [i, r] of rows.entries()) {
    const party = txt(r['PARTY NAME']);
    const desc = txt(r['DESCRIPTION OF GOODS']);
    const date = gateDate(txt(r['RECEIVED DATE'])) ?? gateDate(txt(r['TIMESTAMP']));
    if (!party && !desc) continue;
    if (!date) {
      skipped.push({ row: i + 2, party, desc, why: 'date not read' });
      continue;
    }
    const unit = txt(r['UNIT']) || null;
    const qtyRaw = txt(r['RECEIVE QTY']) || txt(r['BILL QTY']);
    const qty = Number(qtyRaw.replace(/,/g, ''));
    const kg = gateKg(unit, Number.isFinite(qty) ? qty : null);
    const p = byName.get(norm(party)) ?? null;
    const vt = new Set([...(p?.vendorTypes ?? []), ...(p?.partyTypes ?? []).map((x) => x.toUpperCase())]);
    const nums = sizeNums(desc);
    const kind = vt.has('GALVANISER') ? 'GALV_IN' : vt.has('JOB_WORKER') || vt.has('FAB_CONTRACTOR') || vt.has('JOB WORK') ? 'OUTSOURCED' : nums.length ? 'RM' : 'OTHER';
    const key = [txt(r['TIMESTAMP']), party, txt(r['INVOICE NO']), desc, qtyRaw].join('|').slice(0, 500);
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    const fresh = !have.has(key);
    if (fresh && ctx.apply) {
      await prisma.$executeRaw(sql`
        INSERT INTO gate_inward_lines (source, row_key, received_date, party, party_id, description, size_key, unit, qty, kg, weight_slip, invoice_no, grn_no, kind, created_by_name)
        VALUES ('AD_REPORT_IN_OUT', ${key}, ${date}::date, ${party || null}, ${p?.id ?? null}, ${desc || null}, ${nums.length ? nums.join('x') : null}, ${unit},
                ${Number.isFinite(qty) ? qty : null}, ${kg}, ${txt(r['WEIGHT SLIP NO.']) || txt(r['KANTA SLIP NO']) || null}, ${txt(r['INVOICE NO']) || null}, ${txt(r['GRN /JOB IN NO']) || null}, ${kind}, ${user!.name})
        ON CONFLICT (source, row_key) DO NOTHING`);
      have.add(key);
    }
    if (fresh) added += 1;
    if (out.length < 3000) out.push({ date, party, matched: p?.name ?? '–', kind, goods: desc, unit: unit ?? '', qty: Number.isFinite(qty) ? qty : '', kg: kg ?? '', 'weight slip': txt(r['WEIGHT SLIP NO.']), new: fresh ? 'yes' : 'already loaded' });
  }
  // OUT tab: every outgoing challan. kind: galvaniser = GALV_OUT, job worker = JOB_OUT, else SALE when a customer /
  // a party in the master (customer), else OTHER (party not in the master: scrap buyers, misc). WT (MT) column holds kg in practice; a value under 100 is taken as MT.
  const outRows = outFile ? sheetRows(outFile) : [];
  let outAdded = 0;
  const outKinds: Record<string, number> = {};
  const outReport: Record<string, unknown>[] = [];
  for (const [i, r] of outRows.entries()) {
    const party = txt(r['PARTY NAME']);
    const desc = txt(r['MATERIALS DESCRIPTION']);
    const challan = txt(r['OUR CHALLAN NO']);
    const date = gateDate(txt(r['DATE']));
    if (!party && !desc && !challan) continue;
    if (!date) {
      skipped.push({ sheet: 'OUT', row: i + 2, party, desc, why: 'date not read' });
      continue;
    }
    const unit = txt(r['UNIT']) || null;
    const wRaw = Number((txt(r['WT. (MT)']) || txt(r['SELL WT.(MT)'])).replace(/,/g, ''));
    const kg = Number.isFinite(wRaw) && wRaw > 0 ? (wRaw < 100 && !/KG/i.test(unit ?? '') ? wRaw * 1000 : /KG/i.test(unit ?? '') || !unit ? wRaw : null) : null;
    const p = byName.get(norm(party)) ?? null;
    const vt = new Set([...(p?.vendorTypes ?? []), ...(p?.partyTypes ?? []).map((x) => x.toUpperCase())]);
    const kind = vt.has('GALVANISER') ? 'GALV_OUT' : vt.has('JOB_WORKER') || vt.has('FAB_CONTRACTOR') ? 'JOB_OUT' : p ? 'SALE' : 'OTHER';
    const key = [txt(r['S.N.']), challan, party, desc, txt(r['WT. (MT)'])].join('|').slice(0, 500);
    outKinds[kind] = (outKinds[kind] ?? 0) + 1;
    const fresh = !haveOut.has(key);
    if (fresh && ctx.apply) {
      await prisma.$executeRaw(sql`
        INSERT INTO gate_inward_lines (source, row_key, direction, received_date, party, party_id, description, size_key, unit, qty, kg, weight_slip, invoice_no, grn_no, challan_no, kind, created_by_name)
        VALUES ('AD_REPORT_OUT', ${key}, 'OUT', ${date}::date, ${party || null}, ${p?.id ?? null}, ${desc || null}, ${sizeNums(desc).length ? sizeNums(desc).join('x') : null}, ${unit},
                ${Number.isFinite(wRaw) ? wRaw : null}, ${kg}, ${txt(r['LR NO']) || null}, NULL, ${txt(r['JOB OUT NO']) || null}, ${challan || null}, ${kind}, ${user!.name})
        ON CONFLICT (source, row_key) DO NOTHING`);
      haveOut.add(key);
    }
    if (fresh) outAdded += 1;
    if (outReport.length < 2000) outReport.push({ date, challan, party, matched: p?.name ?? '–', kind, goods: desc, kg: kg ?? '', new: fresh ? 'yes' : 'already loaded' });
  }
  if (ctx.apply) {
    const { recheckContractorBills } = await import('@/modules/accounts/server/contractorBillMarks');
    await recheckContractorBills().catch(() => 0);
  }
  return {
    Summary: [
      { item: 'Rows read', value: rows.length },
      { item: ctx.apply ? 'Rows added' : 'Rows that would be added', value: added },
      { item: 'By kind', value: Object.entries(kinds).map(([k, v]) => `${k} ${v}`).join(' · ') },
      { item: 'OUT rows read / new', value: `${outRows.length} / ${outAdded}` },
      { item: 'OUT by kind', value: Object.entries(outKinds).map(([k, v]) => `${k} ${v}`).join(' · ') || '–' },
      { item: 'Skipped (no date)', value: skipped.length },
      { item: 'Then', value: ctx.apply ? 'Contractor bill checks re-run' : 'Apply loads the rows and re-runs the contractor bill checks' },
    ],
    Rows: out,
    Out: outReport,
    Skipped: skipped,
  };
}
