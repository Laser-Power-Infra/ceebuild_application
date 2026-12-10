// ASSEMBLY_ANNEX_1012 (Puja 10-12-2026: "Every order will have assembly drawing annex."), rule 217. Live dry runs showed
// most orders without an assembly drawing (LCC 42008150: 4P, 8P, FB, LA, LS – no views tagged; Lanarsy 112: EPC, PIL;
// OZ26826-003: A1, G; the 33-set order, UPCL orders …): ADs were made only where views are tagged on the client's
// approved sheets.
//  Scope   = every live order (not cancelled / superseded / short-closed / closed / supply history) with a BOM; input
//            po=<PO>|<PO> limits it, force=true re-makes every parts-list sheet.
//  Dry run = per order: assemblies (BOM line assembly prefix / Part No. prefix, else the only assembly of the same item,
//            else the item group IT<n>), drawn AD (views tagged – kept as today) or parts-list sheet (no views – tables
//            and text only, "View: see approved drawing <no.>" / red "approved drawing not available"), the revision an
//            apply makes (a sheet is re-made only when its content changed), AD-00 weight check vs the BOM, annexure
//            ready; Problems = lines without a prefix, weight mismatch, approved drawing missing, EXCLUDE lines.
//  Apply   = the ADs (generateAssemblyDrawings: drawn ADs only where missing, parts-list sheets, AD-00) and one
//            "Validate assembly drawings of <PO>" task for Satya per order (never a second open one). The annexure PDF is
//            built from them when opened (/api/assembly/annex?order=<id>). From then on the automatic part drawings keep
//            the sheets up to date (new revision when the BOM / part drawings change).
//  Undo    = drawing files the run made go (the rows they superseded are CURRENT again), BOM line assembly prefix /
//            part no. set by the run come back from its copy, the run's open tasks go (maintenance.ts undoRun).
// No AI call. Pure rules: src/lib/assembly/annex.ts (tests/assemblyAnnex.test.ts).
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { poNoKey } from '@/lib/orders/poNumber';
import { ANNEX_JOB, AD_TASK_SOURCE, parseAnnexInput } from '@/lib/assembly/annex';

export const ASSEMBLY_ANNEX_LABEL =
  'Assembly drawing annexure for EVERY order with a BOM (Puja 10-12-2026, rule 217): one assembly drawing per assembly (BOM line assembly / Part No. prefix, else the item group) + AD-00 index (every AD, parts, weight; total = BOM weight with a check mark). Views tagged on the client\'s approved sheets = the drawn AD as today; no views = a parts-list assembly sheet (A3: Part No., mark, member, section, cut length, qty per set, sets, total qty, unit / total weight, per-mark part drawing no., approved drawing ref.; bought-outs per set; weight per set and for the order; "View: see approved drawing <no.>" or red "approved drawing not available" – never invented geometry), DRAFT until Satya validates it, FOR APPROVAL where the order needs client approval. Apply = the ADs + one "Validate assembly drawings of <PO>" task per order; annexure PDF (AD-00 + ADs + part drawings) on the order page. Report: Summary, Orders, Assemblies, Problems. No AI. Undo = the run\'s drawings and open tasks deleted.';
export const ASSEMBLY_ANNEX_INPUT_HELP = 'po=<PO no.>|<PO no.> – only these orders (any spelling); force=true – re-make every parts-list sheet as a new revision. Empty = every live order with a BOM.';

type Row = Record<string, unknown>;
const ACTION_TEXT: Record<string, string> = {
  DRAWN_KEEP: 'Drawn AD kept (views tagged)',
  DRAWN_NEW: 'Drawn AD to generate (views tagged)',
  NEW: 'Parts-list sheet – new',
  REVISION: 'Parts-list sheet – new revision (content changed)',
  UNCHANGED: 'Unchanged (re-run: nothing new)',
};

export async function runAssemblyAnnex1012(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const startedAt = new Date();
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const { ORDER_STATS, STATUS_SQL } = await import('@/modules/orders/server/query');
  const { CLOSED_STATUSES } = await import('@/modules/orders/columns');
  const { syncAssemblyAnnex } = await import('@/modules/assembly/server/annex');
  const opts = parseAnnexInput(ctx.input);
  const au = user ? ({ id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } as AuthUser) : null;

  const live = await prisma.$queryRaw<{ id: number; po_number: string; docket_no: string | null; status: string }[]>(Prisma.sql`
    SELECT o.id, o.po_number, o.docket_no, ${STATUS_SQL} AS status FROM orders o ${ORDER_STATS}
    WHERE o.cancel_status IS NULL AND ${STATUS_SQL} NOT IN (${Prisma.join([...CLOSED_STATUSES])})
      AND EXISTS (SELECT 1 FROM bom_pieces p WHERE p.order_id = o.id)
    ORDER BY o.id`);
  const want = new Set(opts.pos.map(poNoKey));
  const orders = live.filter((o) => !want.size || want.has(poNoKey(o.po_number)));
  const notFound = opts.pos.filter((p) => !live.some((o) => poNoKey(o.po_number) === poNoKey(p)));

  const orderRows: Row[] = [];
  const asmRows: Row[] = [];
  const problemRows: Row[] = [];
  const taskRows: Row[] = [];
  const errors: Row[] = [];
  const t = { orders: 0, assemblies: 0, drawn: 0, partsList: 0, itemGroups: 0, made: 0, unchanged: 0, ready: 0, mismatch: 0, tasks: 0, noPrefix: 0, approvedMissing: 0 };
  for (const o of orders) {
    try {
      const r = await syncAssemblyAnnex(Number(o.id), au, { apply, force: opts.force, task: true });
      const v = r.overview;
      if (!v.groups.length) {
        orderRows.push({ PO: o.po_number, Docket: o.docket_no ?? '', 'Order status': o.status, Assemblies: 0, Note: v.ready.why });
        continue;
      }
      t.orders++;
      t.assemblies += v.groups.length;
      const drawn = v.groups.filter((g) => g.drawn);
      const list = v.groups.filter((g) => !g.drawn);
      t.drawn += drawn.length;
      t.partsList += list.length;
      t.itemGroups += v.groups.filter((g) => g.kind === 'ITEM').length;
      const toMake = apply ? r.made.length : v.groups.filter((g) => g.action === 'NEW' || g.action === 'REVISION' || g.action === 'DRAWN_NEW').length + (v.index.action === 'UNCHANGED' ? 0 : 1);
      t.made += toMake;
      t.unchanged += v.groups.filter((g) => g.action === 'UNCHANGED' || g.action === 'DRAWN_KEEP').length;
      if (v.ready.ready) t.ready++;
      if (!v.index.ok) t.mismatch++;
      if (r.task && r.task.action !== 'NONE') t.tasks++;
      orderRows.push({
        PO: v.po,
        Docket: v.docket ?? '',
        'Order status': o.status,
        Assemblies: v.groups.map((g) => g.key).join(', '),
        'Drawn ADs (views tagged)': drawn.map((g) => `${g.key} ${g.revisionAfter}`).join(', ') || '–',
        'Parts-list ADs': list.map((g) => `${g.key} ${g.revisionAfter}`).join(', ') || '–',
        [apply ? 'Sheets made' : 'Sheets to make']: apply ? r.made.map((m) => `${m.drawingNo.replace(/^.*\/AD-/, 'AD-')} ${m.revision}`).join(', ') || 'none (unchanged)' : toMake,
        'AD-00': `${v.index.revisionAfter}${v.index.action === 'UNCHANGED' ? ' (unchanged)' : v.index.action === 'NEW' ? ' (new)' : ' (new revision)'}`,
        'AD-00 total kg': v.index.totalKg,
        'BOM kg': v.index.bomKg,
        'Weight check': v.index.ok ? 'OK – total = BOM weight' : `MISMATCH ${v.index.diffKg} kg`,
        'Annexure ready': v.ready.ready ? 'yes' : `no – ${v.ready.why}`,
        'To validate (Satya)': v.toValidate.length,
        Task: r.task ? `${r.task.title} – ${r.task.action}${r.task.taskId ? ` (#${r.task.taskId})` : ''}` : '–',
        Annexure: `/api/assembly/annex?order=${v.orderId}&parts=1`,
      });
      for (const g of v.groups)
        asmRows.push({
          PO: v.po,
          Assembly: g.key,
          Kind: g.kind === 'ITEM' ? 'Item group (no prefix)' : 'Assembly prefix',
          Item: g.label,
          'Drawing no.': g.drawingNo,
          Type: g.drawn ? 'Drawn (views tagged)' : 'Parts-list sheet',
          'Current rev': g.current ? `${g.current.revision}${g.current.validated ? ' (validated)' : ''}` : '–',
          Action: ACTION_TEXT[g.action] ?? g.action,
          'Rev after': g.revisionAfter,
          Lines: g.lines,
          'Bought-out': g.boughtOut,
          'Weight kg (order)': g.weightKg,
          'Weight kg / set': g.perSetKg ?? '',
          Sets: g.sets ?? '',
          'On hold kg': g.heldKg || '',
          'Parts without own part drawing': g.partsWithoutDrawing,
          View: g.view,
        });
      for (const p of v.problems) {
        if (p.kind === 'NO_PREFIX') t.noPrefix++;
        if (p.kind === 'APPROVED_MISSING') t.approvedMissing++;
        problemRows.push({ PO: v.po, Problem: p.kind === 'NO_PREFIX' ? 'Line without an assembly prefix' : p.kind === 'WEIGHT_MISMATCH' ? 'Weight mismatch AD-00 vs BOM' : p.kind === 'APPROVED_MISSING' ? 'Approved drawing missing' : 'Line set to EXCLUDE (in no AD)', Assembly: p.group ?? '', Mark: p.mark ?? '', Detail: p.text });
      }
      if (r.task) taskRows.push({ PO: v.po, Task: r.task.title, Action: r.task.action, 'Assembly drawings to validate': v.toValidate.map((a) => `${a.drawingNo} ${a.revision}`).join(', ') });
    } catch (e) {
      errors.push({ PO: o.po_number, Error: (e as Error).message });
    }
  }
  const exists = !!(await prisma.$queryRawUnsafe<{ t: string | null }[]>(`SELECT to_regclass('ai_calls')::text AS t`))[0]?.t;
  const aiCalls = exists ? Number((await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ai_calls WHERE created_at >= $1`, startedAt))[0]?.n ?? 0) : null;
  const report: JobReport = {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – assembly drawings filed (edit_logs), tasks for Satya' : 'Dry run – nothing written' },
      { Item: 'Rule 217', Value: 'Every order with a BOM has an assembly drawing annexure: AD-00 + one AD per assembly (drawn where views are tagged, else a parts-list sheet – nothing drawn or assumed) + the per-mark part drawings, one PDF on the order page.' },
      { Item: 'Input', Value: `${opts.pos.length ? `po=${opts.pos.join('|')}${notFound.length ? ` (not a live order with a BOM: ${notFound.join(', ')})` : ''}` : 'every live order with a BOM'}${opts.force ? ' · force=true (every parts-list sheet re-made)' : ''}` },
      { Item: 'Live orders with a BOM checked', Value: orders.length },
      { Item: 'Orders with assemblies', Value: t.orders },
      { Item: 'Assemblies', Value: t.assemblies },
      { Item: '  drawn ADs (views tagged – kept as today)', Value: t.drawn },
      { Item: '  parts-list sheets (no views)', Value: t.partsList },
      { Item: '  of which item groups (lines without a prefix)', Value: t.itemGroups },
      { Item: apply ? 'Sheets made (incl. AD-00)' : 'Sheets to make (incl. AD-00)', Value: t.made },
      { Item: 'Unchanged (re-run: nothing new)', Value: t.unchanged },
      { Item: 'Annexure ready (every assembly with a drawing, AD-00 total = BOM weight)', Value: t.ready },
      { Item: 'Weight mismatch (AD-00 vs BOM)', Value: t.mismatch },
      { Item: 'Lines without an assembly prefix', Value: t.noPrefix },
      { Item: 'Approved drawing missing (assembly view box red)', Value: t.approvedMissing },
      { Item: apply ? 'Tasks created / refreshed for Satya' : 'Tasks to create / refresh for Satya', Value: t.tasks },
      { Item: 'Task', Value: `admin_tasks source ${AD_TASK_SOURCE} – "Validate assembly drawings of <PO>" (My tasks › To do → order › Drawings & mapping), never a second open one` },
      { Item: 'AI calls', Value: `0 by this job${aiCalls === null ? '' : ` · ${aiCalls} AI call(s) logged in the app while the job ran (all users)`}` },
      { Item: 'Job', Value: ANNEX_JOB },
      { Item: 'Errors', Value: errors.length },
    ],
    Orders: orderRows,
    Assemblies: asmRows,
    Problems: problemRows,
    Tasks: taskRows,
  };
  if (errors.length) report.Errors = errors;
  return report;
}
