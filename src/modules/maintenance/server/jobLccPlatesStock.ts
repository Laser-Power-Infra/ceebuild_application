// LCC_PLATES_STOCK_0912 (Puja 09-12-2026): LCC Chelligada PO 42008150, indent IND-5-1 – the "To order" plate lines
// 4P-32, 4P-26, 4P-42 and LS-20 are covered from STOCK, cut / ripped from a wider flat of the same thickness
// (substitution approved by Puja):
//   4P-32 Flat 10 × 150 × 608  -> Flat/plate 150x10 × 5700 (no trim)
//   4P-26 Flat 10 × 120 × 608  -> the same 150x10 bar, rip 150 → 120
//   4P-42 Flat 10 × 90 × 180   -> 150x10 (rip 150 → 90) or Flat/plate 100x10 × 5000 (rip 100 → 90), less scrap wins
//   LS-20 Flat 6 × 40 × 260    -> a 6 mm offcut ≥ 40 × 260 first, else Flat/plate 100x6 × 5000 ripped to 40
// The 150x10 bar kept for IND-5-LOT1 (anchor plates) is never used. Sizes / qty are read from the BOM and the store;
// a difference from the brief is flagged and the BOM is used (never a made-up dimension).
//  Dry run = report: marks (brief vs BOM, cut, open), stock used, cutting plan per bar (rip strips, left-over, scrap),
//            4P-42 / LS-20 choice, substitutions, requests + which would auto-approve, IND-5-1 old vs new, machine.
//  Apply   = (1) section_substitutions (order-specific, note "approved by Puja 09-12-2026 – …"); (2) one STOCK_ASSIGN
//            request per store row (payload.substitutionApproved – the auto rule does not hold it for the substitution,
//            every other check stays, a rip wastage above the limit goes to Puja); (3) IND-5-1 lines not on a PO reduced
//            / From stock for the pieces of APPROVED requests; (4) cutting card(s) on a daily plan dated today – released
//            when the requests are approved and the release rules pass (else the block is reported), Provisional (draft,
//            not released) while a request waits for Puja. A second apply after Puja approves finishes (3) and (4).
//  Undo    = auto-approved bars back to free, pending requests deleted, cards / plans of the run deleted (none with
//            production), substitutions of the run deleted, IND-5-1 lines restored from the run's copy.
// Pure rules in src/lib/rm/ripNest.ts (tests/ripNest.test.ts).
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { barResult, barText, chooseOption, flatDims, flatKg, nestGroup, type BarPlan, type BarResult, type NeedPiece, type OptionEval, type StockBar } from '@/lib/rm/ripNest';

export const LCC_JOB_TAG = 'LCC_PLATES_STOCK_0912';
const PO_KEY = '42008150';
const INDENT_NO = 'IND-5-1';
const KEEP_INDENT = 'IND-5-LOT1';
export const LCC_SUB_NOTE = 'approved by Puja 09-12-2026 – rip / trim from wider flat, same thickness';
const APPROVED_ON = '2026-12-09';
/** Puja's brief (checked against the BOM; the BOM wins and the difference is flagged). */
const BRIEF = [
  { mark: '4P-32', widthMm: 150, thkMm: 10, lengthMm: 608, pcs: 3, note: '1 already cut' },
  { mark: '4P-26', widthMm: 120, thkMm: 10, lengthMm: 608, pcs: 3, note: '' },
  { mark: '4P-42', widthMm: 90, thkMm: 10, lengthMm: 180, pcs: 16, note: '' },
  { mark: 'LS-20', widthMm: 40, thkMm: 6, lengthMm: 260, pcs: 2, note: '' },
] as const;
const STOCK_150 = { widthMm: 150, thkMm: 10, lengthMm: 5700, bars: 5 };
const STOCK_100x10 = { widthMm: 100, thkMm: 10, lengthMm: 5000, bars: 1 };
const STOCK_100x6 = { widthMm: 100, thkMm: 6, lengthMm: 5000, bars: 8 };

type Row = Record<string, unknown>;
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();
const mk = (s: unknown) => up(s).replace(/[^A-Z0-9.]/g, '');
const num = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0);
const r1 = (n: number) => Math.round(n * 10) / 10;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

interface MarkNeed extends NeedPiece {
  bomPieceId: number;
  sectionKey: string;
  section: string;
  bomQty: number;
  done: number;
  onCards: number;
}

/** A raised request with what the card needs (from this run, or from the payload of an earlier run). */
interface ReqSrc {
  id: number;
  approved: boolean;
  lines: Proposal['lines'];
  needKeys: string[];
  row: Proposal['row'];
  bars: BarResult[];
  substitution: string | null;
  scrapPct: number;
}

interface Proposal {
  rowId: number;
  row: { id: number; section: string; sectionKey: string; lengthMm: number; qty: number; widthMm: number; thkMm: number };
  bars: BarResult[];
  lines: { markNo: string; lengthMm: number; pcs: number; bomPieceId: number; widthMm: number; rip: boolean }[];
  needKeys: string[];
  substitution: string | null;
  scrapPct: number;
  scrapKg: number;
  piecesPerBar: number;
}

export async function runLccPlatesStock(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { getPlanSettings } = await import('@/modules/settings/server');
  const { loadSectionMasterIndex } = await import('@/modules/sections/server/keys');
  const { sectionKeyWithMaster } = await import('@/lib/bom/parse');
  const { heldStockIds } = await import('@/modules/satya/server/assign');
  const q = <T = Row>(s: string, ...p: unknown[]) => prisma.$queryRawUnsafe<T[]>(s, ...p);
  const st = await getPlanSettings();
  const s = { kerfMm: st.kerfMm, endAllowanceMm: st.endAllowanceMm, minOffcutMm: st.minOffcutMm };
  const idx = await loadSectionMasterIndex();
  const norm = (k: string | null | undefined) => sectionKeyWithMaster(k ?? '', idx, { storedKey: true }) ?? mk(k);
  const isSection = (w: number, t: number) => idx.has(`FLAT${w}X${t}`) || idx.has(`FLAT${t}X${w}`);
  const flags: Row[] = [];
  const au = user ? ({ id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } as AuthUser) : null;

  // ---------------------------------------------------------------- order + indent
  const ind = (await q<{ id: number; order_id: number; status: string }>(`SELECT id, order_id, status FROM rm_indents WHERE indent_no = $1`, INDENT_NO))[0] ?? null;
  const byPo = await q<{ id: number; po_number: string; docket_no: string | null; cancel_status: string | null }>(`SELECT id, po_number, docket_no, cancel_status FROM orders WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') LIKE '%' || $1 || '%' ORDER BY id`, PO_KEY);
  let order = byPo.find((o) => o.id === ind?.order_id) ?? byPo[0] ?? null;
  if (!order && ind) order = (await q<{ id: number; po_number: string; docket_no: string | null; cancel_status: string | null }>(`SELECT id, po_number, docket_no, cancel_status FROM orders WHERE id = $1`, ind.order_id))[0] ?? null;
  if (!order) throw new Error(`LCC PO ${PO_KEY} not found.`);
  if (!ind) flags.push({ Flag: `Indent ${INDENT_NO} not found – the indent is not changed` });
  else if (ind.order_id !== order.id) flags.push({ Flag: `${INDENT_NO} belongs to another order than PO ${order.po_number} – the indent is not changed` });
  if (byPo.length > 1) flags.push({ Flag: `${byPo.length} orders carry PO ${PO_KEY} (${byPo.map((o) => o.po_number).join(', ')}) – ${order.po_number} used (the one of ${INDENT_NO})` });
  if (order.cancel_status) flags.push({ Flag: `PO ${order.po_number} is ${order.cancel_status} – requests would go to Puja` });
  const ref = `PO ${order.po_number}${order.docket_no ? ` (docket ${order.docket_no})` : ''}`;

  // ---------------------------------------------------------------- BOM marks (brief vs BOM)
  const upl = (await q<{ id: number; status: string; file_name: string | null }>(`SELECT id, status, file_name FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC LIMIT 1`, order.id))[0] ?? null;
  if (!upl) throw new Error(`PO ${order.po_number} has no BOM.`);
  if (upl.status !== 'CORRECT') flags.push({ Flag: `Latest BOM of ${order.po_number} is not validated (${upl.status}) – requests go to Puja and no cutting card is made until it is validated` });
  const pcsRows = await q(`SELECT id, mark_no, section, section_key, description, length_mm, total_qty, qty_per_set, sets, raw FROM bom_pieces WHERE upload_id = $1 ORDER BY row_no, id`, upl.id);
  const cut = new Map((await q<{ mark: string; pcs: number }>(`SELECT regexp_replace(upper(mark_no), '[^A-Z0-9.]', '', 'g') AS mark, coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE order_id = $1 AND operation IN ('CROPPING', 'SHEARING') GROUP BY 1`, order.id)).map((r) => [r.mark, Number(r.pcs)]));
  const alloc = new Map(
    (await q<{ mark: string; pcs: number }>(`SELECT regexp_replace(upper(mark_no), '[^A-Z0-9.]', '', 'g') AS mark, coalesce(sum(pcs), 0)::int AS pcs FROM stock_allocations WHERE order_id = $1 AND status IN ('PENDING', 'APPROVED') GROUP BY 1`, order.id).catch(() => [] as { mark: string; pcs: number }[])).map((r) => [r.mark, Number(r.pcs)]),
  );
  // Pieces still to cut on OTHER open cards (draft / released plans) – never carded twice. This job's own plans
  // (Provisional / its cards) are not netted: they are the pieces this job covers and are updated by it.
  const carded = new Map(
    (await q<{ id: number; pcs: number }>(
      `SELECT l.bom_line_id AS id, coalesce(sum(greatest(l.planned_pcs - coalesce((SELECT sum(e.qty_made) FROM production_entry e WHERE e.card_line_id = l.card_line_id AND e.operation IN ('CROPPING', 'SHEARING')), 0), 0)), 0)::int AS pcs
         FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id
        WHERE l.status = 'OPEN' AND l.order_id = $1 AND p.status IN ('DRAFT', 'RELEASED') AND l.bom_line_id IS NOT NULL AND strpos(coalesce(p.note, ''), $2) = 0 GROUP BY 1`,
      order.id,
      LCC_JOB_TAG,
    )).map((r) => [Number(r.id), Number(r.pcs)]),
  );
  const needs: MarkNeed[] = [];
  const markSheet: Row[] = [];
  for (const b of BRIEF) {
    const lines = pcsRows.filter((p) => mk(p.mark_no) === mk(b.mark));
    if (!lines.length) {
      flags.push({ Flag: `${b.mark}: not on the BOM (${upl.file_name ?? 'latest BOM'}) – not covered` });
      markSheet.push({ Mark: b.mark, 'Brief size': `${b.thkMm} × ${b.widthMm} × ${b.lengthMm}`, 'Brief pcs': b.pcs, 'BOM size': '– not on the BOM', Note: 'not covered' });
      continue;
    }
    let doneLeft = (cut.get(mk(b.mark)) ?? 0) + (alloc.get(mk(b.mark)) ?? 0);
    for (const p of lines) {
      const sec = String(p.section ?? p.section_key ?? '');
      const dims = flatDims(sec) ?? flatDims(String(p.section_key ?? '')) ?? flatDims(`FLAT ${String(p.description ?? '')}`);
      const notes: string[] = [];
      let widthMm = dims?.widthMm ?? null;
      let thkMm = dims?.thkMm ?? null;
      if (!dims) {
        // A plate by thickness only (PL 10): the width is Puja's brief figure – flagged, never guessed.
        const t = /(\d+(?:\.\d+)?)/.exec(sec)?.[1];
        thkMm = t ? Number(t) : null;
        widthMm = b.widthMm;
        notes.push(`BOM gives no width – brief width ${b.widthMm} used`);
        flags.push({ Flag: `${b.mark}: BOM section "${sec}" gives no width – Puja's brief width ${b.widthMm} mm used` });
      }
      if (thkMm === null) {
        flags.push({ Flag: `${b.mark}: thickness not readable from the BOM section "${sec}" – not covered` });
        continue;
      }
      const len = num(p.length_mm);
      const total = Math.floor(num(p.total_qty) || num(p.qty_per_set) * (num(p.sets) || 1));
      const d = Math.min(total, doneLeft);
      doneLeft -= d;
      const onCards = carded.get(Number(p.id)) ?? 0;
      const open = Math.max(0, total - d - onCards);
      if (widthMm !== b.widthMm || thkMm !== b.thkMm || len !== b.lengthMm) {
        notes.push(`size differs from the brief – BOM used`);
        flags.push({ Flag: `${b.mark}: BOM ${thkMm} × ${widthMm} × ${len}, brief ${b.thkMm} × ${b.widthMm} × ${b.lengthMm} – the BOM size is used` });
      }
      if (open !== b.pcs) {
        notes.push(`open ${open} vs brief ${b.pcs} – BOM used`);
        flags.push({ Flag: `${b.mark}: open ${open} pcs (BOM ${total} − cut / allocated ${d}${onCards ? ` − on open cards ${onCards}` : ''}), brief ${b.pcs}${b.note ? ` (${b.note})` : ''} – the BOM figure is used` });
      }
      if (onCards) notes.push(`${onCards} pcs already on an open card`);
      markSheet.push({ Mark: String(p.mark_no).trim(), 'Brief size': `${b.thkMm} × ${b.widthMm} × ${b.lengthMm}`, 'Brief pcs': b.pcs, 'BOM section': sec, 'BOM size (t × w × l)': `${thkMm} × ${widthMm} × ${len}`, 'BOM qty': total, 'Cut / allocated': d, 'On open cards': onCards, 'Open pcs': open, 'Open kg': flatKg(widthMm!, thkMm, len * open), Note: notes.join('; ') });
      if (open > 0 && len > 0) needs.push({ key: String(p.id), markNo: String(p.mark_no).trim(), widthMm: widthMm!, thkMm, lengthMm: len, pcs: open, bomPieceId: Number(p.id), sectionKey: String(p.section_key ?? ''), section: sec, bomQty: total, done: d, onCards });
    }
  }

  // ---------------------------------------------------------------- requests of an earlier run (re-apply)
  // Requests already raised by this job: nothing is nested or raised again – the approved bars (reserved to the
  // order) cover the marks; this run finishes the indent and the job's own cards.
  const prior = await q<{ id: number; status: string; decided_by_name: string | null; payload: Row }>(`SELECT id, status, decided_by_name, payload FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND payload->>'job' = $1 AND status IN ('PENDING', 'APPLYING', 'APPROVED') ORDER BY id`, LCC_JOB_TAG);
  const reuse = prior.length > 0;
  const priorLines = prior.flatMap((r) => ((r.payload.lines ?? []) as Proposal['lines']).map((l) => ({ ...l, req: r })));
  if (reuse) {
    flags.push({ Flag: `Requests of an earlier run: ${prior.map((p) => `#${p.id} ${p.status === 'APPROVED' ? 'approved' : 'pending Puja'}`).join(', ')} – no new nesting / bars / request; this run finishes ${INDENT_NO} and the job's cards` });
    for (const n of needs) {
      const covered = priorLines.filter((l) => Number(l.bomPieceId) === n.bomPieceId).reduce((a, l) => a + (Number(l.pcs) || 0), 0);
      const appr = priorLines.filter((l) => Number(l.bomPieceId) === n.bomPieceId && l.req.status === 'APPROVED').reduce((a, l) => a + (Number(l.pcs) || 0), 0);
      if (covered < n.pcs) flags.push({ Flag: `${n.markNo}: the earlier requests cover ${covered} of ${n.pcs} open pcs – the rest is not covered from stock (stays to buy)` });
      else if (appr < covered) flags.push({ Flag: `${n.markNo}: ${covered - appr} pcs on a request still pending Puja` });
    }
  }

  // ---------------------------------------------------------------- store rows
  const held = new Set(await heldStockIds());
  const store = await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 } }, orderBy: { id: 'asc' } });
  const sized = store.map((r) => ({ r, d: flatDims(r.section) ?? flatDims(r.sectionKey) })).filter((x) => !!x.d);
  const keptRows = sized.filter((x) => up(x.r.reservedIndentNo) === KEEP_INDENT || up(x.r.note).includes(KEEP_INDENT));
  const isFree = (r: (typeof store)[number]) => !r.reservedIndentNo && !r.notToCut && !held.has(r.id) && !up(r.note).includes(KEEP_INDENT);
  const free = sized.filter((x) => isFree(x.r));
  const bar = (x: (typeof sized)[number]): StockBar => ({ rowId: x.r.id, label: `${x.r.section} × ${x.r.lengthMm}`, widthMm: x.d!.widthMm, thkMm: x.d!.thkMm, lengthMm: x.r.lengthMm, bars: x.r.qty, offcut: x.r.kind === 'OFFCUT' });
  const of = (w: number, t: number) => free.filter((x) => x.d!.widthMm === w && x.d!.thkMm === t).sort((a, b) => a.r.lengthMm - b.r.lengthMm || a.r.id - b.r.id).map(bar);
  const rows150 = of(STOCK_150.widthMm, STOCK_150.thkMm);
  const rows100x10 = of(STOCK_100x10.widthMm, STOCK_100x10.thkMm);
  const rows100x6 = of(STOCK_100x6.widthMm, STOCK_100x6.thkMm);
  const check = (label: string, rows: StockBar[], want: { lengthMm: number; bars: number }) => {
    const at = rows.filter((r) => r.lengthMm === want.lengthMm).reduce((a, r) => a + r.bars, 0);
    if (at !== want.bars) flags.push({ Flag: `${label} × ${want.lengthMm}: ${at} bar(s) free in the store, brief ${want.bars} – the store is used (${rows.map((r) => `store row #${r.rowId} ${r.lengthMm} × ${r.bars}`).join(', ') || 'none free'})` });
  };
  if (!reuse) {
    check('Flat/plate 150x10', rows150, STOCK_150);
    check('Flat/plate 100x10', rows100x10, STOCK_100x10);
    check('Flat/plate 100x6', rows100x6, STOCK_100x6);
  }
  // Pieces to nest now: none on a re-apply (the earlier requests' bars cover them).
  const nestNeeds = reuse ? [] : needs;
  const ls = BRIEF[3];
  const lsNeed = nestNeeds.filter((n) => mk(n.markNo) === mk(ls.mark));
  const lsW = lsNeed[0]?.widthMm ?? ls.widthMm;
  const lsT = lsNeed[0]?.thkMm ?? ls.thkMm;
  const lsL = lsNeed[0]?.lengthMm ?? ls.lengthMm;
  // 6 mm offcuts that can give at least one LS-20 piece, other than the 100x6 × 5000 bars themselves.
  const offcuts6 = free
    .filter((x) => x.d!.thkMm === lsT && x.d!.widthMm >= lsW && x.r.lengthMm >= lsL + s.endAllowanceMm && x.r.kind === 'OFFCUT' && !(x.d!.widthMm === STOCK_100x6.widthMm && x.r.lengthMm >= STOCK_100x6.lengthMm))
    .map(bar)
    .sort((a, b) => a.widthMm - b.widthMm || a.lengthMm - b.lengthMm || a.rowId - b.rowId);

  // ---------------------------------------------------------------- nesting
  const byMark = (m: string) => nestNeeds.filter((n) => mk(n.markNo) === mk(m));
  const groupA = [...byMark('4P-32'), ...byMark('4P-26')];
  const base = nestGroup(rows150, groupA, s);
  for (const u of base.unplaced) flags.push({ Flag: `${u.markNo}: ${u.pcs} pcs × ${u.lengthMm} not covered by free 150x10 bars – stays to buy` });
  const opt42 = chooseOption(
    [
      { key: '150', label: `150x10 (rip 150 → ${byMark('4P-42')[0]?.widthMm ?? 90}; the 150x10 bar of 4P-32 / 4P-26 first)`, rows: rows150, open: base.bars },
      { key: '100', label: `100x10 (rip 100 → ${byMark('4P-42')[0]?.widthMm ?? 90})`, rows: rows100x10 },
    ],
    byMark('4P-42'),
    s,
    isSection,
    base.taken,
  );
  const choice42 = byMark('4P-42').length ? opt42.chosen : null;
  // The 150x10 bars with 4P-42 on them when the 150 option wins (base bars filled further).
  const bars150 = choice42?.key === '150' ? choice42.nest.bars : base.bars;
  const bars100x10 = choice42?.key === '100' ? choice42.nest.bars : [];
  // LS-20: an offcut placing every piece first (least scrap among them), else the 100x6 bar.
  const offEval = chooseOption(offcuts6.map((r) => ({ key: `off${r.rowId}`, label: `offcut store row #${r.rowId} ${r.label}`, rows: [r] })), lsNeed, s, isSection);
  const offOk = offEval.evals.filter((e) => e.unplacedPcs === 0).sort((a, b) => a.scrapKg - b.scrapKg || a.newBars - b.newBars)[0] ?? null;
  const barEval = chooseOption([{ key: '100x6', label: `100x6 (rip 100 → ${lsW})`, rows: rows100x6 }], lsNeed, s, isSection);
  const choiceLs: OptionEval | null = lsNeed.length ? (offOk ?? barEval.chosen) : null;
  const optSheet: Row[] = reuse ? [{ Mark: 'all', Option: 'stock of the earlier requests (approved / pending)', Chosen: 'no new choice' }] : [
    ...opt42.evals.map((e) => ({ Mark: '4P-42', Option: e.label, 'New bars': e.newBars, 'Scrap kg added': e.scrapKg, 'Pcs not placed': e.unplacedPcs, Chosen: choice42?.key === e.key ? 'YES' : '' })),
    ...offEval.evals.map((e) => ({ Mark: 'LS-20', Option: e.label, 'New bars': e.newBars, 'Scrap kg added': e.scrapKg, 'Pcs not placed': e.unplacedPcs, Chosen: choiceLs?.key === e.key ? 'YES (offcut preferred)' : '' })),
    ...barEval.evals.map((e) => ({ Mark: 'LS-20', Option: e.label, 'New bars': e.newBars, 'Scrap kg added': e.scrapKg, 'Pcs not placed': e.unplacedPcs, Chosen: choiceLs?.key === e.key ? (offcuts6.length ? 'YES (no offcut fits all)' : 'YES (no 6 mm offcut ≥ size in the store)') : '' })),
  ];
  if (!reuse && !offcuts6.length) optSheet.push({ Mark: 'LS-20', Option: `6 mm offcut ≥ ${lsW} × ${lsL}`, Chosen: 'none free in the store' });
  for (const c of [choice42, choiceLs]) for (const u of c?.nest.unplaced ?? []) flags.push({ Flag: `${u.markNo}: ${u.pcs} pcs × ${u.lengthMm} not covered from stock – stays to buy` });
  const allBars: BarPlan[] = [...bars150, ...bars100x10, ...(choiceLs?.nest.bars ?? [])].filter((b) => b.placed.length);
  // Re-apply: the bars are those of the earlier requests (their cutting plan, as approved).
  const results = reuse ? prior.flatMap((r) => (r.payload.bars ?? []) as BarResult[]) : allBars.map((b) => barResult(b, s, isSection));

  // ---------------------------------------------------------------- proposals (one request per store row)
  const rowOf = new Map(store.map((r) => [r.id, r]));
  const needOf = new Map(needs.map((n) => [n.key, n]));
  const proposals: Proposal[] = [];
  for (const rowId of reuse ? [] : [...new Set(results.map((r) => r.rowId))]) {
    const rr = results.filter((r) => r.rowId === rowId);
    const row = rowOf.get(rowId)!;
    const lines = new Map<string, Proposal['lines'][number]>();
    for (const r of rr)
      for (const g of r.segments)
        for (const p of g.pieces) {
          const n = needOf.get(p.key)!;
          const l = lines.get(p.key) ?? { markNo: n.markNo, lengthMm: n.lengthMm, pcs: 0, bomPieceId: n.bomPieceId, widthMm: n.widthMm, rip: g.rip };
          l.pcs += p.pcs;
          lines.set(p.key, l);
        }
    const ls2 = [...lines.values()];
    const needKeys = [...new Set(ls2.map((l) => needOf.get(String(l.bomPieceId))!.sectionKey).filter(Boolean))];
    const diffKeys = needKeys.filter((k) => norm(k) !== norm(row.sectionKey));
    const rips = ls2.filter((l) => l.rip);
    const substitution = diffKeys.length || rips.length ? `${row.section} for ${[...new Set(ls2.map((l) => `${needOf.get(String(l.bomPieceId))!.section} (${l.markNo}${l.rip ? `, rip ${rr[0].widthMm} → ${l.widthMm}` : ''})`))].join(', ')}` : null;
    const barKg = rr.reduce((a, r) => a + r.barKg, 0);
    const scrapKg = r3(rr.reduce((a, r) => a + r.scrapKg, 0));
    const pcs = ls2.reduce((a, l) => a + l.pcs, 0);
    proposals.push({ rowId, row: { id: row.id, section: row.section, sectionKey: row.sectionKey, lengthMm: row.lengthMm, qty: row.qty, widthMm: rr[0].widthMm, thkMm: rr[0].thkMm }, bars: rr, lines: ls2, needKeys, substitution, scrapPct: barKg > 0 ? r1((scrapKg / barKg) * 100) : 0, scrapKg, piecesPerBar: Math.max(1, Math.round(pcs / rr.length)) });
  }
  const payloadOf = (p: Proposal) => ({
    source: 'STORE_OFFCUT', stockId: p.rowId, fromIndent: null, pcs: p.bars.length, section: p.row.section, lengthMm: p.row.lengthMm, poNumber: order!.po_number,
    piecesPerBar: p.piecesPerBar, scrapPct: p.scrapPct, job: LCC_JOB_TAG, lines: p.lines, needKeys: p.needKeys, row: p.row, bars: p.bars,
    substitution: p.substitution, ...(p.substitution ? { substitutionApproved: LCC_SUB_NOTE } : {}), plan: p.bars.map(barText),
  });

  // Substitutions to record: needed section → stock section, per mark, when the keys differ (rip / trim, same thickness).
  const subPairs = new Map<string, { fromKey: string; toKey: string; marks: string[] }>();
  for (const p of proposals)
    for (const l of p.lines) {
      const n = needOf.get(String(l.bomPieceId))!;
      if (!n.sectionKey || norm(n.sectionKey) === norm(p.row.sectionKey)) continue;
      const k = `${n.sectionKey}|${p.row.sectionKey}`;
      const e = subPairs.get(k) ?? { fromKey: n.sectionKey, toKey: p.row.sectionKey, marks: [] };
      if (!e.marks.includes(l.markNo)) e.marks.push(l.markNo);
      subPairs.set(k, e);
    }
  const subTable = !!(await q<{ ok: boolean }>(`SELECT to_regclass('section_substitutions') IS NOT NULL AS ok`))[0]?.ok;
  const existingSubs = subTable ? await q<{ order_id: number | null; f: string; t: string }>(`SELECT order_id, from_key AS f, to_key AS t FROM section_substitutions WHERE order_id = $1 OR order_id IS NULL`, order.id) : [];
  const subSheet: Row[] = [...subPairs.values()].map((x) => {
    const there = existingSubs.find((e) => e.order_id === order!.id && mk(e.f) === mk(x.fromKey) && mk(e.t) === mk(x.toKey));
    return { 'Needed section': x.fromKey, 'Taken from': x.toKey, Marks: x.marks.join(', '), Order: ref, Note: LCC_SUB_NOTE, Status: there ? 'already recorded' : subTable ? (apply ? 'recorded' : 'to record') : 'table missing – not recorded' };
  });
  if (!subTable && subPairs.size) flags.push({ Flag: 'section_substitutions table not there – substitutions not recorded; the requests then go to Puja for the substitution' });

  // Dry-run decision of each proposal (as the auto rule would decide it once raised; substitutions taken as recorded).
  const { decideStockAssignFor } = await import('@/modules/satya/server/stockAssignAuto');
  const decisions = new Map<number, { auto: boolean; rule: string }>();
  if (!reuse) for (const p of proposals) decisions.set(p.rowId, await decideStockAssignFor({ id: 0, orderId: order.id, payload: payloadOf(p) }, undefined, { assumeSubRecorded: true }).catch((e) => ({ auto: false, rule: `Check failed: ${(e as Error).message}` })));
  const reqSheet: Row[] = reuse
    ? prior.map((r) => ({ Request: `#${r.id}`, 'Store row': `#${r.payload.stockId}`, Section: r.payload.section, 'Length mm': r.payload.lengthMm, Bars: r.payload.pcs, Pieces: ((r.payload.lines ?? []) as Row[]).map((l) => `${l.markNo} ${l.pcs} × ${l.lengthMm}`).join(', '), 'Wastage %': r.payload.scrapPct, Status: r.status === 'APPROVED' ? `approved${r.decided_by_name ? ` by ${r.decided_by_name}` : ''}` : 'pending Puja' }))
    : proposals.map((p) => {
        const d = decisions.get(p.rowId)!;
        return { 'Store row': `#${p.rowId}`, Section: p.row.section, 'Length mm': p.row.lengthMm, 'Bars used': p.bars.length, 'Bars in row': p.row.qty, Kg: r3(p.bars.reduce((a, r) => a + r.barKg, 0)), Pieces: p.lines.map((l) => `${l.markNo} ${l.pcs} × ${l.lengthMm}${l.rip ? ` (rip to ${l.widthMm})` : ''}`).join(', '), 'Wastage %': p.scrapPct, 'Scrap kg': p.scrapKg, Substitution: p.substitution ? `${p.substitution} – ${LCC_SUB_NOTE}` : 'same section', 'Auto rule': d.auto ? 'WOULD AUTO-APPROVE' : 'goes to Puja', Why: d.rule };
      });

  // ---------------------------------------------------------------- report sheets
  // Re-apply: the store rows of the earlier requests and where their bars are now (reserved to the order or not).
  const priorStockSheet = (): Row[] =>
    prior.map((r) => {
      const sid = Number(r.payload.stockId);
      const orig = store.find((x) => x.id === sid);
      const split = store.filter((x) => x.note === `Assigned from stock row #${sid}`);
      const mine = [orig, ...split].filter((x): x is (typeof store)[number] => !!x && x.reservedIndentNo === `IND-${order!.id}-STOCK`);
      return {
        'Store row': `#${sid}`, Size: `${r.payload.section} × ${r.payload.lengthMm}`, 'Bars of the request': r.payload.pcs, Request: `#${r.id} ${r.status === 'APPROVED' ? 'approved' : 'pending Puja'}`,
        'Reserved to the order now': mine.length ? mine.map((x) => `store row #${x.id} × ${x.qty} (${x.reservedIndentNo})`).join(', ') : r.status === 'APPROVED' ? '– not found reserved (used / moved?)' : '– (on hold until Puja approves)',
        Pieces: ((r.payload.lines ?? []) as Row[]).map((l) => `${l.markNo} ${l.pcs} × ${l.lengthMm}`).join(', '),
      };
    });
  const stockSheet: Row[] = reuse ? priorStockSheet() : [
    ...[...rows150, ...rows100x10, ...rows100x6, ...offcuts6].filter((r, i, a) => a.findIndex((x) => x.rowId === r.rowId) === i).map((r) => {
      const used = results.filter((x) => x.rowId === r.rowId).length;
      return { 'Store row': `#${r.rowId}`, Size: r.label, 'Width × thk': `${r.widthMm} × ${r.thkMm}`, 'Bars free': r.bars, 'Bars used': used, 'Kg used': r3(results.filter((x) => x.rowId === r.rowId).reduce((a, x) => a + x.barKg, 0)), Note: used ? 'used' : 'not needed' };
    }),
    ...keptRows.map((x) => ({ 'Store row': `#${x.r.id}`, Size: `${x.r.section} × ${x.r.lengthMm}`, 'Width × thk': `${x.d!.widthMm} × ${x.d!.thkMm}`, 'Bars free': 0, 'Bars used': 0, Note: `kept for ${KEEP_INDENT} (anchor plates) – never used` })),
  ];
  const planSheet: Row[] = results.map((r) => ({
    'Store row': `#${r.rowId}`, Bar: r.barNo, 'Bar size': `${r.widthMm} × ${r.thkMm} × ${r.lengthMm}`, 'Cutting plan': barText(r),
    'Rip strips': r.segments.filter((g) => g.strip).map((g) => `${g.strip!.widthMm} × ${g.strip!.lengthMm} = ${g.strip!.kg} kg → ${g.strip!.remnant ? 'offcut store' : `scrap (${g.strip!.lengthMm < s.minOffcutMm ? `< ${s.minOffcutMm} mm` : `no Flat ${g.strip!.widthMm}x${r.thkMm} in the section master`})`}`).join('; ') || '–',
    'End left mm': r.endLeftMm, 'End left to': r.endLeftMm ? (r.endRemnant ? `offcut store (≥ ${s.minOffcutMm} mm)` : `scrap (< ${s.minOffcutMm} mm)`) : '–',
    'Bar kg': r.barKg, 'Pieces kg': r.piecesKg, 'Back to store kg': r.remnantKg, 'Scrap kg': r.scrapKg, 'Scrap %': r.scrapPct,
  }));
  // Machine: shearing for the thin / narrow pieces, gas cutting for the 10 mm rips (machine master, else flagged).
  const machines = await prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] });
  const gasRe = /GAS|FLAME|OXY|PROFILE|PLASMA/i;
  const gas = machines.filter((m) => gasRe.test([m.code, m.name, m.eqptName, m.eqptType, m.operationType, ...(m.processes ?? [])].filter(Boolean).join(' ')));
  const needsGas = results.some((r) => r.thkMm >= 10 && r.segments.some((g) => g.rip));
  const gasText = gas.length ? gas.map((m) => `${m.code} ${m.name} (master operation ${m.operation})`).join(', ') : 'none in the machine master';
  if (needsGas && !gas.length) flags.push({ Flag: 'No gas cutting machine in the machine master – the 10 mm rips stay on the card\'s cutting machine (shearing); choose the machine on the card before release' });

  // IND-5-1 lines: pieces of these marks, old vs new (new = after the requests are approved).
  const { load: loadIndentDemand } = await import('./jobStockToIndents');
  const { barKg: lineKg, barsToBuy, lineBalance } = await import('@/lib/rm/stockToIndents');
  const ic = ind && ind.order_id === order.id ? await loadIndentDemand() : null;
  const indLines = ic ? ic.lines.filter((l) => l.indentNo === INDENT_NO && l.pieces.some((p) => BRIEF.some((b) => mk(b.mark) === mk(p.markNo)))) : [];
  if (ic && !indLines.length) flags.push({ Flag: `${INDENT_NO}: no line carries ${BRIEF.map((b) => b.mark).join(' / ')} – nothing to change on the indent` });
  const planned = (reqs: { lines: { markNo: string; lengthMm: number; pcs: number }[] }[]) => {
    const m = new Map<string, number>();
    for (const r of reqs) for (const l of r.lines) m.set(`${mk(l.markNo)}|${Number(l.lengthMm)}`, (m.get(`${mk(l.markNo)}|${Number(l.lengthMm)}`) ?? 0) + (Number(l.pcs) || 0));
    return m;
  };
  const indentPlan = (fromStock: Map<string, number>) =>
    indLines.map((l) => {
      const fs = new Map(fromStock);
      const bal: { markNo: string; lengthMm: number; qty: number }[] = [];
      let stockPcs = 0;
      for (const p of l.pieces) {
        const k = `${mk(p.markNo)}|${p.lengthMm}`;
        const b = lineBalance(p.pcs, fs.get(k) ?? 0);
        fs.set(k, (fs.get(k) ?? 0) - b.fromStock);
        stockPcs += b.fromStock;
        bal.push({ markNo: p.markNo, lengthMm: p.lengthMm, qty: b.balance });
      }
      const needBars = barsToBuy(bal, l.barLengthMm, { kerfMm: st.kerfMm, endAllowanceMm: st.endAllowanceMm, nestPlusMm: st.nestPlusMm });
      const onPo = l.coverage.fraction > 0;
      const legacy = l.indentStatus === 'LEGACY';
      const offList = l.orderedToKind === 'STOCK' || /from stock/i.test(l.coverage.basis);
      const action = legacy ? 'Legacy – not changed' : offList ? 'Already From stock – off the To order list (nothing to change)' : onPo ? `ON A PO (${l.coverage.basis}) – not changed; to take these marks off "To order" amend the PO with the supplier` : !stockPcs ? 'No change' : needBars >= l.bars ? 'No change (bars still needed)' : needBars === 0 ? 'From stock (off the To order list)' : `Reduce to ${needBars} bars`;
      return { l, bal, stockPcs, needBars, onPo: onPo && !offList, fromStock: offList, legacy, action };
    });
  const allPlanned = reuse ? planned(prior.filter((r) => r.status === 'APPROVED').map((r) => ({ lines: (r.payload.lines ?? []) as Proposal['lines'] }))) : planned(proposals.map((p) => ({ lines: p.lines })));
  const indentSheet: Row[] = indentPlan(allPlanned).map((x) => ({
    Indent: `${x.l.indentNo} (${x.l.indentStatus.toLowerCase()})`, Line: `${x.l.section} × ${x.l.barLengthMm}`, Marks: x.l.pieces.map((p) => `${p.markNo} ${p.pcs} × ${p.lengthMm}`).join(', '),
    'Old pcs': x.l.pieces.reduce((a, p) => a + p.pcs, 0), 'Old bars': x.l.bars, 'Old kg': x.l.wtKg, 'Old status': x.l.orderedToKind === 'STOCK' ? 'From stock' : x.l.orderRef ? `PO ${x.l.orderRef}` : x.l.orderedToKind.replace('_', ' ').toLowerCase(),
    'From stock pcs': x.stockPcs, 'New pcs to buy': x.bal.reduce((a, b) => a + b.qty, 0), 'New bars': x.onPo || x.legacy || x.fromStock ? x.l.bars : Math.min(x.l.bars, x.needBars), 'New kg': x.onPo || x.legacy || x.fromStock ? x.l.wtKg : x.needBars === 0 ? 0 : (lineKg(Math.min(x.l.bars, x.needBars) + x.l.bufferBars, x.l.barLengthMm, x.l.kgPerM) ?? x.l.wtKg),
    'New status': x.fromStock ? 'From stock (already)' : x.onPo ? 'on a PO – amend with the supplier' : x.action.startsWith('From stock') ? 'From stock' : x.action.startsWith('Reduce') ? 'To order (reduced)' : 'unchanged', Action: x.action,
  }));
  for (const x of indentPlan(allPlanned).filter((y) => y.onPo && y.stockPcs)) flags.push({ Flag: `${INDENT_NO} ${x.l.section} × ${x.l.barLengthMm} (${x.l.pieces.map((p) => p.markNo).join(', ')}) is on a PO (${x.l.coverage.basis}) – not changed; to take ${x.stockPcs} pcs from stock off "To order", amend the PO with the supplier` });
  for (const x of indentPlan(allPlanned).filter((y) => y.fromStock && y.stockPcs)) flags.push({ Flag: `${INDENT_NO} ${x.l.section} × ${x.l.barLengthMm} (${x.l.pieces.map((p) => p.markNo).join(", ")}) is already From stock – already off the To order list` });

  // Re-apply: the job's own plan / cards and what they will carry (full pcs; first-off sample limit shown per mark).
  const cardPreview: Row[] = [];
  if (reuse) {
    const { openDemand } = await import('@/modules/production/server/dailyPlan');
    const plans = await prisma.dailyPlan.findMany({ where: { note: { contains: LCC_JOB_TAG } }, include: { cards: { include: { lines: { select: { markNo: true, plannedPcs: true } } } } }, orderBy: { id: 'desc' } });
    const own = plans.find((p) => p.status === 'DRAFT') ?? null;
    const sks = [...new Set(prior.flatMap((r) => ((r.payload.needKeys ?? []) as unknown[]).map(String)).filter(Boolean))];
    const gated = (await Promise.all(sks.map((sk) => openDemand(prisma, sk, null, own?.id ?? null, undefined, { orderIds: [order.id] })))).flatMap((d) => d.lines);
    const full = (await Promise.all(sks.map((sk) => openDemand(prisma, sk, null, own?.id ?? null, undefined, { orderIds: [order.id], ungated: true })))).flatMap((d) => d.lines);
    for (const p of plans.filter((x) => x !== own)) cardPreview.push({ Plan: p.planNo, Status: p.status.toLowerCase(), Cards: p.cards.map((c) => c.cardNo).join(', '), Note: p.status === 'DRAFT' ? 'another draft of this job – not changed' : 'released / closed – cards fixed, not changed' });
    for (const l of priorLines) {
      const g = gated.find((d) => d.bomPieceId === Number(l.bomPieceId));
      const f = full.find((d) => d.bomPieceId === Number(l.bomPieceId));
      const now = own ? own.cards.flatMap((c) => c.lines.filter((x) => mk(x.markNo) === mk(l.markNo)).map((x) => ({ card: c.cardNo, pcs: x.plannedPcs }))) : [];
      const onCard = Math.min(Number(l.pcs) || 0, g?.open ?? 0);
      const sample = (g?.open ?? 0) < (f?.open ?? 0) && onCard < (Number(l.pcs) || 0);
      cardPreview.push({
        Plan: own ? `${own.planNo} (${own.status.toLowerCase()})` : 'new plan', Mark: l.markNo, 'Covered by': `request #${l.req.id} (${l.req.status === 'APPROVED' ? 'approved' : 'pending Puja'}), store row #${l.req.payload.stockId}`,
        'Pcs from stock': l.pcs, 'On the card now': now.map((x) => `${x.card}: ${x.pcs}`).join(', ') || '–', 'On the card after': onCard,
        Note: sample
          ? `FIRST-OFF SAMPLE: forming item – ${onCard} sample piece until its verified blank length is entered; the other ${(Number(l.pcs) || 0) - onCard} pcs stay on the approved bar reserved to the order and go on the next card after verification (Factory › first-off sample of ${l.markNo})`
          : onCard < (Number(l.pcs) || 0) ? `only ${g?.open ?? 0} open for cutting (cut / on another card)` : 'full pcs',
      });
    }
    if (own) cardPreview.push({ Plan: own.planNo, Note: `apply: cards ${own.cards.map((c) => c.cardNo).join(', ') || '–'} are rebuilt with these pcs (new card nos. possible; Satya validates the new cards), then release is tried without override${prior.every((r) => r.status === 'APPROVED') ? '' : ' – only once every request is approved'}` });
  }

  const autoN = [...decisions.values()].filter((d) => d.auto).length;
  const summary: Row[] = [
    { Item: 'Mode', Value: apply ? 'APPLY' : 'DRY RUN – nothing written' },
    { Item: 'Order', Value: `${ref} – ${upl.status === 'CORRECT' ? 'validated BOM' : `BOM ${upl.status.toLowerCase()} (not validated)`}${upl.file_name ? ` ${upl.file_name}` : ''}` },
    { Item: 'Marks covered', Value: needs.map((n) => `${n.markNo} ${n.pcs} × (${n.thkMm} × ${n.widthMm} × ${n.lengthMm})`).join('; ') || 'none open' },
    ...(reuse
      ? [
          { Item: 'Re-apply', Value: `earlier requests ${prior.map((p) => `#${p.id} ${p.status === 'APPROVED' ? 'approved' : 'pending Puja'}`).join(', ')} cover the marks with store rows ${[...new Set(prior.map((p) => `#${p.payload.stockId}`))].join(', ')} – NO new nesting, NO new bars, NO new request` },
          { Item: 'Cards', Value: cardPreview.filter((r) => r.Mark).map((r) => `${r.Mark} ${r['On the card after']} of ${r['Pcs from stock']}${String(r.Note).startsWith('FIRST-OFF') ? ' (first-off sample)' : ''}`).join('; ') || '–' },
        ]
      : []),
    { Item: '4P-42 stock', Value: reuse ? 'as the earlier request' : choice42 ? `${choice42.label} – ${choice42.scrapKg} kg scrap${opt42.evals.length > 1 ? ` (other: ${opt42.evals.filter((e) => e.key !== choice42.key).map((e) => `${e.label} ${e.scrapKg} kg`).join(', ')})` : ''}` : 'not open / no stock' },
    { Item: 'LS-20 stock', Value: reuse ? 'as the earlier request' : choiceLs ? choiceLs.label : 'not open / no stock' },
    { Item: 'Bars from stock', Value: proposals.map((p) => `store row #${p.rowId} ${p.row.section} × ${p.row.lengthMm}: ${p.bars.length} bar(s), wastage ${p.scrapPct} %`).join('; ') || 'none' },
    { Item: 'Kerf / end trim / minimum offcut', Value: `${s.kerfMm} mm / ${s.endAllowanceMm} mm / ${s.minOffcutMm} mm (Planning Settings)` },
    { Item: 'Requests', Value: reuse ? `earlier run: ${prior.map((p) => `#${p.id} ${p.status.toLowerCase()}`).join(', ')}` : `${proposals.length} stock-assign request(s): ${autoN} would auto-approve, ${proposals.length - autoN} go to Puja` },
    { Item: 'Machine', Value: `cutting on the shearing machine of the card; 10 mm rips: gas cutting – ${gasText}` },
    { Item: `Kept for ${KEEP_INDENT}`, Value: keptRows.length ? keptRows.map((x) => `store row #${x.r.id} ${x.r.section} × ${x.r.lengthMm} × ${x.r.qty} – not used`).join('; ') : 'no row found with this mark (only free rows are used anyway)' },
    { Item: 'Flags', Value: flags.length },
  ];
  const report: JobReport = { Summary: summary, 'Marks brief vs BOM': markSheet, 'Store stock': stockSheet, 'Cutting plan': planSheet, 'Stock choice': optSheet, Substitutions: subSheet, 'Stock-assign requests': reqSheet, [`${INDENT_NO} lines`]: indentSheet, ...(reuse ? { 'Cards (job plan)': cardPreview } : {}), Flags: flags };
  if (!apply) return report;

  // ================================================================ apply
  const applied: Row[] = [];
  // (1) substitutions
  if (subTable)
    for (const x of subPairs.values()) {
      if (existingSubs.some((e) => e.order_id === order!.id && mk(e.f) === mk(x.fromKey) && mk(e.t) === mk(x.toKey))) continue;
      const r = await prisma.sectionSubstitution.create({ data: { orderId: order.id, fromKey: x.fromKey, toKey: x.toKey, note: `${LCC_SUB_NOTE} (${x.marks.join(', ')}; ${LCC_JOB_TAG})`, approvedOn: new Date(`${APPROVED_ON}T00:00:00Z`), createdByName: user!.name } });
      await prisma.editLog.create({ data: { tableName: 'section_substitutions', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `${x.fromKey} <- ${x.toKey} (${ref}, ${x.marks.join(', ')}) – ${LCC_SUB_NOTE}`, userId: user!.id, userName: user!.name } });
      applied.push({ Step: '1. Substitution', What: `${x.fromKey} taken from ${x.toKey} (${x.marks.join(', ')})`, Result: 'recorded for this order' });
    }

  // (2) requests
  const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
  const reqOf = new Map<number, ReqSrc>();
  if (reuse) {
    for (const r of prior)
      reqOf.set(Number(r.payload.stockId), {
        id: r.id, approved: r.status === 'APPROVED', lines: (r.payload.lines ?? []) as Proposal['lines'], needKeys: ((r.payload.needKeys ?? []) as unknown[]).map(String),
        row: r.payload.row as Proposal['row'], bars: (r.payload.bars ?? []) as BarResult[], substitution: (r.payload.substitution as string | null) ?? null, scrapPct: num(r.payload.scrapPct),
      });
    applied.push({ Step: '2. Requests', Result: `none raised – earlier run's ${prior.map((p) => `#${p.id} ${p.status.toLowerCase()}`).join(', ')}` });
  } else
    for (const p of proposals) {
      try {
        const r = await createApprovalRequest(
          {
            type: 'STOCK_ASSIGN',
            orderId: order.id,
            reason: `${ref}, ${INDENT_NO} (Puja 09-12-2026): store row #${p.rowId} ${p.row.section} × ${p.row.lengthMm} – ${p.bars.length} bar(s) for ${p.lines.map((l) => `${l.markNo} ${l.pcs} × ${l.lengthMm}${l.rip ? ` (rip to ${l.widthMm})` : ''}`).join(', ')}; wastage ${p.scrapPct} %.${p.substitution ? ` Substitution ${LCC_SUB_NOTE}.` : ''}`.slice(0, 1000),
            payload: payloadOf(p),
          },
          au!,
        );
        const auto = 'auto' in r && !!r.auto;
        reqOf.set(p.rowId, { id: r.id, approved: auto, lines: p.lines, needKeys: p.needKeys, row: p.row, bars: p.bars, substitution: p.substitution, scrapPct: p.scrapPct });
        applied.push({ Step: '2. Stock-assign request', What: `store row #${p.rowId} → ${ref}: ${p.bars.length} bar(s)`, Result: `request #${r.id} ${auto ? 'AUTO-APPROVED (bars reserved to the order)' : `pending Puja – ${'rule' in r ? String(r.rule ?? '') : ''}`}`.slice(0, 500) });
      } catch (e) {
        applied.push({ Step: '2. Stock-assign request', What: `store row #${p.rowId}`, Result: `NOT raised: ${(e as Error).message}` });
      }
    }
  const approvedReqs = [...reqOf.values()].filter((r) => r.approved);
  const pendingReqs = [...reqOf.values()].filter((r) => !r.approved);

  // (3) IND-5-1: lines not on a PO, for the pieces of approved requests only.
  if (ic && approvedReqs.length) {
    const { prisma: db } = await import('@/lib/prisma');
    const ids = approvedReqs.map((r) => `#${r.id}`).join(', ');
    for (const x of indentPlan(planned(approvedReqs))) {
      if (x.legacy || x.onPo || x.fromStock || !x.stockPcs || x.needBars >= x.l.bars) {
        if (x.stockPcs) applied.push({ Step: `3. ${INDENT_NO}`, What: `${x.l.section} × ${x.l.barLengthMm}`, Result: x.action });
        continue;
      }
      const note = `${x.l.orderNote ? `${x.l.orderNote} · ` : ''}${LCC_JOB_TAG}: ${x.stockPcs} pcs from stock (approved ${ids})`.slice(0, 1000);
      const data = x.needBars === 0 ? { orderedToKind: 'STOCK', orderNote: note } : { bars: x.needBars, wtKg: lineKg(x.needBars + x.l.bufferBars, x.l.barLengthMm, x.l.kgPerM) ?? x.l.wtKg, orderNote: note };
      await db.$transaction(async (tx) => {
        await tx.rmIndentLine.update({ where: { id: x.l.id }, data });
        await tx.editLog.create({ data: { tableName: 'rm_indent_lines', recordId: x.l.id, fieldName: x.needBars === 0 ? 'ordered_to_kind' : 'bars', oldValue: x.needBars === 0 ? x.l.orderedToKind : String(x.l.bars), newValue: `${x.needBars === 0 ? 'STOCK' : x.needBars} – ${LCC_JOB_TAG} (stock-assign ${ids} approved; substitution ${LCC_SUB_NOTE})`, userId: user!.id, userName: user!.name } });
      });
      applied.push({ Step: `3. ${INDENT_NO}`, What: `${x.l.section} × ${x.l.barLengthMm}${x.l.indentStatus === 'ISSUED' ? ' (issued indent, not on a PO)' : ''}`, Result: `${x.l.bars} bars → ${x.needBars === 0 ? 'From stock (off the To order list)' : `${x.needBars} bars`}` });
    }
  }
  if (pendingReqs.length) applied.push({ Step: `3. ${INDENT_NO}`, Result: `pieces of request(s) ${pendingReqs.map((r) => `#${r.id}`).join(', ')} stay on the indent until Puja approves – then Apply this job again` });

  // (4) cutting cards: one plan for approved stock (release tried), one Provisional plan for stock waiting for Puja.
  const cardRows: Row[] = [];
  if (upl.status !== 'CORRECT') applied.push({ Step: '4. Cards', Result: 'not made – the BOM is not validated' });
  else {
    const groups = [
      { approved: true, reqs: approvedReqs },
      { approved: false, reqs: pendingReqs },
    ].filter((g) => g.reqs.length);
    // The job's own draft plans (Provisional of an earlier run): updated in place to the full pieces, never a second plan.
    const ownDrafts = reuse ? await prisma.dailyPlan.findMany({ where: { status: 'DRAFT', note: { contains: LCC_JOB_TAG } }, include: { cards: { select: { cardNo: true } } }, orderBy: { id: 'desc' } }) : [];
    const ownReleased = reuse ? await prisma.dailyPlan.findMany({ where: { status: { in: ['RELEASED', 'CLOSED'] }, note: { contains: LCC_JOB_TAG } }, select: { planNo: true, status: true } }) : [];
    for (const p of ownReleased) applied.push({ Step: '4. Cards', What: p.planNo, Result: `already ${p.status.toLowerCase()} – its cards are fixed (not changed)` });
    for (const g of groups) {
      const rowIds = [...reqOf.entries()].filter(([, r]) => g.reqs.includes(r)).map(([k]) => k);
      const own = ownDrafts.shift() ?? null;
      try {
        const made = await makeCards(rowIds.map((id) => ({ rowId: id, req: reqOf.get(id)! })), g.approved, own ? { id: own.id, planNo: own.planNo, cardNos: own.cards.map((c) => c.cardNo) } : null);
        cardRows.push(...made.rows);
        applied.push({ Step: `4. Cards (${g.approved ? 'stock assigned' : 'PROVISIONAL – stock waiting for Puja'})`, What: own ? `${own.planNo} updated (was ${own.cards.map((c) => c.cardNo).join(', ') || 'no card'})` : 'new plan', Result: made.text });
      } catch (e) {
        applied.push({ Step: '4. Cards', What: own?.planNo ?? 'new plan', Result: `NOT changed: ${(e as Error).message}` });
      }
    }
    for (const p of ownDrafts) applied.push({ Step: '4. Cards', What: p.planNo, Result: `another draft plan of this job (${p.cards.map((c) => c.cardNo).join(', ') || 'no card'}) – not changed; discard it on Daily plan if not needed` });
  }

  async function tryRelease(planId: number): Promise<string> {
    const { releasePlan } = await import('@/modules/production/server/dailyPlan');
    try {
      const r = await releasePlan(planId, au!, null);
      return `released ${r.releasedAt.slice(0, 16).replace('T', ' ')}`;
    } catch (e) {
      return `NOT released – ${(e as Error).message}`;
    }
  }

  async function makeCards(items: { rowId: number; req: ReqSrc }[], approved: boolean, existing: { id: number; planNo: string; cardNos: string[] } | null = null): Promise<{ rows: Row[]; text: string }> {
    const { lockPlans, cardContext, writeCard, openDemand, attachPartDrawings } = await import('@/modules/production/server/dailyPlan');
    const { markGates } = await import('@/modules/drawingValidation/server/service');
    const { orderPriorities } = await import('@/modules/production/server/priority');
    const { audit } = await import('@/modules/rm/server/common');
    const prio = await orderPriorities([order!.id]);
    const date = istToday();
    const reqIds = items.map((i) => `#${i.req.id}`).join(', ');
    const warnings: string[] = [];
    const firstOff = new Map<string, string>();
    const rows: Row[] = [];
    const res = await prisma.$transaction(
      async (tx) => {
        await lockPlans(tx);
        const sks = [...new Set(items.flatMap((i) => i.req.needKeys).filter(Boolean))];
        // The job's own plan being updated: its cards are not counted as "already carded".
        const excl = existing?.id ?? null;
        const dem = (await Promise.all(sks.map((sk) => openDemand(tx, sk, null, excl, prio, { orderIds: [order!.id] })))).flatMap((d) => d.lines);
        const demFull = (await Promise.all(sks.map((sk) => openDemand(tx, sk, null, excl, prio, { orderIds: [order!.id], ungated: true })))).flatMap((d) => d.lines);
        const gates = await markGates(dem.map((d) => ({ orderId: d.orderId, markNo: d.markNo })), tx);
        const note = `${LCC_JOB_TAG} (Puja 09-12-2026): ${ref} ${INDENT_NO} plates from stock – ${approved ? 'stock assigned (requests approved)' : 'PROVISIONAL – stock-assign waiting for Puja, not released'} [requests ${reqIds}]. Cards made by the job – do not regenerate.`;
        let plan: { id: number; planNo: string; planDate: Date };
        if (existing) {
          const cur = await tx.dailyPlan.findUnique({ where: { id: existing.id }, include: { cards: { select: { id: true } } } });
          if (!cur || cur.status !== 'DRAFT') throw new Error(`plan ${existing.planNo} is no longer a draft – not changed`);
          const booked = cur.cards.length ? await tx.cardEntry.findFirst({ where: { cardId: { in: cur.cards.map((c) => c.id) } }, select: { cardNo: true } }) : null;
          if (booked) throw new Error(`production is entered on ${booked.cardNo} – plan ${existing.planNo} not changed`);
          await tx.dailyPlanLine.deleteMany({ where: { planId: cur.id } });
          plan = await tx.dailyPlan.update({ where: { id: cur.id }, data: { note } });
          await audit(tx, au!, 'daily_plan', plan.id, `cards updated (${LCC_JOB_TAG})`, `${existing.cardNos.join(', ')} – ${cur.note ?? ''}`.slice(0, 500), note);
        } else {
          const n = await tx.dailyPlan.count({ where: { planDate: new Date(`${date}T00:00:00Z`) } });
          plan = await tx.dailyPlan.create({ data: { planNo: `DP-${date.replace(/-/g, '').slice(2)}-${n + 1}`, planDate: new Date(`${date}T00:00:00Z`), note, createdBy: user!.name, createdById: user!.id } });
          await audit(tx, au!, 'daily_plan', plan.id, 'ALL_FIELDS', 'NONE (New Record)', { planNo: plan.planNo, date, source: LCC_JOB_TAG, requests: reqIds });
        }
        const cctx = await cardContext(tx, plan, au!, prio);
        let lineNo = 0;
        for (const it of items) {
          const pr = it.req;
          const row = pr.row;
          if (!row || !pr.bars.length) {
            warnings.push(`store row #${it.rowId}: request #${pr.id} carries no cutting plan – card not made`);
            continue;
          }
          // Demand lines of the request's pieces (gated: first-off sample / drawing validation as every card).
          const take = new Map<string, number>();
          const avail: typeof dem = [];
          for (const l of it.req.lines) {
            const d = dem.find((x) => x.bomPieceId === Number(l.bomPieceId));
            if (!d) {
              warnings.push(`${l.markNo}: no open piece on the validated BOM (cut / on a card already) – not on the card`);
              continue;
            }
            const gt = gates.get(`${d.orderId}|${up(d.markNo)}`);
            if (gt && gt.ok === false) {
              warnings.push(`${l.markNo}: drawing not validated (${gt.reason}) – not on the card`);
              continue;
            }
            const pcs = Math.min(Number(l.pcs) || 0, d.open);
            const full = demFull.find((x) => x.bomPieceId === d.bomPieceId)?.open ?? d.open;
            if (pcs < (Number(l.pcs) || 0)) {
              const sample = d.open < full;
              const msg = sample
                ? `${l.markNo}: FIRST-OFF SAMPLE – ${pcs} of ${l.pcs} pcs on the card (forming item: one sample piece until its verified blank length is entered). The other ${(Number(l.pcs) || 0) - pcs} pcs stay on the approved bar reserved to the order (store row #${row.id}) and go on the next card once the sample is verified (Factory › first-off sample of ${l.markNo})`
                : `${l.markNo}: ${pcs} of ${l.pcs} pcs on the card (open for cutting ${d.open}${d.lengthMm !== d.bomLengthMm ? `, verified blank ${d.lengthMm} mm` : ''})`;
              warnings.push(msg);
              firstOff.set(l.markNo, msg);
            }
            if (pcs <= 0) continue;
            take.set(d.key, pcs);
            avail.push(d);
          }
          if (!avail.length) continue;
          // Patterns: the job's bars, cut lengths with their order tag; pieces not on the card dropped.
          const left = new Map(take);
          const patterns = pr.bars
            .map((b) => {
              const cuts: { lengthMm: number; key: string; markNo: string }[] = [];
              for (const c of b.cuts) {
                const d = avail.find((x) => x.bomPieceId === Number(c.key));
                if (!d || (left.get(d.key) ?? 0) <= 0) continue;
                left.set(d.key, (left.get(d.key) ?? 0) - 1);
                cuts.push({ lengthMm: d.lengthMm, key: d.key, markNo: d.markNo });
              }
              const used = cuts.reduce((a, c) => a + c.lengthMm, 0) + Math.max(0, cuts.length - 1) * s.kerfMm;
              return { cuts: cuts.map((c) => c.lengthMm), tags: cuts.map((c) => ({ lengthMm: c.lengthMm, orderId: order!.id, poNumber: order!.po_number, markNo: c.markNo, key: c.key })), bars: 1, scrapMm: Math.max(0, b.lengthMm - used - s.endAllowanceMm - (cuts.length ? s.kerfMm : 0)), scrapPct: b.scrapPct };
            })
            .filter((p) => p.cuts.length);
          const alloc = new Map<string, number>();
          for (const [k, v] of take) alloc.set(k, v - (left.get(k) ?? 0));
          const pieces = [...alloc.values()].reduce((a, x) => a + x, 0);
          const kgpm = num((await tx.sectionMaster.findFirst({ where: { sectionKey: row.sectionKey }, select: { kgPerM: true } }))?.kgPerM?.toString()) || flatKg(pr.row.widthMm, pr.row.thkMm, 1000);
          const pl = await tx.dailyPlanLine.create({
            data: { planId: plan.id, lineNo: ++lineNo, item: `${order!.po_number} ${pr.lines.map((l) => l.markNo).join(', ')}`, sectionKey: row.sectionKey, sectionLabel: row.section, barLengthMm: row.lengthMm, qtyBars: patterns.length, qtyKg: r3((patterns.length * row.lengthMm * kgpm) / 1000), kgPerM: kgpm, source: `old stock (store row #${row.id})`, remarks: `${LCC_JOB_TAG}: ${pr.substitution ? `substitution ${LCC_SUB_NOTE}` : 'same section'}; request #${it.req.id}${approved ? '' : ' – PROVISIONAL (pending Puja)'}`.slice(0, 500) },
          });
          const tags = new Map<string, string>();
          for (const d of avail) {
            const l = pr.lines.find((x) => x.bomPieceId === d.bomPieceId)!;
            const strip = pr.bars.flatMap((b) => b.segments.filter((g) => g.rip && g.pieces.some((p) => p.key === String(d.bomPieceId))).map((g) => g.strip)).find(Boolean);
            tags.set(d.key, `${approved ? '' : 'PROVISIONAL (stock waiting for Puja) · '}From store row #${row.id} ${row.section} × ${row.lengthMm}${l?.rip ? ` · RIP ${pr.row.widthMm} → ${l.widthMm}${strip ? ` (strip ${strip.widthMm} × ${strip.lengthMm} ${strip.remnant ? 'to offcut store' : 'scrap'})` : ''}${pr.row.thkMm >= 10 ? ` on gas cutting${gas.length ? ` ${gas[0].code}` : ''}` : ''}` : ''} · cut ${d.lengthMm} mm × ${alloc.get(d.key)} · substitution ${pr.substitution ? LCC_SUB_NOTE : 'none'}`);
          }
          const cutPlan = { patterns, alloc, barsUsed: patterns.length, barsIdle: 0, pieces, scrapPct: pr.scrapPct };
          const card = await writeCard(cctx, pl, avail, avail, cutPlan, tags);
          // Gas cutting for the 10 mm rips: only a gas machine of the card's cutting operation can take the card's cut.
          const ripTen = pr.row.thkMm >= 10 && pr.lines.some((l) => l.rip);
          const ops = await tx.cardOperation.findMany({ where: { cardId: card.id }, orderBy: { sequence: 'asc' } });
          let mText = ops.map((o) => `${o.operation.toLowerCase()} ${o.machineCode ?? '– none'}`).join(', ');
          if (ripTen && ops[0]) {
            const g2 = gas.find((m) => m.operation === ops[0].operation);
            if (g2 && g2.id !== ops[0].machineId) {
              await tx.cardOperation.update({ where: { id: ops[0].id }, data: { machineId: g2.id, machineCode: g2.code } });
              await audit(tx, au!, 'card_operation', ops[0].id, 'machine_code', ops[0].machineCode, `${g2.code} (gas cutting – 10 mm rip, ${LCC_JOB_TAG})`);
              mText = `${ops[0].operation.toLowerCase()} ${g2.code} (gas cutting)${ops.length > 1 ? `, ${ops.slice(1).map((o) => `${o.operation.toLowerCase()} ${o.machineCode ?? '–'}`).join(', ')}` : ''}`;
            } else if (!g2) warnings.push(`${card.cardNo}: rip 10 mm – ${gas.length ? `gas cutting ${gas.map((m) => m.code).join(', ')} is not a ${ops[0].operation.toLowerCase()} machine in the master` : 'no gas cutting machine in the master'}; the cut stays on ${ops[0].machineCode ?? '– (choose)'} – rip noted on the card line`);
          }
          rows.push({ Plan: plan.planNo, Card: card.cardNo, Status: approved ? 'stock assigned' : 'PROVISIONAL – not released', 'Store row': `#${row.id}`, Bar: `${row.section} × ${row.lengthMm}`, Bars: patterns.length, Pieces: avail.map((d) => `${d.markNo} ${alloc.get(d.key)} × ${d.lengthMm}`).join(', '), 'Rip / trim': pr.lines.filter((l) => l.rip).map((l) => `${l.markNo} ${pr.row.widthMm} → ${l.widthMm}`).join(', ') || 'none', Machines: mText, Request: `#${it.req.id}`, 'First-off sample': pr.lines.map((l) => firstOff.get(l.markNo)).filter(Boolean).join(' · ') || 'full pcs on the card', ...(existing ? { Replaces: existing.cardNos.join(', ') } : {}) });
        }
        if (!cctx.cardIds.length) await tx.dailyPlan.delete({ where: { id: plan.id } });
        warnings.push(...cctx.warnings);
        return { planId: cctx.cardIds.length ? plan.id : null, planNo: plan.planNo, cardIds: cctx.cardIds };
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
    if (!res.planId) return { rows, text: `no card – ${warnings.join('; ') || 'nothing open to cut'}` };
    const notes = await attachPartDrawings(res.cardIds, [order!.id], au!, true).catch((e) => [`part drawings: ${(e as Error).message}`]);
    let rel = 'not released (Provisional until Puja approves the stock-assign request; Apply this job again after her approval)';
    if (approved) rel = await tryRelease(res.planId);
    for (const r of rows) r.Release = rel;
    return { rows, text: `${res.planNo}: ${rows.map((r) => r.Card).join(', ')} – ${rel}${warnings.length ? ` · ${warnings.join(' · ')}` : ''}${notes.length ? ` · ${notes.join(' · ')}` : ''}`.slice(0, 2000) };
  }

  return { ...report, Applied: applied, Cards: cardRows };
}

/**
 * Undo part that goes through the app (prisma): auto-approved requests of the run are undone like Puja's "not OK"
 * (bars back to free), the run's daily plans (cards) are deleted when nothing was entered on them. Returns notes.
 */
export async function undoLccPlatesStock(runUser: string, user: AuthUser): Promise<string[]> {
  const { prisma } = await import('@/lib/prisma');
  const { undoStockAutoAssign, isAutoApproved } = await import('@/modules/satya/server/stockAssignAuto');
  const out: string[] = [];
  const reqs = await prisma.approvalRequest.findMany({ where: { type: 'STOCK_ASSIGN', requestedByName: runUser, status: 'APPROVED' } });
  for (const r of reqs) {
    if (!isAutoApproved(r)) {
      out.push(`request #${r.id} approved by ${r.decidedByName ?? '–'} kept (undo it from Approvals if needed)`);
      continue;
    }
    try {
      out.push(`request #${r.id}: ${await undoStockAutoAssign(r.id, user, `Undo of maintenance run (${LCC_JOB_TAG})`)}`);
    } catch (e) {
      out.push(`request #${r.id} NOT undone: ${(e as Error).message}`);
    }
  }
  const plans = await prisma.dailyPlan.findMany({ where: { createdBy: runUser }, include: { cards: { select: { id: true, cardNo: true } } } });
  for (const p of plans) {
    const ids = p.cards.map((c) => c.id);
    const booked = ids.length ? await prisma.cardEntry.findFirst({ where: { cardId: { in: ids } }, select: { cardNo: true } }) : null;
    if (booked) {
      out.push(`plan ${p.planNo} kept – production entered on ${booked.cardNo}`);
      continue;
    }
    await prisma.$transaction(async (tx) => {
      await tx.dailyPlan.delete({ where: { id: p.id } });
      await tx.editLog.create({ data: { tableName: 'daily_plan', recordId: p.id, fieldName: `DELETED (undo ${LCC_JOB_TAG})`, oldValue: `${p.planNo} ${p.status} cards ${p.cards.map((c) => c.cardNo).join(', ')}`, newValue: null, userId: user.id, userName: user.name } });
    });
    out.push(`plan ${p.planNo} (${p.cards.map((c) => c.cardNo).join(', ') || 'no card'}) deleted`);
  }
  return out;
}

export const LCC_PLATES_LABEL = `LCC Chelligada PO ${PO_KEY}, ${INDENT_NO} plates from stock (Puja 09-12-2026): 4P-32 / 4P-26 (rip 150 → 120) on Flat/plate 150x10 × 5700, 4P-42 on 150x10 or 100x10 (less scrap), LS-20 on a 6 mm offcut else 100x6 ripped to 40; never the 150x10 bar kept for ${KEEP_INDENT}; sizes / qty from the BOM (brief differences flagged), kerf / minimum offcut from Planning Settings, rip strips and left-overs reported (≥ minimum offcut and a section = back to store, else scrap). Apply = substitutions recorded for the order ("${LCC_SUB_NOTE}"), one stock-assign request per store row (substitution approved – the auto rule still checks wastage, need, confusion), ${INDENT_NO} lines not on a PO reduced / From stock for approved stock, cutting card(s) dated today (released when the stock is assigned and the release rules pass, else Provisional). Undo reverses all`;
