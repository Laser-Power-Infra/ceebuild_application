// BOM_SCOPE_1112 (rule 225, Puja 11-12-2026 – "Row 5": LCC PO 42008150, docket CEE-000523): BOM rows corrected in the
// backend with the same server functions as the BOM tab row menu (src/modules/bom/server/rowScope.ts rowScopeAct),
// WITHOUT reopening the ✓ Correct BOM. Generic – any order:
//   po=<PO no.>; remove=<marks / Part Nos. separated by |>; fabricate=<…>; boughtOut=<…>; clientSupply=<…>; restore=<…>;
//   reason=<text for every row>; fabReason=<text for the switch rows>; docket=<CEE-…> (only when the PO no. is on two orders)
// Rows are found by Part No. (bom_pieces.part_no JB-n / BO-n) first, else the mark no. (R01 = R1 when only one matches),
// on the order's current BOM.
//  Dry run = report: the rows found (qty, kg, description, state now), blockers (issued indent / open card / cutting job –
//            the row is then not changed), the effects (BOM weight before / after, assembly drawings AD-00 / AD-<prefix>
//            totals before / after, draft / issued indent lines and plan / job lines of the marks, costing) and, for a
//            row switched to fabricated, what its part drawing has and lacks (section in the master, cut length, approved
//            drawing / sheet, holes captured) – a part drawing is never drawn with invented dimensions.
//  Apply   = rowScopeAct per row (history bom_line_fixes + edit_logs as the run user, the BOM stays ✓ Correct), then once
//            per order: RM lots re-mapped / re-allocated and the uncut plan re-reserved (afterBomCorrect), and the
//            automatic part-drawing run for the order (its result for the fabricated marks in the report).
//  Undo    = (maintenance.ts undoRun → undoBomScope) the rows' scope columns, raw (switch) and flags back from the run's
//            copy, the run's history rows deleted; the lots / plan follow on the next BOM confirm / receipt.
// No AI call, no mail.
import type { Client as PgClient } from 'pg';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import type { AuthUser } from '@/lib/auth/server';
import { poNoKey, poNoKeySql } from '@/lib/orders/poNumber';
import { norm } from '@/lib/drawingmap/mapping';
import {
  fabOverrideOf,
  isOurSupply,
  parseScopeJobInput,
  planScopeAction,
  rowIsBoughtOut,
  rowsForRef,
  scopeBlockers,
  blockerText,
  SCOPE_ACTION_LABEL,
  type ScopeAction,
} from '@/lib/bom/scope';

export const BOM_SCOPE_JOB = 'BOM_SCOPE_1112';
export const BOM_SCOPE_LABEL =
  'BOM rows: Remove – not in PO scope / Bought-out ↔ Fabricated / Client supply, without reopening the ✓ Correct BOM (rule 225, Puja 11-12-2026; first use LCC PO 42008150 / CEE-000523: JB-1 ISO box, JB-2 PT junction box, BO-17 M8 box bolts removed, JB-3 PT junction box post → fabricated). Dry run = rows found (qty, kg, description), blockers (issued indent / open card / cutting job), effects (BOM weight, AD-00 / AD totals, indent / plan lines, costing) and what the part drawing of a fabricated row has / lacks; apply = the BOM tab row actions as the run user (history + edit_logs), lots re-allocated, automatic part-drawing run. Undo restores the rows.';
export const BOM_SCOPE_INPUT_HELP =
  'po=42008150; remove=JB-1|JB-2|BO-17; fabricate=JB-3; reason=LCC PO 42008150 scope correction (Puja 11-12-2026): not in LCC PO scope; fabReason=bought-out → fabricated – part of the LCC PO 42008150 scope correction (JB-1 / JB-2 / BO-17 not in LCC PO scope). Also boughtOut= / clientSupply= / restore= (Part Nos. or marks separated by |), docket=CEE-… when the PO no. is on two orders; check=all (or check=<PO>|<PO>) = scope check "not in PO BOQ" of the BOMs already read in (alone or with the row changes). No commas in the box text (they separate keys) – or give the same keys as JSON.';

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const ACTION_OF: Record<'remove' | 'fabricate' | 'boughtOut' | 'clientSupply' | 'restore', ScopeAction> = {
  remove: 'SCOPE_REMOVE',
  fabricate: 'FAB_SWITCH',
  boughtOut: 'FAB_SWITCH',
  clientSupply: 'CLIENT_SUPPLY',
  restore: 'SCOPE_RESTORE',
};

export async function runBomScope1112(ctx: JobCtx): Promise<JobReport> {
  const parsed = parseScopeJobInput(ctx.input ?? null);
  if (!parsed.value) throw new Error(parsed.error ?? 'Input missing.');
  const inp = parsed.value;
  const docket = String(ctx.input?.docket ?? '').trim().toUpperCase();
  const user = needUser(ctx);
  const au = user ? ({ id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } as AuthUser) : null;
  const acts = inp.remove.length + inp.fabricate.length + inp.boughtOut.length + inp.clientSupply.length + inp.restore.length;
  const check = inp.check.length ? await scopeCheckBoms(inp.check, ctx.apply ? au : null) : null;
  if (!acts) return { Summary: check!.summary, 'Scope check': check!.rows };
  const { prisma } = await import('@/lib/prisma');
  const { loadBlockerFacts, rowScopeAct, rowScopeFollowUp } = await import('@/modules/bom/server/rowScope');

  // ---- the order
  const orders = await prisma.$queryRawUnsafe<{ id: number; po_number: string; docket_no: string | null; cancel_status: string | null; client: string | null }[]>(
    `SELECT id, po_number, docket_no, cancel_status, client FROM orders WHERE ${poNoKeySql('po_number')} = $1 ORDER BY id`,
    poNoKey(inp.po),
  );
  let hits = docket ? orders.filter((o) => String(o.docket_no ?? '').toUpperCase().replace(/\s+/g, '') === docket.replace(/\s+/g, '')) : orders;
  if (hits.length > 1) hits = hits.filter((o) => !o.cancel_status);
  if (!hits.length) throw new Error(`No order with PO ${inp.po}${docket ? ` on docket ${docket}` : ''}.`);
  if (hits.length > 1) throw new Error(`PO ${inp.po} is on ${hits.length} live orders (${hits.map((o) => `#${o.id} ${o.po_number} ${o.docket_no ?? ''}`).join(', ')}) – add docket=<CEE-…>.`);
  const order = hits[0];
  const upload = await prisma.bomUpload.findFirst({ where: { orderId: order.id }, orderBy: { id: 'desc' }, select: { id: true, status: true, fileName: true, uploadedByName: true, confirmedByName: true } });
  if (!upload) throw new Error(`PO ${order.po_number}: no BOM.`);
  const pieces = await prisma.bomPiece.findMany({ where: { uploadId: upload.id }, orderBy: { rowNo: 'asc' } });
  const facts = await loadBlockerFacts(prisma, order.id);

  // ---- rows named in the box
  interface Planned {
    ref: string;
    list: keyof typeof ACTION_OF;
    action: ScopeAction;
    reason: string;
    piece: (typeof pieces)[number];
    ok: boolean;
    why: string | null;
    blockers: string;
  }
  const planned: Planned[] = [];
  const notFound: Row[] = [];
  for (const list of Object.keys(ACTION_OF) as (keyof typeof ACTION_OF)[]) {
    for (const ref of inp[list]) {
      const rows = rowsForRef(pieces, ref);
      if (!rows.length) {
        notFound.push({ Ref: ref, Action: list, Note: `not on BOM #${upload.id} (no Part No. / mark ${ref})` });
        continue;
      }
      for (const p of rows) {
        const state = { markNo: p.markNo, partNo: p.partNo, section: p.section, totalWtKg: num(p.totalWtKg), scopeRemoved: p.scopeRemoved, clientSupply: p.clientSupply, raw: p.raw };
        const bo = rowIsBoughtOut(state);
        const action = ACTION_OF[list];
        const reason = action === 'FAB_SWITCH' ? inp.fabReason : inp.reason;
        // fabricate= / boughtOut= say the target: already there = nothing to do (the switch would flip it back).
        const already = (list === 'fabricate' && !bo) || (list === 'boughtOut' && bo);
        const bl = action === 'SCOPE_REMOVE' || action === 'CLIENT_SUPPLY' || list === 'boughtOut' ? scopeBlockers({ id: p.id, markNo: p.markNo }, facts) : [];
        const plan = already ? null : planScopeAction(state, action, reason, bl);
        planned.push({
          ref,
          list,
          action,
          reason,
          piece: p,
          ok: !already && !!plan?.ok,
          why: already ? `already ${bo ? 'bought-out' : 'fabricated'} – nothing to do` : (plan?.error ?? null),
          blockers: bl.map(blockerText).join('; '),
        });
      }
    }
  }

  // ---- effects (before / after, from the planned changes)
  const after = new Map<number, { scopeRemoved: boolean; clientSupply: boolean; raw: unknown }>();
  for (const x of planned.filter((y) => y.ok)) {
    const p = x.piece;
    const cur = after.get(p.id) ?? { scopeRemoved: p.scopeRemoved, clientSupply: p.clientSupply, raw: p.raw };
    if (x.action === 'SCOPE_REMOVE') after.set(p.id, { ...cur, scopeRemoved: true, clientSupply: false });
    else if (x.action === 'SCOPE_RESTORE') after.set(p.id, { ...cur, scopeRemoved: false });
    else if (x.action === 'CLIENT_SUPPLY') after.set(p.id, { ...cur, clientSupply: true });
    else if (x.action === 'FAB_SWITCH') after.set(p.id, { ...cur, raw: { ...((cur.raw ?? {}) as Row), fabOverride: x.list === 'fabricate' ? 'FABRICATED' : 'BOUGHT_OUT' } });
  }
  const stateOf = (p: (typeof pieces)[number], next: boolean) => (next && after.has(p.id) ? { ...p, ...after.get(p.id)! } : p);
  const kg = (next: boolean, pick: (p: ReturnType<typeof stateOf>) => boolean) => r3(pieces.map((p) => stateOf(p, next)).filter(pick).reduce((s, p) => s + (num(p.totalWtKg) ?? 0), 0));
  const effects: Row[] = [
    { Effect: 'BOM weight (rows on the BOM; removed rows out)', Before: kg(false, (p) => !p.scopeRemoved), After: kg(true, (p) => !p.scopeRemoved), Note: 'kg – BOM tab "BOM weight", order BOM MT' },
    { Effect: 'Our supply (indent / plan / dispatch weight)', Before: kg(false, (p) => isOurSupply(p)), After: kg(true, (p) => isOurSupply(p)), Note: 'kg – client-supply rows also out' },
    {
      Effect: 'Fabricated kg (RM, cutting, part drawings)',
      Before: kg(false, (p) => isOurSupply(p) && !rowIsBoughtOut({ markNo: p.markNo, section: p.section, totalWtKg: num(p.totalWtKg), raw: p.raw })),
      After: kg(true, (p) => isOurSupply(p) && !rowIsBoughtOut({ markNo: p.markNo, section: p.section, totalWtKg: num(p.totalWtKg), raw: p.raw })),
      Note: 'kg',
    },
  ];
  // Assembly drawings: AD-00 = the BOM weight; one AD per assembly prefix (rows without a prefix under "–").
  const prefixes = [...new Set(pieces.map((p) => p.assemblyPrefix ?? '–'))].sort();
  effects.push({ Effect: 'AD-00 (assembly drawing index) total', Before: kg(false, (p) => !p.scopeRemoved), After: kg(true, (p) => !p.scopeRemoved), Note: 'kg – must equal the BOM weight; the annexure makes a new revision when its content changes (automatic part-drawing run / ASSEMBLY_ANNEX_1012)' });
  for (const pre of prefixes) {
    const b = kg(false, (p) => !p.scopeRemoved && (p.assemblyPrefix ?? '–') === pre);
    const a = kg(true, (p) => !p.scopeRemoved && (p.assemblyPrefix ?? '–') === pre);
    const touched = planned.some((x) => x.ok && (x.piece.assemblyPrefix ?? '–') === pre);
    if (touched) effects.push({ Effect: `AD-${pre} total`, Before: b, After: a, Note: `kg – ${planned.filter((x) => x.ok && (x.piece.assemblyPrefix ?? '–') === pre).map((x) => x.ref).join(', ')} change on this drawing` });
  }
  // Indents / plan / jobs of the marks.
  const marks = [...new Set(planned.map((x) => norm(x.piece.markNo)).filter(Boolean))];
  const draftLines = await prisma.rmIndentLine.findMany({ where: { indent: { orderId: order.id, status: 'DRAFT' }, forMark: { in: marks, mode: 'insensitive' } }, select: { forMark: true, sectionKey: true, barLengthMm: true, bars: true, indent: { select: { indentNo: true } } } });
  for (const l of draftLines) effects.push({ Effect: `Draft indent ${l.indent.indentNo}`, Before: `${l.forMark}: ${l.bars} bar(s) ${l.sectionKey} × ${l.barLengthMm}`, After: 'generate the draft indent again (rows removed / switched)', Note: 'draft only – nothing issued' });
  for (const ind of facts.issuedIndents) {
    const hit = marks.filter((m) => ind.lineMarks.some((x) => norm(x) === m) || ind.cutMarks.some((x) => norm(x) === m));
    effects.push({ Effect: `Issued indent ${ind.indentNo}`, Before: hit.length ? `has ${hit.join(', ')}` : 'none of the marks', After: hit.length ? 'BLOCKER – those rows are not changed' : 'unchanged', Note: 'issued indents are never changed' });
  }
  const fabRows = planned.filter((x) => x.ok && x.list === 'fabricate');
  for (const x of fabRows) {
    const p = x.piece;
    const need = p.sectionKey && p.lengthMm && num(p.totalQty) ? `${p.sectionKey} × ${p.lengthMm} mm × ${num(p.totalQty)} pcs = ${num(p.totalWtKg) ?? '–'} kg` : null;
    effects.push({
      Effect: `RM for ${x.ref} (now fabricated)`,
      Before: 'bought-out – no RM',
      After: need ? `${need}: on the next draft indent; an issued indent does not have it → supplementary indent (Order › RM indent)` : 'cannot be indented: section / cut length / qty missing on the BOM line',
      Note: 'lots re-allocated after apply (afterBomCorrect)',
    });
  }
  // Bought-out purchase lines (Purchase › bought-outs) of rows removed / switched to fabricated / client supply.
  const goneIds = planned.filter((x) => x.ok && (x.action === 'SCOPE_REMOVE' || x.action === 'CLIENT_SUPPLY' || x.list === 'fabricate')).map((x) => x.piece.id);
  const boLines = goneIds.length ? await prisma.boIndentLine.findMany({ where: { bomPieceId: { in: goneIds }, superseded: false }, select: { markNo: true, partNo: true, qty: true, orderRef: true, orderedToName: true, receivedQty: true } }) : [];
  for (const b of boLines)
    effects.push({
      Effect: `Bought-out purchase line ${b.partNo ?? b.markNo ?? ''}`,
      Before: `${num(b.qty)} nos${b.orderRef ? ` – ordered ${b.orderRef}${b.orderedToName ? ` (${b.orderedToName})` : ''}` : ' – not ordered'}${num(b.receivedQty) ? `, ${num(b.receivedQty)} received` : ''}`,
      After: 'superseded on the next bought-out sync (kept with its PO)',
      Note: b.orderRef ? 'PO already placed – cancel / adjust it with the supplier' : 'nothing ordered',
    });
  for (const c of facts.cardLines.filter((c) => marks.includes(norm(c.markNo))))effects.push({ Effect: `Production card ${c.cardNo}`, Before: `${c.markNo} ${c.pcs} pcs`, After: 'BLOCKER', Note: 'open card line' });
  for (const j of facts.jobLines.filter((j) => j.open > 0 && marks.includes(norm(j.markNo)))) effects.push({ Effect: `Cutting job ${j.jobNo}`, Before: `${j.markNo} ${j.open} pcs to cut`, After: 'BLOCKER', Note: 'open job line' });
  effects.push({ Effect: 'Costing', Before: 'docket costing / offer (item BOMs)', After: 'not changed', Note: 'the offer was costed per item BOM; the order BOM weight above changes the order progress / projected profit figures only' });

  // ---- part drawing facts of the rows switched to fabricated (never drawn with invented dimensions)
  const drawingRows: Row[] = [];
  if (fabRows.length) {
    const { loadMapping } = await import('@/modules/drawingmap/server/load');
    const m = await loadMapping(order.id, { sync: false }).catch(() => null);
    const sm = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: fabRows.map((x) => x.piece.sectionKey).filter((k): k is string => !!k) } }, select: { sectionKey: true, kgPerM: true, approved: true } })).map((s) => [s.sectionKey, s]));
    let geo: Map<string, { holes?: unknown }> = new Map();
    try {
      const { markGeometry } = await import('@/modules/drawingValidation/server/service');
      geo = (await markGeometry(order.id)) as unknown as Map<string, { holes?: unknown }>;
    } catch {
      /* geometry not available – reported as unknown */
    }
    for (const x of fabRows) {
      const p = x.piece;
      const r = m?.rows.find((y) => y.pieceId === p.id);
      const g = geo.get(norm(p.markNo));
      const missing = [
        !p.sectionKey ? 'section (none on the BOM line)' : !sm.get(p.sectionKey) ? `section ${p.sectionKey} not in the section master` : null,
        !p.lengthMm ? 'cut length' : null,
        !num(p.totalQty) ? 'quantity' : null,
        !(r?.approved ?? r?.approvedNo) ? 'approved drawing (no drawing no. linked)' : r?.approved && !r.approved.file ? `approved sheet of ${r.approved.drawingNo} not uploaded` : null,
        g && g.holes === null ? 'holes not captured from the approved sheet' : !g ? 'hole / feature capture not found' : null,
      ].filter(Boolean);
      drawingRows.push({
        Ref: x.ref,
        Mark: p.markNo,
        'Part No.': p.partNo,
        Description: p.description,
        Section: p.section,
        'Section key': p.sectionKey,
        'Length mm': p.lengthMm,
        Qty: num(p.totalQty),
        kg: num(p.totalWtKg),
        'Approved drawing': r?.approved ? `${r.approved.drawingNo} r${r.approved.revision}${r.approved.file ? '' : ' (sheet not on file)'}` : (r?.approvedNo ?? '–'),
        'Part drawing now': r?.production ? `${r.production.drawingNo} r${r.production.rev}${r.production.combined ? ' (combined – per-mark sheet to make)' : ''}` : 'none',
        Missing: missing.length ? missing.join('; ') : 'nothing – the automatic part-drawing run can draw it',
      });
    }
  }

  // ---- apply
  const applied: Row[] = [];
  let followUp: string[] = [];
  const drawn: Row[] = [];
  if (ctx.apply && au) {
    for (const x of planned.filter((y) => y.ok)) {
      try {
        const res = await rowScopeAct(x.piece.id, x.action, x.reason, au, { system: true, via: `Maintenance ${BOM_SCOPE_JOB}`, noFollowUp: true });
        applied.push({ Ref: x.ref, Mark: x.piece.markNo, Done: res.message });
      } catch (e) {
        applied.push({ Ref: x.ref, Mark: x.piece.markNo, Done: `NOT changed: ${(e as Error).message}` });
      }
    }
    if (applied.length) {
      followUp = await rowScopeFollowUp(order.id, au, { fabricated: false, confirmed: upload.status === 'CORRECT' });
      if (fabRows.length) {
        const { autoPartDrawingsForOrder } = await import('@/modules/drawingmap/server/autoPartDrawings');
        const r = await autoPartDrawingsForOrder(order.id, 'BOM_CONFIRMED');
        const want = new Set(fabRows.map((x) => norm(x.piece.markNo)));
        for (const mk of r.generated.filter((g) => want.has(norm(g)))) drawn.push({ Mark: mk, Result: 'part drawing generated – Satya validates it' });
        for (const c of r.cannot.filter((c) => want.has(norm(c.mark)))) drawn.push({ Mark: c.mark, Result: `cannot draw: ${c.reason}` });
        if (!drawn.length) drawn.push({ Mark: [...want].join(', '), Result: r.error ? `run failed: ${r.error}` : r.inScope ? `no new drawing (${r.note ?? 'waits for the assembly drawing / already on file'})` : `order not in the RM scope yet – ${r.note ?? ''}` });
      }
    }
  }

  const summary: Row[] = [
    { Item: 'Order', Value: `${order.po_number} (#${order.id}) · docket ${order.docket_no ?? '–'} · ${order.client ?? ''}` },
    { Item: 'BOM', Value: `#${upload.id} ${upload.fileName} – ${upload.status === 'CORRECT' ? '✓ Correct' : 'Draft'} (owner ${upload.uploadedByName ?? '–'}, confirmed by ${upload.confirmedByName ?? '–'}) – stays as it is` },
    { Item: 'Rows to change', Value: planned.filter((x) => x.ok).length },
    { Item: 'Rows refused / nothing to do', Value: planned.filter((x) => !x.ok).map((x) => `${x.ref}: ${x.why}`).join(' | ') || 'none' },
    { Item: 'Not found', Value: notFound.map((n) => n.Ref).join(', ') || 'none' },
    { Item: 'Reason (removed / client supply)', Value: inp.reason },
    { Item: 'Reason (switch)', Value: inp.fabReason },
    ...effects.slice(0, 3).map((e) => ({ Item: String(e.Effect), Value: `${e.Before} → ${e.After} kg` })),
    { Item: 'Mode', Value: ctx.apply ? `APPLIED: ${applied.length} row(s)${followUp.length ? ` · ${followUp.join(' · ')}` : ''}` : 'Dry run – nothing changed' },
    ...(check ? check.summary : []),
  ];
  return {
    Summary: summary,
    Rows: planned.map((x) => ({
      Ref: x.ref,
      Action: SCOPE_ACTION_LABEL[x.action] + (x.list === 'fabricate' ? ' (→ fabricated)' : x.list === 'boughtOut' ? ' (→ bought-out)' : ''),
      'Row no.': x.piece.rowNo,
      Mark: x.piece.markNo,
      'Part No.': x.piece.partNo,
      Description: x.piece.description,
      Section: x.piece.section,
      'Length mm': x.piece.lengthMm,
      'Qty/set': num(x.piece.qtyPerSet),
      Sets: num(x.piece.sets),
      'Total qty': num(x.piece.totalQty),
      'Total kg': num(x.piece.totalWtKg),
      Assembly: x.piece.assemblyPrefix,
      'Now': [x.piece.scopeRemoved ? 'removed' : x.piece.clientSupply ? 'client supply' : 'on the BOM', rowIsBoughtOut({ markNo: x.piece.markNo, section: x.piece.section, totalWtKg: num(x.piece.totalWtKg), raw: x.piece.raw }) ? 'bought-out' : 'fabricated', fabOverrideOf(x.piece.raw) ? `switch ${fabOverrideOf(x.piece.raw)}` : null, x.piece.scopeCheck ? 'scope check flag' : null].filter(Boolean).join(' · '),
      Blockers: x.blockers || 'none',
      Result: x.ok ? (ctx.apply ? 'applied (see Applied)' : 'will change') : `not changed – ${x.why}`,
      Reason: x.reason,
    })),
    Effects: effects,
    'Part drawing': drawingRows,
    'Not found': notFound,
    ...(ctx.apply ? { Applied: applied, 'Part drawing run': drawn } : {}),
    ...(check ? { 'Scope check': check.rows } : {}),
  };
}

/**
 * check=all | <PO>|<PO>: the scope check over BOMs already read in (current BOM of each live order) – dry run lists the
 * rows not found in the PO's BOQ; apply stores the amber flag (edit_logs per changed row, Undo puts the old value back).
 */
async function scopeCheckBoms(which: string[], au: AuthUser | null): Promise<{ summary: Row[]; rows: Row[] }> {
  const { prisma } = await import('@/lib/prisma');
  const { scopeCheckUpload } = await import('@/lib/bom/scopeDb');
  const all = which.includes('ALL');
  const keys = which.filter((w) => w !== 'ALL').map(poNoKey);
  const ups = await prisma.$queryRawUnsafe<{ upload_id: number; order_id: number; po_number: string; docket_no: string | null }[]>(
    `SELECT DISTINCT ON (u.order_id) u.id AS upload_id, o.id AS order_id, o.po_number, o.docket_no
       FROM bom_uploads u JOIN orders o ON o.id = u.order_id
      WHERE o.cancel_status IS NULL ${all ? '' : `AND ${poNoKeySql('o.po_number')} = ANY($1::text[])`}
      ORDER BY u.order_id, u.id DESC`,
    ...(all ? [] : [keys]),
  );
  const rows: Row[] = [];
  let checked = 0;
  let skipped = 0;
  let flagged = 0;
  let changed = 0;
  for (const u of ups) {
    const r = await scopeCheckUpload(prisma, u.upload_id, { write: !!au });
    if (!r.checked) {
      skipped++;
      continue;
    }
    checked++;
    flagged += r.flags.size;
    changed += r.changed.length;
    if (au && r.changed.length) {
      const { auditUser } = await import('@/lib/auth/server');
      const who = auditUser(au);
      await prisma.editLog.createMany({ data: r.changed.map((c) => ({ tableName: 'bom_pieces', recordId: c.id, fieldName: 'scope_check', oldValue: c.from, newValue: (c.to ?? '(cleared)').slice(0, 2000), ...who })) });
    }
    if (!r.flags.size) continue;
    const ps = await prisma.bomPiece.findMany({ where: { id: { in: [...r.flags.keys()] } }, orderBy: { rowNo: 'asc' }, select: { id: true, rowNo: true, markNo: true, partNo: true, description: true, section: true, totalQty: true, totalWtKg: true, scopeRemoved: true } });
    for (const p of ps)
      rows.push({ PO: u.po_number, Docket: u.docket_no, BOM: u.upload_id, 'Row no.': p.rowNo, Mark: p.markNo, 'Part No.': p.partNo, Description: p.description, Section: p.section, Qty: num(p.totalQty), kg: num(p.totalWtKg), Removed: p.scopeRemoved ? 'yes' : '', Flag: r.flags.get(p.id) });
  }
  return {
    summary: [
      { Item: 'Scope check – BOMs', Value: `${ups.length} current BOM(s): ${checked} checked, ${skipped} without PO lines on file (not checked)` },
      { Item: 'Scope check – rows not in PO BOQ', Value: `${flagged} row(s)${au ? ` · ${changed} stored flag(s) changed` : ' (dry run – nothing stored)'}` },
    ],
    rows,
  };
}

/**
 * Undo of a BOM_SCOPE_1112 run: rows it changed (edit-logs of the run user on bom_pieces) get their scope columns, raw
 * (the switch) and the flags of their BOM back from the run's copy; the run's history rows (bom_line_fixes) go.
 */
export async function undoBomScope(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const pids = (
    await c.query<{ id: number }>(
      `SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = 'bom_pieces' AND field_name IN ('scope_removed', 'client_supply', 'raw.fabOverride', 'scope_check') AND strpos(user_name, $1) = 1`,
      [runUser],
    )
  ).rows.map((r) => Number(r.id));
  const bp = bk('bom_pieces');
  let back = 0;
  let flags = 0;
  if (bp && pids.length) {
    back =
      (
        await c.query(
          `UPDATE bom_pieces x SET scope_removed = b.scope_removed, client_supply = b.client_supply, scope_note = b.scope_note, scope_by_name = b.scope_by_name, scope_at = b.scope_at, raw = b.raw
           FROM ${bp} b WHERE x.id = b.id AND x.id = ANY($1::int[])`,
          [pids],
        )
      ).rowCount ?? 0;
    // The flag re-check and the scope check after each action touched the whole BOM: back from the copy where they differ.
    flags =
      (
        await c.query(
          `UPDATE bom_pieces x SET flag_mark_length = b.flag_mark_length, flag_blank_qty = b.flag_blank_qty, flag_kgm = b.flag_kgm, flag_fractional_sets = b.flag_fractional_sets, flag_section = b.flag_section, issues = b.issues, scope_check = b.scope_check
           FROM ${bp} b WHERE x.id = b.id AND x.upload_id IN (SELECT upload_id FROM bom_pieces WHERE id = ANY($1::int[]))
             AND (x.flag_mark_length, x.flag_blank_qty, x.flag_kgm, x.flag_fractional_sets, x.flag_section, coalesce(x.issues, ''), coalesce(x.scope_check, '')) IS DISTINCT FROM (b.flag_mark_length, b.flag_blank_qty, b.flag_kgm, b.flag_fractional_sets, b.flag_section, coalesce(b.issues, ''), coalesce(b.scope_check, ''))`,
          [pids],
        )
      ).rowCount ?? 0;
  }
  const h = await c.query('DELETE FROM bom_line_fixes WHERE by_name = $1', [runUser]);
  return `${back} BOM row(s) back to their scope / bought-out state, ${flags} row flag(s) restored, ${h.rowCount ?? 0} history row(s) deleted (RM lots / plan follow on the next BOM confirm or receipt; part drawings made meanwhile stay on file)`;
}
