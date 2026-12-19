// LANARSY_L50_HOLES_1812 (Puja 18-12-2026 "drawing ko approved drawings ke according match karke do"). The L50x50x6
// bracing / belting angles of the Lanarsy PO (…/2026-27/112): per-mark part drawings without holes ("Holes not
// captured") or with holes taken from the old 354DM drawing are re-made as a NEW revision with the holes / slots / end
// cuts of the SBPDCL approved drawings, checked by hand (src/lib/drawingmap/lanarsyL50Holes.ts). The checked values
// REPLACE the sheet's own holes (holesRemakeForOrder replace). Every new revision waits for Satya's validation (marks
// in his single "Validate part drawings of <PO>" task), the old revision is superseded and kept (edit_logs). A mark is
// changed only when its sheet is L50X50X6 and its cut length = the approved length. No AI call.
//  Input  = po=<PO>|<PO> (empty = the Lanarsy PO).
//  Report = Summary, Marks (mark, approved drawing, pattern, sheet, result).
//  Undo   = as HOLES_CAPTURE_1012: the re-made sheets and their validations go, the superseded sheets are current again.
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { poNoKey } from '@/lib/orders/poNumber';
import { LANARSY_L50_FROM, LANARSY_L50_JOB, l50Features, l50SheetFits, matchL50Mark, parseL50Input } from '@/lib/drawingmap/lanarsyL50Holes';
import type { FabFeature } from '@/lib/fabdrawing/geometry';
import { storedPartModel } from '@/lib/drawingmap/partDrawingCopy';

export const LANARSY_L50_LABEL =
  'Lanarsy L50x50x6 part drawings as per the SBPDCL approved drawings (Puja 18-12-2026; PO LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112). Bracing angles 2344 (HT-010/011/013/014/015), 2296 / 2234 and belting angles 1940 / 1737 (HT-025…029): holes, slots (gauge 28) and end cuts read from the approved sheets and checked by hand REPLACE the sheet\'s missing / wrong holes (old 354DM pattern on HT-028/907, HT-029/909, HT-029/910). Only marks whose sheet is L50X50X6 with the approved cut length. Each mark gets a NEW revision that waits for Satya\'s validation (his single "Validate part drawings of <PO>" task); the old revision is superseded and kept. Two approved-sheet doubts print "to confirm" (1940: label 4 slots vs 6 drawn; 2234: chain 2231). No AI call. Undo = re-made sheets and validations removed, old sheets current again.';
export const LANARSY_L50_INPUT_HELP = 'po=<PO no.>|<PO no.>, kinds=B2344|B2296|B2234|L1940|L1737 (optional) – empty = LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112 (Lanarsy).';

type Row = Record<string, unknown>;

export async function runLanarsyL50Holes1812(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { currentPartDrawings } = await import('@/modules/drawingValidation/server/service');
  const { holesRemakeForOrder } = await import('@/modules/drawingmap/server/holesRemake');
  const opts = parseL50Input(ctx.input);
  const runUser = { id: user?.id || null, name: user?.name ?? 'dry run' };
  const want = new Set(opts.pos.map(poNoKey));
  const orders = (await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true, docketNo: true } })).filter((o) => want.has(poNoKey(o.poNumber)));
  const markRows: Row[] = [];
  const errors: Row[] = [];
  const t = { orders: orders.length, marks: 0, fit: 0, notFit: 0, remake: 0, made: 0, keep: 0, skip: 0 };
  const taskRows: Row[] = [];

  for (const o of orders) {
    const current = await currentPartDrawings([o.id]);
    // Per-mark sheets (DF) keep their model in drawing_files.meta (the map carries a model only for generated drawings).
    const dfIds = [...new Set([...current].filter(([k, c]) => k.startsWith(`${o.id}|`) && c.kind === 'DF').map(([, c]) => c.id))];
    const dfMeta = new Map((dfIds.length ? await prisma.drawingFile.findMany({ where: { id: { in: dfIds } }, select: { id: true, meta: true, source: true } }) : []).map((f) => [f.id, f]));
    const pending = new Map<string, FabFeature[]>();
    const picked: string[] = [];
    const seen = new Set<string>();
    for (const [k, c] of current) {
      if (!k.startsWith(`${o.id}|`)) continue;
      const mk = k.slice(k.indexOf('|') + 1);
      if (seen.has(mk)) continue;
      const match = matchL50Mark(mk);
      if (!match || (opts.kinds.length && !opts.kinds.includes(match.kind))) continue;
      seen.add(mk);
      t.marks++;
      const df = c.kind === 'DF' ? dfMeta.get(c.id) : null;
      const model = c.kind === 'DF' ? (df?.source === 'GENERATED' ? storedPartModel(df.meta, c.page) : null) : c.model;
      const fit = l50SheetFits(match.pattern, { section: model?.section, lengthMm: model?.lengthMm });
      const base = { PO: o.poNumber, Mark: mk, 'Approved drawing': `${match.drawingNo} (${match.pattern.member})`, 'Approved length': match.pattern.lengthMm, Sheet: `${c.drawingNo} r${c.revision} (${c.kind}${c.kind === 'GD' ? ' – generated drawing, not re-made here' : ''})` };
      if (!model) {
        t.notFit++;
        markRows.push({ ...base, Result: 'skipped', Reason: c.kind === 'DF' && df?.source !== 'GENERATED' ? 'current sheet is an uploaded file (not generated) – not changed' : 'no stored drawing model on the current sheet – not changed' });
        continue;
      }
      if (!fit.ok) {
        t.notFit++;
        markRows.push({ ...base, Result: 'skipped', Reason: fit.reason });
        continue;
      }
      t.fit++;
      pending.set(mk, l50Features(mk, match));
      picked.push(mk);
      markRows.push({ ...base, Result: 'pattern set', Reason: match.pattern.doubt ?? '' });
    }
    if (!picked.length) continue;
    try {
      const h = await holesRemakeForOrder(o.id, runUser, { apply, task: true, marks: picked, current, pending: new Map([[o.id, pending]]), replace: true, from: LANARSY_L50_FROM });
      t.remake += h.remake.length;
      t.made += h.made.length;
      t.keep += h.keep;
      t.skip += h.skip;
      for (const e of h.errors) errors.push({ PO: o.poNumber, Error: e });
      for (const x of h.rows) {
        const r = markRows.find((m) => m.PO === o.poNumber && m.Mark === x.mark);
        const res = x.action === 'REMAKE' ? (apply && x.fileId ? `re-made ${x.newSheet} (file #${x.fileId}) – validate` : 'to re-make as a new revision – validate') : x.action === 'KEEP' ? 'kept' : 'skipped';
        if (r) Object.assign(r, { 'Holes now': x.sheetHoles, 'Approved holes': x.captured, Result: res, Reason: [x.reason, r.Reason].filter(Boolean).join(' · ') });
      }
      if (h.task) taskRows.push({ PO: o.poNumber, Task: h.task.title, Action: h.task.action });
      if (h.note) errors.push({ PO: o.poNumber, Error: h.note });
    } catch (e) {
      errors.push({ PO: o.poNumber, Error: (e as Error).message });
    }
  }

  const report: JobReport = {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – new revisions made, old superseded, validations pending, task updated (edit_logs)' : 'Dry run – nothing written' },
      { Item: 'Input', Value: `po=${opts.pos.join('|')}${orders.length ? '' : ' (no live order found)'}` },
      { Item: 'Orders', Value: t.orders },
      { Item: 'L50x50x6 marks of the approved drawings found', Value: t.marks },
      { Item: 'Marks with section + length as approved', Value: t.fit },
      { Item: 'Marks skipped (section / length differs, uploaded sheet)', Value: t.notFit },
      { Item: apply ? 'Sheets re-made (new revision, waits for validation)' : 'Sheets to re-make (new revision, waits for validation)', Value: apply ? t.made : t.remake },
      { Item: 'Kept / skipped by the re-make', Value: `${t.keep} / ${t.skip}` },
      { Item: 'Source', Value: LANARSY_L50_FROM },
      { Item: 'Job', Value: LANARSY_L50_JOB },
      { Item: 'Errors', Value: errors.length },
    ],
    Marks: markRows,
    Tasks: taskRows,
  };
  if (errors.length) report.Errors = errors;
  return report;
}
