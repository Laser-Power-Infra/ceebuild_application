// PART_DRAWINGS_1012 (Puja 10-12-2026): "Part drawings … against all orders where raw material has been ordered or is
// available in stock."
//  Scope   = live orders (not cancelled / superseded / short-closed / closed / supply history) with (a) RM ordered – an
//            ISSUED indent line or a PO placed on an indent line (LEGACY / CANCELLED indents left out), (b) received lots
//            allocated to them (rm_lot_allocations, lot not rejected) or (c) stock reserved / allocated to them
//            (stock_allocations PENDING / APPROVED – free bars, offcuts, cut pieces – and rm_store_stock bars reserved for
//            one of their indents). The reason is shown per order.
//  Dry run = per mark of the order's latest BOM (draft or validated): part drawing on file (current, older ones
//            superseded), factory validation against the approved sheet, approved drawing link (library row / sheet /
//            letter), assembly drawing, common part code, and what the apply does. Nothing written.
//  Apply   = (1) item-wise assembly drawings where missing and the views ARE tagged on the client's approved sheets
//            (generateAssemblyDrawings – the app's own; no views = "cannot generate", never drawn); (2) the missing part
//            drawings, one per mark (generateMissingPartDrawings – the app's own "Generate missing part drawings", the
//            part-drawing gate after the assembly drawing approval applies); a mark without section / cut length, or a
//            bolted mark whose holes are not captured, is listed "cannot generate – <what is missing>" (input
//            standardHoles=true allows Puja's 08-12-2026 standard IS end holes FOR APPROVAL); a mark with a current
//            drawing is never drawn again; common part codes are reported only (suggested, never merged); (3) one
//            "Validate part drawings of <PO>: N marks" task per order for Satya (admin_tasks, My tasks › To do), never a
//            second open one. No AI call (the generation path makes none); AI calls in the app during the run counted.
//  Undo    = drawing files the run made go (rows they superseded back), BOM line prefixes / supply holds the assembly
//            drawing step set come back from the run's copy, the run's open tasks go. Stored PDFs stay in S3.
// Pure rules: src/lib/drawingmap/partDrawingsJob.ts (tests/partDrawingsJob.test.ts).
import type { AuthUser } from '@/lib/auth/server';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { adDrawingNo, AD_INDEX, suggestPrefix } from '@/lib/assembly/core';
import { isDrawnAd } from '@/lib/assembly/annex';
import { drawingKey, norm } from '@/lib/drawingmap/mapping';
import { poNoKey } from '@/lib/orders/poNumber';
import {
  PART_DRG_JOB,
  PART_DRG_TASK_SOURCE,
  adPlan,
  approvedLabel,
  gateReason,
  isBoughtOutLine,
  markAction,
  parsePartDrgInput,
  scopeGroups,
  scopeReasons,
  taskPlan,
  validationLabel,
  type MarkAction,
  type ScopeFacts,
} from '@/lib/drawingmap/partDrawingsJob';
import { hasOwnPartSheet } from '@/lib/drawingmap/sheetKind';

export const PART_DRAWINGS_LABEL =
  'Part drawings for every order with RM ordered / in stock (Puja 10-12-2026): live orders with an issued indent or a PO on an indent line, received lots allocated, or stock reserved / allocated (reason per order). Dry run = per mark: part drawing on file (superseded marked), validated vs the approved sheet, approved drawing link, assembly drawing, common part code. Apply = the app\'s own generators: item-wise assembly drawings where views are tagged on the approved sheets, then the missing part drawings (one per mark; assembly-drawing approval gate respected; section / cut length / hole pattern missing = "cannot generate", never guessed; never a second drawing for a mark), and one "Validate part drawings of <PO>: N marks" task per order for Satya (no duplicates). No AI. Undo = drawings and open tasks of the run deleted.';
export const PART_DRAWINGS_INPUT_HELP =
  'po=<PO no.>|<PO no.> – only these orders (any spelling); standardHoles=true – also draw bolted marks whose holes are not captured, with the standard IS end holes printed FOR APPROVAL (Puja 08-12-2026). Empty = every order in scope; such marks are listed "cannot generate".';

type Row = Record<string, unknown>;
const ACTION_TEXT: Record<MarkAction, string> = { HAS: 'On file', GENERATE: 'Generate', CANNOT: 'Cannot generate', WAIT: 'Waits (assembly drawing)', BOUGHT_OUT: 'Bought-out', PER_MARK: 'Per-mark sheet (only a combined drawing)' };

export async function runPartDrawings1012(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const startedAt = new Date();
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const { ORDER_STATS, STATUS_SQL } = await import('@/modules/orders/server/query');
  const { CLOSED_STATUSES } = await import('@/modules/orders/columns');
  const { loadMapping } = await import('@/modules/drawingmap/server/load');
  const { approvedRefs } = await import('@/modules/drawingmap/server/approvedRefs');
  const { toConfirmState, EMPTY_TO_CONFIRM } = await import('@/modules/drawingmap/server/approvedLink');
  const { currentPartDrawings, markGeometry, markFeatures } = await import('@/modules/drawingValidation/server/service');
  const { approvedAdDocNos } = await import('@/modules/approvals/server/register');
  const { bomOwnerUser } = await import('@/modules/satya/server/bomValidatedRematch');
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);
  const exists = async (t: string) => !!(await q<{ t: string | null }>(`SELECT to_regclass($1)::text AS t`, t))[0]?.t;
  const opts = parsePartDrgInput(ctx.input);
  const au = user ? ({ id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } as AuthUser) : null;

  // ---------------------------------------------------------------- scope
  const live = await prisma.$queryRaw<{ id: number; po_number: string; docket_no: string | null; status: string }[]>(Prisma.sql`
    SELECT o.id, o.po_number, o.docket_no, ${STATUS_SQL} AS status FROM orders o ${ORDER_STATS}
    WHERE o.cancel_status IS NULL AND ${STATUS_SQL} NOT IN (${Prisma.join([...CLOSED_STATUSES])}) ORDER BY o.id`);
  const want = new Set(opts.pos.map(poNoKey));
  const liveIds = live.filter((o) => !want.size || want.has(poNoKey(o.po_number))).map((o) => o.id);
  const facts = new Map<number, ScopeFacts>();
  const put = (id: number, f: ScopeFacts) => facts.set(id, { ...(facts.get(id) ?? {}), ...f });
  if (liveIds.length) {
    for (const r of await q<{ order_id: number; n: number; nos: string | null }>(
      `SELECT i.order_id, count(l.id)::int AS n, string_agg(DISTINCT i.indent_no, ', ') AS nos FROM rm_indents i JOIN rm_indent_lines l ON l.indent_id = i.id WHERE i.status = 'ISSUED' AND i.order_id = ANY($1::int[]) GROUP BY 1`,
      liveIds,
    ))
      put(r.order_id, { issuedLines: r.n, issuedIndents: r.nos });
    for (const r of await q<{ order_id: number; n: number; refs: string | null }>(
      `SELECT i.order_id, count(l.id)::int AS n, string_agg(DISTINCT nullif(btrim(l.order_ref), ''), ', ') AS refs FROM rm_indents i JOIN rm_indent_lines l ON l.indent_id = i.id
       WHERE i.status NOT IN ('LEGACY', 'CANCELLED') AND (nullif(btrim(l.order_ref), '') IS NOT NULL OR l.ordered_to_kind IN ('SUPPLIER', 'LOCAL_PURCHASE')) AND i.order_id = ANY($1::int[]) GROUP BY 1`,
      liveIds,
    ))
      put(r.order_id, { poLines: r.n, poRefs: r.refs });
    if (await exists('rm_lot_allocations'))
      for (const r of await q<{ order_id: number; bars: number; kg: number }>(
        `SELECT a.order_id, coalesce(sum(a.bars), 0)::int AS bars, coalesce(sum(a.kg), 0)::float AS kg FROM rm_lot_allocations a JOIN rm_receipt_lots l ON l.id = a.lot_id
         WHERE a.active AND a.order_id = ANY($1::int[]) AND l.decision <> 'REJECTED' AND (a.bars > 0 OR a.kg > 0) GROUP BY 1`,
        liveIds,
      ))
        put(r.order_id, { lotBars: r.bars, lotKg: r.kg });
    if (await exists('stock_allocations'))
      for (const r of await q<{ order_id: number; n: number; pcs: number; kinds: string | null }>(
        `SELECT order_id, count(*)::int AS n, coalesce(sum(pcs), 0)::int AS pcs, string_agg(DISTINCT source_kind, ', ') AS kinds FROM stock_allocations WHERE status IN ('PENDING', 'APPROVED') AND order_id = ANY($1::int[]) GROUP BY 1`,
        liveIds,
      ))
        put(r.order_id, { stockAllocs: r.n, stockPcs: r.pcs, stockKinds: r.kinds });
    for (const r of await q<{ order_id: number; bars: number; nos: string | null }>(
      `SELECT i.order_id, coalesce(sum(s.qty), 0)::int AS bars, string_agg(DISTINCT s.reserved_indent_no, ', ') AS nos FROM rm_store_stock s JOIN rm_indents i ON i.indent_no = s.reserved_indent_no
       WHERE s.active AND s.qty > 0 AND i.order_id = ANY($1::int[]) GROUP BY 1`,
      liveIds,
    ))
      put(r.order_id, { storeBars: r.bars, storeIndents: r.nos });
  }
  const inScope = live.filter((o) => liveIds.includes(o.id) && scopeReasons(facts.get(o.id) ?? {}).length);
  const scopeRows: Row[] = inScope.map((o) => {
    const f = facts.get(o.id) ?? {};
    const g = scopeGroups(f);
    return { PO: o.po_number, Docket: o.docket_no ?? '', 'Order status': o.status, 'RM ordered': g.ordered ? 'yes' : '', 'RM received (allocated)': g.received ? 'yes' : '', 'Stock reserved / allocated': g.stock ? 'yes' : '', Why: scopeReasons(f).join(' · ') };
  });

  // ---------------------------------------------------------------- per order
  const owner = await bomOwnerUser();
  const openTasks = new Map(
    (await prisma.adminTask.findMany({ where: { status: 'OPEN', source: PART_DRG_TASK_SOURCE, refTable: 'orders', refId: { in: inScope.map((o) => o.id) } }, select: { id: true, refId: true } })).map((t) => [t.refId!, t.id]),
  );
  const markRows: Row[] = [];
  const orderRows: Row[] = [];
  const generatedRows: Row[] = [];
  const cannotRows: Row[] = [];
  const approvedMissing: Row[] = [];
  const adRows: Row[] = [];
  const taskRows: Row[] = [];
  const errors: Row[] = [];
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  let generatedParts = 0;
  let generatedAds = 0;

  for (const o of inScope) {
    const po = o.po_number;
    try {
      const m = await loadMapping(o.id, { sync: false });
      if (!m.bomUploadId) {
        orderRows.push({ PO: po, BOM: 'none – upload the BOM first', Marks: 0 });
        continue;
      }
      const pieces = await q<{ id: number; mark_no: string | null; assembly_prefix: string | null; supply_hold: boolean; description: string | null; category: string | null; assembly: string | null; fab_override: string | null; section: string | null; total_wt_kg: number | null }>(
        `SELECT id, mark_no, assembly_prefix, supply_hold, description, raw->>'Category' AS category, raw->>'Assembly' AS assembly, raw->>'fabOverride' AS fab_override, section, total_wt_kg::float AS total_wt_kg FROM bom_pieces WHERE upload_id = $1 AND NOT scope_removed AND NOT client_supply ORDER BY row_no, id`,
        m.bomUploadId,
      );
      const pieceById = new Map(pieces.map((p) => [p.id, p]));
      const prefixOf = (p: (typeof pieces)[number] | undefined) => (p ? (p.assembly_prefix ?? suggestPrefix(p.mark_no, `${p.description ?? ''} ${p.assembly ?? ''}`)) : null);

      // ---- assembly drawings (item-wise, AD-<prefix>)
      const loadAds = async () => {
        const files = await prisma.drawingFile.findMany({ where: { orderId: o.id, kind: 'ASSEMBLY', status: 'CURRENT' }, select: { itemKey: true, drawingNo: true, revision: true, meta: true } });
        const approved = await approvedAdDocNos(o.id);
        const byPrefix = new Map<string, { drawingNo: string; revision: string; approved: boolean }>();
        for (const f of files) {
          const p = String(f.itemKey ?? '').replace(/^AD:/, '');
          // Drawn ADs only (rule 217: parts-list sheets never gate the part drawings).
          if (p && p !== AD_INDEX && isDrawnAd(f.meta, f.itemKey)) byPrefix.set(p, { drawingNo: f.drawingNo, revision: f.revision, approved: approved.has(f.drawingNo) });
        }
        return byPrefix;
      };
      let ads = await loadAds();
      const tagged = (await prisma.assemblyRegion.findMany({ where: { orderId: o.id }, select: { prefix: true } })).map((r) => r.prefix);
      const plan = adPlan({ tagged, piecePrefixes: pieces.map(prefixOf), currentAds: [...ads.keys()] });
      const adNote = new Map<string, string>();
      for (const p of plan.have) adNote.set(p, 'on file');
      for (const p of plan.noViews) {
        adNote.set(p, 'cannot generate – no views tagged on the client\'s approved sheets');
        adRows.push({ PO: po, Assembly: p, 'Drawing no.': adDrawingNo(o.docket_no, p), Result: 'Cannot generate – no views tagged on the approved sheets (tag them on the order\'s Assembly drawings panel)' });
      }
      if (plan.generate.length) {
        if (apply && au) {
          try {
            const r = await (await import('@/modules/assembly/server/service')).generateAssemblyDrawings(o.id, au, plan.full ? {} : { prefixes: plan.generate });
            for (const d of r.drawings) {
              if (!plan.generate.includes(d.prefix)) continue;
              adNote.set(d.prefix, d.skipped ? `not generated (${d.skipped})` : `generated ${d.revision}`);
              if (!d.skipped) generatedAds++;
              adRows.push({ PO: po, Assembly: d.prefix, 'Drawing no.': d.drawingNo, Result: d.skipped ? `Not generated (${d.skipped})` : `Generated ${d.revision}${d.disclaimers ? ` – ${d.disclaimers} disclaimer(s)` : ''}` });
            }
            adRows.push({ PO: po, Assembly: AD_INDEX, 'Drawing no.': adDrawingNo(o.docket_no, AD_INDEX), Result: r.index ? `Index generated ${r.index.revision} (ADs ${r.index.totalKg} kg vs BOM ${r.index.bomKg} kg${r.index.ok ? '' : ' – MISMATCH'})` : 'Index not regenerated (only the missing ADs were made – press Generate on the Assembly drawings panel for AD-00)' });
          } catch (e) {
            errors.push({ PO: po, Step: 'Assembly drawings', Error: (e as Error).message });
            for (const p of plan.generate) adNote.set(p, `not generated: ${(e as Error).message}`);
          }
          ads = await loadAds();
        } else {
          for (const p of plan.generate) {
            adNote.set(p, 'to generate (views tagged) – part drawings then wait for its approval');
            adRows.push({ PO: po, Assembly: p, 'Drawing no.': adDrawingNo(o.docket_no, p), Result: `Would generate (views tagged)${plan.full ? ' + index AD-00' : ''}` });
          }
        }
      }
      // Gate as it will be after the step above (dry run: the planned ADs are new, not approved).
      const gateAds = new Map([...ads].map(([k, v]) => [k, { drawingNo: `${v.drawingNo} ${v.revision}`, approved: v.approved }]));
      if (!apply) for (const p of plan.generate) if (!gateAds.has(p)) gateAds.set(p, { drawingNo: `${adDrawingNo(o.docket_no, p)} (to generate)`, approved: false });
      const holdNow = apply ? new Map((await prisma.bomPiece.findMany({ where: { uploadId: m.bomUploadId }, select: { id: true, supplyHold: true, assemblyPrefix: true } })).map((p) => [p.id, p])) : null;

      // ---- drawings on file
      const current = await currentPartDrawings([o.id]);
      const [allFiles, allGen, vals, geometry, features, capAssy] = await Promise.all([
        prisma.drawingFile.findMany({ where: { orderId: o.id, kind: 'PRODUCTION' }, select: { id: true, marks: true } }),
        prisma.generatedDrawing.findMany({ where: { orderId: o.id, kind: 'PART' }, select: { id: true, markNo: true } }),
        prisma.drawingValidation.findMany({ where: { orderId: o.id, unitKind: 'PART', deletedAt: null }, orderBy: { id: 'desc' }, select: { markNo: true, drawingRef: true, status: true, validatedByName: true, validatedAt: true } }),
        markGeometry(o.id),
        markFeatures(o.id),
        prisma.generatedDrawing.findFirst({ where: { orderId: o.id, kind: 'ASSEMBLY', status: { not: 'SUPERSEDED' } }, orderBy: { id: 'desc' }, select: { drawingNo: true, rev: true } }),
      ]);
      const refs = await approvedRefs(m.rows.map((r) => r.approved?.drawingNo ?? r.approvedNo), o.id);
      // Rule 210 as APPROVED_DRG_1012 counts it: an approved sheet whose drawing no. is not clear is "to confirm", except
      // for the marks whose current part drawing was validated against it (grandfather, fix 10-12-2026).
      const tcs = await toConfirmState(o.id).catch(() => EMPTY_TO_CONFIRM);
      const tcById = new Map(tcs.files.map((f) => [f.fileId, f]));
      const itemDrawing = new Map(m.items.map((i) => [i.itemKey, i.itemDrawing]));

      // One mark = one part drawing (first BOM line of the mark, as the generator takes it).
      const byMark = new Map<string, typeof m.rows>();
      for (const r of m.rows) byMark.set(norm(r.markNo), [...(byMark.get(norm(r.markNo)) ?? []), r]);
      const plans: { mark: string; action: MarkAction; reason: string; current: ReturnType<typeof current.get>; row: (typeof m.rows)[number] }[] = [];
      for (const [mk, rows] of byMark) {
        const r = rows[0];
        const piece = pieceById.get(r.pieceId);
        const dmark = norm(r.approved?.mark ?? mk);
        const cur = current.get(`${o.id}|${mk}`) ?? current.get(`${o.id}|${dmark}`);
        const geo = [mk, dmark].map((x) => geometry.get(x)).find((g) => g && g.holes !== null);
        const feats = [mk, dmark].map((x) => features.get(x)).find((x) => x && x.length) ?? [];
        const hp = holdNow?.get(r.pieceId);
        // Gate prefix = the stored one (as partDrawingGate); in a dry run that will make ADs, the one autoAssignParts sets.
        const gate = gateReason({ prefix: hp ? hp.assemblyPrefix : plan.generate.length ? prefixOf(piece) : (piece?.assembly_prefix ?? null), supplyHold: hp ? hp.supplyHold : !!piece?.supply_hold }, gateAds);
        const a = markAction(
          {
            mark: mk,
            markMissing: !String(piece?.mark_no ?? '').trim(),
            section: r.section,
            lengthMm: r.lengthMm,
            member: r.description ?? r.markNo,
            item: r.itemLabel,
            boughtOut: isBoughtOutLine({ markNo: piece?.mark_no ?? r.markNo, section: r.section, totalWtKg: r.totalWtKg, category: piece?.category, fabOverride: piece?.fab_override }),
            // Rule 216: a combined / multi-mark drawing is not the mark's part drawing – its per-mark sheet is made.
            hasPartDrawing: hasOwnPartSheet(cur) || (!!r.production && !r.production.combined),
            combinedOnly: !!cur?.combined || (!cur && !!r.production?.combined),
            holesCaptured: !!geo,
            features: feats,
            gate,
          },
          { standardHoles: opts.standardHoles },
        );
        plans.push({ mark: mk, action: a.action, reason: rows.length > 1 && a.action === 'GENERATE' ? `${a.reason} (${rows.length} BOM lines – first line drawn)` : a.reason, current: cur, row: r });
      }

      // ---- generate the missing part drawings (the app's own function, one call per order)
      const toGen = plans.filter((p) => p.action === 'GENERATE').map((p) => p.mark);
      let genNote = '';
      let after = current;
      if (apply && au && toGen.length) {
        try {
          const g = await (await import('@/modules/drawingmap/server/autoDrawings')).generateMissingPartDrawings(o.id, au, { marks: toGen });
          genNote = g.note;
        } catch (e) {
          genNote = (e as Error).message;
          errors.push({ PO: po, Step: 'Part drawings', Error: (e as Error).message });
        }
        after = await currentPartDrawings([o.id]);
      }
      // ---- rule 216: marks only on a combined drawing – per-mark sheets (validated data carried over when identical)
      const perMarkMarks = plans.filter((p) => p.action === 'PER_MARK').map((p) => p.mark);
      const pm = perMarkMarks.length
        ? await (await import('@/modules/drawingmap/server/perMarkSheets')).perMarkSheetsForOrder(o.id, { id: user?.id ?? null, name: user?.name ?? 'dry run' }, { apply, marks: perMarkMarks, task: false, current: after }).catch((e) => {
            errors.push({ PO: po, Step: 'Per-mark sheets', Error: (e as Error).message });
            return null;
          })
        : null;
      const pmRow = new Map((pm?.rows ?? []).map((x) => [x.mark, x]));
      for (const e of pm?.errors ?? []) errors.push({ PO: po, Step: 'Per-mark sheets', Error: e });
      let valsNow = vals;
      if (apply && pm?.made) {
        after = await currentPartDrawings([o.id]);
        valsNow = await prisma.drawingValidation.findMany({ where: { orderId: o.id, unitKind: 'PART', deletedAt: null }, orderBy: { id: 'desc' }, select: { markNo: true, drawingRef: true, status: true, validatedByName: true, validatedAt: true } });
      }
      const newFiles = apply && toGen.length
        ? new Map(
            (
              await prisma.drawingFile.findMany({
                where: { id: { in: [...new Set(toGen.map((mk) => after.get(`${o.id}|${mk}`)).filter((c) => c?.kind === 'DF').map((c) => c!.id))] } },
                select: { id: true, drawingNo: true, sheet: true, meta: true, uploadedByName: true },
              })
            ).map((f) => [f.id, f]),
          )
        : new Map();

      // ---- report per mark
      let withDrg = 0;
      let genNow = 0;
      let cannot = 0;
      let waits = 0;
      let validated = 0;
      let apprMissing = 0;
      let confirmedByValidation = 0;
      const toValidate: string[] = [];
      for (const p of plans) {
        const r = p.row;
        let action = p.action;
        let note = p.reason;
        let cur = p.current;
        if (apply && action === 'GENERATE') {
          const now = after.get(`${o.id}|${p.mark}`);
          const f = now?.kind === 'DF' ? newFiles.get(now.id) : undefined;
          if (now && f && f.uploadedByName === user!.name) {
            cur = now;
            note = 'Generated now';
            const models = ((f.meta ?? {}) as { pageModels?: { ref?: { drawingNo?: string } }[] }).pageModels ?? [];
            const no = (now.page != null ? models[now.page]?.ref?.drawingNo : null) ?? `${f.drawingNo}/P-${p.mark.replace(/\s+/g, '')}`;
            generatedRows.push({ PO: po, Mark: p.mark, 'Drawing no.': no, File: `${f.drawingNo} sheet ${f.sheet ?? '–'}${now.page != null ? ` page ${now.page + 1}` : ''}`, 'Approved drawing': r.approved?.drawingNo ?? r.approvedNo ?? '–' });
            genNow++;
            generatedParts++;
          } else {
            action = 'CANNOT';
            note = `not generated – ${genNote || 'the generator made no page for this mark'}`;
          }
        } else if (!apply && action === 'GENERATE') genNow++;
        let pmText: string | null = null;
        if (action === 'PER_MARK') {
          // Rule 216: the per-mark sheet's own decision (carry-over / waits / cannot / assembly gate).
          const x = pmRow.get(p.mark);
          note = x ? `${x.combined ? `combined ${x.combined} (reference) – ` : ''}${x.reason}` : `${note}${pm ? '' : ' (not checked)'}`;
          if (x?.action === 'CANNOT') action = 'CANNOT';
          else if (x?.action === 'WAIT') action = 'WAIT';
          else if (x?.action === 'MAKE') {
            pmText = apply ? (x.fileId ? `Per-mark sheet made${x.carryOver ? ' – validated via the combined drawing (same data)' : ' – to validate'}` : 'Per-mark sheet not made') : `Per-mark sheet to make${x.carryOver ? ' – validation carries over (same data)' : ' – waits for validation'}`;
            if (apply && x.fileId) {
              cur = after.get(`${o.id}|${p.mark}`) ?? cur;
              generatedRows.push({ PO: po, Mark: p.mark, 'Drawing no.': x.sheet ?? '', File: `per-mark sheet (file #${x.fileId})`, 'Approved drawing': r.approved?.drawingNo ?? r.approvedNo ?? '–' });
              genNow++;
              generatedParts++;
            } else if (!apply) genNow++;
          }
        }
        const older = allFiles.filter((f) => String(f.marks ?? '').split(',').map(norm).includes(p.mark) && `DF:${f.id}` !== cur?.ref).length + allGen.filter((g) => norm(g.markNo) === p.mark && `GD:${g.id}` !== cur?.ref).length;
        const v = cur ? validationLabel(cur.ref, valsNow.filter((x) => norm(x.markNo) === p.mark).map((x) => ({ drawingRef: x.drawingRef, status: x.status, by: x.validatedByName, at: x.validatedAt?.toISOString() ?? null }))) : r.production ? { validated: r.validationState === 'ACCEPTED' || r.validationState === 'CORRECTED', text: `Fabrication set – BOM line check ${r.validationState}` } : { validated: false, text: '–' };
        const no = r.approved?.drawingNo ?? r.approvedNo ?? null;
        const tcFile = r.approved?.file ? tcById.get(r.approved.file.id) : undefined;
        const conf = tcs.confirms.get(p.mark) ?? null;
        const ap = approvedLabel(no, no ? refs.get(drawingKey(no)) : null, { confirmed: conf, toConfirm: tcFile ? { fileName: tcFile.fileName, why: tcFile.why } : null });
        const piece = pieceById.get(r.pieceId);
        const prefix = holdNow?.get(r.pieceId)?.assemblyPrefix ?? prefixOf(piece);
        const ad = prefix ? ads.get(prefix) : undefined;
        const adText = ad
          ? `${ad.drawingNo} ${ad.revision} – ${ad.approved ? 'approved by the client' : 'not yet approved'}`
          : prefix && adNote.has(prefix)
            ? `${adDrawingNo(o.docket_no, prefix)} – ${adNote.get(prefix)}`
            : capAssy
              ? `${capAssy.drawingNo} Rev ${capAssy.rev} (drawing capture)`
              : itemDrawing.get(r.itemKey)
                ? 'Item drawing (fabrication set)'
                : 'none';
        const drgText = cur ? `${cur.combined ? 'Reference only – combined drawing ' : ''}${cur.drawingNo} rev ${cur.revision}${cur.page != null ? ` page ${cur.page + 1}` : ''}${cur.kind === 'GD' ? ' (drawing capture)' : ''}` : r.production ? `${r.production.drawingNo} rev ${r.production.rev} (${r.production.source === 'GENERATED' ? 'fabrication set' : 'uploaded'})` : action === 'GENERATE' ? 'none – to generate' : 'none';
        if (action !== 'BOUGHT_OUT') {
          if (cur || r.production) withDrg++;
          if (action === 'CANNOT') cannot++;
          if (action === 'WAIT') waits++;
          if ((cur || r.production) && v.validated) validated++;
          if ((cur || r.production) && !v.validated) toValidate.push(p.mark);
          if (ap.ok && conf && ap.text.startsWith('Approved drawing – ')) confirmedByValidation++;
          if (!ap.ok) {
            apprMissing++;
            approvedMissing.push({ PO: po, Mark: p.mark, 'Approved drawing no.': no ?? '–', Status: ap.text });
          }
        }
        if (action === 'CANNOT') cannotRows.push({ PO: po, Mark: p.mark, Section: r.section ?? '', 'Length mm': r.lengthMm ?? '', 'Approved drawing': no ?? '–', Reason: note });
        markRows.push({
          PO: po,
          Mark: p.mark,
          Section: r.section ?? '',
          'Length mm': r.lengthMm ?? '',
          'Part drawing': drgText,
          'Older (superseded)': older || '',
          'Validated vs approved sheet': action === 'BOUGHT_OUT' ? '' : v.text,
          'Approved drawing': action === 'BOUGHT_OUT' ? '' : ap.text,
          'Assembly drawing': action === 'BOUGHT_OUT' ? '' : adText,
          'Common part code': r.partCode ? (/suggested/i.test(r.partCode) ? `${r.partCode} – Satya to confirm (never merged here)` : r.partCode) : '',
          Action: pmText ?? (apply && action === 'GENERATE' ? 'Generated' : ACTION_TEXT[action]),
          Note: note,
        });
      }
      // Rule 216: the marks validated via the combined drawing go into Satya's task as "confirm per-mark sheets" (below).
      const perMarkCarried = pm?.carried ?? [];

      // ---- task for Satya
      const count = apply ? toValidate.length : toValidate.length + plans.filter((p) => p.action === 'GENERATE').length;
      const tp = taskPlan({ po, toValidate: count, openTaskId: openTasks.get(o.id) ?? null });
      let taskText = tp.why;
      if (tp.create) {
        const marks = apply ? toValidate : [...toValidate, ...plans.filter((p) => p.action === 'GENERATE').map((p) => p.mark)];
        const details = `Part drawings of ${po}${o.docket_no ? ` (docket ${o.docket_no})` : ''} to validate against the client's approved sheet: ${marks.slice(0, 40).join(', ')}${marks.length > 40 ? ` … (+${marks.length - 40})` : ''}. Open Factory › Section release › Part drawings to validate (order ${po}). ${PART_DRG_JOB} (Puja 10-12-2026).`;
        if (apply) {
          const task = await prisma.adminTask.create({
            data: { title: tp.title, details: details.slice(0, 4000), assignedToUserId: owner?.id ?? null, assignedToName: owner?.name ?? FACTORY_OWNER_NAME, dueDate: new Date(`${today}T00:00:00Z`), source: PART_DRG_TASK_SOURCE, refTable: 'orders', refId: o.id, createdByName: user!.name },
          });
          await prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: task.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ title: tp.title, assignedTo: owner?.name ?? FACTORY_OWNER_NAME, order: po, marks: marks.length, job: PART_DRG_JOB }).slice(0, 4000), userId: user!.id, userName: user!.name } });
          openTasks.set(o.id, task.id);
          taskText = `Task #${task.id} for ${owner?.name ?? 'Satya (no login – assign on Users & tasks)'}`;
        } else taskText = `Would add: "${tp.title}" for ${owner?.name ?? 'Satya (login not found)'}`;
        taskRows.push({ PO: po, Task: tp.title, 'Assigned to': owner?.name ?? 'Satya (login not found)', Result: taskText });
      } else if (tp.why.startsWith('Already open')) taskRows.push({ PO: po, Task: tp.title, 'Assigned to': '', Result: tp.why });
      if (perMarkCarried.length) {
        const t = await (await import('@/modules/drawingmap/server/perMarkSheets')).notePerMarkTask({ id: o.id, poNumber: po, docketNo: o.docket_no }, perMarkCarried, [], (pm?.combinedFiles ?? []).map((f) => `${f.drawingNo} r${f.revision}`), { id: user?.id ?? null, name: user?.name ?? 'dry run' }, apply);
        if (t) taskRows.push({ PO: po, Task: t.title, 'Assigned to': '', Result: `confirm per-mark sheets (${perMarkCarried.length}) – ${t.action}` });
      }

      orderRows.push({
        PO: po,
        BOM: `#${m.bomUploadId} ${m.bomStatus ?? ''}`.trim(),
        Marks: plans.filter((p) => p.action !== 'BOUGHT_OUT').length,
        'With part drg (before)': plans.filter((p) => p.action === 'HAS').length,
        [apply ? 'Generated now' : 'To generate']: genNow,
        'Cannot generate': cannot,
        'Waits (assembly drg)': waits,
        Validated: validated,
        'To validate': apply ? toValidate.length : count,
        'Approved drg missing': apprMissing,
        'Approved drg confirmed by validation': confirmedByValidation,
        'Assembly drawings': [plan.have.length ? `on file ${plan.have.join(', ')}` : '', plan.generate.length ? `${apply ? 'generated' : 'to generate'} ${plan.generate.join(', ')}` : '', plan.noViews.length ? `no views ${plan.noViews.join(', ')}` : ''].filter(Boolean).join(' · ') || (capAssy ? `${capAssy.drawingNo} (drawing capture)` : 'none'),
        Task: taskText,
        Note: withDrg === 0 && !genNow ? 'no part drawing yet' : genNote,
      });
    } catch (e) {
      errors.push({ PO: po, Step: 'Order', Error: (e as Error).message });
    }
  }

  const aiCalls = (await exists('ai_calls')) ? Number((await q<{ n: number }>(`SELECT count(*)::int AS n FROM ai_calls WHERE created_at >= $1`, startedAt))[0]?.n ?? 0) : null;
  const sum = (k: string) => orderRows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const report: JobReport = {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – drawings generated, tasks added (edit_logs)' : 'Dry run – nothing written' },
      { Item: 'Input', Value: [opts.pos.length ? `po=${opts.pos.join('|')}` : 'all orders', opts.standardHoles ? 'standardHoles=true (bolted marks without holes drawn with standard IS end holes, FOR APPROVAL)' : 'holes never assumed'].join(' · ') },
      { Item: 'Live orders checked', Value: liveIds.length },
      { Item: 'Orders in scope (RM ordered / received / stock)', Value: inScope.length },
      { Item: 'Marks (bought-out left out)', Value: sum('Marks') },
      { Item: 'With a part drawing before the run', Value: sum('With part drg (before)') },
      { Item: apply ? 'Part drawings generated now' : 'Part drawings to generate', Value: apply ? generatedParts : sum('To generate') },
      { Item: 'Cannot generate (data missing)', Value: cannotRows.length },
      { Item: 'Waiting for the assembly drawing approval', Value: sum('Waits (assembly drg)') },
      { Item: 'Validated vs the approved sheet', Value: sum('Validated') },
      { Item: 'Approved drawing missing (marks) – incl. client files "to confirm" not validated against', Value: approvedMissing.length },
      { Item: 'Approved drawing confirmed by validation (marks whose part drawing was validated against a client file to confirm)', Value: sum('Approved drg confirmed by validation') },
      { Item: apply ? 'Assembly drawings generated now' : 'Assembly drawings to generate (views tagged)', Value: apply ? generatedAds : adRows.filter((r) => String(r.Result).startsWith('Would')).length },
      { Item: 'Assembly drawings that cannot be made (no views tagged)', Value: adRows.filter((r) => String(r.Result).startsWith('Cannot')).length },
      { Item: apply ? 'Tasks added for Satya' : 'Tasks to add for Satya', Value: taskRows.filter((r) => /^Task #|^Would add/.test(String(r.Result))).length },
      { Item: 'Satya login (task owner)', Value: owner ? `${owner.name} (user #${owner.id})` : 'not found – tasks added without a login' },
      { Item: 'AI calls', Value: `0 by this job (generateMissingPartDrawings / generateAssemblyDrawings make none)${aiCalls === null ? '' : ` · ${aiCalls} AI call(s) logged in the app while the job ran (all users)`}` },
      { Item: 'Generators used', Value: 'generateMissingPartDrawings (Drawing Validation "Generate missing part drawings"), generateAssemblyDrawings (order Assembly drawings panel)' },
      { Item: 'Errors', Value: errors.length },
    ],
    'Orders in scope (why)': scopeRows,
    'Per order': orderRows,
    Marks: markRows,
    Generated: generatedRows,
    'Cannot generate': cannotRows,
    'Approved drawing missing': approvedMissing,
    'Assembly drawings': adRows,
    'Tasks created': taskRows,
  };
  if (errors.length) report.Errors = errors;
  return report;
}
