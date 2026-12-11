// STOCK_TO_INDENTS_0912 / INDENT_BALANCE_0912 (Puja 09-12-2026): free store stock against the open indent demand.
//  STOCK_TO_INDENTS_0912  dry run = report (per indent line, final indent to buy, stock used, options > scrap limit,
//                         stock left unused, substitutions used, legacy lines); apply = one STOCK_ASSIGN approval
//                         request per stock row -> order (the /stock/assign "Ask Puja" request; nothing approved)
//                         + the GI pipe 40 NB × 1200 × 248 store row (store Q) when it is not a store row yet.
//                         Indents and POs are NOT changed.
//  INDENT_BALANCE_0912    after Puja approves: dry run = new balance per indent line + "PO amendments needed";
//                         apply = only Draft / not-ordered lines reduced to the balance (edit_logs); lines on a PO are
//                         listed as amendments only. Suppliers are never mailed.
// Pure rules in src/lib/rm/stockToIndents.ts (tests/stockToIndents.test.ts).
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import {
  barKg, barsToBuy, DRAFT_NOT_OFFERED, indentLinePieces, lineBalance, lineCoverage, matchStock, requestsOf, stockDemandLine,
  type BomPieceIn, type DemandPiece, type LinePiece, type PatternIn, type StockRowIn, type Substitution,
} from '@/lib/rm/stockToIndents';

type Row = Record<string, unknown>;
export const STOCK_JOB_TAG = 'STOCK_TO_INDENTS_0912';
export const BALANCE_JOB_TAG = 'INDENT_BALANCE_0912';
/** Brief 09-12-2026: GI pipe 40 NB × 1200 mm – 248 pcs at store Q, free stock. */
const GI_PIPE = { section: 'GI Pipe 40 NB', lengthMm: 1200, qty: 248, location: 'Q' };
/** Brief 09-12-2026: Flat 75x6 6000 × 7 kept for the old Assam order OZ26826-003 (M1 / M2) – never used elsewhere. */
export const KEEP = { sectionText: 'Flat 75x6', lengthMm: 6000, bars: 7, poKey: 'OZ26826003', note: 'Kept for OZ26826-003 (M1 / M2) – never used elsewhere' };

const up = (s: unknown) => String(s ?? '').trim().toUpperCase();
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const ymd = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null);

interface LineRec {
  id: number;
  indentId: number;
  indentNo: string;
  indentStatus: string;
  orderId: number;
  poNumber: string;
  live: boolean;
  sectionKey: string;
  rawSectionKey: string;
  section: string;
  barLengthMm: number;
  lineType: string;
  forMark: string | null;
  piecesPerBar: number | null;
  bars: number;
  bufferBars: number;
  kgPerM: number | null;
  wtKg: number;
  orderRef: string | null;
  orderedToKind: string;
  orderedToName: string | null;
  orderedByName: string | null;
  orderedBars: number | null;
  orderNote: string | null;
  coverage: { fraction: number; basis: string };
  pieces: LinePiece[];
  /** Open pieces per `${mark}|${len}` after coverage, cut pieces and pending requests. */
  open: Map<string, number>;
  note: string[];
}

interface Ctx {
  prisma: (typeof import('@/lib/prisma'))['prisma'];
  st: Awaited<ReturnType<(typeof import('@/modules/settings/server'))['getPlanSettings']>>;
  maxScrapPct: number;
  norm: (k: string | null | undefined) => string;
  kgpm: Map<string, number>;
  label: Map<string, string>;
  lines: LineRec[];
  orders: Map<number, { id: number; poNumber: string; live: boolean; due: string | null }>;
  subs: Substitution[];
  subsNote: string;
  pending: { id: number; orderId: number | null; stockId: number | null; payload: Row }[];
}

/**
 * Everything both jobs read: settings, live orders, indent lines with pieces, PO coverage and open pieces. `orderIds`
 * (stock first, Puja 10-12-2026): only these orders' indents / BOMs are read (the approval hook reads one order).
 */
export async function load(opts: { orderIds?: number[] } = {}): Promise<Ctx> {
  const { prisma } = await import('@/lib/prisma');
  const { getPlanSettings } = await import('@/modules/settings/server');
  const { loadSectionMasterIndex } = await import('@/modules/sections/server/keys');
  const { sectionKeyWithMaster } = await import('@/lib/bom/parse');
  const { erpItemKey } = await import('@/lib/rm/erpLink');
  const { familyOf } = await import('@/lib/costing/calc');
  const q = <T>(s: string, ...p: unknown[]) => prisma.$queryRawUnsafe<T[]>(s, ...p);
  const exists = async (t: string) => !!(await q<{ ok: boolean }>(`SELECT to_regclass($1) IS NOT NULL AS ok`, t))[0]?.ok;

  const st = await getPlanSettings();
  const col = await q<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'plan_settings' AND column_name = 'stock_match_max_scrap_pct'`);
  const ms = col.length ? (await q<{ v: unknown }>(`SELECT stock_match_max_scrap_pct AS v FROM plan_settings WHERE id = 1`))[0]?.v : null;
  const maxScrapPct = ms === null || ms === undefined ? 15 : Number(String(ms));

  const idx = await loadSectionMasterIndex();
  const norm = (k: string | null | undefined) => sectionKeyWithMaster(k ?? '', idx, { storedKey: true }) ?? up(k);
  const sm = await q<{ k: string; kgpm: unknown; label: string | null }>(`SELECT section_key AS k, kg_per_m AS kgpm, label FROM section_master`);
  const kgpm = new Map<string, number>();
  const label = new Map<string, string>();
  for (const s of sm) {
    const k = norm(s.k);
    if (Number(s.kgpm) > 0 && !kgpm.has(k)) kgpm.set(k, Number(s.kgpm));
    if (s.label && !label.has(k)) label.set(k, s.label);
  }

  const ord = await q<{ id: number; po_number: string; cancel_status: string | null; delivery_due: Date | null }>(`SELECT id, po_number, cancel_status, delivery_due FROM orders`);
  const orders = new Map(ord.map((o) => [o.id, { id: o.id, poNumber: o.po_number, live: !o.cancel_status, due: ymd(o.delivery_due) }]));

  const inds = await q<{ id: number; order_id: number; indent_no: string; status: string; plan: unknown; erp_indent_no: string | null }>(
    `SELECT id, order_id, indent_no, status, plan, erp_indent_no FROM rm_indents WHERE status IN ('ISSUED', 'DRAFT', 'LEGACY') AND ($1::int[] IS NULL OR order_id = ANY($1::int[]))`,
    opts.orderIds ?? null,
  );
  const indById = new Map(inds.map((i) => [i.id, i]));
  const raw = inds.length
    ? await q<Row>(
        `SELECT id, indent_id, section_key, section_label, bar_length_mm, line_type, for_mark, pieces_per_bar, bars, buffer_bars, kg_per_m, wt_kg, order_ref,
                ordered_to_kind, ordered_to_name, ordered_by_name, ordered_bars, order_note
           FROM rm_indent_lines WHERE line_type <> 'STOCK' AND indent_id = ANY($1::int[]) ORDER BY id`,
        inds.map((i) => i.id),
      )
    : [];
  const recd = new Map((await q<{ id: number; nos: number }>(`SELECT indent_line_id AS id, sum(nos)::int AS nos FROM rm_receipt_lots WHERE decision <> 'REJECTED' AND indent_line_id IS NOT NULL GROUP BY 1`)).map((r) => [r.id, r.nos]));
  const pstate = (await exists('purchase_line_state')) ? new Map((await q<{ id: number; s: string | null }>(`SELECT line_id AS id, purchase_status AS s FROM purchase_line_state WHERE src = 'RM'`)).map((r) => [r.id, r.s])) : new Map<number, string | null>();

  // ERP PO kg of the CIND indent, dealt over its lines by item (section or family) in line order.
  const erpKg = new Map<number, number>();
  const cinds = [...new Set(inds.map((i) => up(i.erp_indent_no)).filter(Boolean))];
  if (cinds.length) {
    const po = await q<{ ind: string; item: string | null; uom: string | null; qty: unknown }>(`SELECT upper(indent_no) AS ind, item_name AS item, uom, po_qty AS qty FROM erp_po_lines WHERE upper(indent_no) = ANY($1::text[])`, cinds);
    for (const p of po) {
      const key = erpItemKey(p.item);
      let kg = Number(p.qty) || 0;
      if (!key || kg <= 0) continue;
      if (/\b(MT|TON|TONNE)/i.test(p.uom ?? '')) kg *= 1000;
      else if (/\b(NOS|PCS|NO)\b/i.test(p.uom ?? '')) continue;
      const fam = familyOf(key) ?? key;
      const cands = raw.filter((l) => {
        const ind = indById.get(Number(l.indent_id));
        if (up(ind?.erp_indent_no) !== p.ind) return false;
        const k = norm(String(l.section_key));
        return k === key || (familyOf(k) ?? k) === fam;
      });
      for (const l of cands) {
        if (kg <= 0) break;
        const id = Number(l.id);
        const room = Math.max(0, (Number(l.wt_kg) || 0) - (erpKg.get(id) ?? 0));
        const take = Math.min(room, kg);
        erpKg.set(id, (erpKg.get(id) ?? 0) + take);
        kg -= take;
      }
    }
  }

  // Latest BOM per order (marks / lengths of lines without patterns).
  const bomRows = await q<{ order_id: number; mark: string | null; len: number | null; qty: unknown }>(
    `SELECT u.order_id, p.mark_no AS mark, p.length_mm AS len, coalesce(p.total_qty, p.qty_per_set)::float AS qty
       FROM bom_pieces p JOIN bom_uploads u ON u.id = p.upload_id
      WHERE u.id = (SELECT max(x.id) FROM bom_uploads x WHERE x.order_id = u.order_id) AND p.length_mm > 0 AND ($1::int[] IS NULL OR u.order_id = ANY($1::int[]))`,
    opts.orderIds ?? null,
  );
  const bom = new Map<number, BomPieceIn[]>();
  for (const b of bomRows) if (b.mark) (bom.get(b.order_id) ?? bom.set(b.order_id, []).get(b.order_id)!).push({ markNo: b.mark, lengthMm: Number(b.len), qty: Number(b.qty) || 0 });

  const lines: LineRec[] = [];
  const byIndent = new Map<number, Row[]>();
  for (const l of raw) (byIndent.get(Number(l.indent_id)) ?? byIndent.set(Number(l.indent_id), []).get(Number(l.indent_id))!).push(l);
  for (const [indentId, ls] of byIndent) {
    const ind = indById.get(indentId)!;
    const o = orders.get(ind.order_id);
    const plan = (ind.plan ?? null) as { patterns?: PatternIn[] } | null;
    const pieces = indentLinePieces(
      ls.map((l) => ({ id: Number(l.id), sectionKey: String(l.section_key), barLengthMm: Number(l.bar_length_mm), lineType: String(l.line_type), forMark: (l.for_mark as string) ?? null, piecesPerBar: num(l.pieces_per_bar), bars: Number(l.bars) || 0 })),
      Array.isArray(plan?.patterns) ? plan!.patterns : [],
      bom.get(ind.order_id) ?? [],
      st.endAllowanceMm,
    );
    for (const l of ls) {
      const id = Number(l.id);
      const sk = norm(String(l.section_key));
      const wt = Number(l.wt_kg) || 0;
      const coverage = lineCoverage({
        bars: Number(l.bars) || 0, bufferBars: Number(l.buffer_bars) || 0, orderRef: (l.order_ref as string) ?? null, orderedToKind: String(l.ordered_to_kind ?? 'NOT_ORDERED'),
        orderedToName: (l.ordered_to_name as string) ?? null, orderedByName: (l.ordered_by_name as string) ?? null, orderedBars: num(l.ordered_bars),
        receivedBars: recd.get(id) ?? 0, purchaseStatus: pstate.get(id) ?? null, erpKg: erpKg.get(id) ?? 0, wtKg: wt,
      });
      const ps = pieces.get(id) ?? [];
      const open = new Map<string, number>();
      for (const p of ps) open.set(`${up(p.markNo)}|${p.lengthMm}`, (open.get(`${up(p.markNo)}|${p.lengthMm}`) ?? 0) + p.pcs - Math.round(p.pcs * coverage.fraction));
      lines.push({
        id, indentId, indentNo: ind.indent_no, indentStatus: ind.status, orderId: ind.order_id, poNumber: o?.poNumber ?? `#${ind.order_id}`, live: !!o?.live,
        sectionKey: sk, rawSectionKey: String(l.section_key), section: (l.section_label as string) ?? label.get(sk) ?? sk, barLengthMm: Number(l.bar_length_mm), lineType: String(l.line_type),
        forMark: (l.for_mark as string) ?? null, piecesPerBar: num(l.pieces_per_bar), bars: Number(l.bars) || 0, bufferBars: Number(l.buffer_bars) || 0,
        kgPerM: num(l.kg_per_m) ?? kgpm.get(sk) ?? null, wtKg: wt, orderRef: (l.order_ref as string) ?? null, orderedToKind: String(l.ordered_to_kind ?? 'NOT_ORDERED'),
        orderedToName: (l.ordered_to_name as string) ?? null, orderedByName: (l.ordered_by_name as string) ?? null, orderedBars: num(l.ordered_bars), orderNote: (l.order_note as string) ?? null,
        coverage, pieces: ps, open, note: ps.some((p) => p.source === 'BAR') ? ['pieces not known – bar length used'] : [],
      });
    }
  }

  // Pieces already cut per order + mark: covered (PO) pieces first, then the open ones (line order).
  const cut = await q<{ order_id: number; mark: string; pcs: number }>(`SELECT order_id, upper(btrim(mark_no)) AS mark, coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE operation IN ('CROPPING', 'SHEARING') GROUP BY 1, 2`);
  const cutLeft = new Map(cut.map((c) => [`${c.order_id}|${c.mark}`, c.pcs]));
  const active = lines.filter((l) => l.indentStatus !== 'LEGACY');
  for (const l of active) for (const p of l.pieces) {
    const k = `${l.orderId}|${up(p.markNo)}`;
    const covered = Math.round(p.pcs * l.coverage.fraction);
    cutLeft.set(k, Math.max(0, (cutLeft.get(k) ?? 0) - covered));
  }
  for (const l of [...lines].sort((a, b) => Number(a.indentStatus === 'LEGACY') - Number(b.indentStatus === 'LEGACY') || a.id - b.id)) {
    for (const [mk, n] of l.open) {
      const k = `${l.orderId}|${mk.split('|')[0]}`;
      const c = Math.min(n, cutLeft.get(k) ?? 0);
      if (c > 0) {
        l.open.set(mk, n - c);
        cutLeft.set(k, (cutLeft.get(k) ?? 0) - c);
        l.note.push(`${c} pcs ${mk.split('|')[0]} already cut`);
      }
    }
  }

  // Pending stock-assign requests (any source): their pieces are already asked for – not asked twice.
  const pending = (await q<{ id: number; order_id: number | null; ref_id: number | null; payload: Row }>(`SELECT id, order_id, ref_id, payload FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND status IN ('PENDING', 'APPLYING')`)).map((r) => ({ id: r.id, orderId: r.order_id, stockId: r.ref_id, payload: (r.payload ?? {}) as Row }));
  for (const r of pending) {
    if (!r.orderId) continue;
    const sk = norm(String(r.payload.section ?? ''));
    const maxLen = Number(r.payload.lengthMm) || Infinity;
    let pcs = (Number(r.payload.piecesPerBar) || 1) * (Number(r.payload.pcs) || 0);
    const cand = lines.filter((l) => l.orderId === r.orderId && l.sectionKey === sk && l.indentStatus !== 'LEGACY');
    const keys = cand.flatMap((l) => [...l.open.entries()].map(([mk, n]) => ({ l, mk, n, len: Number(mk.split('|')[1]) }))).filter((x) => x.n > 0 && x.len <= maxLen).sort((a, b) => b.len - a.len);
    for (const x of keys) {
      if (pcs <= 0) break;
      const c = Math.min(pcs, x.l.open.get(x.mk) ?? 0);
      x.l.open.set(x.mk, (x.l.open.get(x.mk) ?? 0) - c);
      pcs -= c;
      x.l.note.push(`${c} pcs in pending stock-assign #${r.id}`);
    }
  }

  let subs: Substitution[] = [];
  let subsNote = 'section_substitutions not created – apply migration 20261214200000_stock_to_indents (no substitution used)';
  if (await exists('section_substitutions')) {
    subs = (await q<{ order_id: number | null; need: string; use: string; note: string | null }>(`SELECT order_id, from_key AS need, to_key AS use, note FROM section_substitutions`)).map((s) => ({ orderId: s.order_id, needKey: norm(s.need), useKey: norm(s.use), note: s.note }));
    subsNote = `${subs.length} active`;
  }
  return { prisma, st, maxScrapPct, norm, kgpm, label, lines, orders, subs, subsNote, pending };
}

/** Legacy line: planned only for a live order without a Draft / Issued indent line of the section. */
function legacyDecision(l: LineRec, c: Ctx): { plan: boolean; why: string } {
  if (!l.live) return { plan: false, why: 'Record only – order not live (closed / supply history)' };
  if (c.lines.some((x) => x.orderId === l.orderId && x.sectionKey === l.sectionKey && x.indentStatus !== 'LEGACY')) return { plan: false, why: "Not planned – the order's Draft / Issued indent covers this section" };
  const open = [...l.open.values()].reduce((a, n) => a + Math.max(0, n), 0);
  return open > 0 ? { plan: true, why: 'Planned – live order, open pieces, no Draft / Issued indent for the section' } : { plan: false, why: 'Covered (PO / receipt / cut)' };
}

function demandOf(c: Ctx, prio: Map<number, { rank: number }>): DemandPiece[] {
  const out: DemandPiece[] = [];
  for (const l of c.lines) {
    if (!l.live) continue;
    // Puja 11-12-2026: a Draft (not issued) indent is never offered / proposed against stock – issue it first.
    if (!stockDemandLine(l.indentStatus)) continue;
    if (l.indentStatus === 'LEGACY' && !legacyDecision(l, c).plan) continue;
    for (const [mk, n] of l.open) {
      if (n <= 0) continue;
      const [mark, len] = mk.split('|');
      const markNo = l.pieces.find((p) => up(p.markNo) === mark)?.markNo ?? mark;
      out.push({ key: `${l.id}|${mark}|${len}`, lineId: l.id, orderId: l.orderId, poNumber: l.poNumber, indentNo: l.indentNo, markNo, sectionKey: l.sectionKey, lengthMm: Number(len), pcs: n, rank: prio.get(l.orderId)?.rank ?? null, deliveryDue: c.orders.get(l.orderId)?.due ?? null });
    }
  }
  return out;
}

// ======================================================================== STOCK_TO_INDENTS_0912
export interface StockToIndentsOpts {
  /**
   * Re-match for ONE order (BOM validated after a request was rejected for the draft BOM – src/modules/satya/server/
   * bomValidatedRematch.ts): the whole matching runs as usual (priority + least wastage over every order's demand), but
   * requests are raised only for the uses that fell to this order; the GI pipe row is not added.
   */
  onlyOrderId?: number;
  /** Words put in front of the request reason (why it was raised). */
  reasonPrefix?: string;
  /** Extra payload fields on the raised requests. */
  payloadExtra?: Record<string, unknown>;
}

export async function runStockToIndents(ctx: JobCtx, opts: StockToIndentsOpts = {}): Promise<JobReport> {
  const only = opts.onlyOrderId ?? null;
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const c = await load();
  const { prisma, st, norm } = c;
  const { orderPriorities } = await import('@/modules/production/server/priority');
  const prio = await orderPriorities([...new Set(c.lines.filter((l) => l.live).map((l) => l.orderId))]).catch(() => new Map());
  const demand = demandOf(c, prio as Map<number, { rank: number }>);

  // ---------------------------------------------------------------- supply
  const { heldStockIds } = await import('@/modules/satya/server/assign');
  const held = new Set(await heldStockIds());
  const store = await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 } }, orderBy: { id: 'asc' } });
  const keepOrder = [...c.orders.values()].find((o) => up(o.poNumber).replace(/[^A-Z0-9]/g, '').includes(KEEP.poKey));
  const keepKey = norm(KEEP.sectionText);
  let keepLeft = KEEP.bars;
  const rows: StockRowIn[] = [];
  const notOffered: Row[] = [];
  const kgOf = (sk: string, len: number, n: number) => barKg(n, len, c.kgpm.get(sk) ?? null);
  for (const s of store) {
    const sk = norm(s.sectionKey);
    const base = { Store: `#${s.id}`, Section: s.section, 'Length mm': s.lengthMm, Bars: s.qty, Kg: kgOf(sk, s.lengthMm, s.qty), Kind: s.kind, Location: s.location ?? '' };
    if (s.reservedIndentNo) { notOffered.push({ ...base, Reason: `Reserved to ${s.reservedIndentNo}` }); continue; }
    if (s.notToCut) { notOffered.push({ ...base, Reason: `On hold – not to be cut: ${s.notToCut}` }); continue; }
    if (held.has(s.id)) { notOffered.push({ ...base, Reason: 'On hold – pending stock-assign / delete approval' }); continue; }
    const r: StockRowIn = { stockId: s.id, ref: `Store #${s.id}`, source: s.kind === 'OFFCUT' ? 'OFFCUT' : 'FREE', sectionKey: sk, section: s.section || c.label.get(sk) || sk, lengthMm: s.lengthMm, qty: s.qty };
    if (sk === keepKey && s.lengthMm === KEEP.lengthMm && keepLeft > 0) {
      const k = Math.min(keepLeft, s.qty);
      keepLeft -= k;
      // Kept bars supply only OZ26826-003; with no such order they stay out.
      if (keepOrder) rows.push({ ...r, qty: k, ref: `Store #${s.id} (kept)`, onlyOrderId: keepOrder.id, onlyNote: KEEP.note });
      else notOffered.push({ ...base, Bars: k, Reason: `${KEEP.note} (order not found)` });
      if (s.qty > k) rows.push({ ...r, qty: s.qty - k });
      continue;
    }
    rows.push(r);
  }
  const pipeKey = norm(GI_PIPE.section);
  const pipeRow = store.find((s) => norm(s.sectionKey) === pipeKey && s.lengthMm === GI_PIPE.lengthMm);
  const PIPE_REF = `GI pipe 40 NB × ${GI_PIPE.lengthMm} (store ${GI_PIPE.location}, to be added)`;
  if (!pipeRow && !only) rows.push({ stockId: null, ref: PIPE_REF, source: 'NEW', sectionKey: pipeKey, section: GI_PIPE.section, lengthMm: GI_PIPE.lengthMm, qty: GI_PIPE.qty });

  const res = matchStock(demand, rows, c.subs, { kerfMm: st.kerfMm, endAllowanceMm: st.endAllowanceMm, minOffcutMm: st.minOffcutMm, maxScrapPct: c.maxScrapPct });
  const dKey = new Map(demand.map((d) => [d.key, d]));

  // ---------------------------------------------------------------- per indent line
  const perLine: Row[] = [];
  const toBuy = new Map<string, { sectionKey: string; section: string; barLengthMm: number; bars: number; kg: number; lines: number }>();
  const balanceOf = new Map<number, { markNo: string; lengthMm: number; qty: number }[]>();
  for (const l of c.lines) {
    if (!l.live || l.indentStatus === 'LEGACY') continue;
    const req = l.pieces.reduce((a, p) => a + p.pcs, 0);
    const open = [...l.open.values()].reduce((a, n) => a + Math.max(0, n), 0);
    if (!open) continue;
    let off = 0;
    let free = 0;
    const bal: { markNo: string; lengthMm: number; qty: number }[] = [];
    for (const [mk, n] of l.open) {
      if (n <= 0) continue;
      const [mark, len] = mk.split('|');
      const s = res.supplied.get(`${l.id}|${mark}|${len}`) ?? { OFFCUT: 0, FREE: 0, NEW: 0 };
      off += s.OFFCUT;
      free += s.FREE + s.NEW;
      bal.push({ markNo: mark, lengthMm: Number(len), qty: n - s.OFFCUT - s.FREE - s.NEW });
    }
    balanceOf.set(l.id, bal);
    const balPcs = bal.reduce((a, p) => a + p.qty, 0);
    const bars = barsToBuy(bal, l.barLengthMm, { kerfMm: st.kerfMm, endAllowanceMm: st.endAllowanceMm, nestPlusMm: st.nestPlusMm });
    const kg = barKg(bars, l.barLengthMm, l.kgPerM) ?? 0;
    perLine.push({
      Order: l.poNumber, Indent: l.indentNo, 'Indent status': l.indentStatus, Line: l.id, Mark: [...new Set(l.pieces.map((p) => p.markNo))].join(', ') || l.forMark || '–', Section: l.section,
      'Cut length mm': [...new Set(l.pieces.map((p) => p.lengthMm))].join(', '), 'Bar mm': l.barLengthMm, 'Line bars': l.bars, 'Line kg': r3(l.wtKg),
      'PO coverage': l.coverage.basis, 'Required pcs': req, 'Open pcs (not on PO)': open, 'From offcut pcs': off, 'From free stock pcs': free,
      'BALANCE TO BUY pcs': balPcs, 'BALANCE bars': bars, 'BALANCE kg': kg, Note: [...(stockDemandLine(l.indentStatus) ? [] : [DRAFT_NOT_OFFERED]), ...l.note].join('; '),
    });
    if (bars > 0) {
      const k = `${l.sectionKey}|${l.barLengthMm}`;
      const g = toBuy.get(k) ?? { sectionKey: l.sectionKey, section: l.section, barLengthMm: l.barLengthMm, bars: 0, kg: 0, lines: 0 };
      g.bars += bars;
      g.kg += kg;
      g.lines++;
      toBuy.set(k, g);
    }
  }
  // Legacy lines planned for a live order (no Draft / Issued indent of the section) are in demand: their balance too.
  const legacy: Row[] = c.lines.filter((l) => l.indentStatus === 'LEGACY').map((l) => {
    const d = legacyDecision(l, c);
    const sup = [...l.open.keys()].reduce((a, mk) => {
      const [mark, len] = mk.split('|');
      const s = res.supplied.get(`${l.id}|${mark}|${len}`);
      return a + (s ? s.OFFCUT + s.FREE + s.NEW : 0);
    }, 0);
    return { Order: l.poNumber, 'Order live': l.live ? 'yes' : 'no', Indent: l.indentNo, Line: l.id, Mark: l.forMark ?? '', Section: l.section, 'Bar mm': l.barLengthMm, Bars: l.bars, Kg: r3(l.wtKg), 'PO coverage': l.coverage.basis, 'Open pcs': [...l.open.values()].reduce((a, n) => a + Math.max(0, n), 0), Decision: d.why, 'From stock pcs': sup };
  });

  // ---------------------------------------------------------------- final indent to buy + supplier split
  const { routeWithSplit } = await import('@/lib/planning/supplierRouting');
  const quotes = st.rmRouteSupplier.trim()
    ? (await prisma.costRate.findMany({ where: { kind: 'RM_RATE', rateType: 'QUOTE', supplier: { not: null } } })).map((x) => ({ id: x.id, kind: x.kind, rateType: x.rateType, supplier: x.supplier, subject: x.subject, value: Number(x.value), effectiveFrom: x.effectiveFrom.toISOString().slice(0, 10) }))
    : [];
  const groups = [...toBuy.values()].sort((a, b) => a.sectionKey.localeCompare(b.sectionKey) || a.barLengthMm - b.barLengthMm);
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const routed = routeWithSplit(groups.map((g) => ({ sectionKey: g.sectionKey, wtKg: g.kg })), quotes, { routeSupplier: st.rmRouteSupplier, localPurchaser: st.rmLocalPurchaser, blockedSuppliers: st.rmBlockedSuppliers }, { splitMinKg: st.rmSplitMinKg, smallLotPurchaser: st.rmSmallLotPurchaser }, today).routed;
  const blocked = st.rmBlockedSuppliers.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean).join(' / ') || 'Sanjay Steel';
  const colRoute = `${st.rmRouteSupplier} MT`;
  const colLocal = `Local ${st.rmLocalPurchaser} MT`;
  const colSmall = `Small lot ${st.rmSmallLotPurchaser} MT`;
  const colBlocked = `${blocked} MT (blocked – never ordered)`;
  const finalIndent: Row[] = groups.map((g, i) => {
    const o = routed[i];
    const mt = r3(g.kg / 1000);
    const who = o.kind === 'SUPPLIER' ? 'route' : o.kind === 'LOCAL_PURCHASE' ? (o.name === st.rmSmallLotPurchaser ? 'small' : 'local') : o.kind === 'HELD' ? 'held' : 'none';
    return {
      Section: g.section, 'Bar length mm': g.barLengthMm, Bars: g.bars, MT: mt, 'Indent lines': g.lines,
      [colRoute]: who === 'route' ? mt : '', [colLocal]: who === 'local' ? mt : '', [colSmall]: who === 'small' ? mt : '', 'Held – below split MT': who === 'held' ? mt : '', [colBlocked]: '',
      Routing: o.kind === 'NOT_ORDERED' ? 'not routed' : `${o.kind}${o.name ? ` – ${o.name}` : ''}${o.note ? ` (${o.note})` : ''}`,
    };
  });
  const bySection = new Map<string, { bars: number; kg: number }>();
  for (const g of groups) {
    const s = bySection.get(g.section) ?? { bars: 0, kg: 0 };
    s.bars += g.bars;
    s.kg += g.kg;
    bySection.set(g.section, s);
  }

  // ---------------------------------------------------------------- stock used / options / left / substitutions
  const reqs = requestsOf(res.uses);
  const raise = only ? reqs.filter((q) => q.orderId === only) : reqs;
  const stockUsed: Row[] = [];
  for (const u of res.uses) {
    const kgm = c.kgpm.get(u.sectionKey) ?? null;
    for (const [k, pcs] of Object.entries(u.pieces)) {
      const d = dKey.get(k);
      stockUsed.push({
        Stock: u.ref, Source: u.source === 'OFFCUT' ? 'Offcut' : u.source === 'FREE' ? 'Free stock' : 'To be added', Section: u.section, 'Stock length mm': u.stockLengthMm, 'Bars used': u.bars,
        Order: u.poNumber, Indent: d?.indentNo ?? '', Mark: d?.markNo ?? '', 'Cut length mm': d?.lengthMm ?? '', Pcs: pcs, 'Pcs kg': d && kgm ? r3((pcs * d.lengthMm * kgm) / 1000) : '',
        'Bar pattern': u.cuts.map((x) => `${x.lengthMm} [${x.markNo}]`).join(' + '), 'Remnant mm / bar': u.remnantMm, 'Remnant to': u.remnantTo === 'OFFCUT_STORE' ? 'Offcut store' : u.remnantTo === 'SCRAP' ? 'Scrap' : '–',
        'Scrap mm / bar': u.scrapMm, 'Scrap %': u.scrapPct, Substitution: u.substitution ?? '',
      });
    }
  }
  const options: Row[] = res.options.map((o) => ({ Stock: o.ref, Section: o.section, 'Stock length mm': o.stockLengthMm, 'Bars left': o.barsLeft, 'Best order': o.poNumber, 'Bar pattern': o.cuts.map((x) => `${x.lengthMm} [${x.markNo}]`).join(' + '), 'Scrap %': o.scrapPct, Limit: `${c.maxScrapPct} %`, Substitution: o.substitution ?? '' }));
  const cutPieces = await prisma.cutPieceStock.findMany({ where: { active: true, pcs: { gt: 0 } } }).catch(() => []);
  const left: Row[] = [
    ...res.left.map((x) => ({ Stock: x.ref, Source: x.source, Section: x.section, 'Length mm': x.lengthMm, 'Bars left': x.barsLeft, Kg: kgOf(x.sectionKey, x.lengthMm, x.barsLeft), Reason: x.reason })),
    ...notOffered.map((x) => ({ Stock: `Store ${x.Store}`, Source: 'Not offered', Section: x.Section, 'Length mm': x['Length mm'], 'Bars left': x.Bars, Kg: x.Kg, Reason: x.Reason })),
    ...cutPieces.map((p) => ({ Stock: `Cut piece #${p.id}`, Source: 'Cut piece', Section: p.sectionLabel ?? p.sectionKey, 'Length mm': p.lengthMm, 'Bars left': p.pcs, Kg: kgOf(norm(p.sectionKey), p.lengthMm, p.pcs), Reason: `Cut piece${p.markNo ? ` (${p.markNo})` : ''} – not in this job (assign from the Stock page)` })),
  ].sort((a, b) => Number(b.Kg ?? 0) - Number(a.Kg ?? 0));
  const subsUsed: Row[] = res.uses.filter((u) => u.substitution).map((u) => ({ Stock: u.ref, Order: u.poNumber, 'Bars used': u.bars, Substitution: u.substitution, Pcs: Object.values(u.pieces).reduce((a, n) => a + n, 0) }));

  // ---------------------------------------------------------------- apply: GI pipe row + requests
  const applied: Row[] = [];
  if (apply) {
    const au = { id: user!.id, name: user!.name, username: 'maintenance', role: 'Admin' } as AuthUser;
    let pipeId: number | null = pipeRow?.id ?? null;
    if (!pipeRow && !only) {
      const r = await prisma.rmStoreStock.create({ data: { section: GI_PIPE.section, sectionKey: pipeKey, lengthMm: GI_PIPE.lengthMm, qty: GI_PIPE.qty, kind: 'FULL', location: GI_PIPE.location, note: `Added by ${STOCK_JOB_TAG} (Puja 09-12-2026) – store ${GI_PIPE.location}`, createdByName: user!.name, updatedByName: user!.name } });
      await prisma.editLog.create({ data: { tableName: 'rm_store_stock', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `${GI_PIPE.section} ${GI_PIPE.lengthMm} mm × ${GI_PIPE.qty}, store ${GI_PIPE.location} (free stock, ${STOCK_JOB_TAG})`, userId: user!.id, userName: user!.name } });
      pipeId = r.id;
      applied.push({ Action: 'GI pipe store row added', Stock: `#${r.id}`, Result: `${GI_PIPE.qty} pcs × ${GI_PIPE.lengthMm} mm at store ${GI_PIPE.location}` });
    }
    const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
    for (const q of raise) {
      const stockId = q.stockId ?? (q.ref === PIPE_REF ? pipeId : null);
      const u0 = q.uses[0];
      const pcs = Object.values(q.pieces).reduce((a, n) => a + n, 0);
      const scrap = Math.max(...q.uses.map((u) => u.scrapPct));
      const lines = Object.entries(q.pieces).map(([k, n]) => {
        const d = dKey.get(k)!;
        return { lineId: d.lineId, indentNo: d.indentNo, markNo: d.markNo, lengthMm: d.lengthMm, pcs: n };
      });
      const subst = q.uses.find((u) => u.substitution)?.substitution ?? null;
      try {
        if (!stockId) throw new Error('stock row not found');
        const r = await createApprovalRequest(
          {
            type: 'STOCK_ASSIGN',
            orderId: q.orderId,
            reason: `${opts.reasonPrefix ? `${opts.reasonPrefix} ` : ''}Stock to indents (Puja 09-12-2026): ${u0.section} ${u0.stockLengthMm} mm × ${q.bars} for ${q.poNumber} – ${pcs} pcs (${lines.map((l) => `${l.markNo} ${l.lengthMm}×${l.pcs}`).join(', ')}), scrap up to ${scrap} %${subst ? `, substitution ${subst}` : ''}. Indent reduced after approval (${BALANCE_JOB_TAG}).`.slice(0, 1000),
            payload: { source: 'STORE_OFFCUT', stockId, fromIndent: null, pcs: q.bars, section: u0.section, lengthMm: u0.stockLengthMm, poNumber: q.poNumber, piecesPerBar: Math.max(1, Math.round(pcs / q.bars)), scrapPct: scrap, job: STOCK_JOB_TAG, lines, substitution: subst, ...(opts.payloadExtra ?? {}) },
          },
          au,
        );
        applied.push({ Action: 'Stock-assign request', Stock: q.ref, Order: q.poNumber, Bars: q.bars, Pcs: pcs, Result: `request #${r.id} ${'auto' in r && r.auto ? '– auto-approved (rule), in Puja\'s review' : `(pending Puja${'rule' in r && r.rule ? ` – ${r.rule}` : ''})`}` });
      } catch (e) {
        applied.push({ Action: 'Stock-assign request', Stock: q.ref, Order: q.poNumber, Bars: q.bars, Pcs: pcs, Result: `NOT raised: ${(e as Error).message}` });
      }
    }
  }

  const sumKg = (xs: Row[], k: string) => r3(xs.reduce((a, x) => a + (Number(x[k]) || 0), 0));
  const usedBars = res.uses.reduce((a, u) => a + u.bars, 0);
  const report: JobReport = {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – stock-assign requests raised (pending Puja), indents / POs unchanged' : 'Dry run – report only' },
      { Item: 'Open demand (indent lines of live orders not on a PO)', Value: `${perLine.length} lines, ${demand.reduce((a, d) => a + d.pcs, 0)} pcs` },
      { Item: 'PO coverage rule', Value: 'PO no. on the line (app / Tally / mail PO incl. R-PO-138 + amendments) at ordered bars; ordered / local purchase marked by a person; From stock; purchase desk closed / received; bars received; ERP PO kg of the CIND indent. Routed by rule only / Held / Quote awaited / Not ordered = open' },
      { Item: 'Stock offered', Value: `${rows.length} rows (offcuts first, then free stock${pipeRow ? '' : ', then the GI pipe to be added'}); ${notOffered.length} rows not offered (reserved / on hold / pending request / kept)` },
      { Item: 'Stock bars used', Value: `${usedBars} bars in ${reqs.length} stock row → order request(s)` },
      ...(only ? [{ Item: 'Requests for this order only', Value: `${raise.length} of ${reqs.length} (order #${only}; uses that fell to other orders are not raised)` }] : []),
      { Item: 'Options not taken (scrap above limit)', Value: `${options.length} (limit ${c.maxScrapPct} % – plan_settings.stock_match_max_scrap_pct)` },
      { Item: 'Final indent to buy', Value: `${groups.reduce((a, g) => a + g.bars, 0)} bars, ${r3(groups.reduce((a, g) => a + g.kg, 0) / 1000)} MT` },
      ...[...bySection].map(([s, v]) => ({ Item: `  to buy – ${s}`, Value: `${v.bars} bars, ${r3(v.kg / 1000)} MT` })),
      { Item: 'Substitutions', Value: `${c.subsNote}; used on ${subsUsed.length} row(s)` },
      { Item: 'Kept stock', Value: `${KEEP.sectionText} ${KEEP.lengthMm} × ${KEEP.bars}: ${KEEP.note}${keepOrder ? '' : ' – order OZ26826-003 not found, kept out'}` },
      { Item: 'GI pipe 40 NB × 1200', Value: pipeRow ? `already store row #${pipeRow.id} (${pipeRow.qty} pcs)` : apply ? 'added as free stock (store Q)' : 'to be added on apply (248 pcs, store Q)' },
      { Item: 'Legacy indents', Value: `${legacy.length} lines listed; planned only for a live order with open pieces and no Draft / Issued indent of the section` },
      { Item: blocked, Value: 'Blocked supplier – never ordered (column kept empty)' },
      { Item: 'Scrap rule', Value: `left-over ≥ ${st.minOffcutMm} mm back to the offcut store, shorter = scrap; kerf ${st.kerfMm} mm; end allowance ${st.endAllowanceMm} mm` },
      { Item: 'Unused stock kg (offered rows)', Value: sumKg(left.filter((x) => x.Source !== 'Not offered' && x.Source !== 'Cut piece'), 'Kg') },
    ],
    'Per indent line': perLine,
    'Final indent to buy': finalIndent,
    'Stock used': stockUsed,
    'Options not taken': options,
    'Stock left unused': left,
    'Substitutions used': subsUsed,
    'Legacy indent lines': legacy,
  };
  if (apply) report.Applied = applied;
  return report;
}

// ======================================================================== INDENT_BALANCE_0912
export async function runIndentBalance(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const c = await load();
  const { prisma, st } = c;
  const reqs = await prisma.$queryRawUnsafe<{ id: number; status: string; order_id: number | null; payload: Row }[]>(
    `SELECT id, status, order_id, payload FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND payload->>'job' = $1 ORDER BY id`,
    STOCK_JOB_TAG,
  );
  const fromStock = new Map<number, Map<string, number>>();
  const reqOf = new Map<number, number[]>();
  for (const r of reqs.filter((x) => x.status === 'APPROVED')) {
    for (const l of (Array.isArray(r.payload.lines) ? r.payload.lines : []) as Row[]) {
      const id = Number(l.lineId);
      const k = `${up(l.markNo)}|${Number(l.lengthMm)}`;
      const m = fromStock.get(id) ?? new Map<string, number>();
      m.set(k, (m.get(k) ?? 0) + (Number(l.pcs) || 0));
      fromStock.set(id, m);
      reqOf.set(id, [...(reqOf.get(id) ?? []), r.id]);
    }
  }
  const balance: Row[] = [];
  const amend: Row[] = [];
  const applied: Row[] = [];
  for (const l of c.lines.filter((x) => fromStock.has(x.id))) {
    const fs = fromStock.get(l.id)!;
    // Balance on the line's own pieces (all of them – a line ordered meanwhile is an amendment).
    const bal: { markNo: string; lengthMm: number; qty: number }[] = [];
    let stockPcs = 0;
    for (const p of l.pieces) {
      const k = `${up(p.markNo)}|${p.lengthMm}`;
      const b = lineBalance(p.pcs, fs.get(k) ?? 0);
      fs.set(k, (fs.get(k) ?? 0) - b.fromStock);
      stockPcs += b.fromStock;
      bal.push({ markNo: p.markNo, lengthMm: p.lengthMm, qty: b.balance });
    }
    const balPcs = bal.reduce((a, p) => a + p.qty, 0);
    const needBars = barsToBuy(bal, l.barLengthMm, { kerfMm: st.kerfMm, endAllowanceMm: st.endAllowanceMm, nestPlusMm: st.nestPlusMm });
    const onPo = l.coverage.fraction > 0;
    const legacy = l.indentStatus === 'LEGACY';
    // Only DRAFT lines are reduced (Puja 09-12-2026); an ISSUED line with no PO yet is listed for a manual amendment.
    const issuedNoPo = !onPo && l.indentStatus === 'ISSUED' && needBars < l.bars;
    const action = legacy ? 'Legacy – record only, not changed' : onPo ? 'PO amendment (listed only)' : issuedNoPo ? `Issued indent – amend by hand to ${needBars} bars (not changed)` : needBars < l.bars ? (needBars === 0 ? 'Line from stock (no purchase)' : `Reduce to ${needBars} bars`) : 'No change';
    balance.push({ Order: l.poNumber, Indent: l.indentNo, 'Indent status': l.indentStatus, Line: l.id, Section: l.section, 'Bar mm': l.barLengthMm, 'Line bars': l.bars, 'Pcs': l.pieces.reduce((a, p) => a + p.pcs, 0), 'From stock pcs (approved)': stockPcs, 'Balance pcs': balPcs, 'Balance bars': needBars, 'Balance kg': barKg(needBars, l.barLengthMm, l.kgPerM) ?? '', 'PO coverage': l.coverage.basis, Requests: (reqOf.get(l.id) ?? []).map((x) => `#${x}`).join(', '), Action: action });
    if (legacy) continue;
    if (onPo) {
      const ordered = l.orderedBars ?? l.bars + l.bufferBars;
      amend.push({ Supplier: l.orderedToName ?? '–', 'PO no.': l.orderRef ?? l.coverage.basis, Order: l.poNumber, Indent: l.indentNo, Line: l.id, Section: l.section, 'Bar mm': l.barLengthMm, 'Ordered bars': ordered, 'Needed bars': needBars, 'Bars to cancel': Math.max(0, ordered - needBars), Action: needBars === 0 ? 'Cancel the line' : ordered > needBars ? `Reduce to ${needBars} bars` : 'No change', Note: 'Listed only – amend with the supplier (no mail from the app)' });
      continue;
    }
    if (issuedNoPo) {
      amend.push({ Supplier: l.orderedToName ?? '–', 'PO no.': '– (issued, no PO yet)', Order: l.poNumber, Indent: l.indentNo, Line: l.id, Section: l.section, 'Bar mm': l.barLengthMm, 'Ordered bars': l.bars, 'Needed bars': needBars, 'Bars to cancel': l.bars - needBars, Action: needBars === 0 ? 'Remove the line from the issued indent' : `Reduce to ${needBars} bars`, Note: 'Issued indent – not changed by the job; amend by hand' });
      continue;
    }
    if (!apply || needBars >= l.bars) continue;
    const ids = (reqOf.get(l.id) ?? []).map((x) => `#${x}`).join(', ');
    const note = `${l.orderNote ? `${l.orderNote} · ` : ''}${BALANCE_JOB_TAG}: ${stockPcs} pcs from stock (approved ${ids})`.slice(0, 1000);
    const data =
      needBars === 0
        ? { orderedToKind: 'STOCK', orderNote: note }
        : { bars: needBars, wtKg: barKg(needBars + l.bufferBars, l.barLengthMm, l.kgPerM) ?? l.wtKg, orderNote: note };
    await prisma.$transaction(async (tx) => {
      await tx.rmIndentLine.update({ where: { id: l.id }, data });
      await tx.editLog.create({ data: { tableName: 'rm_indent_lines', recordId: l.id, fieldName: needBars === 0 ? 'ordered_to_kind' : 'bars', oldValue: needBars === 0 ? l.orderedToKind : String(l.bars), newValue: `${needBars === 0 ? 'STOCK' : needBars} – ${BALANCE_JOB_TAG} (stock-assign ${ids} approved)`, userId: user!.id, userName: user!.name } });
    });
    applied.push({ Indent: l.indentNo, Line: l.id, Section: l.section, 'Old bars': l.bars, 'New bars': needBars, Result: needBars === 0 ? 'From stock (no purchase)' : 'Reduced' });
  }
  const report: JobReport = {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – Draft lines reduced (edit_logs); issued and PO lines listed only' : 'Dry run – report only' },
      { Item: 'Requests of STOCK_TO_INDENTS_0912', Value: `${reqs.length}: ${['APPROVED', 'PENDING', 'REJECTED'].map((s) => `${reqs.filter((r) => r.status === s).length} ${s.toLowerCase()}`).join(', ')}` },
      { Item: 'Indent lines with approved stock', Value: balance.length },
      { Item: 'PO amendments needed', Value: amend.filter((a) => a.Action !== 'No change').length },
      { Item: 'Suppliers', Value: 'Never mailed by this job' },
    ],
    'New balance per line': balance,
    'PO amendments needed': amend.sort((a, b) => String(a.Supplier).localeCompare(String(b.Supplier)) || String(a['PO no.']).localeCompare(String(b['PO no.']))),
    'Requests not approved': reqs.filter((r) => r.status !== 'APPROVED').map((r) => ({ Request: `#${r.id}`, Status: r.status, Order: r.payload.poNumber ?? r.order_id, Stock: r.payload.stockId, Bars: r.payload.pcs })),
  };
  if (apply) report.Applied = applied;
  return report;
}
