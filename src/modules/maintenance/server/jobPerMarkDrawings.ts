// PER_MARK_DRAWINGS_1012 (Puja 10-12-2026: "I want the part drawing like the Lanarsy part drawing, same for all company
// part drawings."), rule 216. LCC PO 42008150 (docket CEE-000523) has no per-mark sheets: all its fabricated marks
// link to ONE combined production drawing "CB/CEE-000523/PD r0" and the generators counted that file as each mark's
// drawing. A combined / multi-mark drawing is a reference only; every mark gets its own sheet in the Lanarsy format.
//  Scope   = live orders (not cancelled / superseded / short-closed / closed / supply history) with a current
//            production drawing listing more than one mark; input po=<PO>|<PO> limits it. LCC first.
//  Per mark whose current drawing is only a combined one (src/lib/drawingmap/perMarkSheets.ts):
//            data = the data validated on the combined drawing (section, length, holes, bends) > the captured features
//            (approved-sheet features, source DRAWING) > the BOM line; holes never assumed (red "Holes not captured –
//            see approved drawing"); title block = the order's PO / party / project / state + approved drawing reference.
//            Drawn only from the validated data = VALIDATED "Validated via <combined no.> r<rev> (same data) – by
//            <validator> <date>" (BOM-line check follows the new drawing ref), else PENDING (waits for validation);
//            change request / client query open, section / cut length missing = cannot make (reason); assembly
//            drawing not approved = waits.
//  Apply   = one sheet per mark (CB/<docket>/PD/P-<mark>), its validation row, Satya's single open "Validate part
//            drawings of <PO>" task with "confirm per-mark sheets" / "validate per-mark sheets" (never a second task).
//            The combined drawing and its validations stay as they are (history).
//  Undo    = the run's sheets and validations go, BOM-line checks back to their drawing refs, its task deleted or its
//            text restored (maintenance.ts undoRun). Re-run = nothing new (every mark has its sheet).
// Server side: src/modules/drawingmap/server/perMarkSheets.ts. No AI call.
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { poNoKey } from '@/lib/orders/poNumber';
import { DATA_FROM_TEXT, PER_MARK_JOB, parsePerMarkInput, perMarkOrderSort } from '@/lib/drawingmap/perMarkSheets';

export const PER_MARK_LABEL =
  'Per-mark part drawings in the Lanarsy format for every live order whose marks have only a combined drawing (Puja 10-12-2026, rule 216; LCC PO 42008150 first – 109 marks on "CB/CEE-000523/PD r0"). A combined / multi-mark production drawing is a reference only, never the mark\'s part drawing. One sheet per mark from the data validated on the combined drawing (else the captured / approved-sheet features, else the BOM line; holes never assumed – "holes not captured – see approved drawing" in red), the order\'s PO / party / project / state and approved drawing reference in the title block. Same data as validated = "Validated via <combined no.> r<rev> (same data) – by <validator> <date>" (production not blocked), else it waits for validation; marks go into Satya\'s single "Validate part drawings of <PO>" task. Per-mark sheets without holes while the approved sheet (captured, HOLES_CAPTURE_1012) shows them are re-made as a new revision (waits for validation, old revision superseded). Report: Summary, Orders, Marks, Tasks, Holes. Undo = the run\'s sheets and validations deleted, superseded sheets current again.';
export const PER_MARK_INPUT_HELP = 'po=<PO no.>|<PO no.> – only these orders (any spelling). Empty = every live order with a combined drawing (LCC 42008150 first).';

type Row = Record<string, unknown>;

export async function runPerMarkDrawings(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const { ORDER_STATS, STATUS_SQL } = await import('@/modules/orders/server/query');
  const { CLOSED_STATUSES } = await import('@/modules/orders/columns');
  const { perMarkSheetsForOrder } = await import('@/modules/drawingmap/server/perMarkSheets');
  const { holesRemakeForOrder } = await import('@/modules/drawingmap/server/holesRemake');
  const opts = parsePerMarkInput(ctx.input);
  const startedAt = new Date();

  // Live orders with a current production drawing listing more than one mark (the exact test per mark is rule 216's).
  const live = await prisma.$queryRaw<{ id: number; po_number: string; docket_no: string | null }[]>(Prisma.sql`
    SELECT o.id, o.po_number, o.docket_no FROM orders o ${ORDER_STATS}
    WHERE o.cancel_status IS NULL AND ${STATUS_SQL} NOT IN (${Prisma.join([...CLOSED_STATUSES])})
      AND EXISTS (SELECT 1 FROM drawing_files f WHERE f.order_id = o.id AND f.kind = 'PRODUCTION' AND f.status = 'CURRENT' AND f.marks LIKE '%,%')
    ORDER BY o.id`);
  const want = new Set(opts.pos.map(poNoKey));
  const orders = perMarkOrderSort(live.filter((o) => !want.size || want.has(poNoKey(o.po_number))).map((o) => ({ id: Number(o.id), poNumber: o.po_number, docket: o.docket_no })));
  const notFound = opts.pos.filter((p) => !live.some((o) => poNoKey(o.po_number) === poNoKey(p)));

  const orderRows: Row[] = [];
  const markRows: Row[] = [];
  const taskRows: Row[] = [];
  const errors: Row[] = [];
  const t = { orders: 0, combinedOnly: 0, toMake: 0, made: 0, carried: 0, waiting: 0, cannot: 0, waits: 0, has: 0, bom: 0, holes: 0 };
  const holeRows: Row[] = [];
  const runUser = { id: user?.id ?? null, name: user?.name ?? 'dry run' };
  for (const o of orders) {
    try {
      const r = await perMarkSheetsForOrder(o.id, runUser, { apply, task: true });
      // HOLES_CAPTURE_1012: per-mark sheets without holes while the approved sheet (captured) shows them – new revision.
      const h = await holesRemakeForOrder(o.id, runUser, { apply, task: true }).catch((e) => {
        errors.push({ PO: o.poNumber, Error: `holes re-make: ${(e as Error).message}` });
        return null;
      });
      if (h) {
        t.holes += apply ? h.made.length : h.remake.length;
        for (const x of h.rows.filter((y) => y.action === 'REMAKE'))
          holeRows.push({
            PO: h.po,
            Mark: x.mark,
            'Per-mark sheet': x.sheet ?? '',
            'Holes on the sheet': x.sheetHoles,
            'Captured (approved sheet)': x.captured,
            From: x.from ?? '',
            Result: apply ? (x.fileId ? `re-made ${x.newSheet} (file #${x.fileId}) – waits for validation` : x.reason) : 'to re-make as a new revision – waits for validation',
            Reason: x.reason,
          });
        for (const e of h.errors) errors.push({ PO: h.po, Error: `holes re-make ${e}` });
        if (h.task) taskRows.push({ PO: h.po, Task: h.task.title, Action: h.task.action, 'Confirm per-mark sheets': '', 'Validate per-mark sheets': `holes captured – validate: ${(apply ? h.made : h.remake).join(', ')}` });
      }
      if (!r.combinedOnly && !r.has) continue;
      t.orders++;
      t.combinedOnly += r.combinedOnly;
      t.toMake += r.toMake;
      t.made += r.made;
      t.carried += r.carried.length;
      t.waiting += r.waiting.length;
      t.cannot += r.cannot;
      t.waits += r.waits;
      t.has += r.has;
      t.bom += r.bomLinesCarried;
      orderRows.push({
        PO: r.po,
        Docket: r.docket ?? '',
        'Combined drawing(s) – reference only': r.combinedFiles.map((f) => `${f.drawingNo} r${f.revision} (${f.marks} marks, file #${f.id})`).join('; ') || '–',
        'Marks with only a combined drawing': r.combinedOnly,
        [apply ? 'Per-mark sheets made' : 'Per-mark sheets to make']: apply ? r.made : r.toMake,
        'Validated carry-over (same data)': r.carried.length,
        'Waits for validation': r.waiting.length,
        'Cannot make (reason in Marks)': r.cannot,
        'Waits for the assembly drawing': r.waits,
        'Per-mark sheet already on file': r.has,
        [apply ? 'BOM-line checks carried' : 'BOM-line checks to carry']: apply ? r.bomLinesCarried : '(on apply)',
        Task: r.task ? `${r.task.title} – ${r.task.action}` : '–',
        Note: [r.note, ...r.errors].filter(Boolean).join('; '),
      });
      for (const x of r.rows)
        markRows.push({
          PO: r.po,
          Mark: x.mark,
          Section: x.section ?? '',
          'Length mm': x.lengthMm ?? '',
          'Combined drawing (reference)': x.combined ?? '',
          'Newest validation': x.validation,
          'Data from': x.dataFrom ? DATA_FROM_TEXT[x.dataFrom] : '',
          Holes: x.holes,
          Bends: x.bends,
          Result:
            x.action === 'HAS'
              ? 'Per-mark sheet on file'
              : x.action === 'MAKE'
                ? x.carryOver
                  ? apply && x.fileId ? 'Made – validated via the combined drawing (same data)' : 'To make – validation carries over (same data)'
                  : apply && x.fileId ? 'Made – waits for validation' : 'To make – waits for validation'
                : x.action === 'WAIT'
                  ? 'Waits (assembly drawing)'
                  : 'Cannot make',
          Reason: x.reason,
          'Per-mark sheet': x.sheet ? `${x.sheet}${x.fileId ? ` (file #${x.fileId})` : ''}` : '',
        });
      if (r.task) taskRows.push({ PO: r.po, Task: r.task.title, Action: r.task.action, 'Confirm per-mark sheets': r.carried.join(', '), 'Validate per-mark sheets': r.waiting.join(', ') });
      for (const e of r.errors) errors.push({ PO: r.po, Error: e });
    } catch (e) {
      errors.push({ PO: o.poNumber, Error: (e as Error).message });
    }
  }
  const exists = !!(await prisma.$queryRawUnsafe<{ t: string | null }[]>(`SELECT to_regclass('ai_calls')::text AS t`))[0]?.t;
  const aiCalls = exists ? Number((await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ai_calls WHERE created_at >= $1`, startedAt))[0]?.n ?? 0) : null;
  const report: JobReport = {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – per-mark sheets filed, validations recorded, task updated (edit_logs)' : 'Dry run – nothing written' },
      { Item: 'Rule 216', Value: 'A combined / multi-mark production drawing (a file linked to more than one mark with no page of its own for the mark) is a REFERENCE only – never the mark\'s part drawing. Each mark gets its own sheet in the Lanarsy format.' },
      { Item: 'Input', Value: opts.pos.length ? `po=${opts.pos.join('|')}${notFound.length ? ` (not a live order with a combined drawing: ${notFound.join(', ')})` : ''}` : 'every live order with a combined drawing (LCC 42008150 first)' },
      { Item: 'Live orders checked (a drawing listing several marks)', Value: orders.length },
      { Item: 'Orders with a combined drawing', Value: t.orders },
      { Item: 'Marks with only a combined drawing', Value: t.combinedOnly },
      { Item: apply ? 'Per-mark sheets made' : 'Per-mark sheets to make', Value: apply ? t.made : t.toMake },
      { Item: '  of which validated via the combined drawing (same data)', Value: t.carried },
      { Item: '  of which wait for validation (data differs / not validated)', Value: t.waiting },
      { Item: 'Cannot make (change request open / section or cut length missing)', Value: t.cannot },
      { Item: 'Wait for the assembly drawing approval', Value: t.waits },
      { Item: 'Per-mark sheet already on file (re-run: nothing new)', Value: t.has },
      { Item: 'BOM-line checks carried to the per-mark sheet', Value: apply ? t.bom : 'on apply' },
      { Item: 'Holes', Value: 'never assumed (standard holes OFF) – not captured = "Holes not captured – see approved drawing" in red on the sheet' },
      { Item: `Per-mark sheets ${apply ? 're-made' : 'to re-make'} with the holes of the approved sheet (captured) – HOLES_CAPTURE_1012`, Value: `${t.holes} (new revision, waits for validation; old revision superseded – sheet Holes)` },
      { Item: 'AI calls', Value: `0 by this job${aiCalls === null ? '' : ` · ${aiCalls} AI call(s) logged in the app while the job ran (all users)`}` },
      { Item: 'Job', Value: PER_MARK_JOB },
      { Item: 'Errors', Value: errors.length },
    ],
    Orders: orderRows,
    Marks: markRows,
    Tasks: taskRows,
    Holes: holeRows,
  };
  if (errors.length) report.Errors = errors;
  return report;
}
