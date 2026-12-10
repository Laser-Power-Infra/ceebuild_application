// MC_BACKFILL_1012 (Puja 10-12-2026: "Add every manufacturing clearance against production plan"): every MC the app
// already holds for the live orders goes into the order's MC register (order_mfg_clearances, migration 20261215121000).
//  Sources (rules only): planning register lots (MC no. / date / qty), past register S4 (lg_order_mc), the order mail
//  check (mails read by n8n: MC issued + its reference), documents filed as MC or named as one (MC no. in the file name),
//  order mail threads whose subject names an MC (MC no. in it), fresh PO / MC applied on a revision.
//  Never invented: an MC named without a readable no. / date is saved as "MC to confirm" with its source link for Puja
//  (order page › Manufacturing clearance: Confirm with the no. / date from the source, or Dismiss). No AI read – the app
//  has no MC document read cached by file hash, so none is made (0 in the report).
//  Dry run = report; apply = register rows (created_by = the run, edit_logs per row); Undo = the run's rows not yet
//  confirmed / dismissed by Puja are deleted.
// Report: MC found / added / to confirm / orders without MC / orders planned without MC (shown, never blocked).
// Pure rules: src/lib/orders/mfgClearance.ts (tests/mfgClearance.test.ts).
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { dedupeMcs, dmy, mcCandidates, mcView, mergeMcs, MC_SOURCE_LABEL, type McEntry } from '@/lib/orders/mfgClearance';

export const MC_BACKFILL_JOB = 'MC_BACKFILL_1012';
export const MC_BACKFILL_LABEL =
  'Manufacturing clearance (MC) register – backfill (Puja 10-12-2026): every MC the app already holds for the live orders (planning register MC no. / date / qty, past register S4, order mail check, documents filed / named as MC, mail thread subjects with an MC no., fresh PO / MC applied) is saved in the order\'s MC register with its source; an MC named without a readable no. / date = "MC to confirm" for Puja with its link (never guessed, no AI). Report: MC found / added / to confirm, orders without MC, orders planned without MC. The planning screens, production card and job card show MC no(s). + date(s) or "MC pending" (never a block). Needs migration 20261215121000_order_mfg_clearances for apply; Undo deletes the run\'s rows not yet confirmed / dismissed';

type Row = Record<string, unknown>;

export async function runMcBackfill(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const { mcSourceFacts, mcTableReady, plannedWithoutMc } = await import('@/modules/orders/server/mfgClearance');
  const ready = await mcTableReady();
  if (apply && !ready) throw new Error('Apply migration 20261215121000_order_mfg_clearances first (Admin › Maintenance › Migrations), then run this job again.');

  const orders = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true, client: true }, orderBy: { id: 'asc' } });
  const ids = orders.map((o) => o.id);
  const po = new Map(orders.map((o) => [o.id, o]));
  const facts = await mcSourceFacts(ids);
  const found = dedupeMcs(mcCandidates(facts));
  const saved: McEntry[] =
    ready && ids.length
      ? (
          await prisma.$queryRaw<{ id: number; order_id: number; mc_no: string | null; mc_date: string | null; date_basis: string | null; lot: string | null; qty: number | null; qty_unit: string | null; status: string; source: string; source_key: string; source_ref: string | null; source_link: string | null; note: string | null; recorded_by: string | null }[]>(
            Prisma.sql`SELECT id, order_id, mc_no, mc_date::text AS mc_date, date_basis, lot, qty::float AS qty, qty_unit, status, source, source_key, source_ref, source_link, note, recorded_by FROM order_mfg_clearances WHERE order_id IN (${Prisma.join(ids)})`,
          )
        ).map((r) => ({
          id: r.id,
          orderId: r.order_id,
          mcNo: r.mc_no,
          mcDate: r.mc_date,
          dateBasis: (r.date_basis as McEntry['dateBasis']) ?? null,
          lot: r.lot,
          qty: r.qty,
          qtyUnit: r.qty_unit,
          status: r.status as McEntry['status'],
          source: r.source as McEntry['source'],
          sourceKey: r.source_key,
          sourceRef: r.source_ref,
          link: r.source_link,
          recordedBy: r.recorded_by,
          note: r.note,
        }))
      : [];
  const merged = mergeMcs(saved, found);
  const toAdd = merged.filter((e) => e.id === null);

  const line = (e: McEntry): Row => ({
    PO: po.get(e.orderId)?.poNumber ?? `#${e.orderId}`,
    'MC no.': e.mcNo ?? '',
    'MC date': dmy(e.mcDate) ?? '',
    'Date basis': e.mcDate ? (e.dateBasis === 'MAIL' ? 'date of the mail' : 'on the MC / register') : '',
    'Lot / qty': [e.lot, e.qty ? `${e.qty} ${e.qtyUnit ?? ''}`.trim() : null].filter(Boolean).join(' · '),
    Status: e.status === 'TO_CONFIRM' ? 'MC to confirm' : e.status === 'DISMISSED' ? 'Dismissed' : 'Recorded',
    Source: MC_SOURCE_LABEL[e.source] ?? e.source,
    'Source ref': e.sourceRef ?? '',
    Link: e.link ?? '',
    'Recorded by': e.recordedBy ?? '',
    Note: e.note ?? '',
  });
  const inRegister = (e: McEntry) => saved.some((s) => s.orderId === e.orderId && (s.sourceKey === e.sourceKey || (!!e.mcNo && !!s.mcNo && s.mcNo.toUpperCase().replace(/[^A-Z0-9]/g, '') === e.mcNo.toUpperCase().replace(/[^A-Z0-9]/g, ''))));

  const applied: Row[] = [];
  if (apply) {
    for (const e of toAdd) {
      const ins = await prisma.$queryRaw<{ id: number }[]>(Prisma.sql`INSERT INTO order_mfg_clearances (order_id, mc_no, mc_date, date_basis, lot, qty, qty_unit, status, source, source_key, source_ref, source_link, note, recorded_by, created_by_name)
        VALUES (${e.orderId}, ${e.mcNo}, ${e.mcDate}::date, ${e.mcDate ? e.dateBasis : null}, ${e.lot}, ${e.qty}, ${e.qtyUnit}, ${e.status}, ${e.source}, ${e.sourceKey}, ${e.sourceRef}, ${e.link}, ${e.note}, ${e.recordedBy}, ${user!.name})
        ON CONFLICT (order_id, source_key) DO NOTHING RETURNING id`);
      if (!ins.length) {
        applied.push({ ...line(e), Result: 'already there (saved meanwhile)' });
        continue;
      }
      await prisma.editLog.create({
        data: { tableName: 'order_mfg_clearances', recordId: ins[0].id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ job: MC_BACKFILL_JOB, ...line(e) }).slice(0, 4000), userId: user!.id, userName: user!.name },
      });
      applied.push({ ...line(e), Result: `row #${ins[0].id}` });
    }
  }

  // Per order after the run (what the planning screens show).
  const byOrder = new Map<number, McEntry[]>(ids.map((id) => [id, []]));
  for (const e of merged) byOrder.get(e.orderId)?.push(e);
  const without: Row[] = [];
  for (const [id, es] of byOrder) {
    const v = mcView(es);
    if (v.state === 'MC') continue;
    const tc = es.filter((e) => e.status === 'TO_CONFIRM');
    without.push({ PO: po.get(id)?.poNumber ?? `#${id}`, Client: po.get(id)?.client ?? '', Shows: v.text, 'To confirm': tc.map((e) => `${MC_SOURCE_LABEL[e.source]}: ${e.sourceRef ?? ''}${e.link ? ` (${e.link})` : ''}`).join(' | ') });
  }
  const planned = await plannedWithoutMc().catch(() => []);
  const toConfirm = merged.filter((e) => e.status === 'TO_CONFIRM');
  const recordedFound = found.filter((e) => e.status === 'RECORDED');
  const report: JobReport = {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – MC register rows added (edit_logs per row)' : `Dry run – report only${ready ? '' : ' (migration 20261215121000 not applied yet: apply is refused until it is)'}` },
      { Item: 'Live orders', Value: orders.length },
      { Item: 'MC found in the app (recorded with no. / date)', Value: recordedFound.length },
      { Item: 'MC named but unclear (to confirm)', Value: found.filter((e) => e.status === 'TO_CONFIRM').length },
      { Item: 'Already in the MC register', Value: found.filter(inRegister).length },
      { Item: apply ? 'Added to the register' : 'To add on apply', Value: apply ? applied.filter((r) => String(r.Result).startsWith('row')).length : toAdd.length },
      { Item: 'MC to confirm (for Puja – order page › Manufacturing clearance)', Value: toConfirm.length },
      { Item: 'Live orders without a recorded MC', Value: without.length },
      { Item: 'Orders planned without MC (cards / cutting jobs / entries – shown, not blocked)', Value: planned.length },
      { Item: 'Found by source', Value: Object.entries(found.reduce<Record<string, number>>((a, e) => ((a[MC_SOURCE_LABEL[e.source]] = (a[MC_SOURCE_LABEL[e.source]] ?? 0) + 1), a), {})).map(([k, n]) => `${k}: ${n}`).join('; ') || 'none' },
      { Item: 'AI reads', Value: '0 – rules only (no cached MC document read exists in the app; unclear ones are "MC to confirm")' },
      { Item: 'Undo', Value: 'deletes the rows of the run that Puja has not confirmed / dismissed yet' },
    ],
    'MC found': found.map((e) => ({ ...line(e), 'In register': inRegister(e) ? 'yes' : 'no' })),
    'MC to confirm': toConfirm.map(line),
    'Orders without MC': without,
    'Planned without MC': planned.map((p) => ({ PO: p.poNumber, Client: p.client ?? '', Planned: p.planned, Shows: p.view.text })),
  };
  if (apply) report.Applied = applied;
  else report['To add'] = toAdd.map(line);
  return report;
}
