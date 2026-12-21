import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { logEdit, type Form } from './common';
import { rateCheck, stockChecks, type CheckLine, type ContractLine, type Inward, type RateResult, type StockResult } from '@/lib/accounts/contractorBillChecks';


// Contractor bills -> orders (Puja 19-12-2026): bills + mark-wise statement lines (Maintenance job CONTRACTOR_BILLS),
// every line mapped to its order by rules; Fix = pick one of the candidate orders (or "no order" with a reason).
const sql = Prisma.sql;

export interface CbDoc { id: number; contractor: string; billNo: string; billDate: string; from: string | null; to: string | null; kantaKg: number | null; statementKg: number | null; total: number | null; paid: number | null; paidOn: string | null; hasStatement: boolean; notes: string | null; ourKanta: number | null; lines: number; auto: number; fix: number; notInBom: number }
export interface CbMark { id: number; billNo: string; date: string | null; mark: string; type: string | null; size: string | null; lengthMm: number | null; nos: number | null; kg: number | null; rate: number | null; amount: number | null; state: string; orderId: number | null; po: string | null; rule: string | null; candidates: { orderId: number; label: string; cut: string | null }[]; by: string | null; stockState: string | null; stockNote: string | null; rateState: string | null; rateExpected: number | null; rateExcess: number | null; rateNote: string | null; trail: import('@/lib/accounts/contractorTrail').TrailStep[] }

export async function loadContractorBills(): Promise<{ ready: boolean; docs: CbDoc[]; marks: CbMark[] }> {
  const t = await prisma.$queryRaw<{ t: string | null }[]>(sql`SELECT to_regclass('contractor_bill_marks')::text AS t`);
  if (!t[0]?.t) return { ready: false, docs: [], marks: [] };
  const docs = await prisma.$queryRaw<CbDoc[]>(sql`
    SELECT d.id, d.contractor, d.bill_no AS "billNo", to_char(d.bill_date, 'YYYY-MM-DD') AS "billDate", to_char(d.period_from, 'YYYY-MM-DD') AS "from", to_char(d.period_to, 'YYYY-MM-DD') AS "to",
           d.kanta_kg::float AS "kantaKg", d.statement_kg::float AS "statementKg", d.total::float AS total, d.paid_amount::float AS paid, to_char(d.paid_on, 'YYYY-MM-DD') AS "paidOn", d.has_statement AS "hasStatement", d.notes,
           (SELECT sum(k.kg)::float FROM kanta_legacy_lines k WHERE k.flow = 'GALV_OUT' AND k.doc_date BETWEEN d.period_from AND d.period_to) AS "ourKanta",
           (SELECT count(*)::int FROM contractor_bill_marks m WHERE m.bill_doc_id = d.id) AS lines,
           (SELECT count(*)::int FROM contractor_bill_marks m WHERE m.bill_doc_id = d.id AND m.map_state IN ('AUTO', 'MANUAL')) AS auto,
           (SELECT count(*)::int FROM contractor_bill_marks m WHERE m.bill_doc_id = d.id AND m.map_state = 'FIX') AS fix,
           (SELECT count(*)::int FROM contractor_bill_marks m WHERE m.bill_doc_id = d.id AND m.map_state IN ('NOT_IN_BOM', 'NO_ORDER')) AS "notInBom"
      FROM contractor_bill_docs d ORDER BY d.bill_date, d.bill_no`);
  const marks = await prisma.$queryRaw<CbMark[]>(sql`
    SELECT m.id, d.bill_no AS "billNo", to_char(m.line_date, 'YYYY-MM-DD') AS date, m.mark, m.section_type AS type, m.size, m.length_mm::float AS "lengthMm", m.nos::float AS nos, m.kg::float AS kg,
           m.rate::float AS rate, m.amount::float AS amount, m.map_state AS state, m.order_id AS "orderId", o.po_number AS po, m.map_rule AS rule, m.candidates, m.mapped_by_name AS by,
           m.stock_state AS "stockState", m.stock_note AS "stockNote", m.rate_state AS "rateState", m.rate_expected::float AS "rateExpected", m.rate_excess::float AS "rateExcess", m.rate_note AS "rateNote", m.trail
      FROM contractor_bill_marks m JOIN contractor_bill_docs d ON d.id = m.bill_doc_id LEFT JOIN orders o ON o.id = m.order_id
     ORDER BY d.bill_date, m.line_no`);
  return { ready: true, docs, marks };
}

/** Fix: the line goes to one of its candidate orders, or "no order" with a reason (outsourced / repair / own use). */
export async function decideContractorBillMark(f: Form, user: AuthUser): Promise<string> {
  const id = Number(f.req('id', 'Line', 20));
  const pick = f.req('order', 'Order', 20);
  const reason = f.str('reason', 300);
  const rows = await prisma.$queryRaw<{ state: string; order_id: number | null; candidates: { orderId: number }[] }[]>(sql`SELECT map_state AS state, order_id, candidates FROM contractor_bill_marks WHERE id = ${id}`);
  const r = rows[0];
  if (!r) throw new UserError('Line not found.');
  if (pick === 'NONE') {
    if (!reason) throw new UserError('Give the reason (e.g. outsourced, not our item).');
    await prisma.$executeRaw(sql`UPDATE contractor_bill_marks SET map_state = 'NO_ORDER', order_id = NULL, map_rule = ${`No order – ${reason}`}, mapped_by_name = ${user.name}, mapped_at = now() WHERE id = ${id}`);
    await logEdit('contractor_bill_marks', id, 'order_id', r.order_id, { state: 'NO_ORDER', reason }, user);
    await recheckContractorBills();
  return 'Saved – no order';
  }
  const orderId = Number(pick);
  if (!r.candidates.some((c) => c.orderId === orderId)) throw new UserError('Pick one of the candidate orders (same mark, size and length).');
  await prisma.$executeRaw(sql`UPDATE contractor_bill_marks SET map_state = 'MANUAL', order_id = ${orderId}, map_rule = ${`Picked on Fix${reason ? ` – ${reason}` : ''}`}, mapped_by_name = ${user.name}, mapped_at = now() WHERE id = ${id}`);
  await logEdit('contractor_bill_marks', id, 'order_id', r.order_id, orderId, user);
  await recheckContractorBills();
  return 'Saved – line linked to the order';
}

// ---- Checks: stock with us before the line date, rate as per the drawing work (src/lib/accounts/contractorBillChecks.ts)

export interface CheckInput { key: number; contractor: string; date: string | null; mark: string; size: string | null; lengthMm: number | null; nos: number | null; kg: number | null; rate: number | null; amount: number | null; orderId: number | null }

/** Stock + rate result per line key. Reads only. */
export async function computeContractorChecks(lines: CheckInput[]): Promise<{ stock: Map<number, StockResult>; rate: Map<number, RateResult>; lenTol: number }> {
  const { pickRate } = await import('@/lib/costing/calc');
  const { allRates } = await import('@/modules/costing/server/master');
  const lenTol = pickRate(await allRates(), 'BOM_CHECK', 'LEN_TOL_MM', new Date().toISOString().slice(0, 10), false)?.value ?? 0;
  const reg = async (t: string) => !!(await prisma.$queryRaw<{ t: string | null }[]>(sql`SELECT to_regclass(${t})::text AS t`))[0]?.t;
  const inward: Inward[] = [];
  if (await reg('rm_receipt_lots'))
    for (const r of await prisma.$queryRaw<{ d: string; s: string; kg: number | null; len: number | null; ref: string }[]>(sql`
      SELECT to_char(r.receipt_date, 'YYYY-MM-DD') AS d, l.section_key AS s, l.wt_kg::float AS kg, l.measured_length_mm AS len, 'RM receipt ' || r.receipt_no AS ref
        FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id`))
      inward.push({ date: r.d, size: r.s, kg: r.kg ?? 0, source: 'APP', lengthMm: r.len, ref: r.ref });
  if (await reg('tl_purchase')) {
    for (const r of await prisma.$queryRaw<{ d: string; s: string; kg: number; ref: string }[]>(sql`
      SELECT to_char(voucher_date, 'YYYY-MM-DD') AS d, item_name AS s,
             (qty * CASE WHEN upper(coalesce(uom, '')) IN ('MT', 'MTS', 'TON', 'TONS', 'TONNE') THEN 1000 ELSE 1 END)::float AS kg,
             'Tally ' || coalesce(voucher_no, '') || ' ' || coalesce(party_name, '') AS ref
        FROM tl_purchase WHERE item_name ~ '[0-9]' AND qty > 0 AND upper(coalesce(uom, '')) IN ('KG', 'KGS', 'MT', 'MTS', 'TON', 'TONS', 'TONNE')`))
      inward.push({ date: r.d, size: r.s, kg: r.kg, source: 'TALLY', lengthMm: null, ref: r.ref });
    if (await reg('tally_voucher_size'))
      for (const r of await prisma.$queryRaw<{ d: string; s: string; kg: number; ref: string }[]>(sql`
        SELECT to_char(p.voucher_date, 'YYYY-MM-DD') AS d, v.section_key AS s, v.kg::float AS kg, 'Tally ' || coalesce(p.voucher_no, '') || ' (size by ' || v.source || ')' AS ref
          FROM tally_voucher_size v JOIN tl_purchase p ON p.id = v.tl_purchase_id WHERE p.item_name !~ '[0-9]'`))
        inward.push({ date: r.d, size: r.s, kg: r.kg, source: 'TALLY', lengthMm: null, ref: r.ref });
  }
  // Gate inward register (AD Report IN-OUT): steel bought = RM, made pieces from job workers = outsourced.
  let gateFrom: string | null = null;
  const jobReturn = String((await prisma.accSetting.findUnique({ where: { key: 'GATE_JOB_RETURN_PARTIES' } }).catch(() => null))?.textValue ?? '')
    .split(/[;,\n]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
  if (await reg('gate_inward_lines')) {
    for (const r of await prisma.$queryRaw<{ d: string; s: string; kg: number | null; kind: string; ref: string }[]>(sql`
      SELECT to_char(received_date, 'YYYY-MM-DD') AS d, size_key AS s, kg::float AS kg, kind, coalesce(party, '') || coalesce(' / ' || weight_slip, '') || coalesce(' · ' || left(description, 60), '') AS ref
        FROM gate_inward_lines WHERE direction = 'IN' AND size_key IS NOT NULL AND received_date IS NOT NULL AND kind IN ('RM', 'OUTSOURCED')`)) {
      // Annealing / galvanising job workers return OUR steel (Puja 20-12-2026: "Sudarshan annealing karta hai"):
      // acc_settings GATE_JOB_RETURN_PARTIES or "anneal" in the goods = our material back, never outsourced.
      const back = jobReturn.some((p) => r.ref.toUpperCase().includes(p)) || /ANNEAL|ANIL/i.test(r.ref);
      inward.push({ date: r.d, size: r.s, kg: r.kg ?? 0, source: 'GATE', lengthMm: null, ref: `gate ${r.ref}`, outsourced: r.kind === 'OUTSOURCED' && !back });
      if (!gateFrom || r.d < gateFrom) gateFrom = r.d;
    }
  }
  // Routes of the mapped orders' marks (drawing / card / register / edited).
  const { markRoutesFor } = await import('@/modules/production/server/markRoutes');
  const routes = new Map<number, Map<string, { ops: string[]; source: string }>>();
  for (const id of [...new Set(lines.map((l) => l.orderId).filter((x): x is number => !!x))]) {
    const m = await markRoutesFor(id);
    routes.set(id, new Map([...m].map(([k, v]) => [k.replace(/\s+/g, ''), { ops: v.ops as string[], source: v.source }])));
  }
  // Marks without a drawing / register route: the stages actually recorded for them (register "process done" counts,
  // legacy production progress per process) – "sabhi units recorded hain sabhi stages par" (Puja 20-12-2026).
  const ids = [...routes.keys()];
  if (ids.length) {
    const done = new Map<string, Set<string>>();
    // Only fabrication stages count (sale, segregation, job returned … are not work on the piece).
    const FAB = /CUT|CROP|SHEAR|PUNCH|DRILL|NOTCH|BEND|FORM|WELD|THREAD|STAMP|NUMBER|MARK/i;
    const add = (oid: number, mark: string, proc: string) => {
      if (!FAB.test(proc)) return;
      const k = `${oid}|${mark.toUpperCase().replace(/\s+/g, '')}`;
      done.set(k, (done.get(k) ?? new Set()).add(proc.toUpperCase().trim()));
    };
    for (const r of await prisma.$queryRaw<{ oid: number; mark: string; pd: Record<string, { nos?: unknown } | null> | null }[]>(sql`
      SELECT order_id AS oid, mark_no AS mark, process_done AS pd FROM register_lines WHERE order_id = ANY(${ids}) AND mark_no IS NOT NULL AND process_done IS NOT NULL AND duplicate_of_id IS NULL`).catch(() => []))
      for (const [proc, v] of Object.entries(r.pd ?? {})) if (Number((v as { nos?: unknown } | null)?.nos ?? 0) > 0) add(r.oid, r.mark, proc);
    for (const r of await prisma.$queryRaw<{ oid: number; mark: string; proc: string }[]>(sql`
      SELECT lo.order_id AS oid, pl.mark_no AS mark, pp.process AS proc
        FROM lg_production_progress pp JOIN lg_planning_line pl ON pl.lg_row_id = pp.planning_lg_row_id JOIN lg_order lo ON lo.id = pl.lg_order_id
       WHERE lo.order_id = ANY(${ids}) AND pl.mark_no IS NOT NULL AND coalesce(pp.done_pcs, 0) > 0`).catch(() => []))
      add(r.oid, r.mark, r.proc);
    for (const [k, set] of done) {
      const [oid, mark] = k.split('|');
      const m = routes.get(Number(oid));
      if (m && !m.has(mark)) m.set(mark, { ops: [...set], source: 'recorded stages (register / legacy production)' });
    }
  }
  // Rate contract of each contractor.
  const { resolveVendorByName } = await import('@/modules/vendor/server/master');
  const contracts = new Map<string, ContractLine[]>();
  for (const c of [...new Set(lines.map((l) => l.contractor))]) {
    // Bill name "Maa Bhagabati Enterprise" = master "M/s. Maa Bhagabati Enterprise": exact resolve first, then the same
    // name without M/s., punctuation and a trailing S on master names / aliases (one party only).
    const key = (x: string) => x.toUpperCase().replace(/^M\/?S\.?\s*/, '').replace(/[^A-Z0-9]/g, '').replace(/S$/, '');
    let pid = await resolveVendorByName(prisma, c).catch(() => null);
    if (!pid) {
      const all = await prisma.partyMaster.findMany({ select: { id: true, name: true, aliases: { select: { alias: true } } } });
      const hits = all.filter((p) => [p.name, ...p.aliases.map((a) => a.alias)].some((n) => key(n) === key(c)));
      if (hits.length === 1) pid = hits[0].id;
    }
    const rows = pid
      ? await prisma.vendorRateContract.findMany({ where: { partyId: pid, OR: [{ rateBasis: null }, { rateBasis: { in: ['KG', 'KG_ITEM'] } }] } })
      : [];
    contracts.set(c, rows.map((r) => ({ item: r.item, process: r.process, rate: r.rate.toNumber(), from: r.effectiveFrom.toISOString().slice(0, 10), to: r.validTo ? r.validTo.toISOString().slice(0, 10) : null })));
  }
  const cl: CheckLine[] = lines.map((l) => {
    const rt = l.orderId ? routes.get(l.orderId)?.get(l.mark.toUpperCase().replace(/\s+/g, '')) : undefined;
    return { key: l.key, date: l.date, size: l.size, lengthMm: l.lengthMm, nos: l.nos, kg: l.kg, rate: l.rate, amount: l.amount, orderId: l.orderId, ops: rt?.ops ?? null, routeSource: rt?.source ?? null };
  });
  const from = await prisma.accSetting.findUnique({ where: { key: 'STEEL_STOCK_FROM' } }).catch(() => null);
  const fromDay = from?.textValue && /^\d{4}-\d{2}-\d{2}$/.test(from.textValue) ? from.textValue : from?.textValue ? (() => { const m = from.textValue!.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; })() : null;
  const cut = await prisma.accSetting.findUnique({ where: { key: 'CONTRACTOR_BILL_CUT_DAYS' } }).catch(() => null);
  // Gate register loaded = inward known from its first date: lines after it are judged.
  const recordsFrom = gateFrom && (!fromDay || gateFrom < fromDay) ? gateFrom : fromDay;
  const stock = stockChecks(cl, inward, lenTol, recordsFrom, cut?.numValue?.toNumber() ?? 60);
  const rate = new Map(cl.map((l) => [l.key, rateCheck(l, contracts.get(lines.find((x) => x.key === l.key)!.contractor) ?? [])]));
  return { stock, rate, lenTol };
}

/** Re-runs both checks on every loaded line and stores the result (after a load and after every Fix). */
export async function recheckContractorBills(): Promise<number> {
  const rows = await prisma.$queryRaw<(CheckInput & { id: number })[]>(sql`
    SELECT m.id, m.id AS key, d.contractor, to_char(m.line_date, 'YYYY-MM-DD') AS date, m.mark, m.size, m.length_mm::float AS "lengthMm", m.nos::float AS nos, m.kg::float AS kg,
           m.rate::float AS rate, m.amount::float AS amount, m.order_id AS "orderId"
      FROM contractor_bill_marks m JOIN contractor_bill_docs d ON d.id = m.bill_doc_id`);
  const { stock, rate } = await computeContractorChecks(rows);
  // Trail of each mapped line: stages of the mark on its order with their gate / kanta records.
  const inp = await mappingInputs(rows.map((r) => r.mark));
  const gates = await trailGates();
  const trailOf = new Map(rows.filter((r) => r.orderId).map((r) => [r.id, trailFor({ date: r.date, mark: r.mark }, r.orderId!, inp.moves, gates, { afterDays: inp.laterDays, gateDays: 1 })]));
  // Steel bought for the order (purchase_order_map, through its indent) arriving only after the mark went out =
  // the contractor did not make it from that steel (Puja 21-12-2026).
  const { rmArrivedAfter } = await import('@/lib/rm/purchaseOrderMap');
  const pm = await prisma.$queryRaw<{ o: number; sec: string; d: string; kg: number }[]>(sql`
    SELECT order_id AS o, section_key AS sec, to_char(purchase_date, 'YYYY-MM-DD') AS d, kg::float AS kg FROM purchase_order_map WHERE order_id IS NOT NULL`).catch(() => []);
  const pmOf = new Map<number, { section: string; date: string; kg: number }[]>();
  for (const x of pm) pmOf.set(x.o, [...(pmOf.get(x.o) ?? []), { section: x.sec, date: x.d, kg: x.kg }]);
  const secOf = (s: string | null) => (String(s ?? '').toUpperCase().match(/\d+(?:\.\d+)?/g) ?? []).map(Number).join('x');
  for (const r of rows) {
    await prisma.$executeRaw(sql`UPDATE contractor_bill_marks SET trail = ${JSON.stringify(trailOf.get(r.id) ?? [])}::jsonb WHERE id = ${r.id}`);
    const st0 = stock.get(r.id);
    let s: { state: string; note: string | null } | undefined = st0 ? { state: st0.state, note: st0.note ?? null } : undefined;
    if (r.orderId && r.date) {
      const out = (trailOf.get(r.id) ?? []).find((t) => t.stage === 'GI_OUT')?.date ?? r.date;
      const late = rmArrivedAfter(secOf(r.size), out, pmOf.get(r.orderId) ?? []);
      if (late) s = { state: 'RM_AFTER', note: `Steel ${r.size} for this order first came ${late.firstDate} (${late.kg} kg via its indent), after this mark went out ${out} – no contractor work` };
    }
    const t = rate.get(r.id);
    await prisma.$executeRaw(sql`UPDATE contractor_bill_marks SET stock_state = ${s?.state ?? null}, stock_note = ${s?.note ?? null}, rate_state = ${t?.state ?? null},
      rate_expected = ${t?.expected ?? null}, rate_excess = ${t?.excess ?? null}, rate_note = ${t?.note ?? null}, checked_at = now() WHERE id = ${r.id}`);
  }
  return rows.length;
}

export async function recheckContractorBillsAction(_f: Form, _u: AuthUser): Promise<string> {
  return `Checked – ${await recheckContractorBills()} lines`;
}

// ---- Mapping inputs + re-map (Puja 20-12-2026 "map kro"): BOM / register marks, cutting dates and GI-out records.
import { mapLine, markKey, type CbCandidate, type CbGiOut, type CbLine } from '@/lib/accounts/contractorBillMap';
import { STAGE_LABEL, trailFor, type Gate, type Move, type Stage } from '@/lib/accounts/contractorTrail';

export async function mappingInputs(markNames: string[]) {
  const { pickRate } = await import('@/lib/costing/calc');
  const { allRates } = await import('@/modules/costing/server/master');
  const lenTol = pickRate(await allRates(), 'BOM_CHECK', 'LEN_TOL_MM', new Date().toISOString().slice(0, 10), false)?.value ?? 0;
  const setNum = async (k: string, d: number) => (await prisma.accSetting.findUnique({ where: { key: k } }).catch(() => null))?.numValue?.toNumber() ?? d;
  const cutDays = await setNum('CONTRACTOR_BILL_CUT_DAYS', 60);
  const giDays = await setNum('CONTRACTOR_BILL_GI_DAYS', 3);
  const keys = [...new Set(markNames.map(markKey))];
  const norm = (col: Prisma.Sql) =>
    sql`regexp_replace(regexp_replace(upper(regexp_replace(replace(replace(${col}, '_', '-'), '–', '-'), '\\s', '', 'g')), '\\.+$', ''), '(^|[^0-9])0+([0-9])', '\\1\\2', 'g')`;
  // OBND orders (direct dispatch, no fabrication – Puja 21-12-2026 "uske against koi bill nahi hoga kisi ka") are never a contractor bill order.
  const live = sql`coalesce(o.cancel_status, '') NOT IN ('CANCELLED', 'SUPERSEDED') AND NOT coalesce(o.direct_dispatch, false)`;
  const bom = await prisma.$queryRaw<{ order_id: number; label: string; mark: string; sk: string | null; len: number | null; d1: string | null; d2: string | null }[]>(sql`
    SELECT bp.order_id, o.po_number AS label, bp.mark_no AS mark, bp.section_key AS sk, bp.length_mm::float AS len, NULL::text AS d1, NULL::text AS d2
      FROM bom_pieces bp JOIN orders o ON o.id = bp.order_id
     WHERE bp.mark_no IS NOT NULL AND NOT bp.scope_removed AND ${live} AND ${norm(sql`bp.mark_no`)} = ANY(${keys})
    UNION ALL
    SELECT rl.order_id, o.po_number, rl.mark_no, rl.section_key, coalesce(rl.cutting_length_mm, rl.length_mm)::float,
           to_char(rl.job_allocated_date, 'YYYY-MM-DD'), to_char(rl.job_actual_return_date, 'YYYY-MM-DD')
      FROM register_lines rl JOIN orders o ON o.id = rl.order_id
     WHERE rl.duplicate_of_id IS NULL AND rl.mark_no IS NOT NULL AND ${live} AND ${norm(sql`rl.mark_no`)} = ANY(${keys})`);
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
  // GI-out records: app galvanising OUT challans + legacy GAL OUT movements (planning line -> order).
  const gi: CbGiOut[] = [];
  for (const r of await prisma.$queryRaw<{ order_id: number; label: string; mark: string; d: string; pcs: number | null }[]>(sql`
    SELECT c.order_id, o.po_number AS label, l.mark_no AS mark, to_char(c.challan_date, 'YYYY-MM-DD') AS d, l.pieces::float AS pcs
      FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id JOIN orders o ON o.id = c.order_id
     WHERE c.direction = 'OUT' AND ${live} AND ${norm(sql`l.mark_no`)} = ANY(${keys})`).catch(() => []))
    gi.push({ orderId: r.order_id, label: r.label, mark: r.mark, date: r.d, pcs: r.pcs, source: 'app GI challan' });
  for (const r of await prisma.$queryRaw<{ order_id: number; label: string; mark: string; d: string; pcs: number | null }[]>(sql`
    SELECT lo.order_id, o.po_number AS label, pl.mark_no AS mark, to_char(m.move_date, 'YYYY-MM-DD') AS d, m.pcs::float AS pcs
      FROM lg_movement_link m JOIN lg_planning_line pl ON pl.lg_row_id = m.planning_lg_row_id
      JOIN lg_order lo ON lo.id = coalesce(m.lg_order_id, pl.lg_order_id) JOIN orders o ON o.id = lo.order_id
     WHERE m.move_type = 'GAL OUT' AND m.move_date IS NOT NULL AND pl.mark_no IS NOT NULL AND ${live} AND ${norm(sql`pl.mark_no`)} = ANY(${keys})`).catch(() => []))
    gi.push({ orderId: r.order_id, label: r.label, mark: r.mark, date: r.d, pcs: r.pcs, source: 'legacy GI-out register' });
  // Every stage of these marks (legacy movements + app GI challans + app dispatch lines) – trail and later-stage mapping.
  const STAGE: Record<string, Stage> = { 'GAL OUT': 'GI_OUT', 'GAL IN': 'GI_IN', 'RE-GI OUT': 'REGI_OUT', 'RE-GI IN': 'REGI_IN', SEGREGATION: 'SEGREGATION', SALE: 'SALE' };
  const moves: Move[] = [];
  for (const r of await prisma.$queryRaw<{ oid: number; mark: string; t: string; d: string; ch: string | null; party: string | null; pcs: number | null; kg: number | null }[]>(sql`
    SELECT lo.order_id AS oid, pl.mark_no AS mark, m.move_type AS t, to_char(m.move_date, 'YYYY-MM-DD') AS d, m.challan_no AS ch, m.party_raw AS party, m.pcs::float AS pcs, coalesce(m.kg_legacy, m.kg_std)::float AS kg
      FROM lg_movement_link m JOIN lg_planning_line pl ON pl.lg_row_id = m.planning_lg_row_id
      JOIN lg_order lo ON lo.id = coalesce(m.lg_order_id, pl.lg_order_id)
     WHERE lo.order_id IS NOT NULL AND m.move_date IS NOT NULL AND pl.mark_no IS NOT NULL AND m.move_type = ANY(${Object.keys(STAGE)}) AND ${norm(sql`pl.mark_no`)} = ANY(${keys})`).catch(() => []))
    moves.push({ stage: STAGE[r.t], orderId: r.oid, mark: r.mark, date: r.d, challan: r.ch, party: r.party, pcs: r.pcs, kg: r.kg, source: `legacy ${r.t.toLowerCase()}` });
  for (const r of await prisma.$queryRaw<{ oid: number; mark: string; dir: string; d: string; ch: string; party: string | null; pcs: number | null }[]>(sql`
    SELECT c.order_id AS oid, l.mark_no AS mark, c.direction AS dir, to_char(c.challan_date, 'YYYY-MM-DD') AS d, c.challan_no AS ch, c.job_worker AS party, l.pieces::float AS pcs
      FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id WHERE ${norm(sql`l.mark_no`)} = ANY(${keys})`).catch(() => []))
    moves.push({ stage: r.dir === 'OUT' ? 'GI_OUT' : 'GI_IN', orderId: r.oid, mark: r.mark, date: r.d, challan: r.ch, party: r.party, pcs: r.pcs, kg: null, source: 'app GI challan' });
  for (const r of await prisma.$queryRaw<{ oid: number; mark: string; d: string; ch: string | null; pcs: number | null; kg: number | null }[]>(sql`
    SELECT d.order_id AS oid, l.mark_no AS mark, to_char(d.dispatch_date, 'YYYY-MM-DD') AS d, d.challan_no AS ch, l.pieces::float AS pcs, l.wt_kg::float AS kg
      FROM dispatch_lines l JOIN dispatches d ON d.id = l.dispatch_id WHERE ${norm(sql`l.mark_no`)} = ANY(${keys})`).catch(() => []))
    moves.push({ stage: 'SALE', orderId: r.oid, mark: r.mark, date: r.d, challan: r.ch, party: null, pcs: r.pcs, kg: r.kg, source: 'app dispatch' });
  const labelOf = new Map<number, string>();
  if (moves.length) for (const o of await prisma.order.findMany({ where: { id: { in: [...new Set(moves.map((m) => m.orderId))] } }, select: { id: true, poNumber: true } })) labelOf.set(o.id, o.poNumber);
  const later: CbGiOut[] = moves.filter((m) => m.stage === 'GI_IN' || m.stage === 'SEGREGATION' || m.stage === 'SALE').map((m) => ({ orderId: m.orderId, label: labelOf.get(m.orderId) ?? String(m.orderId), mark: m.mark, date: m.date, pcs: m.pcs, source: `${STAGE_LABEL[m.stage].toLowerCase()} (${m.source})` }));
  const laterDays = await setNum('CONTRACTOR_BILL_TRAIL_DAYS', 60);
  return { cands, gi, lenTol, cutDays, giDays, moves, later, laterDays };
}

/** Gate / kanta records for the trail: kanta slips (GI out / in, dispatch) + gate arrivals from galvanisers. */
export async function trailGates(): Promise<Gate[]> {
  const out: Gate[] = [];
  for (const r of await prisma.$queryRaw<{ flow: string; d: string; doc: string; party: string; kg: number; slip: string }[]>(sql`
    SELECT flow, to_char(doc_date, 'YYYY-MM-DD') AS d, doc_no AS doc, party_raw AS party, kg::float AS kg, slip_no AS slip FROM kanta_legacy_lines WHERE flow IN ('GALV_OUT', 'GALV_IN', 'SALE')`).catch(() => []))
    out.push({ flow: r.flow as Gate['flow'], date: r.d, docNo: r.doc, party: r.party, kg: r.kg, ref: `kanta slip ${r.slip} / ${r.doc}` });
  for (const r of await prisma.$queryRaw<{ d: string; doc: string | null; party: string | null; kg: number | null; slip: string | null }[]>(sql`
    SELECT to_char(received_date, 'YYYY-MM-DD') AS d, coalesce(grn_no, invoice_no) AS doc, party, kg::float AS kg, weight_slip AS slip FROM gate_inward_lines WHERE kind = 'GALV_IN' AND received_date IS NOT NULL`).catch(() => []))
    out.push({ flow: 'GALV_IN', date: r.d, docNo: r.doc, party: r.party, kg: r.kg, ref: `gate in ${r.doc ?? ''}${r.slip ? ` / slip ${r.slip}` : ''}` });
  // Outgoing register (AD Report OUT tab): GI out to galvanisers and sales, by our challan no.
  for (const r of await prisma.$queryRaw<{ d: string; ch: string | null; party: string | null; kg: number | null; kind: string }[]>(sql`
    SELECT to_char(received_date, 'YYYY-MM-DD') AS d, challan_no AS ch, party, kg::float AS kg, kind FROM gate_inward_lines
     WHERE direction = 'OUT' AND kind IN ('GALV_OUT', 'SALE') AND received_date IS NOT NULL`).catch(() => []))
    out.push({ flow: r.kind === 'GALV_OUT' ? 'GALV_OUT' : 'SALE', date: r.d, docNo: r.ch, party: r.party, kg: r.kg, ref: `gate out ${r.ch ?? ''}` });
  return out;
}

/** Re-maps every rule-mapped line (AUTO / FIX / NOT_IN_BOM); lines fixed by hand (MANUAL / NO_ORDER) stay. Logged. */
export async function remapContractorBills(byName: string): Promise<{ lines: number; changed: number }> {
  const rows = await prisma.$queryRaw<{ id: number; date: string | null; mark: string; size: string | null; len: number | null; nos: number | null; state: string; order_id: number | null }[]>(sql`
    SELECT id, to_char(line_date, 'YYYY-MM-DD') AS date, mark, size, length_mm::float AS len, nos::float AS nos, map_state AS state, order_id
      FROM contractor_bill_marks WHERE map_state IN ('AUTO', 'FIX', 'NOT_IN_BOM')`);
  if (!rows.length) return { lines: 0, changed: 0 };
  const inp = await mappingInputs(rows.map((r) => r.mark));
  let changed = 0;
  for (const r of rows) {
    const cl: CbLine = { lineNo: r.id, date: r.date, mark: r.mark, size: r.size, lengthMm: r.len, nos: r.nos };
    const res = mapLine(cl, inp.cands, { lenTolMm: inp.lenTol, cutDays: inp.cutDays, giDays: inp.giDays, laterDays: inp.laterDays }, inp.gi, inp.later);
    if (res.state === r.state && res.orderId === r.order_id) continue;
    changed += 1;
    await prisma.$executeRaw(sql`UPDATE contractor_bill_marks SET map_state = ${res.state}, order_id = ${res.orderId}, map_rule = ${res.rule}, candidates = ${JSON.stringify(res.candidates)}::jsonb,
      mapped_by_name = ${res.state === 'AUTO' ? 'Rule (system)' : null}, mapped_at = ${res.state === 'AUTO' ? new Date() : null} WHERE id = ${r.id}`);
    await prisma.editLog.create({ data: { tableName: 'contractor_bill_marks', recordId: r.id, fieldName: 'order_id', oldValue: `${r.state} ${r.order_id ?? ''}`, newValue: `${res.state} ${res.orderId ?? ''} – ${res.rule}`.slice(0, 500), userName: byName } });
  }
  await recheckContractorBills();
  return { lines: rows.length, changed };
}

export async function remapContractorBillsAction(_f: Form, u: AuthUser): Promise<string> {
  const r = await remapContractorBills(u.name);
  return `Re-mapped – ${r.changed} of ${r.lines} lines changed`;
}
