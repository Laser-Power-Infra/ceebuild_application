// Contractor bills + mark-wise statements (Puja 19-12-2026): loads the fabrication contractor's bills (sheet "Bills") and
// statement lines (sheet "Lines") into contractor_bill_docs / contractor_bill_marks, maps every line to its order by the
// rules of src/lib/accounts/contractorBillMap.ts and compares each bill's kanta kg with our GI-out kanta slips of the
// period (kanta_legacy_lines, flow GALV_OUT). Dry run = report only. A bill already loaded is never loaded again.
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { mapLine, markKey, type CbCandidate, type CbLine } from '@/lib/accounts/contractorBillMap';

export const CONTRACTOR_BILL_FILES = { bills: 'Contractor bills.xlsx' } as const;
const sql = Prisma.sql;

type Row = Record<string, unknown>;
const txt = (v: unknown) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim());
const num = (v: unknown) => {
  const s = txt(v).replace(/,/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const day = (v: unknown): string | null => {
  if (v instanceof Date) return new Date(v.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const s = txt(v);
  const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};
const rows = (wb: XLSX.WorkBook, name: string): Row[] => {
  const ws = wb.Sheets[name];
  if (!ws) throw new Error(`Sheet "${name}" missing in ${CONTRACTOR_BILL_FILES.bills}.`);
  return XLSX.utils.sheet_to_json<Row>(ws, { defval: null, raw: true }).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim().toUpperCase().replace(/\s+/g, '_'), v])));
};

export async function runContractorBills(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const file = ctx.files[CONTRACTOR_BILL_FILES.bills];
  if (!file) throw new Error(`Upload ${CONTRACTOR_BILL_FILES.bills} first.`);
  const { prisma } = await import('@/lib/prisma');
  const ready = await prisma.$queryRaw<{ t: string | null }[]>(sql`SELECT to_regclass('contractor_bill_marks')::text AS t`);
  if (!ready[0]?.t) throw new Error('Table contractor_bill_marks is not set up yet (migration 20261226090000, applied when the app starts).');
  const { pickRate } = await import('@/lib/costing/calc');
  const { allRates } = await import('@/modules/costing/server/master');
  const tol = pickRate(await allRates(), 'BOM_CHECK', 'LEN_TOL_MM', new Date().toISOString().slice(0, 10), false);
  const lenTol = tol?.value ?? 0;
  const set = await prisma.accSetting.findUnique({ where: { key: 'CONTRACTOR_BILL_CUT_DAYS' } });
  const cutDays = set?.numValue ? set.numValue.toNumber() : 60;

  const wb = XLSX.read(file, { type: 'buffer', cellDates: true });
  const bills = rows(wb, 'Bills').map((r) => ({
    contractor: txt(r.CONTRACTOR), billNo: txt(r.BILL_NO), billDate: day(r.BILL_DATE), from: day(r.PERIOD_FROM), to: day(r.PERIOD_TO),
    kantaKg: num(r.KANTA_KG), statementKg: num(r.STATEMENT_KG), taxable: num(r.TAXABLE), gst: num(r.GST), total: num(r.TOTAL),
    paidOn: day(r.PAID_ON), paid: num(r.PAID_AMOUNT), hasStatement: !/^n/i.test(txt(r.HAS_STATEMENT)), notes: txt(r.NOTES) || null,
  }));
  const skipped: Row[] = [];
  const okBills = bills.filter((b, i) => {
    const why = !b.contractor ? 'no contractor' : !b.billNo ? 'no bill no.' : !b.billDate ? 'bill date not read' : '';
    if (why) skipped.push({ sheet: 'Bills', row: i + 2, why });
    return !why;
  });
  const billNos = new Set(okBills.map((b) => b.billNo));
  const lines = rows(wb, 'Lines').map((r, i) => ({
    row: i + 2, billNo: txt(r.BILL_NO), date: day(r.DATE), mark: txt(r.MARK), type: txt(r.SECTION) || null, size: txt(r.SIZE) || null,
    lengthMm: num(r.LENGTH_MM), nos: num(r.NOS), kg: num(r.KG), rate: num(r.RATE), amount: num(r.AMOUNT),
  })).filter((l) => {
    const why = !billNos.has(l.billNo) ? `bill ${l.billNo || '–'} not in sheet Bills` : !l.mark ? 'no mark' : '';
    if (why) skipped.push({ sheet: 'Lines', row: l.row, why });
    return !why;
  });

  // Candidates: BOM pieces + planning register lines with the same mark (live, closed and supply-history orders).
  const keys = [...new Set(lines.map((l) => markKey(l.mark)))];
  const norm = (col: Prisma.Sql) =>
    sql`regexp_replace(regexp_replace(upper(regexp_replace(replace(replace(${col}, '_', '-'), '–', '-'), '\\s', '', 'g')), '\\.+$', ''), '(^|[^0-9])0+([0-9])', '\\1\\2', 'g')`;
  const bom = await prisma.$queryRaw<{ order_id: number; label: string; mark: string; sk: string | null; len: number | null; src: string; d1: string | null; d2: string | null }[]>(sql`
    SELECT bp.order_id, o.po_number AS label, bp.mark_no AS mark, bp.section_key AS sk, bp.length_mm::float AS len, 'BOM' AS src, NULL::text AS d1, NULL::text AS d2
      FROM bom_pieces bp JOIN orders o ON o.id = bp.order_id
     WHERE bp.mark_no IS NOT NULL AND NOT bp.scope_removed AND coalesce(o.cancel_status, '') NOT IN ('CANCELLED', 'SUPERSEDED')
       AND ${norm(sql`bp.mark_no`)} = ANY(${keys})
    UNION ALL
    SELECT rl.order_id, o.po_number, rl.mark_no, rl.section_key, coalesce(rl.cutting_length_mm, rl.length_mm)::float, 'REGISTER',
           to_char(rl.job_allocated_date, 'YYYY-MM-DD'), to_char(rl.job_actual_return_date, 'YYYY-MM-DD')
      FROM register_lines rl JOIN orders o ON o.id = rl.order_id
     WHERE rl.duplicate_of_id IS NULL AND rl.mark_no IS NOT NULL AND coalesce(o.cancel_status, '') NOT IN ('CANCELLED', 'SUPERSEDED')
       AND ${norm(sql`rl.mark_no`)} = ANY(${keys})`);
  const orderIds = [...new Set(bom.map((b) => b.order_id))];
  const cuts = orderIds.length
    ? await prisma.$queryRaw<{ order_id: number; sk: string | null; len: number; d: string }[]>(sql`
        SELECT order_id, section_key AS sk, length_mm::float AS len, to_char(entry_date, 'YYYY-MM-DD') AS d
          FROM daily_production_entries WHERE order_id = ANY(${orderIds}) AND operation ILIKE '%cut%'`)
    : [];
  const cands: CbCandidate[] = bom.map((b) => ({
    orderId: b.order_id, label: b.label, mark: b.mark, sectionKey: b.sk, lengthMm: b.len,
    cutDates: [
      ...[b.d1, b.d2].filter((d): d is string => !!d),
      ...cuts.filter((c) => c.order_id === b.order_id && (!b.sk || !c.sk || c.sk === b.sk) && (b.len == null || Math.abs(c.len - b.len) <= lenTol)).map((c) => c.d),
    ],
  }));
  const mapped = lines.map((l, i) => {
    const cl: CbLine = { lineNo: i + 1, date: l.date, mark: l.mark, size: l.size, lengthMm: l.lengthMm };
    return { ...l, res: mapLine(cl, cands, { lenTolMm: lenTol, cutDays }) };
  });

  // Stock with us before the line date + rate as per the drawing work (same functions as the screen).
  const { computeContractorChecks, recheckContractorBills } = await import('@/modules/accounts/server/contractorBillMarks');
  const contractorOf = new Map(okBills.map((b) => [b.billNo, b.contractor]));
  const chk = await computeContractorChecks(mapped.map((m, i) => ({ key: i, contractor: contractorOf.get(m.billNo) ?? '', date: m.date, mark: m.mark, size: m.size, lengthMm: m.lengthMm, nos: m.nos, kg: m.kg, rate: m.rate, amount: m.amount, orderId: m.res.orderId })));

  // Our GI-out kanta per bill period.
  const giOut = new Map<string, number | null>();
  for (const b of okBills) {
    if (!b.from || !b.to) { giOut.set(b.billNo, null); continue; }
    const r = await prisma.$queryRaw<{ kg: number | null }[]>(sql`
      SELECT sum(kg)::float AS kg FROM kanta_legacy_lines WHERE flow = 'GALV_OUT' AND doc_date BETWEEN ${b.from}::date AND ${b.to}::date`);
    giOut.set(b.billNo, r[0]?.kg ?? null);
  }

  const have = new Set((await prisma.$queryRaw<{ k: string }[]>(sql`SELECT contractor || '|' || bill_no AS k FROM contractor_bill_docs`)).map((r) => r.k));
  const fresh = okBills.filter((b) => !have.has(`${b.contractor}|${b.billNo}`));
  if (ctx.apply) {
    await prisma.$transaction(async (tx) => {
      for (const b of fresh) {
        const ins = await tx.$queryRaw<{ id: number }[]>(sql`
          INSERT INTO contractor_bill_docs (contractor, bill_no, bill_date, period_from, period_to, kanta_kg, statement_kg, taxable, gst, total, paid_on, paid_amount, has_statement, notes, file_name, created_by_name)
          VALUES (${b.contractor}, ${b.billNo}, ${b.billDate}::date, ${b.from}::date, ${b.to}::date, ${b.kantaKg}, ${b.statementKg}, ${b.taxable}, ${b.gst}, ${b.total}, ${b.paidOn}::date, ${b.paid}, ${b.hasStatement}, ${b.notes}, ${CONTRACTOR_BILL_FILES.bills}, ${user!.name})
          RETURNING id`);
        const id = ins[0].id;
        let n = 0;
        for (const l of mapped.filter((x) => x.billNo === b.billNo)) {
          n += 1;
          await tx.$executeRaw(sql`
            INSERT INTO contractor_bill_marks (bill_doc_id, line_no, line_date, mark, section_type, size, length_mm, nos, kg, rate, amount, map_state, order_id, map_rule, candidates, mapped_by_name, mapped_at, created_by_name)
            VALUES (${id}, ${n}, ${l.date}::date, ${l.mark}, ${l.type}, ${l.size}, ${l.lengthMm}, ${l.nos}, ${l.kg}, ${l.rate}, ${l.amount}, ${l.res.state}, ${l.res.orderId}, ${l.res.rule},
                    ${JSON.stringify(l.res.candidates)}::jsonb, ${l.res.state === 'AUTO' ? 'Rule (system)' : null}, ${l.res.state === 'AUTO' ? new Date() : null}, ${user!.name})`);
        }
        await tx.editLog.create({ data: { tableName: 'contractor_bill_docs', recordId: id, fieldName: 'load', oldValue: null, newValue: `${b.contractor} ${b.billNo}: ${n} statement lines`, userId: user!.id, userName: user!.name } });
      }
    });
    await recheckContractorBills();
  }

  const r2 = (n: number | null) => (n == null ? '' : Math.round(n * 100) / 100);
  const count = (s: string) => mapped.filter((m) => m.res.state === s).length;
  const kgOf = (s: string) => r2(mapped.filter((m) => m.res.state === s).reduce((a, m) => a + (m.kg ?? 0), 0));
  return {
    Summary: [
      { item: 'Bills read', value: okBills.length },
      { item: ctx.apply ? 'Bills added' : 'Bills that would be added', value: fresh.length },
      { item: 'Already loaded', value: okBills.length - fresh.length },
      { item: 'Statement lines', value: mapped.length },
      { item: 'Auto – one order', value: `${count('AUTO')} lines · ${kgOf('AUTO')} kg` },
      { item: 'Fix – several orders', value: `${count('FIX')} lines · ${kgOf('FIX')} kg` },
      { item: 'Not in any BOM / register', value: `${count('NOT_IN_BOM')} lines · ${kgOf('NOT_IN_BOM')} kg` },
      { item: 'Stock – steel not with us (no purchase / receipt of the size, or billed more than came in)', value: `${[...chk.stock.values()].filter((x) => x.state === 'NO_RM' || x.state === 'SHORT').length} lines` },
      { item: 'Stock – made pieces came from a job worker (outsourced)', value: `${[...chk.stock.values()].filter((x) => x.state === 'OUTSOURCED').length} lines` },
      { item: 'Stock – before STEEL_STOCK_FROM (records not complete, shown only)', value: `${[...chk.stock.values()].filter((x) => x.state === 'BEFORE_RECORDS').length} lines` },
      { item: 'Stock – came cut to the piece length', value: `${[...chk.stock.values()].filter((x) => x.state === 'DIRECT_CUT').length} lines` },
      { item: 'Rate above the drawing work rate (contract)', value: `${[...chk.rate.values()].filter((x) => x.state === 'ABOVE').length} lines · Rs ${r2([...chk.rate.values()].reduce((a, x) => a + (x.state === 'ABOVE' ? x.excess ?? 0 : 0), 0))}` },
      { item: 'Rate – work not in the rate contract', value: `${[...chk.rate.values()].filter((x) => x.state === 'NO_CONTRACT').length} lines` },
      { item: 'Rules', value: `length within ${lenTol} mm (BOM_CHECK LEN_TOL_MM); cutting within ${cutDays} days (CONTRACTOR_BILL_CUT_DAYS)` },
      { item: 'Skipped rows', value: skipped.length },
    ],
    Bills: okBills.map((b) => {
      const g = giOut.get(b.billNo) ?? null;
      const st = r2(mapped.filter((m) => m.billNo === b.billNo).reduce((a, m) => a + (m.kg ?? 0), 0));
      return {
        bill: b.billNo, date: b.billDate, period: b.from && b.to ? `${b.from} … ${b.to}` : '–', 'bill kanta kg': b.kantaKg ?? '', 'bill statement kg': b.statementKg ?? '',
        'lines kg (loaded)': b.hasStatement ? st : 'no statement', 'our GI-out kanta kg': g == null ? 'kanta slips not loaded for the period' : r2(g),
        'bill − our kanta': g == null || b.kantaKg == null ? '' : r2(b.kantaKg - g), taxable: b.taxable ?? '', total: b.total ?? '', paid: b.paid ?? '', 'paid on': b.paidOn ?? '', notes: b.notes ?? '',
      };
    }),
    Lines: mapped.map((m, i) => ({
      bill: m.billNo, date: m.date, mark: m.mark, section: m.type ?? '', size: m.size ?? '', length: m.lengthMm ?? '', nos: m.nos ?? '', kg: m.kg ?? '', rate: m.rate ?? '', amount: m.amount ?? '',
      state: m.res.state, order: m.res.orderId ? m.res.candidates.find((c) => c.orderId === m.res.orderId)?.label ?? m.res.orderId : '', rule: m.res.rule,
      candidates: m.res.candidates.map((c) => `${c.label}${c.cut ? ` (cut ${c.cut})` : ''}`).join(' | '),
      stock: chk.stock.get(i)?.state ?? '', 'stock note': chk.stock.get(i)?.note ?? '',
      'rate check': chk.rate.get(i)?.state ?? '', 'contract rate': chk.rate.get(i)?.expected ?? '', 'excess Rs': chk.rate.get(i)?.excess ?? '', 'rate note': chk.rate.get(i)?.note ?? '',
    })),
    Skipped: skipped,
  };
}
