// BOM_UPDATE_1012 (Puja 10-12-2026: "Update BOM … against all orders where raw material has been ordered or is available
// in stock").
//  Scope  = src/lib/bom/rmScope.ts (live orders with an issued indent / PO on an indent line / RM lot allocated / stock
//           allocated or reserved) – loaded by src/modules/orders/server/rmScope.ts; the report says which condition
//           put each order in.
//  Report = per order: latest BOM (file, upload no., status, who / when validated), issue counts (fresh BOM checks),
//           lines whose quantity is NOT SET (Qty/set given, Sets and Total qty blank), lines without a drawing no.,
//           marks on cutting jobs / indents missing from the BOM, newer BOM sources not loaded (order documents of kind
//           BOM, mail threads naming a BOM – the app does not record mail attachments).
//  Apply  = (1) an order without a BOM gets a DRAFT BOM from the planning register / quotation item BOMs (same writers as
//           BOM_BACKFILL_0612; Tally sales not used, no indent made); (2) Sets filled on not-set lines by rule only
//           (src/lib/bom/bomUpdate1012.ts planSetsFills – the other lines' sets, else the order's only PO line in set /
//           no.; never on a BOM marked correct or a mark whose part drawing is validated); (3) the BOM re-check of
//           confirmBom (recheckUpload) on every DRAFT latest BOM in scope, so the flags are fresh; (4) one "To do" task
//           per order for Satya (admin_tasks, source BOM_VALIDATE – My tasks, link to the BOM tab, closed by itself on
//           "✓ Correct BOM"); an open BOM task of the order is re-written instead of a second one.
//           No BOM is marked correct – Satya validates. Nothing is mailed.
//  Undo   = the run's open tasks go and re-written tasks get their text back; filled lines (sets / total / weight /
//           flags) and the register lines of the drafts come back from the run's copy; the run's draft BOMs go.
// The total weight after a fill uses the BOM cell-edit formula (src/modules/bom/server/mutations.ts updatePiece), copied
// into filledTotalWtKg (that file is not changed here).
import type { AuthUser } from '@/lib/auth/server';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import type { SectionStd } from '@/lib/bom/checks';
import type { RegisterLineForBom } from '@/lib/register/draftBomDb';
import { RM_SCOPE_REASONS, RM_SCOPE_REASON_LABEL, rmScopeWhy, type RmScopeReason } from '@/lib/bom/rmScope';
import {
  BOM_UPDATE_JOB,
  FILL_RULE_LABEL,
  bomTaskText,
  filledTotalWtKg,
  markKey,
  marksMissingFromBom,
  mergeTaskDetails,
  newerBomSources,
  planSetsFills,
  qtyNotSet,
  type PoLineIn,
  type SetsFill,
  type UsedMark,
} from '@/lib/bom/bomUpdate1012';
import { BOM_SOURCE_LABEL, pickBomSource, poKeyIndex, type BomSource } from '@/lib/legacy/bomBackfill';
import { needUser, type JobCtx, type JobReport } from './jobTypes';

export const BOM_UPDATE_LABEL =
  'BOM update – orders with RM ordered / in stock (Puja 10-12-2026): live orders with an issued indent, a PO on an indent line, RM lots allocated, or stock allocated / reserved. Dry run = per order the latest BOM (file, status, validated by), issue counts, lines whose quantity is not set (Qty/set given, Sets and Total qty blank), lines without a drawing no., marks on cutting jobs / indents missing from the BOM, newer BOM files / mails not loaded, orders without a BOM. Apply = Sets filled by rule only (other lines of the BOM all the same, else the order\'s only PO line in set / no.), BOM re-check, a draft BOM from the planning register / quotation for an order without one, and one "fix and validate" task per order on Satya\'s My tasks. No BOM is marked correct. Undo = tasks / fills / drafts of the run removed';
export const BOM_UPDATE_INPUT_HELP = 'po=<PO no.> – only this order of the scope (several: po=A|B). Empty = every order in scope.';

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : '');
const SOURCE_TEXT: Record<string, string> = { QUOTATION: 'Quotation item BOMs', REGISTER_2811: 'Planning register', TALLY_SALES: 'Tally sales (no marks)' };
const sourceText = (s: string | null) => (s ? (SOURCE_TEXT[s] ?? s) : 'Client BOM file');

interface MissingPlan {
  orderId: number;
  source: BomSource | null;
  regLines: (RegisterLineForBom & { orderId: number | null })[];
  itemIds: number[];
  made: string | null;
  note: string[];
}

export async function runBomUpdate1012(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { loadRmScope } = await import('@/modules/orders/server/rmScope');
  const { poNoKey } = await import('@/lib/orders/poNumber');
  const { checkPieces, isNotFabricated } = await import('@/lib/bom/checks');
  const { saleItemOfRaw } = await import('@/lib/bom/saleItems');
  const { pieceDrawingNo } = await import('@/modules/drawingmap/server/approvedRefs');
  const { toConfirmState, EMPTY_TO_CONFIRM } = await import('@/modules/drawingmap/server/approvedLink');
  const { recheckUpload, lockUpload } = await import('@/modules/bom/server/mutations');
  const { BOM_TASK_SOURCE, bomOwnerUser } = await import('@/modules/satya/server/bomValidatedRematch');
  const authUser = user ? ({ id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } as AuthUser) : null;

  // ---------------------------------------------------------------- scope
  const scope = await loadRmScope();
  const want = String(ctx.input?.po ?? '')
    .split('|')
    .map((s) => poNoKey(s))
    .filter(Boolean);
  const orders = want.length ? scope.inScope.filter((o) => want.includes(poNoKey(o.poNumber))) : scope.inScope;
  const ids = orders.map((o) => o.id);

  const sm = await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, approved: true } });
  const master = new Map<string, SectionStd>(sm.map((s) => [s.sectionKey, { kgPerM: Number(s.kgPerM), approved: s.approved }]));

  // ---------------------------------------------------------------- orders without a BOM (register > quotation)
  const withUpload = new Set((await prisma.bomUpload.findMany({ where: { orderId: { in: ids } }, select: { orderId: true }, distinct: ['orderId'] })).map((u) => u.orderId));
  const noBom = orders.filter((o) => !withUpload.has(o.id));
  const missing = new Map<number, MissingPlan>();
  if (noBom.length) {
    const { normalizeDocketNo } = await import('@/lib/dockets');
    const noBomIds = noBom.map((o) => o.id);
    const regSelect = { include: { lot: { select: { planningNo: true } } } } as const;
    const onOrders = await prisma.registerLine.findMany({ where: { duplicateOfId: null, orderId: { in: noBomIds } }, ...regSelect, orderBy: [{ sheetRow: 'asc' }, { splitIndex: 'asc' }] });
    const noOrder = await prisma.registerLine.findMany({ where: { duplicateOfId: null, orderId: null }, ...regSelect, orderBy: [{ sheetRow: 'asc' }, { splitIndex: 'asc' }] });
    const allOrders = await prisma.order.findMany({ select: { id: true, poNumber: true } });
    const aliases = await prisma.$queryRawUnsafe<{ order_id: number; alias: string }[]>('SELECT order_id, alias FROM order_ref_aliases').catch(() => []);
    const { index: poIdx, ambiguous } = poKeyIndex(
      allOrders.map((o) => ({ id: o.id, poKey: poNoKey(o.poNumber) })),
      aliases.map((a) => ({ orderId: a.order_id, key: poNoKey(a.alias) })),
    );
    const regBy = new Map<number, MissingPlan['regLines']>();
    const noBomSet = new Set(noBomIds);
    for (const l of onOrders) (regBy.get(l.orderId!) ?? regBy.set(l.orderId!, []).get(l.orderId!)!).push(l as unknown as MissingPlan['regLines'][number]);
    for (const l of noOrder) {
      const k = poNoKey(l.poNumber);
      const oid = ambiguous.has(k) ? undefined : poIdx.get(k);
      if (oid && noBomSet.has(oid)) (regBy.get(oid) ?? regBy.set(oid, []).get(oid)!).push(l as unknown as MissingPlan['regLines'][number]);
    }
    for (const o of noBom) {
      let itemIds: number[] = [];
      if (o.docketNo) {
        const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: { equals: normalizeDocketNo(o.docketNo), mode: 'insensitive' } }, select: { id: true } });
        const its = items.map((i) => i.id);
        const boms = its.length
          ? await prisma.itemBom.findMany({ where: { itemId: { in: its } }, orderBy: { id: 'desc' }, select: { itemId: true, status: true, lines: { where: { category: 'STRUCTURE', scope: 'IN_SCOPE' }, select: { id: true } } } })
          : [];
        const latestItem = new Map<number, (typeof boms)[number]>();
        for (const b of boms) if (!latestItem.has(b.itemId)) latestItem.set(b.itemId, b);
        if ([...latestItem.values()].some((b) => b.status === 'CONFIRMED' && b.lines.length > 0)) itemIds = its;
      }
      const regLines = regBy.get(o.id) ?? [];
      missing.set(o.id, { orderId: o.id, source: pickBomSource({ REGISTER: regLines.length > 0, QUOTATION: itemIds.length > 0 }), regLines, itemIds, made: null, note: [] });
    }
  }
  if (apply && user) {
    const { writeRegisterDraftBom } = await import('@/lib/register/draftBomDb');
    const { copyQuotationBomToOrder } = await import('@/modules/costing/server/orderLink');
    for (const m of missing.values()) {
      const o = orders.find((x) => x.id === m.orderId)!;
      if (m.source === 'REGISTER') {
        const r = await prisma.$transaction(
          async (tx) => {
            const fresh = m.regLines.filter((l) => l.orderId === null).map((l) => l.id);
            const w = await writeRegisterDraftBom(tx, {
              orderId: o.id, lines: m.regLines, master, setOrderId: true,
              fileName: 'Planning register (BOM update 10-12-2026)', sheetName: 'BOM AGAINST PLANING',
              columnMap: { source: 'REGISTER_2811', note: 'One piece per mark; planning lots added up', job: BOM_UPDATE_JOB },
              uploadedById: user.id, uploadedByName: user.name,
              log: { userId: user.id, userName: user.name, extra: { poNumber: o.poNumber, job: BOM_UPDATE_JOB, status: 'DRAFT' } },
            });
            if (fresh.length)
              await tx.editLog.create({ data: { tableName: 'register_lines', recordId: o.id, fieldName: 'order_id', oldValue: null, newValue: JSON.stringify({ orderId: o.id, poNumber: o.poNumber, registerLines: fresh.slice(0, 400), rule: 'PO key / saved Tally ref', job: BOM_UPDATE_JOB }).slice(0, 4000), userId: user.id, userName: user.name } });
            return w;
          },
          { timeout: 120_000 },
        );
        m.made = `${BOM_SOURCE_LABEL.REGISTER} – ${r.pieces} line(s)`;
      } else if (m.source === 'QUOTATION') {
        const r = await prisma.$transaction((tx) => copyQuotationBomToOrder(tx, o.id, m.itemIds, authUser!), { timeout: 120_000 });
        if (r) m.made = `${BOM_SOURCE_LABEL.QUOTATION} – ${r.rows} line(s)${r.missingSets ? `, ${r.missingSets} item BOM(s) without sets` : ''}`;
        else m.note.push('Quotation item BOMs gave no lines (no sets) – client BOM needed');
      }
    }
  }

  // ---------------------------------------------------------------- BOMs and what is around them
  const uploads = await prisma.bomUpload.findMany({
    where: { orderId: { in: ids } },
    select: { id: true, orderId: true, fileName: true, status: true, source: true, uploadedByName: true, createdAt: true, confirmedByName: true, confirmedAt: true, overrideNote: true },
    orderBy: { id: 'asc' },
  });
  const upsOf = new Map<number, typeof uploads>();
  for (const u of uploads) (upsOf.get(u.orderId) ?? upsOf.set(u.orderId, []).get(u.orderId)!).push(u);
  const latestOf = new Map([...upsOf].map(([k, v]) => [k, v[v.length - 1]]));
  const latestIds = [...latestOf.values()].map((u) => u.id);
  const pieceRows = latestIds.length
    ? await prisma.bomPiece.findMany({
        where: { uploadId: { in: latestIds } },
        select: { id: true, uploadId: true, rowNo: true, markNo: true, section: true, sectionKey: true, lengthMm: true, qtyPerSet: true, sets: true, totalQty: true, kgPerM: true, unitWtKg: true, raw: true },
        orderBy: [{ uploadId: 'asc' }, { rowNo: 'asc' }, { id: 'asc' }],
      })
    : [];
  type P = { id: number; uploadId: number; rowNo: number; markNo: string | null; section: string | null; sectionKey: string | null; lengthMm: number | null; qtyPerSet: number | null; sets: number | null; totalQty: number | null; kgPerM: number | null; unitWtKg: number | null; raw: unknown };
  const piecesOf = new Map<number, P[]>();
  for (const p of pieceRows) {
    const x: P = { ...p, qtyPerSet: num(p.qtyPerSet), sets: num(p.sets), totalQty: num(p.totalQty), kgPerM: num(p.kgPerM), unitWtKg: num(p.unitWtKg) };
    (piecesOf.get(p.uploadId) ?? piecesOf.set(p.uploadId, []).get(p.uploadId)!).push(x);
  }
  const groupBy = <T, K>(xs: T[], k: (x: T) => K) => {
    const m = new Map<K, T[]>();
    for (const x of xs) (m.get(k(x)) ?? m.set(k(x), []).get(k(x))!).push(x);
    return m;
  };
  const poLinesOf = groupBy(await prisma.orderPoLine.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, lineNo: true, description: true, unit: true, qty: true }, orderBy: { lineNo: 'asc' } }), (l) => l.orderId);
  const jobMarks = groupBy(await prisma.productionJobLine.findMany({ where: { job: { orderId: { in: ids } } }, select: { markNo: true, job: { select: { orderId: true, jobNo: true } } } }), (l) => l.job.orderId);
  const indentsOf = groupBy(await prisma.rmIndent.findMany({ where: { orderId: { in: ids }, status: { not: 'CANCELLED' } }, select: { orderId: true, indentNo: true, plan: true, lines: { select: { forMark: true } } } }), (i) => i.orderId);
  const docsOf = groupBy(await prisma.orderDocument.findMany({ where: { orderId: { in: ids }, kind: 'BOM' }, select: { orderId: true, fileName: true, createdAt: true, source: true } }), (d) => d.orderId!);
  const threadsOf = groupBy(await prisma.orderMailThread.findMany({ where: { orderId: { in: ids }, removed: false }, select: { orderId: true, subject: true, lastDate: true } }), (t) => t.orderId);
  const validOf = groupBy(await prisma.drawingValidation.findMany({ where: { orderId: { in: ids }, unitKind: 'PART', status: 'VALIDATED', deletedAt: null }, select: { orderId: true, markNo: true, validatedByName: true } }), (v) => v.orderId);
  const openTasks = groupBy(await prisma.adminTask.findMany({ where: { status: 'OPEN', source: BOM_TASK_SOURCE, refTable: 'orders', refId: { in: ids } }, select: { id: true, refId: true, title: true, details: true }, orderBy: { id: 'asc' } }), (t) => t.refId!);
  const owner = await bomOwnerUser();
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

  // ---------------------------------------------------------------- per order
  const scopeRows: Row[] = [];
  const statusRows: Row[] = [];
  const issueRows: Row[] = [];
  const issueLines: Row[] = [];
  const filledRows: Row[] = [];
  const notSetRows: Row[] = [];
  const missingRows: Row[] = [];
  const taskRows: Row[] = [];
  const t = { draft: 0, correct: 0, none: 0, notSetBefore: 0, notSetAfter: 0, filled1: 0, filled2: 0, noDrawing: 0, missingMarks: 0, newer: 0, taskNew: 0, taskUpd: 0, taskNone: 0, rechecked: 0 };
  const flagCount = { markLength: 0, blankQty: 0, kgm: 0, fractional: 0, section: 0 };

  for (const o of orders) {
    const why = rmScopeWhy(o.reasons);
    const byReason = (r: RmScopeReason) => o.reasons.filter((x) => x.reason === r).map((x) => x.detail || 'yes').join('; ');
    scopeRows.push({ 'PO no.': o.poNumber, Party: o.client ?? '', State: o.state ?? '', Stage: o.stage ?? '', ...Object.fromEntries(RM_SCOPE_REASONS.map((r) => [RM_SCOPE_REASON_LABEL[r], byReason(r)])), 'Why in scope': why });

    const ups = upsOf.get(o.id) ?? [];
    const up = latestOf.get(o.id) ?? null;
    const m = missing.get(o.id) ?? null;
    const madeNow = !!(m?.made && up);
    const ps = up ? (piecesOf.get(up.id) ?? []) : [];
    const label = (p: P) => p.markNo?.trim() || `row ${p.rowNo}`;
    // Drawing no. of a line: the client no. on it, else – rule 210 grandfather (fix 10-12-2026, as APPROVED_DRG_1012 /
    // PART_DRAWINGS_1012) – the client file the mark's current part drawing was validated against.
    const confirms = ps.length ? (await toConfirmState(o.id).catch(() => EMPTY_TO_CONFIRM)).confirms : EMPTY_TO_CONFIRM.confirms;
    const drgNo = (p: P): string | null => {
      const no = pieceDrawingNo(p.markNo, p.raw, p.lengthMm);
      if (no) return no;
      const c = p.markNo ? confirms.get(p.markNo.trim().toUpperCase()) : undefined;
      return c ? `${c.drawingNo}${c.revision ? ` r${c.revision}` : ''} (confirmed by validation)` : null;
    };

    // Sets fill (never on a BOM marked correct, never on a mark whose part drawing is validated).
    const valid = new Map((validOf.get(o.id) ?? []).filter((v) => v.markNo).map((v) => [markKey(v.markNo), v.validatedByName ?? 'the factory']));
    const locked = new Map<number, string>();
    for (const p of ps) {
      if (up && up.status !== 'DRAFT') locked.set(p.id, 'BOM marked correct – reopen it to edit, then set the quantity');
      else if (p.markNo && valid.has(markKey(p.markNo))) locked.set(p.id, `part drawing validated by ${valid.get(markKey(p.markNo))} – the BOM line is fixed (raise a drawing change)`);
    }
    const poLines: PoLineIn[] = (poLinesOf.get(o.id) ?? []).map((l) => ({ lineNo: l.lineNo, description: l.description, unit: l.unit, qty: num(l.qty) }));
    const plan = planSetsFills(ps, poLines, locked);
    t.notSetBefore += ps.filter(qtyNotSet).length;
    let done: SetsFill[] = plan.fills;
    const skipped = new Map<number, string>();
    if (apply && up) {
      const res = await prisma.$transaction(
        async (tx) => {
          if (!(await lockUpload(tx, up.id))) return { done: [] as SetsFill[], checked: false };
          const cur = await tx.bomUpload.findUnique({ where: { id: up.id }, select: { status: true } });
          if (cur?.status !== 'DRAFT') {
            for (const f of plan.fills) skipped.set(f.pieceId, 'BOM marked correct meanwhile – not filled');
            return { done: [] as SetsFill[], checked: false };
          }
          const ok: SetsFill[] = [];
          for (const f of plan.fills) {
            const p = await tx.bomPiece.findUnique({ where: { id: f.pieceId }, select: { qtyPerSet: true, sets: true, totalQty: true, unitWtKg: true, kgPerM: true, lengthMm: true, raw: true } });
            if (!p || p.sets !== null || p.totalQty !== null || p.qtyPerSet === null || Number(p.qtyPerSet) !== f.qtyPerSet) {
              skipped.set(f.pieceId, 'line changed meanwhile – not filled');
              continue;
            }
            const totalWtKg = filledTotalWtKg({ unitWtKg: num(p.unitWtKg), kgPerM: num(p.kgPerM), lengthMm: p.lengthMm, saleItem: !!saleItemOfRaw(p.raw) }, f.totalQty);
            await tx.bomPiece.update({ where: { id: f.pieceId }, data: { sets: f.sets, totalQty: f.totalQty, totalWtKg } });
            await tx.editLog.create({
              data: { tableName: 'bom_pieces', recordId: f.pieceId, fieldName: 'sets', oldValue: '', newValue: `${f.sets} – total qty ${f.totalQty} (${FILL_RULE_LABEL[f.rule]}: ${f.basis}; ${BOM_UPDATE_JOB})`.slice(0, 4000), userId: user!.id, userName: user!.name },
            });
            ok.push(f);
          }
          // Fresh flags (the same re-check "✓ Correct BOM" runs).
          await recheckUpload(tx, up.id);
          return { done: ok, checked: true };
        },
        { timeout: 120_000 },
      );
      done = res.done;
      if (res.checked) t.rechecked++;
    }
    const filledBy = new Map(done.map((f) => [f.pieceId, f]));
    const post = ps.map((p) => {
      const f = filledBy.get(p.id);
      return f ? { ...p, sets: f.sets, totalQty: f.totalQty } : p;
    });
    for (const f of plan.fills) {
      const p = ps.find((x) => x.id === f.pieceId)!;
      const res = skipped.get(f.pieceId) ?? (apply ? (filledBy.has(f.pieceId) ? 'Filled' : 'Not filled') : 'Will be filled on apply');
      if (filledBy.has(f.pieceId)) {
        if (f.rule === 'UPLOAD_SETS') t.filled1++;
        else t.filled2++;
      }
      filledRows.push({
        'PO no.': o.poNumber, 'BOM file': up?.fileName ?? '', Row: p.rowNo, Mark: p.markNo ?? '', 'Drawing no.': drgNo(p) ?? '', Section: p.section ?? '', 'Length mm': p.lengthMm ?? '',
        'Qty/set': f.qtyPerSet, Sets: `blank → ${f.sets}`, 'Total qty': `blank → ${f.totalQty}`, Rule: FILL_RULE_LABEL[f.rule], Basis: f.basis, Result: res,
      });
    }

    // Fresh checks on the BOM as it stands after the fills.
    const flags = checkPieces(post.map((p) => ({ markNo: p.markNo, sectionKey: p.sectionKey, lengthMm: p.lengthMm, qtyPerSet: p.qtyPerSet, sets: p.sets, totalQty: p.totalQty, kgPerM: p.kgPerM, unitWtKg: p.unitWtKg, raw: p.raw })), master);
    const marksWhere = (pred: (i: number) => boolean) => post.filter((_, i) => pred(i)).map(label);
    const lists = {
      markLength: marksWhere((i) => flags[i].flagMarkLength),
      blankQty: marksWhere((i) => flags[i].flagBlankQty),
      kgm: marksWhere((i) => flags[i].flagKgm),
      fractional: marksWhere((i) => flags[i].flagFractionalSets),
      section: marksWhere((i) => flags[i].flagSection),
    };
    for (const k of Object.keys(flagCount) as (keyof typeof flagCount)[]) flagCount[k] += lists[k].length;
    const notSetIdx = post.map((p, i) => (qtyNotSet(p) ? i : -1)).filter((i) => i >= 0);
    const unfilledWhy = new Map(plan.unfilled.map((u) => [u.pieceId, u.reason]));
    for (const i of notSetIdx) {
      const p = post[i];
      notSetRows.push({
        'PO no.': o.poNumber, 'BOM file': up?.fileName ?? '', 'BOM status': up?.status ?? '', Row: p.rowNo, Mark: p.markNo ?? '', 'Drawing no.': drgNo(p) ?? '', Section: p.section ?? '', 'Length mm': p.lengthMm ?? '',
        'Qty/set': p.qtyPerSet, 'Why not filled': skipped.get(p.id) ?? unfilledWhy.get(p.id) ?? (apply ? 'not filled' : 'filled on apply'),
      });
    }
    // In the dry run the planned fills are already in `post`: what stays not set is what Satya gets.
    t.notSetAfter += notSetIdx.length;
    const noDrawing = post.filter((p) => !isNotFabricated(p.raw) && !drgNo(p));
    t.noDrawing += noDrawing.length;

    // Marks on cutting jobs / indents not in the latest BOM.
    const used: UsedMark[] = [];
    for (const j of jobMarks.get(o.id) ?? []) used.push({ mark: j.markNo, where: `cutting job ${j.job.jobNo}` });
    for (const ind of indentsOf.get(o.id) ?? []) {
      for (const l of ind.lines) if (l.forMark) used.push({ mark: l.forMark, where: `indent ${ind.indentNo}` });
      const pats = (ind.plan as { patterns?: { cuts?: { markNo?: string }[] }[] } | null)?.patterns;
      if (Array.isArray(pats)) for (const pt of pats) for (const c of Array.isArray(pt?.cuts) ? pt.cuts : []) if (c?.markNo) used.push({ mark: c.markNo, where: `indent ${ind.indentNo} (bar plan)` });
    }
    const missingMarks = up ? marksMissingFromBom(ps.map((p) => p.markNo), used) : [];
    t.missingMarks += missingMarks.length;

    // Newer BOM sources than the latest BOM loaded before this run (a draft made now counts as none).
    const before = madeNow ? null : up ? { createdAt: up.createdAt, fileNames: ups.map((u) => u.fileName) } : null;
    const newer = newerBomSources(before, (docsOf.get(o.id) ?? []).map((d) => ({ fileName: d.fileName, createdAt: d.createdAt, source: d.source })), threadsOf.get(o.id) ?? []);
    t.newer += newer.length;

    // BOM status
    if (!up) t.none++;
    else if (up.status === 'CORRECT') t.correct++;
    else t.draft++;
    statusRows.push({
      'PO no.': o.poNumber, Party: o.client ?? '', 'BOM file': up?.fileName ?? (m?.source ? `none – draft from ${BOM_SOURCE_LABEL[m.source]} on apply` : 'none'), 'Revision (upload no.)': up ? ups.length : '', Source: up ? sourceText(up.source) : '',
      Status: up ? up.status : 'none', 'Uploaded by / on': up ? `${up.uploadedByName ?? ''} ${ymd(up.createdAt)}`.trim() : '', 'Validated by / on': up?.confirmedByName ? `${up.confirmedByName} ${ymd(up.confirmedAt)}` : '',
      'Override note': up?.overrideNote ?? '', Lines: ps.length, 'Made by this run': madeNow ? m!.made : '', 'Newer BOM source not loaded': newer.map((n) => `${n.kind}: ${n.name} (${ymd(n.date)})`).join(' | '),
    });
    issueRows.push({
      'PO no.': o.poNumber, 'BOM file': up?.fileName ?? 'none', Status: up?.status ?? 'none', Lines: ps.length,
      'Same mark different length': lists.markLength.length, 'Qty blank': lists.blankQty.length, 'kg/m off': lists.kgm.length, 'Fractional sets': lists.fractional.length, 'Section not in GTP': lists.section.length,
      'Qty not set (before)': ps.filter(qtyNotSet).length, 'Sets filled': apply ? done.length : `${plan.fills.length} (on apply)`, 'Qty not set (left)': notSetIdx.length,
      'No drawing no.': noDrawing.length, 'Marks on jobs / indents not in BOM': missingMarks.map((x) => `${x.mark} (${x.where.join(', ')})`).join('; '), 'Newer BOM source': newer.length,
    });
    post.forEach((p, i) => {
      const extra = [qtyNotSet(p) ? 'Quantity not set (Qty/set given, Sets and Total qty blank)' : null, !isNotFabricated(p.raw) && !drgNo(p) ? 'No drawing no.' : null].filter(Boolean);
      if (!flags[i].issues && !extra.length) return;
      issueLines.push({
        'PO no.': o.poNumber, 'BOM file': up?.fileName ?? '', Row: p.rowNo, Mark: p.markNo ?? '', 'Drawing no.': drgNo(p) ?? '', Section: p.section ?? '', 'Length mm': p.lengthMm ?? '',
        'Qty/set': p.qtyPerSet ?? '', Sets: p.sets ?? '', 'Total qty': p.totalQty ?? '', Issues: [flags[i].issues, ...extra].filter(Boolean).join('; '),
      });
    });
    if (!up) {
      missingRows.push({
        'PO no.': o.poNumber, Party: o.client ?? '', 'Why in scope': why,
        'Source found': m?.source ? `${BOM_SOURCE_LABEL[m.source]}${m.source === 'REGISTER' ? ` (${m.regLines.length} register line(s))` : ` (${m.itemIds.length} docket item(s))`}` : 'none',
        Action: m?.source ? (apply ? (m.made ? `Draft BOM made – ${m.made} (not validated)` : m.note.join('; ') || 'not made') : `Draft BOM from the ${BOM_SOURCE_LABEL[m.source].toLowerCase()} on apply (not validated)`) : 'No BOM source – client BOM needed',
      });
    } else if (madeNow) {
      missingRows.push({ 'PO no.': o.poNumber, Party: o.client ?? '', 'Why in scope': why, 'Source found': BOM_SOURCE_LABEL[m!.source!], Action: `Draft BOM made – ${m!.made} (not validated); ${notSetIdx.length} line(s) qty not set, ${flags.filter((f) => f.issues).length} line(s) flagged` });
    }

    // Satya's task
    const task = bomTaskText({
      po: o.poNumber, why,
      bom: up ? { file: up.fileName, status: up.status } : null,
      draftMade: madeNow ? `Draft BOM made from the ${m!.made}` : m?.source && !apply ? `Draft BOM from the ${BOM_SOURCE_LABEL[m.source].toLowerCase()} (made on apply)` : null,
      qtyNotSet: notSetIdx.map((i) => label(post[i])),
      filled: done.map((f) => `${f.markNo ?? 'row'} → ${f.sets} sets`),
      ...lists,
      noDrawing: noDrawing.map(label),
      missingMarks: missingMarks.map((x) => x.mark),
      newerSources: newer.map((n) => `${n.kind === 'Mail thread' ? 'mail' : 'file'} "${n.name}" (${ymd(n.date)})`),
    });
    const open = (openTasks.get(o.id) ?? [])[0] ?? null;
    const assignee = owner?.name ?? 'Satya (login not found – assign on Users & tasks)';
    if (!task.needed) {
      t.taskNone++;
      taskRows.push({ 'PO no.': o.poNumber, Task: '', 'Assigned to': '', Action: 'None – BOM validated and nothing to fix', Details: '' });
      continue;
    }
    if (open) {
      t.taskUpd++;
      const details = mergeTaskDetails(open.details, task.details);
      if (apply) {
        await prisma.adminTask.update({ where: { id: open.id }, data: { details } });
        await prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: open.id, fieldName: 'details', oldValue: (open.details ?? '').slice(0, 4000), newValue: JSON.stringify({ job: BOM_UPDATE_JOB, order: o.poNumber, items: task.items }).slice(0, 4000), userId: user!.id, userName: user!.name } });
      }
      taskRows.push({ 'PO no.': o.poNumber, Task: open.title, 'Assigned to': assignee, Action: apply ? 'Open BOM task re-written (no second task)' : 'Open BOM task will be re-written (no second task)', Details: details });
      continue;
    }
    t.taskNew++;
    if (apply) {
      const row = await prisma.adminTask.create({
        data: { title: task.title, details: task.details, assignedToUserId: owner?.id ?? null, assignedToName: owner?.name ?? FACTORY_OWNER_NAME, dueDate: new Date(`${today}T00:00:00Z`), source: BOM_TASK_SOURCE, refTable: 'orders', refId: o.id, createdByName: user!.name },
      });
      await prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ title: task.title, assignedTo: owner?.name ?? FACTORY_OWNER_NAME, order: o.poNumber, items: task.items, job: BOM_UPDATE_JOB }).slice(0, 4000), userId: user!.id, userName: user!.name } });
    }
    taskRows.push({ 'PO no.': o.poNumber, Task: task.title, 'Assigned to': assignee, Action: apply ? 'Task added' : 'Task will be added', Details: task.details });
  }

  const cnt = (r: RmScopeReason) => orders.filter((o) => o.reasons.some((x) => x.reason === r)).length;
  return {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – sets filled by rule, BOMs re-checked, drafts made, tasks added (edit_logs)' : 'Dry run – nothing written' },
      { Item: 'Orders in scope (live, RM ordered / in stock)', Value: `${orders.length}${want.length ? ` (input po=${String(ctx.input?.po)})` : ''}` },
      ...RM_SCOPE_REASONS.map((r) => ({ Item: `  ${RM_SCOPE_REASON_LABEL[r]}`, Value: cnt(r) })),
      { Item: 'Left out – not live (cancelled / superseded / short-closed / closed / supply history)', Value: scope.notLive.length },
      { Item: 'Conditions not checked (table not on the server)', Value: scope.notChecked.map((r) => RM_SCOPE_REASON_LABEL[r]).join('; ') || 'none' },
      { Item: 'Latest BOM DRAFT / CORRECT / none', Value: `${t.draft} / ${t.correct} / ${t.none}` },
      { Item: 'Issues (fresh check): same mark different length / qty blank / kg/m off / fractional sets / section not in GTP', Value: `${flagCount.markLength} / ${flagCount.blankQty} / ${flagCount.kgm} / ${flagCount.fractional} / ${flagCount.section}` },
      { Item: 'Lines with quantity not set (Qty/set given, Sets and Total qty blank)', Value: t.notSetBefore },
      { Item: apply ? 'Sets filled: other lines of the BOM / order\'s only PO line in set / no.' : 'Sets to fill on apply', Value: apply ? `${t.filled1} / ${t.filled2}` : filledRows.length },
      { Item: 'Lines still not set – for Satya', Value: t.notSetAfter },
      { Item: 'Lines without a drawing no.', Value: t.noDrawing },
      { Item: 'Marks on cutting jobs / indents not in the BOM', Value: t.missingMarks },
      { Item: 'Newer BOM sources not loaded (order documents / mail threads)', Value: t.newer },
      { Item: 'Orders without a BOM: draft offered / no source', Value: `${[...missing.values()].filter((m) => m.source).length} / ${[...missing.values()].filter((m) => !m.source).length}` },
      { Item: 'BOMs re-checked (DRAFT)', Value: apply ? t.rechecked : 'on apply' },
      { Item: 'Tasks for Satya: new / open task re-written / none needed', Value: `${t.taskNew} / ${t.taskUpd} / ${t.taskNone}` },
      { Item: 'Satya login (task owner)', Value: owner ? owner.name : 'not found – tasks without a login (assign on Users & tasks)' },
      { Item: 'Validation', Value: 'No BOM is marked correct by this job – Satya validates ("✓ Correct BOM" closes his task)' },
      { Item: 'Mail / WhatsApp', Value: 'none' },
    ],
    'Orders in scope (why)': scopeRows,
    'BOM status per order': statusRows,
    'Issues per order': issueRows,
    'Issue lines': issueLines,
    'Qty filled': filledRows,
    'Qty not set (for Satya)': notSetRows,
    'Missing BOM': missingRows,
    'Tasks created': taskRows,
    'Left out - not live': scope.notLive.map((o) => ({ 'PO no.': o.poNumber, Party: o.client ?? '', Stage: o.stage ?? '', 'Cancel status': o.cancelStatus ?? '', 'Would be in scope for': rmScopeWhy(o.reasons) })),
  };
}
