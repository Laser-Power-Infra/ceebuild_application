// STOCK_ASSIGN_AUTO_0912 (Puja 09-12-2026): the stock-assign auto rule run once over the requests already PENDING.
//  dry run = decision per pending request with its reasons; apply = the clear ones approved through the same approve
//  path as Puja's button (by "Auto (rule)", edit_logs, in Puja's review – not OK = bars back to free), the rest keep
//  pending with the reasons written on the request. Pure rule: src/lib/satya/stockAssignAuto.ts.
import { needUser, type JobCtx, type JobReport } from './jobTypes';

export async function runStockAssignAuto(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { autoDecideStockAssign, stockAssignAutoSettings } = await import('@/modules/satya/server/stockAssignAuto');
  const st = await stockAssignAutoSettings();
  const pending = await prisma.approvalRequest.findMany({ where: { type: 'STOCK_ASSIGN', status: 'PENDING' }, orderBy: { id: 'asc' }, select: { id: true } });
  const rows: Record<string, unknown>[] = [];
  let auto = 0;
  let done = 0;
  for (const p of pending) {
    try {
      const d = await autoDecideStockAssign(p.id, { apply });
      if (d.auto) auto++;
      if (d.applied) done++;
      rows.push({ Request: `#${p.id}`, Order: d.poNumber ?? '–', Stock: d.stock, 'Wastage %': d.scrapPct ?? '–', Decision: d.auto ? (apply ? (d.applied ? 'AUTO-APPROVED' : 'Auto – not applied') : 'Would auto-approve') : 'To Puja', Reasons: d.auto ? '' : d.reasons.join('; '), Result: d.result ?? '' });
    } catch (e) {
      rows.push({ Request: `#${p.id}`, Order: '–', Stock: '–', 'Wastage %': '–', Decision: 'To Puja', Reasons: `Check failed: ${(e as Error).message}`, Result: '' });
    }
  }
  return {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – clear requests approved by "Auto (rule)" (same approve path), the rest stay pending with reasons' : 'Dry run – decision only' },
      { Item: 'Pending stock-assign requests', Value: pending.length },
      { Item: apply ? 'Auto-approved' : 'Would auto-approve', Value: apply ? done : auto },
      { Item: 'To Puja', Value: pending.length - auto },
      { Item: 'Rule', Value: `wastage ≤ ${st.maxScrapPct} % (plan_settings.stock_assign_auto_max_scrap_pct), same section, live order with validated BOM and no supply hold, bars ≤ open need, row free and not kept, no other pending request on the row, no other order within ${st.tiePct} pt scrap at equal / higher priority (plan_settings.stock_assign_tie_pct)` },
      { Item: 'Undo', Value: "Per request in Puja's review (Approval requests › Approved › Auto › Review: not OK = bars back to free)" },
    ],
    Decisions: rows,
  };
}
