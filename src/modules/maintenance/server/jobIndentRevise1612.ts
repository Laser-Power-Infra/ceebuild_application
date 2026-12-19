// INDENT_REVISE_1612 (Puja 16-12-2026: "update the same indent and consider the Aanchal stock lengths … we are not taking
// the 6100 angle"; KESCo N926Y-00023, IND-26-2). An ISSUED indent whose PO is not placed is planned again on the order's
// current ✓ Correct BOM and written into the SAME indent (number and ISSUED status kept). Sections named in the box are
// nested on the supplier's available lengths; every other section stays on the normal planner.
//  Box: indent=IND-26-2; lengths=Flat 50x6 @ 6100 x 1435 | Flat 50x6 @ 5900
//  Refused: RM received, a PO / order ref on a line, store bars that differ from the issued plan.
//  Undo: the indent and its lines come back from the run's copy (refused once received or ordered).
import { asStrategy, type StockUse, type Strategy } from '@/lib/planning/cutting';
import type { Client } from 'pg';
import type { Prisma } from '@prisma/client';
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { parseSupplierLengths, replanSection } from '@/lib/rm/supplierLengths';

export const INDENT_REVISE_JOB = 'INDENT_REVISE_1612';
export const INDENT_REVISE_LABEL =
  "Issued indent planned again on the corrected BOM, same indent no. (Puja 16-12-2026, KESCo IND-26-2): only while nothing is received and no PO is placed; named sections are nested on the supplier's available lengths, the rest by the normal planner. Dry run = old vs new lines.";
export const INDENT_REVISE_INPUT_HELP =
  'indent=IND-26-2; lengths=Flat 50x6 @ 6100 x 1435 | Flat 50x6 @ 5900 (section @ bar length mm x bars available; no "x" = not limited); plan=COMMON (optional: Mixed / Common lengths / 6 m only – default the indent\'s own plan); stock=take (optional: store bars the new plan uses are reserved, when the issued indent took none)';

const r1 = (n: number) => Math.round(n * 10) / 10;
type LineRow = { sectionKey: string; sectionLabel: string | null; barLengthMm: number; bars: number; bufferBars: number; wtKg: unknown };

export async function runIndentRevise1612(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const indentNo = String(ctx.input?.indent ?? '').trim();
  if (!indentNo) throw new Error(`Type the indent in the box: ${INDENT_REVISE_INPUT_HELP}`);
  const wanted = parseSupplierLengths(String(ctx.input?.lengths ?? ''));
  const { prisma } = await import('@/lib/prisma');
  const { planOrderIndent, saveIndent } = await import('@/modules/rm/server/indents');
  const { audit, lockOrder } = await import('@/modules/rm/server/common');
  const { loadSectionMasterIndex } = await import('@/modules/sections/server/keys');
  const { sectionKeyWithMaster } = await import('@/lib/bom/parse');
  const idx = await loadSectionMasterIndex();
  const norm = (k: string) => (sectionKeyWithMaster(k, idx, { storedKey: true }) ?? k).toUpperCase();

  let revisedOrderId = 0;
  const rep: JobReport = await prisma.$transaction(
    async (tx) => {
      const found = await tx.rmIndent.findUnique({ where: { indentNo }, select: { id: true, orderId: true } });
      if (!found) throw new Error(`Indent ${indentNo} not found.`);
      await lockOrder(tx, found.orderId);
      const ind = await tx.rmIndent.findUniqueOrThrow({ where: { id: found.id }, include: { lines: { orderBy: { id: 'asc' } }, receipts: { select: { receiptNo: true } } } });
      const order = await tx.order.findUnique({ where: { id: ind.orderId }, select: { poNumber: true } });

      // Puja 19-12-2026 ("cancel mt kro, remapping kro – trail ni rhega"): plan=COMMON re-plans the SAME indent on
      // common 6–7 m lengths; the indent no., ISSUED status and the change log stay.
      const planIn = String(ctx.input?.plan ?? '').trim().toUpperCase();
      if (planIn && !['MIXED', 'COMMON', 'STANDARD'].includes(planIn)) throw new Error(`plan= must be MIXED, COMMON or STANDARD (got "${planIn}")`);
      const strategy: Strategy = planIn ? asStrategy(planIn) : asStrategy(ind.strategy);
      const r = await planOrderIndent(tx, ind.orderId, strategy);
      let plan = r.plan;
      const problems: string[] = [];
      for (const [label, lengths] of wanted) {
        const key = Object.keys(r.input.sections).find((k) => norm(k) === norm(label) || norm(r.input.sections[k].label) === norm(label));
        if (!key) {
          problems.push(`Section "${label}" has no piece to buy on this order`);
          continue;
        }
        const x = replanSection(plan, r.input.pieces, key, r.input.sections[key], lengths, r.input.settings.kerfMm);
        plan = x.plan;
        for (const p of x.unplaced) problems.push(`${label}: mark ${p.markNo} ${p.lengthMm} mm × ${p.qty} does not fit the lengths given`);
      }

      if (ind.status !== 'ISSUED') problems.push(`${indentNo} is ${ind.status}, not ISSUED`);
      if (ind.kind !== 'PRIMARY') problems.push(`${indentNo} is ${ind.kind}, not the primary indent`);
      if (ind.receipts.length) problems.push(`RM already received: ${ind.receipts.map((x) => x.receiptNo).join(', ')}`);
      // Only a real supplier PO (order ref) blocks. "Ordered to" routing without a PO (Aanchal by quote, local purchase by
      // Pandeyji / Avirup – "PO not placed yet") is carried over to the new lines per section.
      const ordered = ind.lines.filter((l) => (l.orderRef ?? '').trim());
      if (ordered.length) problems.push(`PO / order reference on ${ordered.length} line(s): ${[...new Set(ordered.map((l) => l.orderRef))].join(', ')}`);
      const routing = new Map<string, { kinds: Set<string>; row: (typeof ind.lines)[number] }>();
      for (const l of ind.lines) {
        if (l.orderedToKind === 'NOT_ORDERED' || l.orderedToKind === 'HELD' || l.orderedToKind === 'STOCK') continue;
        const k = norm(l.sectionKey);
        const g = routing.get(k) ?? { kinds: new Set<string>(), row: l };
        g.kinds.add(`${l.orderedToKind}|${l.orderedToName ?? ''}|${l.vendorId ?? ''}`);
        routing.set(k, g);
      }
      for (const [k, g] of routing) if (g.kinds.size > 1) problems.push(`Section ${g.row.sectionLabel ?? k} is ordered to more than one party – set it again by hand after the revision`);
      if (ind.erpIndentNo) problems.push(`ERP indent ${ind.erpIndentNo} is linked`);
      const latest = await tx.bomUpload.findFirst({ where: { orderId: ind.orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
      if (!latest || latest.status !== 'CORRECT' || latest.id !== r.input.uploadId) problems.push('The latest BOM is not ✓ Correct');
      // Store bars are reserved on Issue: a revision may not silently take or free any.
      const stockOf = (p: unknown) =>
        ((p as { stock?: { note?: string | null; lengthMm: number; barsUsed: number }[] } | null)?.stock ?? [])
          .filter((s) => s.barsUsed > 0)
          .map((s) => `${/store#\d+/.exec(String(s.note ?? ''))?.[0] ?? 'store'} ${s.lengthMm} mm × ${s.barsUsed}`)
          .sort()
          .join(', ') || 'none';
      // stock=take (Puja 19-12-2026, store Angle 6 m bars for NC26Y-00016): store bars the new plan takes are allowed when
      // the issued plan took none; they are reserved to the indent on apply (copy in the run's backup, Undo puts them back).
      const takeStock = String(ctx.input?.stock ?? '').trim().toLowerCase() === 'take';
      const newStock = (plan as { stock?: StockUse[] }).stock ?? [];
      if (stockOf(ind.plan) !== stockOf(plan) && !(takeStock && stockOf(ind.plan) === 'none')) problems.push(`Store bars differ from the issued plan (issued: ${stockOf(ind.plan)}; now: ${stockOf(plan)})${stockOf(ind.plan) === 'none' ? ' – add stock=take to use them' : ''}`);

      // Every piece still to buy must be cut from a bar of the new plan.
      const cut = new Map<string, number>();
      for (const p of plan.patterns) for (const c of p.cuts) cut.set(`${c.markNo}|${c.lengthMm}`, (cut.get(`${c.markNo}|${c.lengthMm}`) ?? 0) + p.count);
      const need = new Map<string, { sec: string; mark: string; len: number; qty: number }>();
      for (const p of r.input.pieces) {
        const k = `${p.markNo}|${p.lengthMm}`;
        const n = need.get(k) ?? { sec: r.input.sections[p.sectionKey]?.label ?? p.sectionKey, mark: p.markNo, len: p.lengthMm, qty: 0 };
        n.qty += p.qty;
        need.set(k, n);
      }
      const pieces = [...need].map(([k, n]) => ({ Section: n.sec, Mark: n.mark, 'Cut length mm': n.len, 'Pieces needed': n.qty, 'Pieces in plan': cut.get(k) ?? 0, Check: (cut.get(k) ?? 0) >= n.qty ? 'OK' : 'SHORT' }));
      for (const p of pieces.filter((x) => x.Check === 'SHORT')) problems.push(`${p.Mark} ${p['Cut length mm']} mm: plan ${p['Pieces in plan']} of ${p['Pieces needed']}`);

      const diff = new Map<string, Record<string, unknown> & { o: number; n: number; ok: number; nk: number }>();
      const add = (l: LineRow, side: 'o' | 'n') => {
        const k = `${norm(l.sectionKey)}|${l.barLengthMm}`;
        const d = diff.get(k) ?? { Section: l.sectionLabel ?? l.sectionKey, 'Bar length mm': l.barLengthMm, o: 0, n: 0, ok: 0, nk: 0 };
        d[side] += l.bars + l.bufferBars;
        d[side === 'o' ? 'ok' : 'nk'] += Number(l.wtKg ?? 0);
        diff.set(k, d);
      };
      ind.lines.forEach((l) => add(l, 'o'));
      plan.lines.forEach((l) => add({ ...l, sectionLabel: l.sectionLabel ?? null }, 'n'));
      const lines = [...diff.values()]
        .sort((a, b) => String(a.Section).localeCompare(String(b.Section)) || Number(b['Bar length mm']) - Number(a['Bar length mm']))
        .map((d) => ({ Section: d.Section, 'Bar length mm': d['Bar length mm'], 'Bars now': d.o, 'Bars new': d.n, Change: d.n - d.o, 'Kg now': r1(d.ok), 'Kg new': r1(d.nk) }));

      let result = problems.length ? 'NOT applied – see Problems' : 'Ready to apply';
      if (ctx.apply) {
        if (problems.length) throw new Error(`Not applied: ${problems.join('; ')}`);
        const au = { id: user!.id, name: user!.name, username: 'maintenance', role: 'Admin' } as AuthUser;
        // Old lines go first, so the 2 MT purchase split does not count this indent twice.
        await tx.rmIndentLine.deleteMany({ where: { indentId: ind.id } });
        const tmp = await saveIndent(tx, ind.orderId, plan, { kind: 'PRIMARY', settings: { ...r.input.settings, confirmed: r.input.settingsConfirmed }, comparison: r.comparison, bomUploadId: r.input.uploadId, fromStock: r.fromStock, received: r.received, alreadyCut: r.alreadyCut }, au);
        const t = await tx.rmIndent.findUniqueOrThrow({ where: { id: tmp.id } });
        await tx.rmIndentLine.updateMany({ where: { indentId: tmp.id }, data: { indentId: ind.id } });
        // Same routing as before, section by section (Ordered to / name / vendor / rate / note / date), logged with the audit below.
        const carried: string[] = [];
        for (const [k, g] of routing) {
          if (g.kinds.size !== 1) continue;
          const o = g.row;
          const newLines = await tx.rmIndentLine.findMany({ where: { indentId: ind.id }, select: { id: true, sectionKey: true, bars: true, bufferBars: true } });
          for (const nl of newLines.filter((x) => norm(x.sectionKey) === k)) {
            await tx.rmIndentLine.update({
              where: { id: nl.id },
              data: {
                orderedToKind: o.orderedToKind,
                orderedToName: o.orderedToName,
                vendorId: o.vendorId,
                orderRate: o.orderRate,
                orderDate: o.orderDate,
                orderNote: o.orderNote,
                orderRev: o.orderRev,
                deliveryDate: o.deliveryDate,
                orderedBars: o.orderedBars != null ? nl.bars + nl.bufferBars : null,
                orderedByName: o.orderedByName,
                orderedAt: o.orderedAt,
              },
            });
          }
          carried.push(`${o.sectionLabel ?? k}: ${o.orderedToKind} ${o.orderedToName ?? ''}`.trim());
        }
        await tx.rmIndent.update({
          where: { id: ind.id },
          data: { strategy, plan: t.plan as Prisma.InputJsonValue, settings: t.settings as Prisma.InputJsonValue, ...(t.comparison ? { comparison: t.comparison as Prisma.InputJsonValue } : {}), bomUploadId: t.bomUploadId, totalBars: t.totalBars, totalWtKg: t.totalWtKg },
        });
        await tx.rmIndent.delete({ where: { id: tmp.id } });
        if (takeStock && stockOf(ind.plan) === 'none' && newStock.some((u) => u.barsUsed > 0)) {
          const { reserveStockForIndent } = await import('@/modules/rm/server/storeStock');
          await reserveStockForIndent(tx, newStock, indentNo, au);
        }
        await audit(tx, au, 'rm_indents', ind.id, 'REVISED', { bomUploadId: ind.bomUploadId, bars: ind.totalBars, wtKg: Number(ind.totalWtKg), lines: lines.filter((l) => l['Bars now']).map((l) => `${l.Section} ${l['Bar length mm']} × ${l['Bars now']}`) }, { bomUploadId: t.bomUploadId, bars: t.totalBars, wtKg: Number(t.totalWtKg), lines: lines.filter((l) => l['Bars new']).map((l) => `${l.Section} ${l['Bar length mm']} × ${l['Bars new']}`) });
        result = `${indentNo} updated (still ISSUED, plan ${strategy}); routing kept: ${carried.join('; ') || 'none'}`;
        revisedOrderId = ind.orderId;
      }
      return {
        Summary: [
          { Item: 'Result', Value: result },
          { Item: 'Indent', Value: `${indentNo} – PO ${order?.poNumber ?? ind.orderId}` },
          { Item: 'Plan', Value: `${ind.strategy} → ${strategy}` },
          ...[...routing.values()].filter((g) => g.kinds.size === 1).map((g) => ({ Item: 'Routing kept', Value: `${g.row.sectionLabel ?? g.row.sectionKey}: ${g.row.orderedToKind} ${g.row.orderedToName ?? ''}` })),
          { Item: 'BOM', Value: `planned on upload #${ind.bomUploadId ?? '–'}, now #${r.input.uploadId}` },
          { Item: 'Bars', Value: `${ind.totalBars} → ${plan.totals.bars + plan.totals.bufferBars}` },
          { Item: 'Weight kg', Value: `${r1(Number(ind.totalWtKg))} → ${r1(plan.totals.wtKg)}` },
          ...plan.sections.map((s) => ({ Item: `${s.sectionLabel} yield`, Value: `${s.yieldPct} %` })),
          ...problems.map((p) => ({ Item: 'Problem', Value: p })),
        ],
        'Lines old vs new': lines,
        'Pieces check': pieces,
        Warnings: plan.warnings.map((w) => ({ Warning: w })),
      };
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
  // Puja 19-12-2026: the cutting plan takes the revised indent's bars at once (material-to-come jobs per indent bar).
  if (revisedOrderId) {
    const { generateProductionPlan } = await import('@/modules/production/server/jobs');
    const j = await generateProductionPlan(revisedOrderId, { id: user!.id, name: user!.name, username: 'maintenance', role: 'Admin' } as AuthUser, 'INCREMENTAL').catch((e: Error) => ({ error: e.message.slice(0, 200) }));
    (rep.Summary as { Item: string; Value: unknown }[]).push({ Item: 'Cutting plan', Value: 'error' in j ? `not updated: ${j.error}` : `${j.pendingNewRm} pcs on the indent's new bars, ${j.fromStock} from store, ${j.fromReceipts} from received lots` });
  }
  return rep;
}

/** Undo: header and lines of the revised indent back from the run's copy; held lines the run released are held again. */
export async function undoIndentRevise(c: Client, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const bi = bk('rm_indents');
  const bl = bk('rm_indent_lines');
  const ids = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'rm_indents' AND field_name = 'REVISED' AND user_name = $1`, [runUser])).rows.map((x) => x.id);
  if (!bi || !bl || !ids.length) return 'no indent was revised';
  const used = (await c.query(`SELECT 1 FROM rm_receipts WHERE indent_id = ANY($1::int[]) UNION ALL SELECT 1 FROM rm_indent_lines WHERE indent_id = ANY($1::int[]) AND nullif(btrim(order_ref), '') IS NOT NULL LIMIT 1`, [ids])).rowCount;
  if (used) throw new Error('RM was received or a PO placed on the revised indent – it cannot be undone.');
  await c.query('DELETE FROM rm_indent_lines WHERE indent_id = ANY($1::int[])', [ids]);
  const n = (await c.query(`INSERT INTO rm_indent_lines SELECT b.* FROM ${bl} b WHERE b.indent_id = ANY($1::int[])`, [ids])).rowCount;
  await c.query(`UPDATE rm_indents x SET strategy = b.strategy, plan = b.plan, settings = b.settings, comparison = b.comparison, bom_upload_id = b.bom_upload_id, total_bars = b.total_bars, total_wt_kg = b.total_wt_kg FROM ${bi} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [ids]);
  const rel = (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'rm_indents' AND field_name LIKE 'lines ordered_to (purchase split released%' AND user_name = $1`, [runUser])).rows.map((x) => x.id);
  const h = rel.length
    ? (await c.query(`UPDATE rm_indent_lines x SET ordered_to_kind = b.ordered_to_kind, ordered_to_name = b.ordered_to_name, order_note = b.order_note, ordered_by_name = b.ordered_by_name, ordered_at = b.ordered_at FROM ${bl} b WHERE x.id = b.id AND b.ordered_to_kind = 'HELD' AND x.order_ref IS NULL AND x.indent_id = ANY($1::int[])`, [rel])).rowCount
    : 0;
  const bs = bk('rm_store_stock');
  let st = 0;
  if (bs) {
    const nos = (await c.query<{ indent_no: string }>('SELECT indent_no FROM rm_indents WHERE id = ANY($1::int[])', [ids])).rows.map((x) => x.indent_no);
    st = (await c.query(`UPDATE rm_store_stock x SET qty = b.qty, active = b.active, reserved_indent_no = b.reserved_indent_no FROM ${bs} b WHERE x.id = b.id AND x.reserved_indent_no = ANY($1::text[]) AND b.reserved_indent_no IS DISTINCT FROM x.reserved_indent_no`, [nos])).rowCount ?? 0;
  }
  return `${ids.length} indent(s) back with ${n} line(s) as issued; ${h} released line(s) held again; ${st} store row(s) back`;
}
