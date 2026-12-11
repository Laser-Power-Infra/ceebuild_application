// INDENT_ALL_OPEN_1112 (Puja 11-12-2026: "populate indent against all open orders"). For every open order (live, BOM
// present, not LEGACY-only – rules in src/lib/rm/indentAllOpen.ts):
//  - no primary indent  -> the DRAFT primary indent is made by the order's RM Indent tab "Generate"
//                          (generateIndentStockFirst + the indent auto-approve, as generateIndentAction): stock first
//                          (rule 224 / 237 – matched stock netted and stored as proposed, allocated only on issue),
//                          already cut / supplied pieces netted (rule 233 / 235), supply-hold / scope-removed /
//                          client-supply / bought-out lines left out (rule 228). Never issued. BOM not validated
//                          (Puja 11-12-2026 "Draft indent from draft BOM") -> "Generate (draft BOM)": the same Generate
//                          planned on the draft BOM – marked "BOM not validated – draft indent from the draft BOM, not
//                          issuable", refused on Issue, made again when the BOM is ✓ Correct (confirmBom hook).
//  - DRAFT primary      -> unchanged (listed); box refresh=yes: generated again with the same function when nobody
//                          worked on it by hand (draftEditReasons), then the old draft is deleted with deleteIndent
//                          (the Admin's Delete draft); else "draft edited – not refreshed" with the reasons. A draft
//                          planned on the draft BOM whose BOM is ✓ Correct now -> made again with the validation hook's
//                          own function (remakeDraftBomIndents), the old draft cancelled.
//  - ISSUED primary     -> unchanged (listed). No BOM -> "No BOM – BOM needed".
// Dry run = per order what apply does + the piece balance (required = from stock + already cut + to buy) and the bars to
// buy; nothing written. Apply writes through the same functions (edit_logs as they do) as system:maint#<run>. Undo: the
// run's drafts go, refreshed drafts come back from the run's copy, drafts it cancelled (made again) are drafts again,
// held lines the purchase split released go back to Held.
import type { Client } from 'pg';
import type { AuthUser } from '@/lib/auth/server';
import type { BalanceRow } from '@/lib/rm/alreadyCut';
import type { PlanLineIn } from '@/lib/rm/indentAllOpen';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

export const INDENT_ALL_OPEN_LABEL =
  'RM indent against every open order (Puja 11-12-2026: "populate indent against all open orders"): every live order (not cancelled / superseded / short-closed / closed / supply history / fully supplied, not LEGACY-only) with a BOM and NO primary indent gets its DRAFT primary indent through the RM Indent tab\'s Generate (stock first – matched stock netted, allocated only on issue; already cut / supplied pieces netted; supply hold / scope removed / client supply left out; Generate waits while a stock allocation is pending for Puja – the reason is listed). Never issued. BOM not validated (Puja 11-12-2026 "Draft indent from draft BOM") = "Generate (draft BOM)": the draft is planned on the draft BOM, marked "BOM not validated – draft indent from the draft BOM, not issuable" – Issue refuses it and it is made again automatically when the BOM is marked ✓ Correct; a draft planned on the draft BOM whose BOM is ✓ Correct now is made again here the same way (old draft cancelled). Orders with a DRAFT or ISSUED primary indent are listed unchanged; no BOM = "No BOM – BOM needed". Box refresh=yes: a draft nobody worked on by hand (no Fix line / line change / Ordered to by a person / line accepted or corrected by hand / BOM line fix since / RM received) is generated again with the same function and the old draft deleted; else "draft edited – not refreshed". Dry run = per order PO no., BOM state, indent now, what apply does, lines (section, cut length, required / from stock / already cut / to buy pcs, kg) and bars to buy; totals. Undo: the run\'s drafts deleted, refreshed drafts restored from the run\'s copy, drafts it cancelled (made again) are drafts again.';

export const INDENT_ALL_OPEN_INPUT_HELP =
  'orders=<PO no>|<PO no> – only these orders (empty = every order); refresh=yes – a DRAFT primary indent nobody worked on by hand is generated again with the same function (old draft deleted, restored by Undo). Empty = generate only where an open order has no primary indent.';

type Row = Record<string, unknown>;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const TYPE_WORD: Record<string, string> = { CUSTOM: 'Custom length', STANDARD: 'Standard bar', OVERLENGTH: 'Over length (one piece)', STOCK: 'Store stock' };

interface OrderRaw {
  id: number;
  po_number: string;
  docket_no: string | null;
  cancel_status: string | null;
  status: string | null;
  replaced_by_po: string | null;
  bom_status: string | null;
}

interface PrimaryRow {
  id: number;
  orderId: number;
  indentNo: string;
  status: string;
  strategy: string;
  bomUploadId: number | null;
  createdAt: Date;
  settings: unknown;
  _count: { lines: number };
}

/** What the run got for one order from the generation (dry run: the plan; apply: the saved draft). */
interface Outcome {
  result: string;
  indentNo: string | null;
  lines: PlanLineIn[];
  balance: BalanceRow[];
  warnings: string[];
}

export async function runIndentAllOpen1112(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const { ORDER_STATS, STATUS_SQL } = await import('@/modules/orders/server/query');
  const { CLOSED_STATUSES } = await import('@/modules/orders/columns');
  const L = await import('@/lib/rm/indentAllOpen');
  const { DRAFT_BOM_INDENT_NOTE, isDraftBomIndent } = await import('@/lib/drawingCapture/autoRead');
  const opts = L.parseIndentAllOpenInput(ctx.input);
  const au = (user ? { id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } : { id: 0, name: 'Maintenance (dry run)', username: 'maintenance', role: 'Admin' }) as unknown as AuthUser;

  // The RM Indent tab's own functions: Generate (stock first), its step-1 preview, Delete draft, the indent detail; the
  // BOM validation hook's re-make of a draft planned on the draft BOM.
  const { stockFirstDryRun, generateIndentStockFirst } = await import('@/modules/rm/server/stockFirst');
  const { deleteIndent, listOrderIndents } = await import('@/modules/rm/server/indents');
  const { remakeDraftBomIndents } = await import('@/modules/rm/server/draftBomIndent');

  // ---------------------------------------------------------------- helpers (closures over prisma / au)

  /**
   * How the order's draft is made: plain Generate (✓ Correct BOM), Generate from the draft BOM (BOM not validated –
   * not issuable), or the re-make of a draft planned on the draft BOM now that the BOM is ✓ Correct (old draft cancelled).
   */
  type How = { old: PrimaryRow | null; draftBom: boolean; remake: boolean };

  /** Dry run: the Generate window's step 1 + the plan (nothing saved). */
  async function previewFor(orderId: number, strategy: 'MIXED' | 'STANDARD', how: How): Promise<Outcome> {
    const { old } = how;
    const { preview: p, plan, allFromStock } = await stockFirstDryRun(orderId, strategy, au, how.draftBom ? { draftBom: true } : {});
    const lines: PlanLineIn[] = (plan?.lines ?? []).map((l) => ({ ...l }));
    const balance = p.balance ?? [];
    const repl = old ? (how.remake ? ` from the ✓ Correct BOM (replaces ${old.indentNo} planned on the draft BOM – cancelled)` : ` (replaces draft ${old.indentNo})`) : '';
    const what = how.draftBom ? `a draft from the DRAFT BOM (${DRAFT_BOM_INDENT_NOTE})` : 'a draft';
    const met = p.summary.pcs ? `; ${p.summary.pcs} pcs of ${p.summary.marks} mark(s) met from stock – proposed, allocated on issue` : '';
    if (p.block) return { result: `Would not generate – ${p.block}`, indentNo: null, lines: [], balance, warnings: [] };
    if (plan) {
      const b = L.buyTotals(lines);
      return { result: `Would generate ${what}${repl}: ${b.bars} bars / ${r3(b.kg / 1000)} MT to buy${met}`, indentNo: '(new draft)', lines, balance, warnings: plan.warnings };
    }
    if (allFromStock && p.summary.pcs) return { result: `Would generate ${what} without bar lines${repl} – every piece met from stock (allocated on issue) or already cut${met}`, indentNo: '(new draft)', lines: [], balance, warnings: [] };
    if (allFromStock) return { result: `Would not generate – ${p.planNote ?? 'every piece covered from stock or already cut'}`, indentNo: null, lines: [], balance, warnings: [] };
    return { result: `Would not generate – ${p.planNote ?? 'cannot be planned'}`, indentNo: null, lines: [], balance, warnings: [] };
  }

  /**
   * Apply: Generate (same function as the button); a refresh deletes the old draft only after the new one is saved; a
   * re-make runs the BOM validation hook's function (the old draft cancelled only after the new one is saved).
   */
  async function generateFor(orderId: number, strategy: 'MIXED' | 'STANDARD', how: How): Promise<Outcome> {
    const { old } = how;
    let indent: { id: number; indentNo: string } | null;
    let note: string;
    if (how.remake) {
      const r = await remakeDraftBomIndents(orderId, au, { why: L.INDENT_ALL_OPEN_JOB, afterGenerate: false });
      if (!r.indent) return { result: `Not made again – ${r.note}`, indentNo: null, lines: [], balance: [], warnings: [] };
      indent = r.indent;
      note = `${r.note} (Undo: the old draft is a draft again)`;
    } else {
      const remarks = `${L.INDENT_ALL_OPEN_JOB} (Puja 11-12-2026: populate indent against all open orders)${old ? ` – replaces draft ${old.indentNo} (refresh)` : ''}`;
      const r = await generateIndentStockFirst(orderId, strategy, remarks, au, how.draftBom ? { draftBom: true } : {});
      if (!r.indent) return { result: `Not generated – ${r.message}${old ? ` (draft ${old.indentNo} unchanged)` : ''}`, indentNo: null, lines: [], balance: [], warnings: [] };
      indent = r.indent;
      note = r.message;
      if (old) {
        try {
          await deleteIndent(old.id, au);
          note += ` Old draft ${old.indentNo} deleted (restored by Undo).`;
        } catch (e) {
          note += ` Old draft ${old.indentNo} NOT deleted: ${(e as Error).message} – delete it on Order › RM indent.`;
        }
      }
    }
    const d = (await listOrderIndents(orderId, false)).find((x) => x.id === indent.id);
    return {
      result: note,
      indentNo: indent.indentNo,
      lines: (d?.lines ?? []).map((l) => ({ sectionKey: l.sectionKey, sectionLabel: l.sectionLabel, barLengthMm: l.barLengthMm, lineType: l.lineType, forMark: l.forMark, bars: l.bars, bufferBars: l.bufferBars, wtKg: l.wtKg })),
      balance: d?.summary.balance ?? [],
      warnings: d?.warnings ?? [],
    };
  }

  /** Why each draft counts as worked on by hand (draftEditReasons); empty list = untouched. */
  async function loadDraftEdits(ds: PrimaryRow[]): Promise<Map<number, string[]>> {
    const outMap = new Map<number, string[]>();
    if (!ds.length) return outMap;
    const { AUTO_BY } = await import('@/modules/drawingmap/server/autoApprove');
    const draftIds = ds.map((d) => d.id);
    const lines = await prisma.rmIndentLine.findMany({ where: { indentId: { in: draftIds } }, select: { id: true, indentId: true, orderedToKind: true, orderedByName: true } });
    const lineIndent = new Map(lines.map((l) => [l.id, l.indentId]));
    const logs = await prisma.editLog.findMany({
      where: { OR: [{ tableName: 'rm_indents', recordId: { in: draftIds } }, ...(lines.length ? [{ tableName: 'rm_indent_lines', recordId: { in: lines.map((l) => l.id) } }] : [])] },
      select: { tableName: true, recordId: true, fieldName: true, userName: true },
    });
    const uploads = [...new Set(ds.map((d) => d.bomUploadId).filter((x): x is number => !!x))];
    const vals = uploads.length ? await prisma.partValidation.findMany({ where: { bomUploadId: { in: uploads } }, select: { bomUploadId: true, status: true, validatedByName: true } }) : [];
    const fixes = await prisma.bomLineFix.findMany({ where: { orderId: { in: [...new Set(ds.map((d) => d.orderId))] } }, select: { orderId: true, kind: true, byName: true, createdAt: true } });
    const has = async (t: string) => !!(await prisma.$queryRawUnsafe<{ t: string | null }[]>(`SELECT to_regclass($1)::text AS t`, t))[0]?.t;
    const col = async (t: string, c: string) => ((await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`, t, c))[0]?.n ?? 0) > 0;
    const [lotsCol, proposals, regCol] = await Promise.all([col('rm_receipt_lots', 'indent_line_id'), has('purchase_proposals'), col('register_lines', 'app_indent_line_id')]);
    const use = await prisma.$queryRawUnsafe<{ id: number; receipts: number; lots: number; proposals: number; reg: number }[]>(
      `SELECT i.id,
         (SELECT count(*) FROM rm_receipts r WHERE r.indent_id = i.id)::int AS receipts,
         ${lotsCol ? '(SELECT count(*) FROM rm_receipt_lots l JOIN rm_indent_lines il ON il.id = l.indent_line_id WHERE il.indent_id = i.id)::int' : '0'} AS lots,
         ${proposals ? '(SELECT count(*) FROM purchase_proposals p WHERE p.rm_indent_id = i.id)::int' : '0'} AS proposals,
         ${regCol ? '(SELECT count(*) FROM register_lines g JOIN rm_indent_lines il ON il.id = g.app_indent_line_id WHERE il.indent_id = i.id)::int' : '0'} AS reg
       FROM rm_indents i WHERE i.id = ANY($1::int[])`,
      draftIds,
    );
    const useOf = new Map(use.map((u) => [Number(u.id), u]));
    for (const d of ds) {
      const u = useOf.get(d.id);
      const reasons = L.draftEditReasons({
        logs: logs
          .filter((g) => (g.tableName === 'rm_indents' && g.recordId === d.id) || (g.tableName === 'rm_indent_lines' && lineIndent.get(g.recordId) === d.id))
          .map((g) => ({ table: g.tableName, field: g.fieldName, user: g.userName })),
        lines: lines.filter((l) => l.indentId === d.id),
        handValidations: vals.filter((v) => v.bomUploadId === d.bomUploadId && v.validatedByName !== AUTO_BY).map((v) => ({ status: v.status, byName: v.validatedByName })),
        fixes: fixes.filter((f) => f.orderId === d.orderId && f.createdAt >= d.createdAt).map((f) => ({ kind: f.kind, byName: f.byName })),
        receipts: Number(u?.receipts ?? 0),
        lots: Number(u?.lots ?? 0),
        proposals: Number(u?.proposals ?? 0),
      });
      if (Number(u?.reg ?? 0) > 0) reasons.push(`${u!.reg} register line(s) linked to its lines`);
      outMap.set(d.id, reasons);
    }
    return outMap;
  }

  // ---------------------------------------------------------------- orders, BOM state, primary indents
  const all = await prisma.$queryRaw<OrderRaw[]>(Prisma.sql`
    SELECT o.id, o.po_number, o.docket_no, o.cancel_status, ${STATUS_SQL} AS status,
      (SELECT r.po_number FROM orders r WHERE r.id = o.replaced_by_order_id) AS replaced_by_po,
      (SELECT u.status FROM bom_uploads u WHERE u.order_id = o.id ORDER BY u.id DESC LIMIT 1) AS bom_status
    FROM orders o ${ORDER_STATS}
    ORDER BY o.id`);
  const { picked, notFound } = L.pickOrders(
    all.map((o) => ({ ...o, id: Number(o.id), poNumber: o.po_number })),
    opts.pos,
  );
  const ids = picked.map((o) => o.id);
  const prim: PrimaryRow[] = ids.length
    ? await prisma.rmIndent.findMany({
        where: { orderId: { in: ids }, kind: 'PRIMARY' },
        select: { id: true, orderId: true, indentNo: true, status: true, strategy: true, bomUploadId: true, createdAt: true, settings: true, _count: { select: { lines: true } } },
        orderBy: { id: 'desc' },
      })
    : [];
  const primOf = new Map<number, PrimaryRow[]>();
  for (const p of prim) primOf.set(p.orderId, [...(primOf.get(p.orderId) ?? []), p]);
  // bomDraft = planned on a DRAFT BOM (the issue guard's own test) – never issued.
  const primIn = (orderId: number) => (primOf.get(orderId) ?? []).map((p) => ({ id: p.id, indentNo: p.indentNo, status: p.status, lines: p._count.lines, bomDraft: isDraftBomIndent(p.settings) }));

  // Latest draft of every order without an issued primary: is it worked on by hand? (shown always, read by refresh)
  const drafts = ids.flatMap((id) => {
    const ps = primOf.get(id) ?? [];
    if (ps.some((p) => p.status === 'ISSUED')) return [];
    const d = ps.find((p) => p.status === 'DRAFT');
    return d ? [d] : [];
  });
  const edits = await loadDraftEdits(drafts);

  // ---------------------------------------------------------------- per order
  const orderRows: Row[] = [];
  const notOpen: Row[] = [];
  const lineRows: Row[] = [];
  const barRows: Row[] = [];
  const warnRows: Row[] = [];
  const count: Record<string, number> = {};
  const generated: number[] = [];
  const t = { bars: 0, kg: 0, storeBars: 0, reqPcs: 0, stockPcs: 0, cutPcs: 0, buyPcs: 0, drafts: 0, draftBom: 0, notMade: 0 };
  for (const o of picked) {
    const primaries = primIn(o.id);
    const bomState = L.bomStateOf(o.bom_status);
    const draft = drafts.find((d) => d.orderId === o.id) ?? null;
    const draftEdits = draft ? (edits.get(draft.id) ?? []) : [];
    const dec = L.decideIndentAllOpen(
      { id: o.id, poNumber: o.po_number, cancelStatus: o.cancel_status, status: o.status, replacedByPo: o.replaced_by_po, bomState, primaries },
      { refresh: opts.refresh, draftEdits },
      CLOSED_STATUSES,
    );
    count[dec.action] = (count[dec.action] ?? 0) + 1;
    if (dec.action === 'NOT_OPEN') {
      notOpen.push({ 'PO no.': o.po_number, Docket: o.docket_no ?? '', 'Order status': o.status ?? '', BOM: L.BOM_STATE_LABEL[bomState], 'Indent now': L.indentNowText(primaries), Why: dec.why });
      continue;
    }
    const head: Row = {
      'PO no.': o.po_number,
      Docket: o.docket_no ?? '',
      'Order status': o.status ?? '',
      BOM: L.BOM_STATE_LABEL[bomState],
      'Indent now': L.indentNowText(primaries),
      Decision: L.ACTION_LABEL[dec.action],
      Why: dec.why,
    };
    const handNote = draft && dec.action !== 'DRAFT_EDITED' ? (draftEdits.length ? draftEdits.join('; ') : 'no – untouched (refresh=yes would generate it again)') : '';
    if (!L.GENERATING_ACTIONS.includes(dec.action)) {
      orderRows.push({ ...head, Result: dec.action === 'NO_BOM' ? 'no indent – upload / make the BOM first' : 'unchanged', 'Draft worked on by hand': handNote });
      continue;
    }
    // Generate from the draft BOM while it is not validated (new draft or refresh); a re-make plans on the ✓ Correct BOM.
    const how = {
      old: dec.action === 'REFRESH_DRAFT' || dec.action === 'REMAKE_VALIDATED' ? (draft ?? null) : null,
      draftBom: bomState === 'DRAFT' && (dec.action === 'GENERATE_DRAFT_BOM' || dec.action === 'REFRESH_DRAFT'),
      remake: dec.action === 'REMAKE_VALIDATED',
    };
    const strategy = how.old?.strategy === 'STANDARD' ? 'STANDARD' : 'MIXED';
    let out: Outcome;
    try {
      out = apply ? await generateFor(o.id, strategy, how) : await previewFor(o.id, strategy, how);
    } catch (e) {
      out = { result: `${apply ? 'Not generated' : 'Would not generate'} – ${(e as Error).message}`, indentNo: null, lines: [], balance: [], warnings: [] };
    }
    if (out.indentNo) {
      t.drafts++;
      if (how.draftBom) t.draftBom++;
      if (apply) generated.push(o.id);
    } else t.notMade++;
    const buy = L.buyTotals(out.lines);
    const bal = out.balance.reduce((s, b) => ({ req: s.req + b.requiredPcs, stock: s.stock + b.fromStockPcs, cut: s.cut + b.alreadyCutPcs, buy: s.buy + b.toBuyPcs }), { req: 0, stock: 0, cut: 0, buy: 0 });
    if (out.indentNo) {
      t.bars += buy.bars;
      t.kg += buy.kg;
      t.storeBars += buy.storeBars;
      t.reqPcs += bal.req;
      t.stockPcs += bal.stock;
      t.cutPcs += bal.cut;
      t.buyPcs += bal.buy;
    }
    orderRows.push({
      ...head,
      Result: out.result,
      'New indent': out.indentNo ?? '',
      'Bars to buy': out.indentNo ? buy.bars : '',
      'MT to buy': out.indentNo ? r3(buy.kg / 1000) : '',
      'Store bars used': out.indentNo ? buy.storeBars : '',
      'Pcs required': bal.req,
      'From stock pcs': bal.stock,
      'Already cut pcs': bal.cut,
      'To buy pcs': bal.buy,
      'Draft worked on by hand': handNote,
    });
    for (const b of out.balance)
      lineRows.push({
        'PO no.': o.po_number,
        Indent: out.indentNo ?? '(not made)',
        Section: b.sectionLabel || b.sectionKey,
        'Cut length mm': b.lengthMm,
        Marks: b.marks.join(', '),
        'Required pcs': b.requiredPcs,
        'From stock pcs': b.fromStockPcs,
        'Already cut pcs': b.alreadyCutPcs,
        'To buy pcs': b.toBuyPcs,
        'Required kg': r3(b.requiredKg),
        'From stock kg': r3(b.fromStockKg),
        'Already cut kg': r3(b.alreadyCutKg),
        'To buy kg': r3(b.toBuyKg),
      });
    for (const l of out.lines)
      barRows.push({
        'PO no.': o.po_number,
        Indent: out.indentNo ?? '',
        Section: l.sectionLabel || l.sectionKey,
        'Bar length mm': l.barLengthMm,
        Type: TYPE_WORD[l.lineType] ?? l.lineType,
        'For mark': l.forMark ?? '',
        Bars: l.bars,
        'Buffer bars': l.bufferBars,
        Kg: r3(Number(l.wtKg) || 0),
      });
    for (const w of out.warnings) warnRows.push({ 'PO no.': o.po_number, Indent: out.indentNo ?? '', Warning: w });
  }

  // Indent auto-approve, as after the Generate button (lines passing the rules accepted as "Auto – rules").
  let autoNote = apply ? 'nothing generated' : 'on apply, as after the Generate button';
  if (apply && generated.length) {
    const { runIndentAutoApprove } = await import('@/modules/drawingmap/server/autoApprove');
    autoNote = await runIndentAutoApprove({ orderIds: generated })
      .then((r) => ('note' in r && r.note ? String(r.note) : `${r.accepted} BOM line(s) accepted by the rules, ${r.held} wait for Satya (${r.orders} order(s))`))
      .catch((e: Error) => `not run: ${e.message.slice(0, 200)} – the daily indent-auto-approve job runs it`);
  }

  const n = (a: string) => count[a] ?? 0;
  const summary: Row[] = [
    { Item: 'Mode', Value: apply ? 'APPLY – draft indents written through the RM Indent tab\'s Generate (never issued)' : 'DRY RUN – nothing written' },
    { Item: 'Box', Value: `${opts.pos.length ? `orders ${opts.pos.join(' | ')}` : 'every order'}; refresh ${opts.refresh ? 'yes' : 'no'}${notFound.length ? `; PO not found: ${notFound.join(', ')}` : ''}` },
    { Item: 'Orders read', Value: picked.length },
    { Item: 'Not open (sheet Not open)', Value: `${n('NOT_OPEN')} – cancelled / superseded / short-closed / closed / supply history / fully supplied / LEGACY-only` },
    { Item: 'No BOM – BOM needed', Value: n('NO_BOM') },
    { Item: 'Issued primary indent – unchanged', Value: n('KEEP_ISSUED') },
    { Item: 'Draft primary indent – unchanged', Value: n('KEEP_DRAFT') },
    { Item: 'Draft edited – not refreshed', Value: n('DRAFT_EDITED') },
    { Item: opts.refresh ? 'Draft generated again (refresh)' : 'Refresh', Value: opts.refresh ? n('REFRESH_DRAFT') : 'off – box refresh=yes generates untouched drafts again' },
    { Item: 'No primary indent – generate', Value: n('GENERATE') },
    { Item: 'No primary indent, BOM not validated – Generate (draft BOM): not issuable, made again when the BOM is ✓ Correct', Value: n('GENERATE_DRAFT_BOM') },
    { Item: 'Draft planned on the draft BOM, BOM ✓ Correct now – made again (old draft cancelled)', Value: n('REMAKE_VALIDATED') },
    { Item: apply ? 'Draft indents made' : 'Draft indents that would be made', Value: t.drafts },
    { Item: 'Of these from a draft BOM (not issuable)', Value: t.draftBom },
    { Item: apply ? 'Not made (reason per order)' : 'Would not be made (reason per order)', Value: t.notMade },
    { Item: 'Bars to buy (incl. buffer)', Value: `${t.bars} bars / ${r3(t.kg / 1000)} MT${t.storeBars ? ` (+ ${t.storeBars} store bars used by the planner)` : ''}` },
    { Item: 'Pieces', Value: `required ${t.reqPcs} = from stock ${t.stockPcs} + already cut ${t.cutPcs} + to buy ${t.buyPcs}` },
    { Item: 'Indent auto-approve', Value: autoNote },
    { Item: 'Rule', Value: 'Same function as Order › RM indent › Generate (Mixed; a refreshed draft keeps its strategy): stock first – matched stock netted and stored on the draft as proposed, allocated only when the indent is issued (rule 237); approved allocations / received bars given to the order / already cut or supplied pieces netted; supply hold / scope removed / client supply / bought-out lines left out; refused while a stock allocation waits for Puja. Never issued. BOM not validated (Puja 11-12-2026 "Draft indent from draft BOM"): planned on the draft BOM, marked "BOM not validated – draft indent from the draft BOM, not issuable" – Issue refuses it; when the BOM is marked ✓ Correct it is made again from it automatically and the old draft cancelled (same function used here for drafts validated before).' },
    { Item: 'Undo', Value: 'the run\'s draft indents deleted (refused if one was issued since), refreshed drafts restored from the run\'s copy, drafts the run cancelled (made again) are drafts again, held lines the purchase split released go back to Held; line acceptances by the auto-approve rule stay (the daily indent-auto-approve makes the same).' },
  ];
  return { Summary: summary, Orders: orderRows, Lines: lineRows, 'Bars to buy': barRows, Warnings: warnRows, 'Not open': notOpen };
}

/**
 * Undo of an apply run (inside the maintenance undo transaction): refused when a draft the run made is no longer a
 * draft (issued / cancelled since – Undo would delete it); else held lines the run's drafts released through the
 * purchase split go back to Held (from the copy), the run's drafts go (lines with them) and the drafts it replaced
 * (refresh, deleted with deleteIndent – "DELETED" in edit_logs) come back from the run's copy with their lines.
 */
export async function undoIndentAllOpen1112(c: Client, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const made = (await c.query<{ id: number; indent_no: string; status: string }>('SELECT id, indent_no, status FROM rm_indents WHERE created_by_name = $1', [runUser])).rows;
  const moved = made.filter((m) => m.status !== 'DRAFT');
  if (moved.length)
    throw new Error(
      `${moved.map((m) => `${m.indent_no} (${String(m.status).toLowerCase()})`).join(', ')} made by this run ${moved.length === 1 ? 'is' : 'are'} no longer a draft – Undo would delete ${moved.length === 1 ? 'it' : 'them'}. Handle those orders on Order › RM indent instead.`,
    );
  const bil = bk('rm_indent_lines');
  const bi = bk('rm_indents');
  let split = 0;
  if (bil && made.length)
    split =
      (
        await c.query(
          `UPDATE rm_indent_lines x SET ordered_to_kind = b.ordered_to_kind, ordered_to_name = b.ordered_to_name, order_note = b.order_note, ordered_by_name = b.ordered_by_name, ordered_at = b.ordered_at
           FROM ${bil} b WHERE x.id = b.id AND b.ordered_to_kind = 'HELD' AND x.ordered_to_kind = 'LOCAL_PURCHASE' AND x.ordered_by_name = 'Purchase split rule'
             AND EXISTS (SELECT 1 FROM unnest($1::text[]) n WHERE strpos(coalesce(x.order_note, ''), '(with ' || n || ')') > 0)`,
          [made.map((m) => m.indent_no)],
        )
      ).rowCount ?? 0;
  // Drafts the run cancelled (planned on the draft BOM, made again from the ✓ Correct BOM – cancelReplacedDrafts): DRAFT
  // again, their remarks from the run's copy.
  const cancelledIds = (
    await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'rm_indents' AND field_name = 'status' AND new_value LIKE 'CANCELLED%' AND strpos(user_name, $1) = 1`, [runUser])
  ).rows.map((x) => Number(x.id));
  const reopened = cancelledIds.length
    ? ((
        await c.query(
          bi
            ? `UPDATE rm_indents x SET status = 'DRAFT', remarks = b.remarks FROM ${bi} b WHERE x.id = b.id AND x.id = ANY($1::int[]) AND x.status = 'CANCELLED' AND b.status = 'DRAFT'`
            : `UPDATE rm_indents SET status = 'DRAFT' WHERE id = ANY($1::int[]) AND status = 'CANCELLED'`,
          [cancelledIds],
        )
      ).rowCount ?? 0)
    : 0;
  const del = made.length ? ((await c.query("DELETE FROM rm_indents WHERE created_by_name = $1 AND status = 'DRAFT'", [runUser])).rowCount ?? 0) : 0;
  const ids = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'rm_indents' AND field_name = 'DELETED' AND strpos(user_name, $1) = 1`, [runUser])).rows.map((x) => Number(x.id));
  let back = 0;
  let backLines = 0;
  if (ids.length && bi && bil) {
    const cols = async (t: string, b: string) =>
      (
        await c.query<{ c: string }>(
          `SELECT a.column_name AS c FROM information_schema.columns a WHERE a.table_schema = 'public' AND a.table_name = $1
             AND EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = $2 AND k.column_name = a.column_name) ORDER BY a.ordinal_position`,
          [t, b],
        )
      ).rows.map((x) => `"${x.c}"`);
    const ic = await cols('rm_indents', bi);
    const lc = await cols('rm_indent_lines', bil);
    back = (await c.query(`INSERT INTO rm_indents (${ic.join(', ')}) SELECT ${ic.map((x) => `b.${x}`).join(', ')} FROM ${bi} b WHERE b.id = ANY($1::int[]) AND b.status = 'DRAFT' AND NOT EXISTS (SELECT 1 FROM rm_indents x WHERE x.id = b.id OR x.indent_no = b.indent_no)`, [ids])).rowCount ?? 0;
    backLines =
      (await c.query(`INSERT INTO rm_indent_lines (${lc.join(', ')}) SELECT ${lc.map((x) => `b.${x}`).join(', ')} FROM ${bil} b WHERE b.indent_id = ANY($1::int[]) AND EXISTS (SELECT 1 FROM rm_indents x WHERE x.id = b.indent_id) AND NOT EXISTS (SELECT 1 FROM rm_indent_lines x WHERE x.id = b.id)`, [ids])).rowCount ?? 0;
  }
  const missing = ids.length && !(bi && bil) ? ` – ${ids.length} replaced draft(s) NOT restored: the run's copy of rm_indents / rm_indent_lines is missing` : '';
  return `${del} draft indent(s) of the run deleted (with their lines), ${back} replaced draft(s) restored from the run's copy (${backLines} line(s))${missing}, ${reopened} draft(s) the run cancelled (made again from the ✓ Correct BOM) are drafts again, ${split} held line(s) the purchase split released back to Held; line acceptances by the auto-approve rule stay`;
}
