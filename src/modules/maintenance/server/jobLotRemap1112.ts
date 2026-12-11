// LOT_REMAP_1112 (Puja 11-12-2026: "map the 84 bars Angle 75 to OZ26D08-001"): a received lot's bars mapped to an order.
//  Box: receipt=<receipt or invoice no.>; section=<section>; length=<measured mm>; nos=<bars of the lot, optional>;
//       order=<PO no. of the target order>; bars=<bars to map, default all>; reason=<text>
//  Dry run = the lot found (exactly one by receipt / invoice no. + section + measured length (+ nos) – else nothing),
//  its decision (accepted / vendor hold / …), where its bars are now, the target order and its open BOM need of the
//  section, the new shares. Apply = reallocateLot (the Re-allocate button's function: MANUAL rows, reason, edit_logs,
//  plan re-run); a lot's decision (vendor hold, over length) is not changed. Undo = the run's rows deleted, the lot's
//  earlier rows active again from the run's copy.
import type { AuthUser } from '@/lib/auth/server';
import type { Client as PgClient } from 'pg';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

export const LOT_REMAP_LABEL =
  'Received lot → order (Puja 11-12-2026: "map the 84 bars Angle 75 to OZ26D08-001"): the lot is found by receipt / invoice no. + section + measured length (+ nos) – exactly one lot, else nothing is moved; dry run = the lot, its decision (accepted / vendor hold), where its bars are now, the target order\'s open BOM need of the section and the new shares; apply = the Re-allocate function (MANUAL rows with the reason, edit_logs, plan re-run) – the lot\'s decision (vendor hold / over length) is not changed. Undo = the lot\'s earlier allocation back.';
export const LOT_REMAP_INPUT_HELP =
  'receipt=RCV-261205-191833; section=Angle 75x75x6; length=5000; nos=84; order=OZ26D08-001; reason=R-PO-138 was ordered for the 33 sets (Puja 11-12-2026)   (bars=<n> to map part of the lot)';

type Row = Record<string, unknown>;

export async function runLotRemap1112(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const inp = ctx.input ?? {};
  const s = (k: string) => String(inp[k] ?? '').trim();
  const receiptNo = s('receipt');
  const section = s('section');
  const length = Number(s('length'));
  const nos = s('nos') ? Number(s('nos')) : null;
  const orderPo = s('order');
  const bars = s('bars') ? Number(s('bars')) : null;
  const reason = s('reason');
  const summary: Row[] = [{ Item: 'Mode', Value: apply ? 'APPLY' : 'Dry run – nothing written' }, { Item: 'Box', Value: ctx.inputText ?? '' }];
  const missing = [!receiptNo && 'receipt', !section && 'section', !(length > 0) && 'length', !orderPo && 'order', !reason && 'reason'].filter(Boolean);
  if (missing.length) {
    summary.push({ Item: 'Result', Value: `Nothing done – give ${missing.join(', ')} in the box` });
    return { Summary: summary };
  }

  const { prisma } = await import('@/lib/prisma');
  const { pickLot, remapShares, sameSection } = await import('@/lib/rm/lotRemap');
  const { poNoKey } = await import('@/lib/orders/poNumber');
  const { lotShares } = await import('@/modules/rm/server/lotAllocationRead');

  const lots = await prisma.$queryRawUnsafe<{ id: number; section_key: string; section_label: string | null; measured_length_mm: number; nos: number; decision: string; length_status: string; decision_reason: string | null; receipt_no: string; invoice_no: string | null; receipt_date: Date; order_id: number }[]>(
    `SELECT l.id, l.section_key, l.section_label, l.measured_length_mm, l.nos, l.decision, l.length_status, l.decision_reason, r.receipt_no, r.invoice_no, r.receipt_date, r.order_id
       FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id
      WHERE upper(r.receipt_no) = upper($1) OR upper(coalesce(r.invoice_no, '')) = upper($1) ORDER BY l.id`,
    receiptNo,
  );
  const pick = pickLot(
    lots.map((l) => ({ id: l.id, section: `${l.section_label ?? ''} ${l.section_key}`.trim(), lengthMm: l.measured_length_mm, nos: l.nos })),
    { section, lengthMm: length, nos },
  );
  summary.push({ Item: 'Receipt / invoice', Value: `${receiptNo}: ${lots.length} lot(s)` });
  if (!pick.lot) {
    summary.push({ Item: 'Result', Value: `Nothing done – ${pick.why}` });
    return { Summary: summary, Lots: lots.map((l) => ({ Lot: l.id, Receipt: l.receipt_no, Section: l.section_label ?? l.section_key, 'Measured mm': l.measured_length_mm, Bars: l.nos, Decision: l.decision })) };
  }
  const lot = lots.find((l) => l.id === pick.lot!.id)!;
  const orders = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true } });
  const targets = orders.filter((o) => poNoKey(o.poNumber) === poNoKey(orderPo));
  if (targets.length !== 1) {
    summary.push({ Item: 'Result', Value: `Nothing done – ${targets.length ? 'more than one live order' : 'no live order'} with PO ${orderPo}` });
    return { Summary: summary };
  }
  const target = targets[0];
  if (lot.decision === 'REJECTED') {
    summary.push({ Item: 'Result', Value: 'Nothing done – the lot is rejected (not stock)' });
    return { Summary: summary };
  }
  const current = (await lotShares([lot.id])).get(lot.id) ?? [];
  const po = new Map(orders.map((o) => [o.id, o.poNumber]));
  const shareText = (xs: { orderId: number | null; bars: number }[]) => xs.map((x) => `${x.orderId ? (po.get(x.orderId) ?? `order #${x.orderId}`) : 'Free'} ${x.bars}`).join(', ') || 'none';
  const next = remapShares(current.map((c) => ({ orderId: c.orderId, bars: c.bars })), lot.nos, target.id, bars);
  // The target order's open BOM need of the section (latest BOM upload; information only).
  const latest = await prisma.bomUpload.findFirst({ where: { orderId: target.id }, orderBy: { id: 'desc' }, select: { id: true } });
  const pieces = latest
    ? await prisma.bomPiece.findMany({ where: { uploadId: latest.id }, select: { markNo: true, section: true, sectionKey: true, lengthMm: true, totalQty: true } })
    : [];
  const need = pieces.filter((p) => sameSection(section, `${p.section ?? ''} ${p.sectionKey ?? ''}`));
  const needRows = need.map((p) => ({ Mark: p.markNo, Section: p.section ?? p.sectionKey, 'Cut mm': p.lengthMm, Pcs: p.totalQty?.toNumber() ?? null, 'Pcs per bar (lot length)': p.lengthMm ? Math.floor(lot.measured_length_mm / (p.lengthMm + 3)) : null }));

  summary.push(
    { Item: 'Lot', Value: `${lot.section_label ?? lot.section_key} × ${lot.measured_length_mm} mm × ${lot.nos} bars – receipt ${lot.receipt_no}${lot.invoice_no ? ` (inv ${lot.invoice_no})` : ''} dt ${lot.receipt_date.toISOString().slice(0, 10)}` },
    { Item: 'Decision', Value: `${lot.decision}${lot.length_status !== 'OK' ? ` · length ${lot.length_status}` : ''}${lot.decision_reason ? ` – ${lot.decision_reason}` : ''} (not changed by this job)` },
    { Item: 'Allocated now', Value: shareText(current) },
    { Item: 'Target order', Value: `${target.poNumber} (order #${target.id})` },
    { Item: 'Target BOM need of the section', Value: need.length ? need.map((p) => `${p.markNo} ${p.lengthMm} mm × ${p.totalQty?.toNumber() ?? '?'}`).join(', ') : 'no BOM line of this section on the latest BOM' },
    { Item: 'New shares', Value: next.error ? `– (${next.error})` : shareText(next.shares) },
  );
  if (next.error) {
    summary.push({ Item: 'Result', Value: `Nothing done – ${next.error}` });
    return { Summary: summary, 'Target need': needRows };
  }
  if (!apply) {
    summary.push({ Item: 'Result', Value: 'Dry run – apply maps the bars as shown' });
    return { Summary: summary, 'Target need': needRows };
  }
  const { reallocateLot } = await import('@/modules/rm/server/lotAllocations');
  const au = { id: user!.id, name: user!.name, username: 'maintenance', role: 'Admin' } as AuthUser;
  await reallocateLot(lot.id, next.shares, `${reason} – LOT_REMAP_1112`, au);
  const after = (await lotShares([lot.id])).get(lot.id) ?? [];
  summary.push({ Item: 'Result', Value: `Mapped – allocated now: ${shareText(after)}` });
  return { Summary: summary, 'Target need': needRows };
}

/** Undo: the run's allocation rows deleted; the lot's rows the run switched off active again (from the run's copy). */
export async function undoLotRemap(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const lotIds = (await c.query('SELECT DISTINCT lot_id FROM rm_lot_allocations WHERE created_by_name = $1', [runUser])).rows.map((r) => Number(r.lot_id));
  if (!lotIds.length) return 'no lot allocation rows of the run';
  const del = await c.query('DELETE FROM rm_lot_allocations WHERE created_by_name = $1', [runUser]);
  const copy = bk('rm_lot_allocations');
  const back = copy
    ? await c.query(`UPDATE rm_lot_allocations x SET active = b.active FROM ${copy} b WHERE x.id = b.id AND x.lot_id = ANY($1::int[]) AND x.active IS DISTINCT FROM b.active`, [lotIds])
    : { rowCount: 0 };
  return `${del.rowCount} lot allocation row(s) of the run deleted, ${back.rowCount} earlier row(s) active again (lots ${lotIds.join(', ')})`;
}
