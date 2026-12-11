// FLAT50X6_SURPLUS_0912 (Puja 09-12-2026): Flat 50x6 bars held for Lanarsy PO 112 (171 = 154 kept for IND-2-4 +
// 17 assigned through approval #14) – Lanarsy is served first (open pieces nested with the cutting optimizer), the
// surplus is proposed to KESCo PO N926Y-00023 (FH-1, FLP-1, FLP-2, FTB-1 – the pieces that lost store row #23), then to
// the Badarpur order "PO AWAITED – ADV-33SETS" (A1-KIT, L3; K1 held back until its length is confirmed).
//  Dry run = report: held bars by source, Lanarsy's open need + nesting, surplus, proposed requests, store row #23
//            history, KESCo IND-26-1 Flat 50x6 to buy now / if the requests are approved.
//  Apply   = (1) one STOCK_ASSIGN request per store row → order, PENDING for Puja (payload.pujaDecides – the stock-assign
//            auto rule never approves them; no stock moves until she approves); (2) KESCo's DRAFT indent regenerated
//            through the indent planner without store row #23 (issued indents never touched).
//  Undo    = the pending requests go, the regenerated draft goes and the old draft comes back from the run's copy.
// Pure rules in src/lib/rm/surplusTransfer.ts (tests/surplusTransfer.test.ts).
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { looseMark as loose, markMatch, nestOnBars, ownedBars, pickRows, pickShare, serveSurplus, shareMixed, shareSeparate, splitHeld, type BarGroup, type HeldRow } from '@/lib/rm/surplusTransfer';
import { barPatternLines, type OpenLine } from '@/lib/planning/dailyPlan';
import type { StockLot } from '@/lib/planning/cutting';

export const SURPLUS_JOB_TAG = 'FLAT50X6_SURPLUS_0912';
export const PUJA_DECIDES = "Transfer from another order's reserved stock (Lanarsy PO 112 surplus) – Puja decides";
const SECTION = 'Flat 50x6';
const LANARSY_KEY = 'LILSBPDCLRDSSGIFABRICATIONMATERIAL202627112';
const KESCO_KEY = 'N926Y00023';
const KESCO_INDENT = 'IND-26-1';
const LOST_ROW = 23;
const APPROVAL_14 = 14;
const BADARPUR_PO = 'PO AWAITED – ADV-33SETS';
/** Puja's brief: the held split and the pieces asked for (checked against the BOM; differences flagged). */
const BRIEF = { kept: 154, approval: 17, keptFor: 'IND-2-4' };
const KESCO_MARKS = ['FH-1', 'FLP-1', 'FLP-2', 'FTB-1'];
const BADARPUR_MARKS: { mark: string; pcs: number; lengthMm: number; heldBack?: string }[] = [
  { mark: 'A1-KIT', pcs: 17, lengthMm: 50 },
  { mark: 'L3', pcs: 8, lengthMm: 150 },
  { mark: 'K1', pcs: 66, lengthMm: 300, heldBack: 'after K1 length confirmation – not raised' },
];

type Row = Record<string, unknown>;
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();
const num = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

interface Need {
  key: string;
  markNo: string;
  lengthMm: number;
  bomPcs: number;
  done: number;
  open: number;
  hold: boolean;
}

export async function runFlat50x6Surplus(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { getPlanSettings } = await import('@/modules/settings/server');
  const { loadSectionMasterIndex } = await import('@/modules/sections/server/keys');
  const { sectionKeyWithMaster } = await import('@/lib/bom/parse');
  const { isNotFabricated } = await import('@/lib/bom/checks');
  const { reservationOrderId, assignedOrderId, netOpenByBars, assignedIndentNo } = await import('@/lib/stores/stockReservation');
  const q = <T = Row>(s: string, ...p: unknown[]) => prisma.$queryRawUnsafe<T[]>(s, ...p);
  const st = await getPlanSettings();
  const cut = { kerfMm: st.kerfMm, endAllowanceMm: st.endAllowanceMm };
  const idx = await loadSectionMasterIndex();
  const norm = (k: string | null | undefined) => sectionKeyWithMaster(k ?? '', idx, { storedKey: true }) ?? up(k);
  const key = norm(SECTION);
  const kgpmRows = await q<{ k: string; kgpm: unknown }>(`SELECT section_key AS k, kg_per_m AS kgpm FROM section_master WHERE kg_per_m > 0`);
  const kgpm = Number(kgpmRows.find((r) => norm(r.k) === key)?.kgpm ?? 0) || 2.355; // 50 × 6 × 0.00785 when the master has no row
  const kgOf = (mm: number, pcs: number) => r3((mm / 1000) * kgpm * pcs);

  const flags: Row[] = [];

  // ---------------------------------------------------------------- orders
  const findOrder = async (where: string, ...p: unknown[]) => (await q<{ id: number; po_number: string; docket_no: string | null; cancel_status: string | null }>(`SELECT id, po_number, docket_no, cancel_status FROM orders WHERE ${where} ORDER BY id LIMIT 1`, ...p))[0] ?? null;
  const lan = await findOrder(`regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') = $1`, LANARSY_KEY);
  if (!lan) throw new Error('Lanarsy PO 112 not found.');
  const kes = await findOrder(`regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') LIKE '%' || $1 || '%'`, KESCO_KEY);
  const bad = await findOrder(`po_number = $1 OR (upper(po_number) LIKE 'PO AWAITED%' AND upper(po_number) LIKE '%ADV-33SETS%')`, BADARPUR_PO);
  if (!kes) flags.push({ Flag: 'KESCo order PO N926Y-00023 not found – nothing proposed to it' });
  if (!bad) flags.push({ Flag: `Badarpur order "${BADARPUR_PO}" not found – nothing proposed to it` });
  const ref = (o: { po_number: string; docket_no: string | null }) => `${o.po_number}${o.docket_no ? ` (docket ${o.docket_no})` : ''}`;

  // ---------------------------------------------------------------- open pieces of an order (Flat 50x6)
  /** Pieces already cut (cutting entries) or in a pending / approved allocation per mark (loose mark key). */
  async function doneOf(orderId: number): Promise<Map<string, number>> {
    const done = new Map<string, number>();
    const cuts = await q<{ mark: string; pcs: number }>(`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE order_id = $1 AND operation IN ('CROPPING', 'SHEARING') GROUP BY 1`, orderId);
    const allocs = await q<{ mark: string; pcs: number }>(
      `SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pcs), 0)::int AS pcs FROM stock_allocations WHERE order_id = $1 AND status IN ('PENDING', 'APPROVED') AND NOT (status = 'APPROVED' AND source_kind = 'CUT_PIECE') GROUP BY 1`,
      orderId,
    ).catch(() => [] as { mark: string; pcs: number }[]);
    for (const r of [...cuts, ...allocs]) done.set(loose(r.mark), (done.get(loose(r.mark)) ?? 0) + Number(r.pcs));
    return done;
  }
  /** Needs from piece lists (BOM lines / planner pieces / indent cut plan): open = pcs − cut / allocated of the mark. */
  function needsOf(orderId: number, src: { id: string; markNo: string; lengthMm: number; pcs: number; hold: boolean }[], done: Map<string, number>): Need[] {
    return src.map((p) => {
      const d = Math.min(p.pcs, done.get(loose(p.markNo)) ?? 0);
      done.set(loose(p.markNo), (done.get(loose(p.markNo)) ?? 0) - d);
      return { key: `${orderId}|${p.id}`, markNo: p.markNo, lengthMm: p.lengthMm, bomPcs: p.pcs, done: d, open: Math.max(0, Math.round(p.pcs - d)), hold: p.hold };
    });
  }
  /**
   * Open Flat 50x6 pieces of an order from its BOM: validated BOM (else latest), or the latest upload (`latest`).
   * Section = stored key / section text normalised to Flat 50x6, or a raw key the indent planner uses for it
   * (`extraKeys`); marks matched loosely (case, spaces, hyphens ignored). `diag` = every line of the asked marks,
   * any section (to show why a mark did not match).
   */
  async function openOf(orderId: number, marks: string[] | null, opts: { latest?: boolean; extraKeys?: Set<string> } = {}): Promise<{ needs: Need[]; bom: string; diag: Row[] }> {
    const ups = await q<{ id: number; status: string; file_name: string | null }>(`SELECT id, status, file_name FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC`, orderId);
    const u = opts.latest ? ups[0] : (ups.find((x) => x.status === 'CORRECT') ?? ups[0]);
    if (!u) return { needs: [], bom: 'no BOM', diag: [] };
    const bomName = `${u.status === 'CORRECT' ? 'validated BOM' : `latest BOM (${String(u.status).toLowerCase()} – not validated)`}${u.file_name ? ` ${u.file_name}` : ''}`;
    const ps = await q(`SELECT id, mark_no, section, section_key, length_mm, total_qty, qty_per_set, sets, supply_hold, raw FROM bom_pieces WHERE upload_id = $1 ORDER BY row_no, id`, u.id);
    const isSec = (p: Row) => norm((p.section_key as string) ?? (p.section as string)) === key || norm(p.section as string) === key || !!opts.extraKeys?.has(up(p.section_key));
    const markOk = (p: Row) => !marks || marks.some((m) => markMatch(String(p.mark_no ?? ''), m));
    const pcsOf = (p: Row) => num(p.total_qty) || num(p.qty_per_set) * (num(p.sets) || 1);
    const diag: Row[] = marks
      ? ps.filter((p) => markOk(p)).map((p) => ({ Flag: `BOM line (${bomName}): mark "${String(p.mark_no ?? '')}", section "${String(p.section ?? '')}", section_key "${String(p.section_key ?? '')}", normalised "${norm((p.section_key as string) ?? (p.section as string)) ?? ''}", length ${num(p.length_mm)} mm, qty ${pcsOf(p)}${isSec(p) ? ' – Flat 50x6' : ' – NOT Flat 50x6'}${p.supply_hold ? ', supply hold' : ''}${isNotFabricated(p.raw) ? ', bought-out' : ''}` }))
      : [];
    const lines = ps.filter((p) => String(p.mark_no ?? '').trim() && num(p.length_mm) > 0 && isSec(p) && !isNotFabricated(p.raw) && markOk(p));
    const needs = needsOf(orderId, lines.map((p) => ({ id: String(p.id), markNo: String(p.mark_no).trim(), lengthMm: num(p.length_mm), pcs: pcsOf(p), hold: !!p.supply_hold })), await doneOf(orderId));
    return { needs, bom: bomName, diag };
  }
  const toLines = (orderId: number, po: string, needs: Need[]): OpenLine[] =>
    needs.filter((n) => n.open > 0).map((n) => ({ key: n.key, orderId, poNumber: po, markNo: n.markNo, lengthMm: n.lengthMm, open: n.open, reservedRank: 2, priority: null, deliveryDue: null, planDate: null, partCode: null }));

  /** Pieces already covered for a receiving order: its own assigned bars of the section + pending requests (not this job). */
  async function netCovered(orderId: number, lines: OpenLine[], note: string[]): Promise<OpenLine[]> {
    const rows = await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, reservedIndentNo: assignedIndentNo(orderId) } });
    const mine = rows.filter((r) => norm(r.sectionKey) === key);
    const byLen = new Map<number, number>();
    for (const l of lines) byLen.set(l.lengthMm, (byLen.get(l.lengthMm) ?? 0) + l.open);
    let pieces = [...byLen].map(([len, open]) => ({ len, open }));
    if (mine.length) {
      pieces = netOpenByBars(pieces, mine.map((r) => ({ lengthMm: r.lengthMm, qty: r.qty })), st.endAllowanceMm, st.kerfMm);
      note.push(`own assigned bars of ${SECTION} netted first: ${mine.map((r) => `store row #${r.id} × ${r.qty}`).join(', ')}`);
    }
    const pend = await q<{ id: number; payload: Row }>(`SELECT id, payload FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND status IN ('PENDING', 'APPLYING') AND order_id = $1 AND coalesce(payload->>'job', '') <> $2`, orderId, SURPLUS_JOB_TAG);
    for (const r of pend) {
      if (norm(String(r.payload.section ?? '')) !== key) continue;
      let pcs = (Number(r.payload.piecesPerBar) || 1) * (Number(r.payload.pcs) || 0);
      for (const p of pieces.sort((a, b) => b.len - a.len)) {
        const c = Math.min(pcs, p.open);
        p.open -= c;
        pcs -= c;
      }
      note.push(`pending stock-assign request #${r.id} for this order netted`);
    }
    const left = new Map(pieces.map((p) => [p.len, p.open]));
    return lines.map((l) => {
      const n = Math.min(l.open, left.get(l.lengthMm) ?? 0);
      left.set(l.lengthMm, (left.get(l.lengthMm) ?? 0) - n);
      return { ...l, open: n };
    });
  }

  // ---------------------------------------------------------------- 1. bars held for Lanarsy
  const store = await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, reservedIndentNo: { not: null } }, orderBy: { id: 'asc' } });
  const heldRows = store.filter((s) => norm(s.sectionKey) === key && reservationOrderId(s.reservedIndentNo) === lan.id);
  const assignReqs = await q<{ id: number; status: string; ref_id: number | null; decided_by_name: string | null; decided_at: Date | null; payload: Row }>(
    `SELECT id, status, ref_id, decided_by_name, decided_at, payload FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND order_id = $1 ORDER BY id`,
    lan.id,
  );
  const sourceOf = (s: (typeof heldRows)[number]): string => {
    if (assignedOrderId(s.reservedIndentNo) !== lan.id) return `Kept for ${s.reservedIndentNo}`;
    const from = Number(/Assigned from stock row #(\d+)/.exec(s.note ?? '')?.[1]) || s.id;
    const a = assignReqs.find((r) => r.status === 'APPROVED' && (r.ref_id === from || r.ref_id === s.id));
    return a ? `Assigned – approval #${a.id}` : 'Assigned to the order (approval not found)';
  };
  // Preferred order for the transfer: rows kept for the indent first, then assigned rows (Puja's own approval).
  const held: (HeldRow & { code: string; location: string | null; section: string })[] = heldRows
    .map((s) => ({ id: s.id, lengthMm: s.lengthMm, qty: s.qty, source: sourceOf(s), code: s.reservedIndentNo ?? '', location: s.location, section: s.section }))
    .sort((a, b) => Number(a.source.startsWith('Assigned')) - Number(b.source.startsWith('Assigned')) || b.qty - a.qty || a.id - b.id);
  const split = splitHeld(held);
  const heldTotal = held.reduce((a, r) => a + r.qty, 0);
  const keptBars = held.filter((r) => r.source === `Kept for ${BRIEF.keptFor}`).reduce((a, r) => a + r.qty, 0);
  const apprBars = held.filter((r) => r.source === `Assigned – approval #${APPROVAL_14}`).reduce((a, r) => a + r.qty, 0);
  if (keptBars !== BRIEF.kept || apprBars !== BRIEF.approval)
    flags.push({ Flag: `Held bars found differ from the brief: kept for ${BRIEF.keptFor} ${keptBars} (brief ${BRIEF.kept}), approval #${APPROVAL_14} ${apprBars} (brief ${BRIEF.approval}); total held ${heldTotal} – the job works on what is in the store` });
  const groups: BarGroup[] = [...new Set(held.map((r) => r.lengthMm))].map((len) => ({ lengthMm: len, bars: held.filter((r) => r.lengthMm === len).reduce((a, r) => a + r.qty, 0) }));
  const heldSheet: Row[] = held.map((r) => ({ 'Store row': `#${r.id}`, Section: r.section, 'Length mm': r.lengthMm, Bars: r.qty, Kg: kgOf(r.lengthMm, r.qty), 'Held as': r.source, Location: r.location ?? '' }));
  const a14 = (await q(`SELECT id, type, status, order_id, ref_id, payload, decided_by_name, decided_at FROM approval_requests WHERE id = $1`, APPROVAL_14))[0];
  if (a14 && (a14.type !== 'STOCK_ASSIGN' || Number(a14.order_id) !== lan.id)) flags.push({ Flag: `Approval #${APPROVAL_14} is ${a14.type} for another order – not the Lanarsy stock assign of the brief` });

  // ---------------------------------------------------------------- 2. Lanarsy's open need + nesting
  const lanOpen = await openOf(lan.id, null);
  if (lanOpen.needs.some((n) => n.hold)) flags.push({ Flag: `Lanarsy marks on supply hold kept in its need (served first): ${[...new Set(lanOpen.needs.filter((n) => n.hold).map((n) => n.markNo))].join(', ')}` });
  const lanLines = toLines(lan.id, lan.po_number, lanOpen.needs);

  // ---------------------------------------------------------------- 4. receiving orders' pieces
  // KESCo's draft indent (IND-26-1) and the indent planner's plan now (without store row #23): the planner's Flat 50x6
  // pieces are KESCo's demand first (same pieces the indent buys for), then the draft's own cut plan, then the BOM.
  type IndentRec = { id: number; indent_no: string; status: string; strategy: string; plan: Row | null; order_id: number };
  let oldIndent: IndentRec | null = null;
  if (kes) {
    oldIndent = (await q<IndentRec>(`SELECT id, indent_no, status, strategy, plan, order_id FROM rm_indents WHERE indent_no = $1`, KESCO_INDENT))[0] ?? null;
    if (oldIndent && oldIndent.order_id !== kes.id) {
      flags.push({ Flag: `${KESCO_INDENT} belongs to another order – KESCo's latest draft used instead` });
      oldIndent = null;
    }
    oldIndent ??= (await q<IndentRec>(`SELECT id, indent_no, status, strategy, plan, order_id FROM rm_indents WHERE order_id = $1 AND kind = 'PRIMARY' AND status = 'DRAFT' ORDER BY id DESC LIMIT 1`, kes.id))[0] ?? null;
  }
  const strategy = oldIndent?.strategy === 'STANDARD' ? 'STANDARD' : 'MIXED';
  const { planOrderIndent } = await import('@/modules/rm/server/indents');
  type Tx = Parameters<typeof planOrderIndent>[0];
  let planNow: Awaited<ReturnType<typeof planOrderIndent>> | null = null;
  let planErr: string | null = null;
  if (kes && oldIndent) {
    try {
      planNow = await planOrderIndent(prisma as unknown as Tx, kes.id, strategy, { excludeStockIds: [LOST_ROW] });
    } catch (e) {
      planErr = (e as Error).message;
    }
  }
  const oldLines = oldIndent ? await q<{ section_key: string; line_type: string; bars: number; buffer_bars: number; wt_kg: unknown; bar_length_mm: number }>(`SELECT section_key, line_type, bars, buffer_bars, wt_kg, bar_length_mm FROM rm_indent_lines WHERE indent_id = $1`, oldIndent.id) : [];
  // Raw section keys the planner / draft use for Flat 50x6 (a BOM line with such a key is Flat 50x6 to the indent).
  const kesKeys = new Set<string>([...oldLines.map((l) => l.section_key), ...Object.keys(planNow?.input.sections ?? {})].filter((k) => norm(k) === key).map(up));

  const kesNote: string[] = [];
  let kesNeeds: Need[] = [];
  let kesBasis = '–';
  if (kes) {
    const bomK = await openOf(kes.id, KESCO_MARKS, { extraKeys: kesKeys });
    flags.push(...(bomK.diag.length ? bomK.diag.map((d) => ({ Flag: `KESCo ${String(d.Flag)}` })) : [{ Flag: `KESCo: no line of ${KESCO_MARKS.join(' / ')} (any section, marks matched loosely) on the ${bomK.bom}` }]));
    const done = await doneOf(kes.id);
    const fromPlanner = (planNow?.input.pieces ?? []).filter((p) => (norm(p.sectionKey) === key || kesKeys.has(up(p.sectionKey))) && KESCO_MARKS.some((m) => markMatch(p.markNo, m)));
    const patterns = ((oldIndent?.plan as { patterns?: { sectionKey: string; count: number; cuts: { markNo: string; lengthMm: number }[] }[] } | null)?.patterns ?? []).filter((p) => norm(p.sectionKey) === key || kesKeys.has(up(p.sectionKey)));
    const fromDraft = new Map<string, { markNo: string; lengthMm: number; pcs: number }>();
    for (const p of patterns) for (const c of p.cuts) if (KESCO_MARKS.some((m) => markMatch(c.markNo, m))) {
      const k = `${loose(c.markNo)}|${c.lengthMm}`;
      const g = fromDraft.get(k) ?? { markNo: c.markNo, lengthMm: c.lengthMm, pcs: 0 };
      g.pcs += p.count;
      fromDraft.set(k, g);
    }
    // Which source was tried and what it gave (Puja asked why the BOM was used).
    flags.push({ Flag: `KESCo indent planner: ${planNow ? `${fromPlanner.length} ${SECTION} piece line(s) of ${KESCO_MARKS.join(' / ')} (${fromPlanner.map((p) => `${p.markNo} ${p.qty} × ${p.lengthMm}`).join(', ') || 'none'})` : `not run – ${planErr ?? (oldIndent ? 'failed' : 'no draft indent')}`}; draft cut plan: ${fromDraft.size} piece line(s)` });
    if (fromPlanner.length) {
      kesNeeds = needsOf(kes.id, fromPlanner.map((p, i) => ({ id: `plan${i}`, markNo: p.markNo, lengthMm: p.lengthMm, pcs: p.qty, hold: false })), done);
      kesBasis = `indent planner (pieces of ${oldIndent?.indent_no ?? KESCO_INDENT} regenerated)`;
    } else if (fromDraft.size) {
      kesNeeds = needsOf(kes.id, [...fromDraft.values()].map((p, i) => ({ id: `draft${i}`, markNo: p.markNo, lengthMm: p.lengthMm, pcs: p.pcs, hold: false })), done);
      kesBasis = `cut plan of draft ${oldIndent?.indent_no ?? KESCO_INDENT}${planErr ? ` (planner: ${planErr})` : ''}`;
    } else {
      kesNeeds = bomK.needs.filter((n) => !n.hold);
      kesBasis = bomK.bom;
      if (bomK.needs.some((n) => n.hold)) flags.push({ Flag: `KESCo marks on supply hold left out: ${bomK.needs.filter((n) => n.hold).map((n) => n.markNo).join(', ')}` });
    }
    flags.push({ Flag: `KESCo ${SECTION} demand taken from: ${kesBasis}` });
    for (const m of KESCO_MARKS) if (!kesNeeds.some((n) => markMatch(n.markNo, m))) flags.push({ Flag: `KESCo mark ${m}: no ${SECTION} piece in the planner, the draft cut plan or the BOM – nothing proposed for it` });
    // What the planner / draft call Flat 50x6 for KESCo, by mark (to spot other names).
    const planMarks = [...new Set([...(planNow?.input.pieces ?? []).filter((p) => norm(p.sectionKey) === key || kesKeys.has(up(p.sectionKey))).map((p) => p.markNo), ...patterns.flatMap((p) => p.cuts.map((c) => c.markNo))])];
    if (planMarks.length) flags.push({ Flag: `KESCo ${SECTION} marks in the indent: ${planMarks.slice(0, 40).join(', ')}${planMarks.length > 40 ? ` … (+${planMarks.length - 40})` : ''}` });
    // A section substituted to Flat 50x6 for KESCo (section_substitutions) – the planner itself does not substitute.
    if ((await q<{ ok: boolean }>(`SELECT to_regclass('section_substitutions') IS NOT NULL AS ok`))[0]?.ok) {
      const subs = (await q<{ need: string; use: string; note: string | null }>(`SELECT from_key AS need, to_key AS use, note FROM section_substitutions WHERE order_id = $1 OR order_id IS NULL`, kes.id)).filter((s) => norm(s.use) === key || norm(s.need) === key);
      for (const s of subs) flags.push({ Flag: `KESCo substitution: ${s.need} → ${s.use}${s.note ? ` (${s.note})` : ''}${norm(s.use) === key ? ` – the pieces of ${s.need} may be cut from ${SECTION}` : ''}` });
    }
    for (const d of bomK.diag) if (/NOT Flat 50x6/.test(String(d.Flag))) { flags.push({ Flag: `KESCo: some lines of these marks are another section on the BOM (see the BOM lines above) – if they are cut from ${SECTION}, record a section substitution` }); break; }
  }
  const kesLines = kes ? await netCovered(kes.id, toLines(kes.id, kes.po_number, kesNeeds), kesNote) : [];

  // Badarpur: validated BOM, else the latest (draft) BOM; a mark on neither is not raised (Satya to add) – never the brief.
  const badNote: string[] = [];
  const badBrief: Row[] = [];
  const badLinesAll: OpenLine[] = [];
  const k1Lines: OpenLine[] = [];
  if (bad) {
    const marks = BADARPUR_MARKS.map((b) => b.mark);
    const val = await openOf(bad.id, marks);
    const lat = await openOf(bad.id, marks, { latest: true });
    for (const b of BADARPUR_MARKS) {
      const onVal = val.needs.filter((n) => markMatch(n.markNo, b.mark));
      const onLat = lat.needs.filter((n) => markMatch(n.markNo, b.mark));
      const src = onVal.length ? { needs: onVal, bom: val.bom } : onLat.length ? { needs: onLat, bom: lat.bom } : null;
      let ls: OpenLine[] = [];
      let basis: string;
      let status: string;
      if (src) {
        ls = toLines(bad.id, bad.po_number, src.needs.filter((n) => !n.hold));
        const open = ls.reduce((a, l) => a + l.open, 0);
        const lens = [...new Set(src.needs.map((n) => n.lengthMm))].join(' / ');
        basis = `${src.bom}: BOM ${src.needs.reduce((a, n) => a + n.bomPcs, 0)} pcs, cut / allocated ${src.needs.reduce((a, n) => a + n.done, 0)}, open ${open} pcs × ${lens} mm`;
        status = b.heldBack ? `HELD BACK – ${b.heldBack}` : open > 0 ? 'Proposed' : 'Nothing open';
        if (!onVal.length) flags.push({ Flag: `Badarpur ${b.mark}: not on the validated BOM – the latest BOM line is used (${lat.bom})` });
        if (open !== b.pcs || src.needs.some((n) => n.lengthMm !== b.lengthMm)) flags.push({ Flag: `Badarpur ${b.mark}: BOM open ${open} pcs × ${lens} mm, brief ${b.pcs} × ${b.lengthMm} – the BOM figure is used` });
      } else {
        const other = [...val.diag, ...lat.diag].map((d) => String(d.Flag)).filter((t) => t.includes(`mark "`) && markMatch(/mark "([^"]*)"/.exec(t)?.[1] ?? '', b.mark));
        basis = other.length ? `on the BOM but not as ${SECTION}: ${other[0]}` : `not on the BOM (validated or latest) – not raised (Satya to add)`;
        status = 'Not raised';
        flags.push({ Flag: `Badarpur ${b.mark}: ${basis}` });
      }
      if (b.heldBack) k1Lines.push(...ls);
      else badLinesAll.push(...ls);
      badBrief.push({ Mark: b.mark, 'Brief pcs × mm': `${b.pcs} × ${b.lengthMm}`, Basis: basis, Status: status });
    }
  }
  const badLines = bad ? await netCovered(bad.id, badLinesAll, badNote) : [];

  // ---------------------------------------------------------------- 3. surplus: Lanarsy first, then shared by priority + least wastage
  // Priority of the receiving orders (production priority / cockpit forecast High > Normal > Low, then due date) on
  // every open line, as the daily plan sorts them.
  const takerIds = [kes?.id, bad?.id].filter((x): x is number => !!x);
  const { orderPriorities } = await import('@/modules/production/server/priority');
  const prio = (await orderPriorities(takerIds).catch(() => new Map())) as Map<number, { rank: number; priority: string }>;
  const dues = new Map((takerIds.length ? await q<{ id: number; due: Date | null }>(`SELECT id, delivery_due AS due FROM orders WHERE id = ANY($1::int[])`, takerIds) : []).map((o) => [o.id, o.due instanceof Date ? o.due.toISOString().slice(0, 10) : null]));
  const withPrio = (ls: OpenLine[]) => ls.map((l) => ({ ...l, priority: prio.get(l.orderId)?.rank ?? null, deliveryDue: dues.get(l.orderId) ?? null }));
  const takerLines = withPrio([...kesLines, ...badLines]);
  // Old way (KESCo fills its bars first, then Badarpur) – kept for the comparison only.
  const takers = [
    ...(kes ? [{ key: 'KESCO', label: ref(kes), lines: kesLines }] : []),
    ...(bad ? [{ key: 'BADARPUR', label: ref(bad), lines: badLines }] : []),
  ];
  const res = serveSurplus(groups, lanLines, takers, cut);
  const lanNeed = res.holder.barsUsed;
  const mixed = shareMixed(res.surplus, takerLines, cut);
  const separate = shareSeparate(ownedBars(mixed), takerLines, cut);
  const choice = pickShare(mixed, separate);
  const share = choice === 'MIXED' ? mixed : separate;
  const owned = ownedBars(share);
  const leftAfter = res.surplus.map((g) => ({ lengthMm: g.lengthMm, bars: g.bars - share.bars.filter((b) => b.lengthMm === g.lengthMm).length }));
  // K1 (held back): nested on what is left, for information only.
  const k1Nest = k1Lines.length ? nestOnBars(leftAfter, k1Lines, cut) : null;

  const orderName = new Map<number, string>([...(kes ? [[kes.id, ref(kes)] as [number, string]] : []), ...(bad ? [[bad.id, ref(bad)] as [number, string]] : [])]);
  const prioText = (id: number) => `${prio.get(id)?.priority ?? 'Normal'}${dues.get(id) ? `, due ${dues.get(id)}` : ''}`;
  const scrapKg = (mm: number) => kgOf(mm, 1);
  const usedMm = (r: { bars: { lengthMm: number }[] }) => r.bars.reduce((a, b) => a + b.lengthMm, 0);
  const pct = (scrap: number, total: number) => (total > 0 ? Math.round((scrap / total) * 1000) / 10 : 0);
  const oldScrapMm = res.takers.reduce((a, t) => a + t.nest.plans.reduce((x, p) => x + p.plan.patterns.reduce((y, pt) => y + pt.scrapMm * pt.bars, 0), 0), 0);
  const oldBarMm = res.takers.reduce((a, t) => a + t.nest.used.reduce((x, u) => x + u.lengthMm * u.bars, 0), 0);

  const needSheet: Row[] = lanOpen.needs.map((n) => ({ Mark: n.markNo, 'Cut length mm': n.lengthMm, 'BOM pcs': n.bomPcs, 'Cut / allocated pcs': n.done, 'Open pcs': n.open, 'Open kg': kgOf(n.lengthMm, n.open), 'Supply hold': n.hold ? 'yes' : '' }));
  needSheet.push({ Mark: 'TOTAL', 'BOM pcs': lanOpen.needs.reduce((a, n) => a + n.bomPcs, 0), 'Cut / allocated pcs': lanOpen.needs.reduce((a, n) => a + n.done, 0), 'Open pcs': lanOpen.needs.reduce((a, n) => a + n.open, 0), 'Open kg': r3(lanOpen.needs.reduce((a, n) => a + kgOf(n.lengthMm, n.open), 0)) });
  const nestRows = (who: string, plans: { lengthMm: number; plan: { patterns: Parameters<typeof barPatternLines>[0]; barsUsed: number; scrapPct: number } }[]) =>
    plans.flatMap((p) => barPatternLines(p.plan.patterns, p.lengthMm).map((t, i) => ({ For: who, 'Bar mm': p.lengthMm, 'Bars used': i === 0 ? p.plan.barsUsed : '', 'Scrap % (avg)': i === 0 ? p.plan.scrapPct : '', Pattern: t })));
  // Surplus bars as cut (same bars grouped), the order tag on every cut, the owner and "shared bar" when mixed.
  const tagOf = (c: { orderId: number; markNo: string }) => `[${(orderName.get(c.orderId) ?? '').split(' (')[0]} ${c.markNo}]`;
  const barGroups = new Map<string, { bar: (typeof share.bars)[number]; n: number }>();
  for (const b of share.bars) {
    const k = `${b.lengthMm}|${b.ownerOrderId}|${b.cuts.map((c) => `${c.key}:${c.lengthMm}`).join(',')}`;
    const g = barGroups.get(k);
    if (g) g.n++;
    else barGroups.set(k, { bar: b, n: 1 });
  }
  const nestSheet: Row[] = [
    ...nestRows(`Lanarsy ${lan.po_number}`, res.holder.plans),
    ...res.holder.unplaced.map((u) => ({ For: `Lanarsy ${lan.po_number}`, 'Bar mm': '', 'Bars used': '', 'Scrap % (avg)': '', Pattern: `NOT PLACED on the held bars: ${u.markNo} ${u.pcs} pcs × ${u.lengthMm} mm` })),
    ...[...barGroups.values()].map(({ bar, n }) => {
      const parts: { t: string; q: number }[] = [];
      for (const c of [...bar.cuts].sort((a, b) => b.lengthMm - a.lengthMm)) {
        const t = `${c.lengthMm} ${tagOf(c)}`;
        const last = parts[parts.length - 1];
        if (last && last.t === t) last.q++;
        else parts.push({ t, q: 1 });
      }
      const shared = new Set(bar.cuts.map((c) => c.orderId)).size > 1;
      return { For: `Surplus (${choice === 'MIXED' ? 'mixed' : 'own bars only'}) – bar of ${orderName.get(bar.ownerOrderId) ?? '–'}${shared ? ' – SHARED BAR' : ''}`, 'Bar mm': bar.lengthMm, 'Bars used': n, 'Scrap % (avg)': pct(bar.scrapMm, bar.lengthMm), Pattern: `${n} × (${bar.lengthMm}): ${parts.map((p) => `${p.t}${p.q > 1 ? ` ×${p.q}` : ''}`).join(' + ')}` };
    }),
    ...share.unplaced.map((u) => ({ For: orderName.get(u.orderId) ?? '–', 'Bar mm': '', 'Bars used': '', 'Scrap % (avg)': '', Pattern: `Not covered by the surplus (to buy): ${u.markNo} ${u.pcs} pcs × ${u.lengthMm} mm` })),
    ...(k1Nest ? nestRows(`${bad ? ref(bad) : ''} – K1 HELD BACK (information only)`, k1Nest.plans) : []),
  ];

  // ---------------------------------------------------------------- proposed requests (one per store row → owning order)
  const ownerIds = [...owned.keys()].sort((a, b) => (prio.get(a)?.rank ?? 2) - (prio.get(b)?.rank ?? 2) || a - b);
  const picks = pickRows(held, ownerIds.flatMap((o) => owned.get(o)!.map((g) => ({ key: String(o), lengthMm: g.lengthMm, bars: g.bars }))));
  const rowById = new Map(held.map((r) => [r.id, r]));
  const orderById = new Map([...(kes ? [[kes.id, kes] as const] : []), ...(bad ? [[bad.id, bad] as const] : [])]);
  const cursor = new Map<string, number>();
  const piecesOn = (bars: typeof share.bars) => {
    const m = new Map<string, { markNo: string; lengthMm: number; pcs: number; orderId: number }>();
    for (const b of bars)
      for (const c of b.cuts) {
        const k = `${c.orderId}|${c.markNo}|${c.lengthMm}`;
        const g = m.get(k) ?? { markNo: c.markNo, lengthMm: c.lengthMm, pcs: 0, orderId: c.orderId };
        g.pcs++;
        m.set(k, g);
      }
    return [...m.values()];
  };
  const proposals = picks.map((p) => {
    const oid = Number(p.key);
    const o = orderById.get(oid)!;
    // This row's share of the order's bars of this length (an order split over two rows: first bars to the first row).
    const ck = `${oid}|${p.lengthMm}`;
    const from = cursor.get(ck) ?? 0;
    cursor.set(ck, from + p.bars);
    const ownBars = share.bars.filter((b) => b.ownerOrderId === oid && b.lengthMm === p.lengthMm).slice(from, from + p.bars);
    const onOwn = piecesOn(ownBars);
    const lines = onOwn.filter((x) => x.orderId === oid).map(({ markNo, lengthMm, pcs }) => ({ markNo, lengthMm, pcs }));
    const others = onOwn.filter((x) => x.orderId !== oid).map((x) => ({ order: orderById.get(x.orderId)?.po_number ?? '', markNo: x.markNo, lengthMm: x.lengthMm, pcs: x.pcs }));
    const pcs = onOwn.reduce((a, l) => a + l.pcs, 0);
    const scrap = ownBars.length ? pct(ownBars.reduce((a, b) => a + b.scrapMm, 0), ownBars.length * p.lengthMm) : 0;
    return { ...p, order: o, label: ref(o), lines, others, pcs, piecesPerBar: Math.max(1, Math.round(pcs / Math.max(1, ownBars.length))), scrapPct: scrap, row: rowById.get(p.rowId)! };
  });
  const perOrder = (r: typeof share, oid: number) => {
    const mine = takerLines.filter((l) => l.orderId === oid);
    const own = r.bars.filter((b) => b.ownerOrderId === oid);
    return {
      open: mine.reduce((a, l) => a + l.open, 0),
      placed: mine.reduce((a, l) => a + (r.placed.get(l.key) ?? 0), 0),
      notCovered: r.unplaced.filter((u) => u.orderId === oid).reduce((a, u) => a + u.pcs, 0),
      bars: own.length,
      scrapMm: own.reduce((a, b) => a + b.scrapMm, 0),
      barMm: own.reduce((a, b) => a + b.lengthMm, 0),
      onOthers: r.bars.filter((b) => b.ownerOrderId !== oid).reduce((a, b) => a + b.cuts.filter((c) => c.orderId === oid).length, 0),
    };
  };
  const surplusSheet: Row[] = [
    ...takerIds.map((oid) => {
      const x = perOrder(share, oid);
      const old = res.takers.find((t) => t.key === (oid === kes?.id ? 'KESCO' : 'BADARPUR'));
      return {
        Order: orderName.get(oid), Priority: prioText(oid),
        Marks: takerLines.filter((l) => l.orderId === oid).map((l) => `${l.markNo} ${l.open} × ${l.lengthMm}`).join(', ') || '–',
        'Open pcs': x.open, 'Pcs placed': x.placed, 'Not covered pcs (to buy)': x.notCovered, 'Bars (requested)': x.bars,
        'Own pcs on another order\'s bar (shared)': x.onOthers, 'Scrap kg': scrapKg(x.scrapMm), 'Scrap %': pct(x.scrapMm, x.barMm),
        'Old way (KESCo first): bars / pcs placed': old ? `${old.nest.barsUsed} / ${[...old.nest.placed.values()].reduce((a, n) => a + n, 0)}` : '–',
        Status: x.bars ? 'Request(s) to Puja' : x.placed ? 'Pieces on a shared bar only' : 'Nothing to raise',
      };
    }),
    ...(bad && k1Lines.length ? [{ Order: `${ref(bad)} – K1`, Marks: k1Lines.map((l) => `${l.markNo} ${l.open} × ${l.lengthMm}`).join(', '), 'Open pcs': k1Lines.reduce((a, l) => a + l.open, 0), 'Bars (requested)': 0, Status: `HELD BACK – after K1 length confirmation (not raised; ${k1Nest?.barsUsed ?? 0} bar(s) of what is left would cover ${[...(k1Nest?.placed.values() ?? [])].reduce((a, n) => a + n, 0)} pcs)` }] : []),
  ];
  const compareSheet: Row[] = [
    { Way: 'Mixed – all orders nested together (priority + least wastage), bar owned by the order with most steel', 'Bars used': mixed.barsUsed, 'Pcs placed': [...mixed.placed.values()].reduce((a, n) => a + n, 0), 'Pcs not covered': mixed.unplaced.reduce((a, u) => a + u.pcs, 0), 'Scrap kg': scrapKg(mixed.scrapMm), 'Scrap %': pct(mixed.scrapMm, usedMm(mixed)), 'Shared bars': mixed.bars.filter((b) => new Set(b.cuts.map((c) => c.orderId)).size > 1).length, Chosen: choice === 'MIXED' ? 'YES' : '' },
    { Way: 'Own bars only – each order gets whole bars (same count), left-overs filled only within the order', 'Bars used': separate.barsUsed, 'Pcs placed': [...separate.placed.values()].reduce((a, n) => a + n, 0), 'Pcs not covered': separate.unplaced.reduce((a, u) => a + u.pcs, 0), 'Scrap kg': scrapKg(separate.scrapMm), 'Scrap %': pct(separate.scrapMm, usedMm(separate)), 'Shared bars': 0, Chosen: choice === 'SEPARATE' ? 'YES' : '' },
    { Way: 'Old – KESCo fills its bars first, then Badarpur (run #48)', 'Bars used': res.takers.reduce((a, t) => a + t.nest.barsUsed, 0), 'Pcs placed': res.takers.reduce((a, t) => a + [...t.nest.placed.values()].reduce((x, n) => x + n, 0), 0), 'Pcs not covered': res.takers.reduce((a, t) => a + t.nest.unplaced.reduce((x, u) => x + u.pcs, 0), 0), 'Scrap kg': scrapKg(oldScrapMm), 'Scrap %': pct(oldScrapMm, oldBarMm), 'Shared bars': 0, Chosen: '' },
  ];
  const reqSheet: Row[] = proposals.map((p) => ({
    'From store row': `#${p.rowId}`, 'Held as': p.row.source, To: p.label, Section: p.row.section, 'Length mm': p.lengthMm, Bars: p.bars, Kg: kgOf(p.lengthMm, p.bars),
    Pieces: p.lines.map((l) => `${l.markNo} ${l.pcs} × ${l.lengthMm}`).join(', '),
    'Shared bar – pieces of another order': p.others.map((x) => `${x.order} ${x.markNo} ${x.pcs} × ${x.lengthMm}`).join(', ') || '–',
    'Pcs / bar': p.piecesPerBar, 'Scrap %': p.scrapPct, Decision: 'Puja decides (never auto-approved)',
  }));

  // ---------------------------------------------------------------- store row #23
  const r23 = await prisma.rmStoreStock.findUnique({ where: { id: LOST_ROW } });
  const r23Sheet: Row[] = [];
  if (!r23) r23Sheet.push({ What: `Store row #${LOST_ROW}`, Detail: 'not in the store register' });
  else {
    const holder = reservationOrderId(r23.reservedIndentNo);
    const ho = holder ? await findOrder('id = $1', holder) : null;
    r23Sheet.push({ What: `Store row #${LOST_ROW} now`, Detail: `${r23.section} ${r23.lengthMm} mm × ${r23.qty} bars, ${r23.active ? 'in the store' : 'not active'}, ${r23.reservedIndentNo ? `reserved: ${r23.reservedIndentNo}${ho ? ` (${ho.po_number})` : ''}` : 'free'}${r23.notToCut ? `, not to be cut: ${r23.notToCut}` : ''}${r23.note ? `, note: ${r23.note}` : ''}` });
  }
  const split23 = await prisma.rmStoreStock.findMany({ where: { note: `Assigned from stock row #${LOST_ROW}` }, orderBy: { id: 'asc' } });
  for (const s of split23) r23Sheet.push({ What: `Split row #${s.id}`, Detail: `${s.section} ${s.lengthMm} mm × ${s.qty}, ${s.active ? 'in the store' : 'not active'}, reserved ${s.reservedIndentNo ?? '– (free)'} by ${s.createdByName ?? '–'} on ${s.createdAt.toISOString().slice(0, 10)}` });
  const req23 = await q<{ id: number; type: string; status: string; order_id: number | null; summary: string; decided_by_name: string | null; decided_at: Date | null }>(`SELECT id, type, status, order_id, summary, decided_by_name, decided_at FROM approval_requests WHERE ref_table = 'rm_store_stock' AND ref_id = $1 ORDER BY id`, LOST_ROW);
  for (const r of req23) r23Sheet.push({ What: `Approval #${r.id} (${r.type})`, Detail: `${r.status}: ${r.summary}${r.decided_by_name ? ` – by ${r.decided_by_name} ${r.decided_at?.toISOString().slice(0, 10) ?? ''}` : ''}` });
  const log23 = await q<{ field_name: string; old_value: string | null; new_value: string | null; user_name: string | null; at: Date }>(`SELECT field_name, old_value, new_value, user_name, created_at AS at FROM "edit-logs" WHERE table_name = 'rm_store_stock' AND record_id = $1 ORDER BY id`, LOST_ROW).catch(() => []);
  for (const l of log23) r23Sheet.push({ What: `Log ${l.at instanceof Date ? l.at.toISOString().slice(0, 16).replace('T', ' ') : ''} ${l.field_name}`, Detail: `${l.old_value ?? '–'} → ${l.new_value ?? '–'} (${l.user_name ?? '–'})`.slice(0, 500) });
  const r23Text = !r23 ? 'not in the store register' : r23.reservedIndentNo && reservationOrderId(r23.reservedIndentNo) !== kes?.id ? `now reserved ${r23.reservedIndentNo} (another order)` : !r23.active || r23.qty <= 0 ? 'used / not active' : r23.reservedIndentNo ? `reserved ${r23.reservedIndentNo}` : 'free';

  // ---------------------------------------------------------------- 5. KESCo IND-26-1
  const indentSheet: Row[] = [];
  let indentOk = false;
  const kesBars = proposals.filter((p) => p.order.id === kes?.id).reduce((a, p) => a + p.bars, 0);
  const sec = (pl: { lines: { sectionKey: string; lineType: string; bars: number; bufferBars: number; wtKg: number; barLengthMm: number }[]; stock?: { sectionKey: string; pieces: number; barsUsed: number; lengthMm: number; note?: string | null }[] }) => {
    const ls = pl.lines.filter((l) => norm(l.sectionKey) === key && l.lineType !== 'STOCK');
    const ss = (pl.stock ?? []).filter((s) => norm(s.sectionKey) === key && s.barsUsed > 0);
    return {
      buyBars: ls.reduce((a, l) => a + l.bars + l.bufferBars, 0),
      buyKg: r3(ls.reduce((a, l) => a + Number(l.wtKg || 0), 0)),
      buyLines: ls.map((l) => `${l.bars + l.bufferBars} × ${l.barLengthMm}`).join(', ') || '–',
      stockPcs: ss.reduce((a, s) => a + s.pieces, 0),
      stockBars: ss.reduce((a, s) => a + s.barsUsed, 0),
      stockText: ss.map((s) => `${String(s.note ?? '').replace(/store#(\d+)/, 'store row #$1')} ${s.barsUsed} × ${s.lengthMm} (${s.pieces} pcs)`).join('; ') || '–',
    };
  };
  if (kes && !oldIndent) flags.push({ Flag: `KESCo has no draft indent (${KESCO_INDENT} not found) – nothing regenerated` });
  if (kes && oldIndent) {
    const oldSec = sec({ lines: oldLines.map((l) => ({ sectionKey: l.section_key, lineType: l.line_type, bars: l.bars, bufferBars: l.buffer_bars, wtKg: Number(l.wt_kg) || 0, barLengthMm: l.bar_length_mm })), stock: ((oldIndent.plan as { stock?: [] } | null)?.stock ?? []) as never });
    const used23 = new RegExp(`store#${LOST_ROW}\\b`).test(JSON.stringify((oldIndent.plan as { stock?: unknown } | null)?.stock ?? []));
    indentSheet.push({ Indent: `${oldIndent.indent_no} as it is (${oldIndent.status})`, 'Requirement pcs / kg': '', 'From stock': oldSec.stockText, 'Stock pcs': oldSec.stockPcs, 'Stock bars': oldSec.stockBars, 'To buy bars': oldSec.buyBars, 'To buy kg': oldSec.buyKg, 'To buy lines': oldSec.buyLines, Note: used23 ? `planned on store row #${LOST_ROW} (no longer available)` : `store row #${LOST_ROW} not in this plan` });
    if (!planNow) flags.push({ Flag: `KESCo indent plan failed: ${planErr ?? 'unknown'} – not regenerated` });
    else {
      indentOk = oldIndent.status === 'DRAFT';
      if (!indentOk) flags.push({ Flag: `${oldIndent.indent_no} is ${oldIndent.status} – only a draft is regenerated; not changed` });
      try {
        const req = planNow.input.pieces.filter((p) => norm(p.sectionKey) === key);
        const reqText = `${req.reduce((a, p) => a + p.qty, 0)} pcs / ${r3(req.reduce((a, p) => a + kgOf(p.lengthMm, p.qty), 0))} kg`;
        const now = sec(planNow.plan);
        indentSheet.push({ Indent: `Regenerated now (without store row #${LOST_ROW})`, 'Requirement pcs / kg': reqText, 'From stock': now.stockText, 'Stock pcs': now.stockPcs, 'Stock bars': now.stockBars, 'To buy bars': now.buyBars, 'To buy kg': now.buyKg, 'To buy lines': now.buyLines, Note: apply ? 'applied – new draft' : 'apply = this draft' });
        const lot0 = held.find((h) => proposals.some((p) => p.order.id === kes?.id && p.rowId === h.id));
        const planKey = Object.keys(planNow.input.sections).find((k) => norm(k) === key) ?? heldRows.find((h) => h.id === lot0?.id)?.sectionKey;
        if (kesBars > 0 && lot0 && planKey) {
          const extra: StockLot[] = [{ sectionKey: planKey, lengthMm: lot0.lengthMm, nos: kesBars, note: 'Lanarsy surplus (if Puja approves)', assigned: true }];
          const ifApp = await planOrderIndent(prisma as unknown as Tx, kes.id, strategy, { excludeStockIds: [LOST_ROW], extraLots: extra });
          const a = sec(ifApp.plan);
          indentSheet.push({ Indent: 'If Puja approves the requests', 'Requirement pcs / kg': reqText, 'From stock': a.stockText, 'Stock pcs': a.stockPcs, 'Stock bars': a.stockBars, 'To buy bars': a.buyBars, 'To buy kg': a.buyKg, 'To buy lines': a.buyLines, Note: 'not applied – after approval, Generate indent again (assigned bars are used first)' });
        } else indentSheet.push({ Indent: 'If Puja approves the requests', Note: 'no request for KESCo – same as now' });
      } catch (e) {
        flags.push({ Flag: `KESCo indent plan (if approved) failed: ${(e as Error).message}` });
      }
    }
  }


  const prior = await q<{ id: number }>(`SELECT id FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND status IN ('PENDING', 'APPLYING') AND payload->>'job' = $1`, SURPLUS_JOB_TAG);
  if (prior.length) flags.push({ Flag: `Requests of an earlier run still pending (${prior.map((p) => `#${p.id}`).join(', ')}) – apply refused (decide or Undo them first)` });

  // ---------------------------------------------------------------- summary
  const summary: Row[] = [
    { Item: 'Mode', Value: apply ? 'APPLY – requests raised (pending Puja, never auto-approved), KESCo draft indent regenerated' : 'DRY RUN – nothing written' },
    { Item: '1. Held for Lanarsy (Flat 50x6)', Value: `${heldTotal} bars: ${split.map((s) => `${s.source} ${s.bars} (store rows ${s.rows.map((r) => `#${r}`).join(', ')})`).join('; ') || 'none found'}` },
    { Item: '2. Lanarsy open need', Value: `${lanOpen.needs.reduce((a, n) => a + n.open, 0)} pcs (${lanOpen.bom}) → ${lanNeed} bars by the cutting optimizer (kerf ${st.kerfMm} mm, end trim ${st.endAllowanceMm} mm; store bars are measured – the +${st.nestPlusMm} mm supply allowance is for new bars only)${res.shortForHolder ? ` – SHORT: ${res.holder.unplaced.reduce((a, u) => a + u.pcs, 0)} pcs do not fit on the held bars` : ''}` },
    { Item: '3. Surplus', Value: res.surplusBars > 0 ? `${res.surplusBars} bars (${heldTotal} held − ${lanNeed} needed)` : `none – ${res.shortForHolder ? 'Lanarsy needs more than it holds' : 'Lanarsy needs all its bars'}; nothing raised` },
    { Item: '4. Surplus shared', Value: `${choice === 'MIXED' ? 'Mixed – all orders nested together (priority, then least wastage; bar owned by the order with the most steel)' : 'Own bars only (less scrap than mixed)'}: ${share.barsUsed} bars, scrap ${scrapKg(share.scrapMm)} kg (${pct(share.scrapMm, usedMm(share))} %); old KESCo-first way: ${res.takers.reduce((a, t) => a + t.nest.barsUsed, 0)} bars, scrap ${scrapKg(oldScrapMm)} kg (${pct(oldScrapMm, oldBarMm)} %)` },
    ...takerIds.map((oid) => {
      const x = perOrder(share, oid);
      return { Item: `   To ${orderName.get(oid)} (${prioText(oid)})`, Value: `${x.bars} bars, ${x.placed} of ${x.open} pcs placed${x.onOthers ? ` (${x.onOthers} on another order's shared bar)` : ''}${x.notCovered ? `, ${x.notCovered} pcs not covered (to buy)` : ''}` };
    }),
    ...(bad && k1Lines.length ? [{ Item: `   Held back – ${ref(bad)} K1`, Value: `${k1Lines.reduce((a, l) => a + l.open, 0)} pcs – NOT raised (after K1 length confirmation)` }] : []),
    { Item: '   Requests', Value: `${proposals.length} stock-assign request(s), ${proposals.reduce((a, p) => a + p.bars, 0)} bars – Puja decides (never auto-approved); no stock moves until she approves` },
    { Item: `Store row #${LOST_ROW}`, Value: r23Text },
    ...indentSheet.filter((x) => x['To buy bars'] !== undefined).map((x) => ({ Item: `5. KESCo ${SECTION} – ${x.Indent}`, Value: `to buy ${x['To buy bars']} bars / ${x['To buy kg']} kg; from stock ${x['Stock bars']} bars (${x['Stock pcs']} pcs)` })),
    { Item: 'Flags', Value: flags.length },
  ];
  const report: JobReport = {
    Summary: summary,
    'Held for Lanarsy': heldSheet,
    'Lanarsy open need': needSheet,
    Nesting: nestSheet,
    'Surplus to orders': surplusSheet,
    'Mixed vs own bars vs old': compareSheet,
    'Badarpur marks': badBrief,
    'Requests proposed': reqSheet,
    [`Store row ${LOST_ROW}`]: r23Sheet,
    'KESCo indent Flat 50x6': indentSheet,
    Flags: [...flags, ...kesNote.map((n) => ({ Flag: `KESCo: ${n}` })), ...badNote.map((n) => ({ Flag: `Badarpur: ${n}` }))],
  };
  if (!apply) return report;

  // ---------------------------------------------------------------- apply
  if (prior.length) throw new Error(`Requests of an earlier run are still pending (${prior.map((p) => `#${p.id}`).join(', ')}) – decide or Undo them first.`);
  const applied: Row[] = [];
  const au = { id: user!.id, name: user!.name, username: 'maintenance', role: 'Admin' } as AuthUser;
  const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
  for (const p of proposals) {
    try {
      const r = await createApprovalRequest(
        {
          type: 'STOCK_ASSIGN',
          orderId: p.order.id,
          reason: `Surplus of Lanarsy PO 112 (${SECTION} held ${heldTotal} bars, needed ${lanNeed}; Puja 09-12-2026): store row #${p.rowId} (${p.row.source}) ${p.bars} bar(s) × ${p.lengthMm} mm to ${p.order.po_number} – ${p.lines.map((l) => `${l.markNo} ${l.pcs} × ${l.lengthMm}`).join(', ')}. ${PUJA_DECIDES}.`.slice(0, 1000),
          payload: { source: 'STORE_OFFCUT', stockId: p.rowId, fromIndent: p.row.code || null, pcs: p.bars, section: p.row.section, lengthMm: p.lengthMm, poNumber: p.order.po_number, piecesPerBar: p.piecesPerBar, scrapPct: p.scrapPct, job: SURPLUS_JOB_TAG, lines: p.lines, sharedPieces: p.others, fromOrder: lan.po_number, pujaDecides: PUJA_DECIDES },
        },
        au,
      );
      const auto = 'auto' in r && r.auto;
      applied.push({ Step: 'Stock-assign request', 'Store row': `#${p.rowId}`, To: p.label, Bars: p.bars, Result: auto ? `request #${r.id} – AUTO-APPROVED (unexpected – check the Approvals list)` : `request #${r.id} pending Puja` });
    } catch (e) {
      applied.push({ Step: 'Stock-assign request', 'Store row': `#${p.rowId}`, To: p.label, Bars: p.bars, Result: `NOT raised: ${(e as Error).message}` });
    }
  }
  if (kes && oldIndent && indentOk && planNow) {
    try {
      const { planOrderIndent, saveIndent } = await import('@/modules/rm/server/indents');
      const { lockOrder, audit } = await import('@/modules/rm/server/common');
      const strategy = oldIndent.strategy === 'STANDARD' ? 'STANDARD' : 'MIXED';
      const old = oldIndent;
      const made = await prisma.$transaction(
        async (tx) => {
          await lockOrder(tx, kes.id);
          const cur = await tx.rmIndent.findUnique({ where: { id: old.id }, include: { lines: true } });
          if (!cur || cur.status !== 'DRAFT') throw new Error(`${old.indent_no} is no longer a draft`);
          await tx.cuttingPlan.updateMany({ where: { supplementaryIndentId: old.id }, data: { supplementaryIndentId: null } });
          await tx.rmIndent.delete({ where: { id: old.id } });
          await audit(tx, au, 'rm_indents', old.id, 'DELETED', { ...cur, settings: undefined, comparison: undefined, plan: undefined, note: `regenerated by ${SURPLUS_JOB_TAG} without store row #${LOST_ROW}` }, null);
          const { input, plan, comparison, fromStock, received, alreadyCut } = await planOrderIndent(tx, kes.id, strategy, { excludeStockIds: [LOST_ROW] });
          return saveIndent(
            tx,
            kes.id,
            plan,
            { kind: 'PRIMARY', settings: { ...input.settings, confirmed: input.settingsConfirmed }, comparison, bomUploadId: input.uploadId, fromStock, received, alreadyCut, remarks: `Regenerated ${new Date().toISOString().slice(0, 10)} (${SURPLUS_JOB_TAG}, Puja 09-12-2026): replaces draft ${old.indent_no}; store row #${LOST_ROW} no longer available to this order. Lanarsy surplus bars are netted only after Puja approves the stock-assign requests (then Generate indent again).` },
            au,
          );
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
      await (await import('@/modules/drawingmap/server/autoApprove')).runIndentAutoApprove({ orderIds: [kes.id] }).catch(() => null);
      applied.push({ Step: 'KESCo indent', 'Store row': `#${LOST_ROW} left out`, To: ref(kes), Result: `draft ${old.indent_no} replaced by draft ${made.indentNo}` });
    } catch (e) {
      applied.push({ Step: 'KESCo indent', To: ref(kes), Result: `NOT regenerated: ${(e as Error).message} – the old draft is unchanged` });
    }
  } else applied.push({ Step: 'KESCo indent', Result: 'not regenerated – see Flags' });
  return { ...report, Applied: applied };
}

export const FLAT50X6_SURPLUS_LABEL = `Flat 50x6 surplus of Lanarsy PO 112 (Puja 09-12-2026): bars held for Lanarsy (kept for IND-2-4 + approval #14) by store row; Lanarsy's open Flat 50x6 pieces (validated BOM, else latest, less cut / allocated) nested with the cutting optimizer – Lanarsy first, surplus = held − needed (never negative); surplus proposed FIRST to KESCo PO N926Y-00023 (FH-1, FLP-1, FLP-2, FTB-1 – the pieces that lost store row #23), THEN to Badarpur "PO AWAITED – ADV-33SETS" (A1-KIT, L3; K1 held back until its length is confirmed); store row #23 history. Apply = stock-assign requests PENDING for Puja (marked "Puja decides" – never auto-approved, no stock moves until she approves) + KESCo's DRAFT indent ${KESCO_INDENT} regenerated without store row #23 (to buy now and if approved shown in the dry run). Undo = pending requests deleted, the old draft back`;
