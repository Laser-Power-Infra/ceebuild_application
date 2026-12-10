// HOLES_CAPTURE_1012 (Puja 10-12-2026). The per-mark part drawings (rule 216) of LCC PO 42008150 (order 5) and the
// copies OZ26826-003 → "PO AWAITED – ADV-33SETS" printed "Holes not captured – see approved drawing" for every mark:
// the validated data has no holes, and the feature capture (rule 214) read only sheets with an Approved Drawing
// Library row – LCC's "CIP Approved MSDSS Supporting Structures Drawings.pdf" is an order-level file "confirmed by
// validation", OZ26826-003's "GTP_Laser _Fencing Design (1) (1).pdf" (RDSS/ASSAM/22) is linked at order level.
//  Scope   = input po=<PO>|<PO>; empty = every live order whose current per-mark sheets show "holes not captured"
//            (generated one-mark sheet, holes none / not captured). For a copy, its source order is captured first.
//  Step 1  = capture features from the order's approved files (captureSheetFeatures: library rows + order files
//            confirmed by validation / linked to the marks): one AI read per file hash (cached, a mark never asked
//            twice), within exec_settings APPROVED_DWG_AI_MAX per run, never invented, unsure = to confirm, nothing
//            overwritten. Dry run = no AI call, cached readings only.
//  Step 2  = re-make the per-mark sheets with those holes (holesRemakeForOrder): a NEW revision with the holes / bends /
//            slots of the approved sheet (source "approved sheet (captured)"), waits for Satya's validation (no same-
//            data carry-over), marks added to his single "Validate part drawings of <PO>" task ("holes captured –
//            validate"); the old revision superseded and kept.
//  Report  = Summary, Orders, Marks (holes found / still none / to confirm), AI calls.
//  Undo    = maintenance.ts undoRun: captured features removed (meta from the copy, feature rows deleted), re-made sheets
//            and their validations deleted, superseded sheets current again, the task deleted or its text restored.
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { poNoKey } from '@/lib/orders/poNumber';
import { HOLES_CAPTURE_JOB, parseHolesInput } from '@/lib/drawingmap/holesCapture';
import { perMarkOrderSort } from '@/lib/drawingmap/perMarkSheets';
import type { FabFeature } from '@/lib/fabdrawing/geometry';

export const HOLES_CAPTURE_LABEL =
  'Holes from the approved sheets into the per-mark part drawings (Puja 10-12-2026; LCC PO 42008150 first, then OZ26826-003 → PO AWAITED – ADV-33SETS). Step 1: features (holes, slots, notches, bends, welds) captured from the order\'s approved files – library rows AND order-level files confirmed by validation / linked to the marks (LCC "CIP Approved MSDSS Supporting Structures Drawings.pdf") – one AI read per file hash (cached), capped by APPROVED_DWG_AI_MAX, never invented, unsure = to confirm, nothing overwritten; dry run = no AI call. Step 2: a per-mark sheet whose data has no holes while the approved sheet (captured) shows them is re-made as a NEW revision with them (source "approved sheet (captured)"); it waits for Satya\'s validation (no same-data carry-over), the marks go into his single "Validate part drawings of <PO>" task as "holes captured – validate"; the old revision is superseded and kept. Report: Summary, Orders, Marks, AI calls. Undo = captured features, re-made sheets and their validations removed, old sheets current again.';
export const HOLES_CAPTURE_INPUT_HELP = 'po=<PO no.>|<PO no.> – only these orders (any spelling). Empty = every live order whose per-mark sheets show "holes not captured" (LCC 42008150 first; a copy\'s source order is captured first).';

type Row = Record<string, unknown>;

const STATUS_TEXT: Record<string, string> = { FOUND: 'holes / features found', NONE: 'still none (the sheet shows none)', TO_CONFIRM: 'found – to confirm', ALREADY: 'captured before (kept)', NOT_READ: 'not read' };

export async function runHolesCapture1012(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const { ORDER_STATS, STATUS_SQL } = await import('@/modules/orders/server/query');
  const { CLOSED_STATUSES } = await import('@/modules/orders/columns');
  const { captureSheetFeatures } = await import('@/modules/fabdrawings/server/sheetFeatures');
  const { holesRemakeForOrder } = await import('@/modules/drawingmap/server/holesRemake');
  const { aiMaxPerRun } = await import('@/modules/drawingmap/server/titleLink');
  const opts = parseHolesInput(ctx.input);
  const startedAt = new Date();
  const runUser = { id: user?.id ?? null, name: user?.name ?? 'dry run' };

  // Live orders; "holes not captured" = a current generated one-mark sheet whose stored page model has no holes.
  const live = await prisma.$queryRaw<{ id: number; po_number: string; docket_no: string | null; holes_missing: boolean }[]>(Prisma.sql`
    SELECT o.id, o.po_number, o.docket_no, EXISTS (
      SELECT 1 FROM drawing_files f WHERE f.order_id = o.id AND f.kind = 'PRODUCTION' AND f.status = 'CURRENT' AND f.source = 'GENERATED'
        AND jsonb_typeof(f.meta::jsonb -> 'pageMarks') = 'array' AND jsonb_array_length(f.meta::jsonb -> 'pageMarks') = 1
        AND COALESCE(CASE WHEN jsonb_typeof(f.meta::jsonb -> 'pageModels' -> 0 -> 'holes') = 'array' THEN jsonb_array_length(f.meta::jsonb -> 'pageModels' -> 0 -> 'holes') END, 0) = 0
    ) AS holes_missing
    FROM orders o ${ORDER_STATS}
    WHERE o.cancel_status IS NULL AND ${STATUS_SQL} NOT IN (${Prisma.join([...CLOSED_STATUSES])})
    ORDER BY o.id`);
  const want = new Set(opts.pos.map(poNoKey));
  const picked = live.filter((o) => (want.size ? want.has(poNoKey(o.po_number)) : o.holes_missing));
  const notFound = opts.pos.filter((p) => !live.some((o) => poNoKey(o.po_number) === poNoKey(p)));
  const orders = perMarkOrderSort(picked.map((o) => ({ id: Number(o.id), poNumber: o.po_number, docket: o.docket_no })));
  // Copies: the source order (PART_DRG_COPY_1012 meta.copiedFrom) is captured before its copy.
  const srcRows = orders.length
    ? await prisma.$queryRaw<{ order_id: number; src: number | null }[]>(Prisma.sql`
        SELECT DISTINCT f.order_id, NULLIF(f.meta::jsonb -> 'copiedFrom' ->> 'orderId', '')::int AS src FROM drawing_files f
        WHERE f.order_id IN (${Prisma.join(orders.map((o) => o.id))}) AND f.kind = 'PRODUCTION' AND f.status = 'CURRENT' AND f.meta::jsonb ? 'copiedFrom'`)
    : [];
  const srcOf = new Map<number, number[]>();
  for (const s of srcRows) if (s.src && s.src !== Number(s.order_id)) srcOf.set(Number(s.order_id), [...new Set([...(srcOf.get(Number(s.order_id)) ?? []), Number(s.src)])]);
  const srcIds = [...new Set([...srcOf.values()].flat())].filter((id) => !orders.some((o) => o.id === id));
  const srcInfo = srcIds.length ? await prisma.order.findMany({ where: { id: { in: srcIds } }, select: { id: true, poNumber: true, docketNo: true } }) : [];

  const budget = { left: await aiMaxPerRun() };
  const budgetStart = budget.left;
  const pendingByOrder = new Map<number, Map<string, FabFeature[]>>();
  const orderRows: Row[] = [];
  const markRows: Row[] = [];
  const aiRows: Row[] = [];
  const taskRows: Row[] = [];
  const errors: Row[] = [];
  const t = { orders: 0, aiReads: 0, files: 0, found: 0, none: 0, toConfirm: 0, already: 0, notRead: 0, checked: 0, remake: 0, made: 0, keep: 0, skip: 0 };
  const captured = new Set<number>();

  const capture = async (o: { id: number; poNumber: string }, role: string) => {
    if (captured.has(o.id)) return null;
    captured.add(o.id);
    try {
      const c = await captureSheetFeatures(o.id, runUser, { apply, budget });
      t.aiReads += c.aiReads;
      if (c.pending.size) pendingByOrder.set(o.id, c.pending);
      for (const f of c.files) {
        t.files++;
        aiRows.push({
          PO: o.poNumber,
          Role: role,
          'Approved file': f.file,
          'Drawing no. / name': f.drawingNo,
          Basis: f.sure ? 'confirmed by validation / approved file of the marks' : 'linked to the marks – to confirm (every feature to confirm)',
          Marks: f.marks,
          'AI read': f.aiRead ? 'yes – 1 call (cached by file hash)' : f.cached ? 'no – cached reading' : f.aiNeeded ? `no – ${f.note ?? 'needed'}` : 'no',
          'Marks still to read': f.aiNeeded,
          'Holes / features found': f.found.length,
          'Still none': f.none.length,
          'To confirm': f.toConfirm.length,
          Note: f.note ?? '',
        });
      }
      for (const d of c.drawings.filter((x) => !/\(order file\)$/.test(x.drawingNo)))
        aiRows.push({ PO: o.poNumber, Role: role, 'Approved file': d.file ?? '', 'Drawing no. / name': `${d.drawingNo} (library row)`, Basis: 'Approved Drawing Library', Marks: d.marks, 'AI read': d.cached ? 'no – cached reading' : d.saved ? 'yes' : '–', 'Marks still to read': '', 'Holes / features found': d.saved, 'Still none': d.missing.length, 'To confirm': '', Note: d.note ?? '' });
      return c;
    } catch (e) {
      errors.push({ PO: o.poNumber, Step: 'Capture', Error: (e as Error).message });
      return null;
    }
  };

  for (const o of orders) {
    for (const sid of srcOf.get(o.id) ?? []) {
      const s = srcInfo.find((x) => x.id === sid);
      if (s) await capture({ id: s.id, poNumber: s.poNumber }, `source of the copies of ${o.poNumber}`);
    }
    const c = await capture(o, 'order');
    const capByMark = new Map((c?.marks ?? []).map((m) => [m.markNo.toUpperCase(), m]));
    for (const m of c?.marks ?? []) {
      if (m.status === 'FOUND') t.found++;
      if (m.status === 'NONE') t.none++;
      if (m.status === 'TO_CONFIRM') t.toConfirm++;
      if (m.status === 'ALREADY') t.already++;
      if (m.status === 'NOT_READ') t.notRead++;
    }
    let h: Awaited<ReturnType<typeof holesRemakeForOrder>> | null = null;
    try {
      h = await holesRemakeForOrder(o.id, runUser, { apply, task: true, pending: pendingByOrder });
    } catch (e) {
      errors.push({ PO: o.poNumber, Step: 'Re-make', Error: (e as Error).message });
    }
    t.orders++;
    if (h) {
      t.checked += h.checked;
      t.remake += h.remake.length;
      t.made += h.made.length;
      t.keep += h.keep;
      t.skip += h.skip;
      for (const e of h.errors) errors.push({ PO: o.poNumber, Step: 'Re-make', Error: e });
      if (h.task) taskRows.push({ PO: o.poNumber, Task: h.task.title, Action: h.task.action, Marks: (apply ? h.made : h.remake).join(', ') });
    }
    const files = c?.files ?? [];
    orderRows.push({
      PO: o.poNumber,
      Docket: o.docket ?? '',
      'Approved files read (no library row)': files.map((f) => `${f.file} (${f.marks} marks${f.sure ? '' : ', to confirm'})`).join('; ') || '–',
      'AI reads (this order)': c?.aiReads ?? 0,
      'Marks: holes found': (c?.marks ?? []).filter((m) => m.status === 'FOUND').length,
      'Marks: to confirm': (c?.marks ?? []).filter((m) => m.status === 'TO_CONFIRM').length,
      'Marks: still none': (c?.marks ?? []).filter((m) => m.status === 'NONE').length,
      'Marks: not read': (c?.marks ?? []).filter((m) => m.status === 'NOT_READ').length,
      'Per-mark sheets checked': h?.checked ?? 0,
      [apply ? 'Re-made (new revision, to validate)' : 'To re-make (new revision, to validate)']: apply ? (h?.made.length ?? 0) : (h?.remake.length ?? 0),
      'Kept (holes on the sheet / still none)': h?.keep ?? 0,
      'Skipped (reason in Marks)': h?.skip ?? 0,
      Task: h?.task ? `${h.task.title} – ${h.task.action}` : '–',
      Note: [h?.note, ...(h?.errors ?? [])].filter(Boolean).join('; '),
    });
    const seen = new Set<string>();
    for (const x of h?.rows ?? []) {
      seen.add(x.mark);
      const cm = capByMark.get(x.mark);
      markRows.push({
        PO: o.poNumber,
        Mark: x.mark,
        'Per-mark sheet': x.sheet ?? '',
        Capture: cm ? `${STATUS_TEXT[cm.status]}${cm.holes ? ` – ${cm.holes} hole(s)` : ''}${cm.note ? ` (${cm.note})` : ''}` : x.captured === 'not captured' ? 'still none' : 'captured before',
        'Holes on the sheet': x.sheetHoles,
        'Captured holes (approved sheet)': x.captured,
        From: x.from ?? '',
        Result:
          x.action === 'REMAKE'
            ? apply && x.fileId
              ? `re-made ${x.newSheet} (file #${x.fileId}) – holes captured, validate`
              : 'to re-make as a new revision – holes captured, validate'
            : x.action === 'KEEP'
              ? 'kept'
              : 'skipped',
        Reason: x.reason,
      });
    }
    for (const cm of c?.marks ?? []) {
      if (seen.has(cm.markNo.toUpperCase())) continue;
      markRows.push({ PO: o.poNumber, Mark: cm.markNo, 'Per-mark sheet': '–', Capture: `${STATUS_TEXT[cm.status]}${cm.holes ? ` – ${cm.holes} hole(s)` : ''}${cm.note ? ` (${cm.note})` : ''}`, 'Holes on the sheet': '', 'Captured holes (approved sheet)': '', From: cm.file, Result: 'no per-mark sheet (PER_MARK_DRAWINGS_1012 / generator makes it with these holes)', Reason: '' });
    }
  }
  const exists = !!(await prisma.$queryRawUnsafe<{ t: string | null }[]>(`SELECT to_regclass('ai_calls')::text AS t`))[0]?.t;
  const aiCalls = exists ? Number((await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ai_calls WHERE created_at >= $1`, startedAt))[0]?.n ?? 0) : null;
  const report: JobReport = {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – features captured, per-mark sheets re-made, validations recorded, task updated (edit_logs)' : 'Dry run – nothing written, no AI call (cached readings only)' },
      { Item: 'Input', Value: opts.pos.length ? `po=${opts.pos.join('|')}${notFound.length ? ` (not a live order: ${notFound.join(', ')})` : ''}` : 'every live order whose per-mark sheets show "holes not captured" (LCC 42008150 first)' },
      { Item: 'Orders', Value: t.orders },
      { Item: 'Source orders of copies captured first', Value: srcInfo.map((s) => s.poNumber).join(', ') || '–' },
      { Item: 'Approved files read without a library row', Value: t.files },
      { Item: 'Marks: holes / features found', Value: t.found },
      { Item: 'Marks: found – to confirm', Value: t.toConfirm },
      { Item: 'Marks: still none (the sheet shows none)', Value: t.none },
      { Item: 'Marks: captured before (kept – nothing overwritten)', Value: t.already },
      { Item: 'Marks: not read (AI on apply / budget used up / file not readable)', Value: t.notRead },
      { Item: 'Per-mark sheets checked', Value: t.checked },
      { Item: apply ? 'Per-mark sheets re-made (new revision, waits for validation)' : 'Per-mark sheets to re-make (new revision, waits for validation)', Value: apply ? t.made : t.remake },
      { Item: 'Kept (holes already on the sheet / still none)', Value: t.keep },
      { Item: 'Skipped (not a per-mark sheet / change request open)', Value: t.skip },
      { Item: 'Holes', Value: 'never invented – only what the approved sheet shows; unsure = to confirm; old revision superseded and kept' },
      { Item: 'AI calls', Value: `${t.aiReads} reading(s) by this job (one per file hash, cached; cap APPROVED_DWG_AI_MAX ${budgetStart}, ${budget.left} left)${aiCalls === null ? '' : ` · ${aiCalls} AI call(s) logged in the app while the job ran (all users)`}` },
      { Item: 'Job', Value: HOLES_CAPTURE_JOB },
      { Item: 'Errors', Value: errors.length },
    ],
    Orders: orderRows,
    Marks: markRows,
    'AI calls': aiRows,
    Tasks: taskRows,
  };
  if (errors.length) report.Errors = errors;
  return report;
}
