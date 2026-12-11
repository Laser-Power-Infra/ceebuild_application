import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { thicknessOf } from '@/lib/stores/galv';
import { TC_EXTRACT_VERSION } from '@/lib/stores/tcExtract';
import { sectionType } from '@/lib/planning/stockMissing';
import { PARAMS, RESULT_LABEL, judge, limitRemark, lotNo, lotSamples, overall, weeklyLots, type ParamLimit, type ParamResult, type ProdEntry, type TestKind, type WeekLot } from '@/lib/qa/labLots';

// Chemical / mechanical tests on weekly production lots (user 05-12-2026; migration 20261205120000_lab_tests).
// Lots are worked out from the cutting entries (production_entries) by ISO week – past weeks and the running week
// alike. Stored: measured values (never prefilled), sample overall + NCR, and the test parameter master; read /
// written with guarded raw SQL so the screens work before the migration ("not set up"). Mill TC values of a heat
// appear as results with source Mill TC and satisfy the sample.

const CUT_OPS = ['CROPPING', 'SHEARING'];
const up = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

export interface MasterRow extends ParamLimit { id: number; grade: string; sectionType: string | null; thkFrom: number | null; thkTo: number | null; kind: TestKind; effectiveFrom: string; effectiveTo: string | null; note: string | null; approvedBy: string | null; approvedAt: string | null; createdBy: string | null }

export async function paramMaster(): Promise<{ rows: MasterRow[]; setUp: boolean }> {
  try {
    const r = await prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`SELECT * FROM test_param_master ORDER BY kind, grade, param, thk_from_mm NULLS FIRST, effective_from DESC`);
    const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
    const d = (v: unknown) => (v ? (v as Date).toISOString().slice(0, 10) : null);
    return {
      setUp: true,
      rows: r.map((x) => ({ id: Number(x.id), grade: String(x.grade), sectionType: (x.section_type as string) ?? null, thkFrom: n(x.thk_from_mm), thkTo: n(x.thk_to_mm), kind: x.kind as TestKind, param: String(x.param), unit: (x.unit as string) ?? null, min: n(x.min_value), max: n(x.max_value), tolPlus: n(x.tol_plus), tolMinus: n(x.tol_minus), isNo: (x.is_no as string) ?? null, clause: (x.clause as string) ?? null, effectiveFrom: d(x.effective_from)!, effectiveTo: d(x.effective_to), status: String(x.status), note: (x.note as string) ?? null, approvedBy: (x.approved_by as string) ?? null, approvedAt: x.approved_at ? (x.approved_at as Date).toISOString() : null, createdBy: (x.created_by as string) ?? null })),
    };
  } catch {
    return { rows: [], setUp: false };
  }
}

/** The limit row for a parameter: approved rows first, matching grade / section type / thickness, in force today. */
export function limitFor(rows: MasterRow[], kind: TestKind, param: string, ctx: { grade: string | null; type: string; thk: number | null; date: string }): MasterRow | null {
  const hit = rows.filter(
    (r) =>
      r.kind === kind &&
      r.param.toUpperCase() === param.toUpperCase() &&
      r.status !== 'REJECTED' &&
      (!ctx.grade || r.grade.toUpperCase() === ctx.grade.toUpperCase() || !rows.some((x) => x.grade.toUpperCase() === ctx.grade!.toUpperCase())) &&
      (!r.sectionType || r.sectionType.toUpperCase() === ctx.type.toUpperCase()) &&
      (ctx.thk === null || ((r.thkFrom === null || ctx.thk >= r.thkFrom) && (r.thkTo === null || ctx.thk < r.thkTo))) &&
      r.effectiveFrom <= ctx.date &&
      (!r.effectiveTo || r.effectiveTo >= ctx.date),
  );
  return hit.sort((a, b) => Number(b.status === 'APPROVED') - Number(a.status === 'APPROVED') || b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ?? null;
}

export interface LotSampleView { sampleNo: string; markNo: string | null; heatNo: string | null; status: 'PASS' | 'FAIL' | 'PENDING'; source: 'LAB' | 'MILL' | null;
  /** Grey remark lines per parameter (user 05-12-2026): mill TC value of THIS heat, or no-TC + reference (never a result). */
  millNote: Record<string, string>;
  millHeader: string; by: string | null; at: string | null; ncrId: number | null; values: { param: string; value: number; result: ParamResult; label: string; source: string }[] }
export interface LotView extends WeekLot { lotNo: string; kind: TestKind; heats: string[];
  /** No confirmed mill TC for the lot's own heat(s): NABL / in-house test to be arranged. */
  nablPending: boolean; grade: string | null; thk: number | null; type: string; samples: LotSampleView[]; status: 'PASS' | 'FAIL' | 'OPEN'; limits: { param: string; remark: string; master: MasterRow | null }[] }

type Res = { lot_no: string; sample_no: string; param: string; value: number; result: string; source: string; entered_by: string | null; entered_at: Date };
type Smp = { lot_no: string; sample_no: string; result: string; ncr_id: number | null; decided_by: string | null; decided_at: Date };

async function stored(kind: TestKind): Promise<{ res: Res[]; smp: Smp[]; setUp: boolean }> {
  try {
    const [res, smp] = await Promise.all([
      prisma.$queryRaw<Res[]>(Prisma.sql`SELECT lot_no, sample_no, param, value::float AS value, result, source, entered_by, entered_at FROM lab_test_results WHERE kind = ${kind} ORDER BY id`),
      prisma.$queryRaw<Smp[]>(Prisma.sql`SELECT lot_no, sample_no, result, ncr_id, decided_by, decided_at FROM lab_test_samples WHERE kind = ${kind}`),
    ]);
    return { res, smp, setUp: true };
  } catch {
    return { res: [], smp: [], setUp: false };
  }
}

/** Every weekly lot (past + running) with its samples, results and status. */
export async function labLots(kind: TestKind, orderId: number | null = null): Promise<{ lots: LotView[]; setUp: boolean; masterSetUp: boolean; today: string }> {
  const today = todayIst();
  const pe = await prisma.productionEntry.findMany({
    where: { operation: { in: CUT_OPS }, sectionKey: { not: null }, pieces: { gt: 0 }, ...(orderId ? { orderId } : {}) },
    select: { orderId: true, markNo: true, sectionKey: true, lengthMm: true, entryDate: true, pieces: true, order: { select: { poNumber: true } } },
  });
  const keys = [...new Set(pe.map((p) => p.sectionKey!))];
  const orderIds = [...new Set(pe.map((p) => p.orderId))];
  const [sm, lots, master, st] = await Promise.all([
    prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, label: true, kgPerM: true } }),
    prisma.rmReceiptLot.findMany({ where: { sectionKey: { in: keys }, heatNo: { not: null } }, select: { id: true, sectionKey: true, heatNo: true, receipt: { select: { id: true, orderId: true, supplier: true, receiptDate: true } } } }),
    paramMaster(),
    stored(kind),
  ]);
  const S = new Map(sm.map((s) => [s.sectionKey, s]));
  const entries: ProdEntry[] = pe.map((p) => {
    const s = S.get(p.sectionKey!);
    return { orderId: p.orderId, poNumber: p.order.poNumber, markNo: p.markNo, sectionKey: p.sectionKey!, sectionLabel: s?.label ?? p.sectionKey!, date: p.entryDate.toISOString().slice(0, 10), pcs: p.pieces, kg: s && p.lengthMm ? Math.round(((p.pieces * p.lengthMm) / 1000) * Number(s.kgPerM) * 1000) / 1000 : null };
  });
  const allHeats = [...new Set(lots.map((l) => l.heatNo!))];
  const tc = allHeats.length ? await prisma.rmTcHeat.findMany({ where: { tc: { active: true, status: { not: 'REJECTED' } }, heatNo: { in: allHeats } }, select: { id: true, heatNo: true, grade: true, chem: true, mech: true, tc: { select: { tcNo: true, mill: true, tcDate: true, status: true, receiptId: true } } }, orderBy: { id: 'desc' } }) : [];
  // Per order: QAP accepts the mill TC? (orders.qap_accepts_mill_tc, default yes; user 05-12-2026)
  const acc = await prisma.$queryRaw<{ id: number; a: boolean }[]>(Prisma.sql`SELECT id, qap_accepts_mill_tc AS a FROM orders`).catch(() => [] as { id: number; a: boolean }[]);
  const accepts = (oid: number) => acc.find((x) => x.id === oid)?.a ?? true;
  const tcBy = new Map<string, (typeof tc)[number]>();
  for (const t of tc) if (!tcBy.has(up(t.heatNo))) tcBy.set(up(t.heatNo), t);
  const CONFIRMED = new Set(['APPROVED', 'AUTO_APPROVED_CLERICAL']);
  const supplierOfReceipt = new Map(lots.map((l) => [l.receipt.id, l.receipt.supplier]));
  // Backward trace production → receipt lot → heat: the order's OWN receipt lots of the section (never another order's).
  const heatsFor = (oid: number, key: string) => [...new Set(lots.filter((l) => l.sectionKey === key && l.receipt.orderId === oid).map((l) => l.heatNo!))];
  // Reference only (no TC for this lot): the latest confirmed mill TC of the same section from a previous purchase.
  const referenceFor = (oid: number, key: string) => {
    const other = lots.filter((l) => l.sectionKey === key && l.receipt.orderId !== oid).sort((a, b) => b.receipt.receiptDate.getTime() - a.receipt.receiptDate.getTime());
    for (const l of other) {
      const t = tcBy.get(up(l.heatNo));
      if (t && CONFIRMED.has(t.tc.status)) return t;
    }
    return null;
  };
  const tcLabel = (t: (typeof tc)[number]) => `heat ${t.heatNo}, ${supplierOfReceipt.get(t.tc.receiptId) ?? t.tc.mill ?? 'supplier'}, ${t.tc.tcNo ?? 'TC'}${t.tc.tcDate ? ` / ${t.tc.tcDate.toISOString().slice(0, 10)}` : ''}`;
  const val = (t: (typeof tc)[number] | null | undefined, param: string): number | null => {
    const j = (t ? (kind === 'CHEM' ? t.chem : t.mech) : null) as Record<string, unknown> | null;
    const k = j ? Object.keys(j).find((x) => x.toUpperCase() === param.toUpperCase()) : undefined;
    const v = k ? Number(j![k]) : NaN;
    return Number.isFinite(v) ? v : null;
  };
  const testedChem = new Map<string, Set<string>>(); // order|section -> heats tested (chemical: once per heat)
  const out: LotView[] = [];
  for (const w of weeklyLots(entries, today)) {
    const heats = heatsFor(w.orderId, w.sectionKey);
    const grade = heats.map((h) => tcBy.get(up(h))?.grade).find(Boolean) ?? null;
    const type = sectionType(w.sectionKey, w.sectionLabel);
    const thk = thicknessOf(w.sectionLabel);
    const ln = lotNo(kind, w.year, w.week, w.orderId, w.sectionKey);
    const ctx = { grade, type, thk, date: w.to < today ? w.to : today };
    const limits = PARAMS[kind].filter((p) => p !== 'BEND' || master.rows.some((r) => r.kind === 'MECH' && r.param === 'BEND')).map((p) => {
      const m = limitFor(master.rows, kind, p, ctx);
      return { param: p, master: m, remark: limitRemark(m) };
    });
    const tk = `${w.orderId}|${up(w.sectionKey)}`;
    const done = testedChem.get(tk) ?? new Set<string>();
    const ref = referenceFor(w.orderId, w.sectionKey);
    const samples: LotSampleView[] = lotSamples(kind, w, heats, done).map((s0) => {
      const own = s0.heatNo ? tcBy.get(up(s0.heatNo)) : undefined;
      const confirmed = !!own && CONFIRMED.has(own.tc.status);
      const millHeader = own
        ? `Mill TC (${tcLabel(own)})${confirmed ? '' : ' – OCR awaiting Admin confirmation'}`
        : `No mill TC for this lot – NABL test to be arranged${ref ? ` · Reference – previous purchase, ${tcLabel(ref)}, not this material` : ''}`;
      const millNote: Record<string, string> = {};
      for (const l of limits) {
        const v = val(own, l.param);
        const rv = val(ref, l.param);
        millNote[l.param] = own ? (v !== null ? `Mill TC: ${l.param} ${v}${l.master?.unit === '%' ? '%' : l.master?.unit ? ` ${l.master.unit}` : ''}${confirmed ? '' : ' (unconfirmed)'}` : 'Mill TC: not given') : `No mill TC – NABL test to be arranged${rv !== null ? ` · Reference (previous purchase, not this material): ${rv}` : ''}`;
      }
      const s = { ...s0, millNote, millHeader };
      const lab = st.res.filter((r) => r.lot_no === ln && r.sample_no === s.sampleNo);
      const smp = st.smp.find((x) => x.lot_no === ln && x.sample_no === s.sampleNo) ?? null;
      if (lab.length || smp) {
        return { ...s, status: (smp?.result as LotSampleView['status']) ?? 'PENDING', source: 'LAB' as const, by: smp?.decided_by ?? lab[0]?.entered_by ?? null, at: (smp?.decided_at ?? lab[0]?.entered_at)?.toISOString() ?? null, ncrId: smp?.ncr_id ?? null, values: lab.map((r) => ({ param: r.param, value: r.value, result: r.result as ParamResult, label: RESULT_LABEL[r.result as ParamResult] ?? r.result, source: 'Lab' })) };
      }
      // Mill TC of THIS heat, confirmed by Admin, satisfies the sample (source Mill TC); a reference never does.
      const t = confirmed && accepts(w.orderId) ? own : undefined;
      const j = (t ? (kind === 'CHEM' ? t.chem : t.mech) : null) as Record<string, unknown> | null;
      if (j && Object.keys(j).length) {
        const values = limits
          .map((l) => {
            const k = Object.keys(j).find((x) => x.toUpperCase() === l.param.toUpperCase());
            const v = k ? Number(j[k]) : NaN;
            if (!Number.isFinite(v)) return null;
            const r = judge(v, l.master);
            return { param: l.param, value: v, result: r, label: RESULT_LABEL[r], source: `Mill TC${t!.tc.tcNo ? ` ${t!.tc.tcNo}` : ''}` };
          })
          .filter((x): x is NonNullable<typeof x> => !!x);
        if (values.length) return { ...s, status: overall(values.map((v) => v.result), limits.length), source: 'MILL' as const, by: t!.tc.mill ?? 'Mill', at: t!.tc.tcDate ? t!.tc.tcDate.toISOString() : null, ncrId: null, values };
      }
      return { ...s, status: 'PENDING' as const, source: null, by: null, at: null, ncrId: null, values: [] };
    });
    if (kind === 'CHEM') for (const s of samples) if (s.heatNo && s.status === 'PASS') done.add(up(s.heatNo));
    testedChem.set(tk, done);
    const status: LotView['status'] = samples.some((s) => s.status === 'FAIL') ? 'FAIL' : samples.length && samples.every((s) => s.status === 'PASS') ? 'PASS' : 'OPEN';
    const nablPending = !heats.length || heats.some((h) => !(tcBy.get(up(h)) && CONFIRMED.has(tcBy.get(up(h))!.tc.status) && limits.some((l) => val(tcBy.get(up(h)), l.param) !== null)));
    out.push({ ...w, lotNo: ln, kind, heats, nablPending, grade, thk, type, samples, status, limits });
  }
  return { lots: out, setUp: st.setUp, masterSetUp: master.setUp, today };
}

/** Save the measured values of one sample (blank = not measured); judge, overall, NCR on a fail (blocks the offer). */
export async function saveLabSample(kind: TestKind, lot: string, sampleNo: string, input: Record<string, unknown>, user: AuthUser): Promise<string> {
  const orderId = Number(lot.split('-')[3]);
  const { lots, setUp } = await labLots(kind, Number.isInteger(orderId) && orderId > 0 ? orderId : null);
  if (!setUp) throw new UserError('Lab tests are not set up on the server yet (migration 20261205120000_lab_tests).');
  const l = lots.find((x) => x.lotNo === lot);
  if (!l) throw new UserError(`Lot ${lot} not found.`);
  const s = l.samples.find((x) => x.sampleNo === sampleNo);
  if (!s) throw new UserError(`Sample ${sampleNo} not found in ${lot}.`);
  const vals = l.limits
    .map((p) => ({ p, raw: String(input[`v_${p.param}`] ?? '').trim() }))
    .filter((x) => x.raw !== '')
    .map((x) => {
      const v = Number(x.raw);
      if (!Number.isFinite(v)) throw new UserError(`${x.p.param}: enter a number.`);
      return { ...x, v, r: judge(v, x.p.master) };
    });
  if (!vals.length) throw new UserError('Enter at least one measured value.');
  const ov = overall(vals.map((x) => x.r), l.limits.length);
  let ncrId: number | null = null;
  if (ov === 'FAIL') {
    const { raiseNcr } = await import('./phase2');
    const fails = vals.filter((x) => x.r === 'FAIL').map((x) => `${x.p.param} ${x.v} (${x.p.remark})`).join('; ');
    const n = (await raiseNcr(l.orderId, { lotType: 'ORDER', markNo: s.markNo, stage: kind === 'CHEM' ? 'CHEMICAL_TEST' : 'MECHANICAL_TEST', defect: `${kind === 'CHEM' ? 'Chemical' : 'Mechanical'} test FAIL – lot ${lot}, sample ${sampleNo}${s.heatNo ? `, heat ${s.heatNo}` : ''}: ${fails}`.slice(0, 2000) }, user)) as { id?: number } | null;
    ncrId = n?.id ?? null;
  }
  await prisma.$transaction(async (tx) => {
    for (const x of vals) {
      await tx.$executeRaw(Prisma.sql`INSERT INTO lab_test_results (kind, lot_no, sample_no, order_id, section_key, mark_no, heat_no, param, value, unit, result, master_id, limit_text, source, entered_by)
        VALUES (${kind}, ${lot}, ${sampleNo}, ${l.orderId}, ${l.sectionKey}, ${s.markNo}, ${s.heatNo}, ${x.p.param}, ${x.v}, ${x.p.master?.unit ?? null}, ${x.r}, ${x.p.master?.id ?? null}, ${x.p.remark}, 'LAB', ${user.name})`);
    }
    await tx.$executeRaw(Prisma.sql`INSERT INTO lab_test_samples (kind, lot_no, sample_no, order_id, heat_no, result, ncr_id, decided_by)
      VALUES (${kind}, ${lot}, ${sampleNo}, ${l.orderId}, ${s.heatNo}, ${ov}, ${ncrId}, ${user.name})
      ON CONFLICT (kind, lot_no, sample_no) DO UPDATE SET result = EXCLUDED.result, ncr_id = coalesce(EXCLUDED.ncr_id, lab_test_samples.ncr_id), decided_by = EXCLUDED.decided_by, decided_at = now()`);
    await tx.editLog.create({ data: { tableName: 'lab_test_results', recordId: l.orderId, fieldName: `${lot} ${sampleNo}`, oldValue: null, newValue: `${vals.map((x) => `${x.p.param}=${x.v} ${x.r}`).join(', ')} → ${ov}`, ...auditUser(user) } });
  });
  return `${lot} ${sampleNo}: ${ov === 'FAIL' ? 'FAIL – NCR raised to Admin; the lot is blocked from the inspection offer until the NCR is closed' : ov === 'PASS' ? 'Pass' : 'saved (other parameters pending)'}.`;
}

/** Admin: a new / changed parameter row (always PENDING) and approve / reject (who, when). */
export async function addParamRow(i: Record<string, unknown>, user: AuthUser): Promise<string> {
  const num = (v: unknown) => (String(v ?? '').trim() === '' ? null : Number(v));
  const kind = i.kind === 'MECH' ? 'MECH' : 'CHEM';
  const param = String(i.param ?? '').trim();
  const grade = String(i.grade ?? '').trim();
  if (!param || !grade) throw new UserError('Grade and parameter are needed.');
  try {
    await prisma.$executeRaw(Prisma.sql`INSERT INTO test_param_master (grade, section_type, thk_from_mm, thk_to_mm, kind, param, unit, min_value, max_value, tol_plus, tol_minus, is_no, clause, effective_from, note, created_by)
      VALUES (${grade}, ${String(i.sectionType ?? '').trim() || null}, ${num(i.thkFrom)}, ${num(i.thkTo)}, ${kind}, ${param}, ${String(i.unit ?? '').trim() || null}, ${num(i.min)}, ${num(i.max)}, ${num(i.tolPlus)}, ${num(i.tolMinus)}, ${String(i.isNo ?? '').trim() || null}, ${String(i.clause ?? '').trim() || null}, ${String(i.effectiveFrom || todayIst())}::date, ${String(i.note ?? '').trim() || null}, ${user.name})`);
  } catch {
    throw new UserError('The test parameter master is not set up on the server yet (migration 20261205120000_lab_tests).');
  }
  await prisma.editLog.create({ data: { tableName: 'test_param_master', recordId: 0, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify(i).slice(0, 2000), ...auditUser(user) } });
  return 'Saved – pending Admin approval (not applied until approved).';
}

export async function decideParamRow(id: number, approve: boolean, user: AuthUser): Promise<string> {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can approve test parameters.');
  const { rows } = await paramMaster();
  const r = rows.find((x) => x.id === id);
  if (!r) throw new UserError('Row not found.');
  if (r.status !== 'PENDING') throw new UserError('Already decided.');
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`UPDATE test_param_master SET status = ${approve ? 'APPROVED' : 'REJECTED'}, approved_by = ${user.name}, approved_at = now() WHERE id = ${id}`);
    if (approve) {
      // The previous approved row of the same grade / section type / thickness / parameter ends the day before.
      await tx.$executeRaw(Prisma.sql`UPDATE test_param_master SET effective_to = (${r.effectiveFrom}::date - 1) WHERE id <> ${id} AND status = 'APPROVED' AND kind = ${r.kind} AND upper(grade) = upper(${r.grade}) AND upper(param) = upper(${r.param})
        AND coalesce(section_type, '') = ${r.sectionType ?? ''} AND coalesce(thk_from_mm, -1) = ${r.thkFrom ?? -1} AND coalesce(thk_to_mm, -1) = ${r.thkTo ?? -1} AND effective_from < ${r.effectiveFrom}::date AND effective_to IS NULL`);
    }
    await tx.editLog.create({ data: { tableName: 'test_param_master', recordId: id, fieldName: 'status', oldValue: 'PENDING', newValue: approve ? 'APPROVED' : 'REJECTED', ...auditUser(user) } });
  });
  return approve ? 'Approved – applies to tests from its effective date.' : 'Rejected.';
}

/**
 * Internal TC feed (backend): per order, Pass results lot-wise and heat-wise (lot no., values, test date, tested
 * by, source), and the marks whose lot is not yet tested ("Test pending" – the TC cannot be final).
 */
export async function itcLabFeed(orderId: number): Promise<{ rows: { kind: TestKind; lotNo: string; section: string; heat: string | null; marks: string; values: string; date: string | null; by: string | null; source: string }[]; pendingMarks: string[] }> {
  const rows: Awaited<ReturnType<typeof itcLabFeed>>['rows'] = [];
  const pending = new Set<string>();
  for (const kind of ['CHEM', 'MECH'] as TestKind[]) {
    const { lots } = await labLots(kind, orderId).catch(() => ({ lots: [] as LotView[] }));
    for (const l of lots) {
      if (l.status !== 'PASS') {
        for (const m of l.marks) pending.add(m.markNo);
        continue;
      }
      for (const s of l.samples) rows.push({ kind, lotNo: l.lotNo, section: l.sectionLabel, heat: s.heatNo, marks: l.marks.map((m) => `${m.markNo} × ${m.pcs}`).join(', '), values: s.values.map((v) => `${v.param} ${v.value}`).join(' · '), date: s.at ? s.at.slice(0, 10) : null, by: s.by, source: s.source === 'MILL' ? 'Mill TC' : 'Lab' });
    }
  }
  return { rows, pendingMarks: [...pending].sort() };
}

/**
 * Mill TC OCR backward (user 05-12-2026): read every uploaded mill TC that has no extracted heats yet (heat no.,
 * grade, section, chemical, mechanical per heat, linked to the receipt). One cached AI call per file (same file =
 * no second call). The result waits for Admin confirmation (Approve on the TC screen; corrections allowed there).
 */
export async function readAllTcs(user: AuthUser, limit = 40): Promise<{ read: number; failed: string[]; left: number; added: number; skipped: number }> {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can run the TC reading.');
  return readPendingTcs(user, limit);
}

/** A TC file whose AI read failed this many times is not tried again by the background job (Admin can still press Read). */
export const TC_READ_MAX_FAILS = 3;

/** A TC uploaded this recently is being read on upload (tcReadHook) – the catch-up leaves it to that read. */
export const TC_READ_UPLOAD_GRACE_MIN = 3;

/**
 * Background TC reading (Puja 06-12-2026: "the batch should run in the background, not on admin request"):
 * scheduler job `tc-read` (hourly) – catch-up since Puja 11-12-2026: files are read on upload (always on, no switch);
 * this job takes what that read missed or failed. (1) a mill TC attached on a receipt (rm_receipts.mill_tc_key) without
 * a TC record gets one, so it is read too; (2) every active TC file not read yet – or read with an older extract version
 * (before "ALL data from the TC", read again ONCE) – is read (one cached AI call per file hash, the same file is never
 * read twice), `limit` per run; results wait for Admin confirmation on Mill TCs. A file that failed TC_READ_MAX_FAILS
 * times is skipped (logged in edit_logs).
 */
export async function readPendingTcs(user: AuthUser, limit = 40): Promise<{ read: number; failed: string[]; left: number; added: number; skipped: number; linked: number; closed: number }> {
  // (0) Puja 10-12-2026 ("TC not added"): TC files uploaded on Mill TCs / purchase entry go on their receipt and close
  // its "TC not received" flag (uploads before the fix made only the TC record).
  const { linkStoredTcs } = await import('@/modules/stores/server/inward');
  const { linked, closed } = await linkStoredTcs(user).catch((e) => (console.error('[tc-read] link stored TCs', (e as Error)?.message), { linked: 0, closed: 0 }));
  // Uploads of the last few minutes are being read on upload (tcReadHook) – left to that read.
  const cutoff = new Date(Date.now() - TC_READ_UPLOAD_GRACE_MIN * 60_000);
  // (1) receipt-level mill TCs without a TC record
  const loose = await prisma.$queryRaw<{ id: number; key: string; name: string | null; make: string | null }[]>(Prisma.sql`
    SELECT r.id, r.mill_tc_key AS key, r.mill_tc_name AS name, r.mill_tc_make AS make FROM rm_receipts r
    WHERE r.mill_tc_key IS NOT NULL AND r.created_at < ${cutoff} AND NOT EXISTS (SELECT 1 FROM rm_tc_docs d WHERE d.receipt_id = r.id AND d.file_key = r.mill_tc_key)`);
  let added = 0;
  const addedIds = new Set<number>();
  for (const r of loose) {
    const doc = await prisma.rmTcDoc.create({ data: { receiptId: r.id, fileKey: r.key, fileName: r.name ?? r.key.split('/').pop() ?? 'mill-tc', mill: r.make, header: { source: 'receipt mill TC' }, createdByName: user.name } });
    await prisma.editLog.create({ data: { tableName: 'rm_tc_docs', recordId: doc.id, fieldName: 'ALL_FIELDS', oldValue: null, newValue: `TC record for the mill TC attached on receipt #${r.id} (background TC reading)`, ...auditUser(user) } });
    addedIds.add(doc.id);
    added++;
  }
  // (2) read every active TC not read yet (or read with an older extract version), skipping files that failed too
  // often and files uploaded in the last few minutes (their read on upload is running; records made in (1) are read now)
  const fails = await prisma.editLog.groupBy({ by: ['recordId'], where: { tableName: 'rm_tc_docs', fieldName: 'ai_read_failed' }, _count: { _all: true } });
  const tooMany = new Set(fails.filter((f) => f._count._all >= TC_READ_MAX_FAILS).map((f) => f.recordId));
  const pending = await prisma.$queryRaw<{ id: number; fileName: string | null; createdAt: Date }[]>(Prisma.sql`
    SELECT id, file_name AS "fileName", created_at AS "createdAt" FROM rm_tc_docs
    WHERE active AND file_key IS NOT NULL
      AND (ai_extract IS NULL OR coalesce(ai_extract->>'v', '') <> ${String(TC_EXTRACT_VERSION)})
    ORDER BY id`);
  const all = pending.filter((d) => new Date(d.createdAt) < cutoff || addedIds.has(d.id));
  const docs = all.filter((d) => !tooMany.has(d.id));
  const { readTcLogged } = await import('@/modules/stores/server/inward');
  let read = 0;
  const failed: string[] = [];
  for (const d of docs.slice(0, limit)) {
    const r = await readTcLogged(d.id, user);
    if (r.ok) read++;
    else {
      failed.push(`${d.fileName ?? `#${d.id}`}: ${r.error}`);
      // AI not set up is not the file's fault – stop, nothing counted against the files (readTcLogged logs the rest)
      if (r.notSetUp) break;
    }
  }
  return { read, failed, left: Math.max(0, docs.length - limit), added, skipped: all.length - docs.length, linked, closed };
}

/** Admin: set whether the order's QAP accepts the mill TC (No = in-house / NABL tests required). */
export async function setQapAcceptsMillTc(orderId: number, accepts: boolean, user: AuthUser): Promise<string> {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin sets the QAP mill-TC rule.');
  try {
    await prisma.$executeRaw(Prisma.sql`UPDATE orders SET qap_accepts_mill_tc = ${accepts} WHERE id = ${orderId}`);
  } catch {
    throw new UserError('Not set up on the server yet (migration 20261205150000).');
  }
  await prisma.editLog.create({ data: { tableName: 'orders', recordId: orderId, fieldName: 'qap_accepts_mill_tc', oldValue: null, newValue: accepts ? 'Yes' : 'No', ...auditUser(user) } });
  return `QAP accepts mill TC: ${accepts ? 'Yes' : 'No'}.`;
}

export async function qapMillTcFlags(): Promise<Map<number, boolean>> {
  const r = await prisma.$queryRaw<{ id: number; a: boolean }[]>(Prisma.sql`SELECT id, qap_accepts_mill_tc AS a FROM orders`).catch(() => []);
  return new Map(r.map((x) => [x.id, x.a]));
}
