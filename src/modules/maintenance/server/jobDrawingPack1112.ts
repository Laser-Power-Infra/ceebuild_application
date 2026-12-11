// DRAWING_PACK_1112 (Puja 11-12-2026, rule 247): PART DRAWINGS (full production-stage detailing) for every open
// order · mark and FACTORY-STAGE (shop / welding) ASSEMBLY DRAWINGS per order, in the layout of the LCC PO 42008150
// R1 / R2 sets (A4 landscape). Never approves anything; never deletes an older drawing (superseded on Puja's release).
//  Box     step=0 | step=3 (+ orders=<PO>|<PO>; default step=0).
//  STEP 0  (dry run only) scope report: open orders (not closed / fully dispatched / cancelled), incl. "PO awaited –
//          advance" and on-hold / no-MC orders, never order 2 (Lanarsy …/112) or order 5 (LCC 42008150). Per order:
//          docket, client, PO / MC status, approved drawing(s) + rev, BOM version, marks, existing part / assembly
//          drawings (rev), marks on hold, sub-assemblies found. No drawing generated, no AI.
//  STEP 3  dry run = the PDFs per order into this run's files (Runs list: CB/<docket>/PD rN – validation + one page
//          per mark, CB/<docket>/SA rN – shop assembly sheets, CB/<docket>/GA rN – GA reference) + the report (marks
//          drawn, pages, sub-assemblies, open points, marks on hold, doc nos); nothing on any order.
//          APPLY (step=3, "checked the report" tick) = the same PDFs filed on the order (Documents › 04 Production) as
//          drawing_files status DRAFT ("Draft – for approval"): the PD / SA / GA packs (kind DRAWING_PACK) + one
//          PRODUCTION sheet per mark (CB/<docket>/PD/P-<mark> rN, page split, mapped to the mark; meta.pack.hold =
//          the TO CONFIRM points). One approval request DRAWING_PACK per order (never a second pending one). Only Puja's
//          Approve releases (src/modules/drawingmap/server/drawingPack.ts): CURRENT = the mark's production drawing
//          everywhere (BOM tab, Drawings & mapping, cards, QR view, indent column – they all read the current
//          sheet), older revs SUPERSEDED (kept), open cards re-linked; marks with TO CONFIRM stay "On hold – drawing"
//          (production gate) with the reason. Reject = remark, nothing released.
//  Links   a later order whose mark is the same part as an earlier order's (same mark, section, length on the same
//          approved drawing – order 29 ADV-33SETS on order 9's Assam sheets) links to that page: its sheet row points to
//          the same file, never a duplicate; quantities per order.
//  ADVANCE an order without a PO (PO AWAITED) or without a confirmed MC: every sheet stamped "ADVANCE – SUBJECT TO MC /
//          RE-APPROVAL".
//  Undo    the run's files and approval requests go; what Puja's release superseded is current again (drawing files,
//          generated part drawings, card lines from the run's copy). PDFs stay in S3 (unlinked).
// Pure rules: src/lib/fabdrawing/drawingPack.ts, PDF: src/lib/fabdrawing/packRender.ts (tests/drawingPack.test.ts).
import type { Client as PgClient } from 'pg';
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { norm } from '@/lib/drawingmap/mapping';
import { isBoughtOutLine } from '@/lib/drawingmap/partDrawingsJob';
import type { PartFeature } from '@/lib/drawingmap/partLayout';
import {
  DRAFT_LABEL,
  DRAFT_STATUS,
  DRAWING_PACK_JOB,
  DRAWING_PACK_KIND,
  DRAWING_PACK_REQUEST,
  TO_CONFIRM,
  applyOrdinates,
  buildPartPage,
  gaSheets,
  groupSubAssemblies,
  isFencingOrder,
  mentionsFrom,
  nextPackRev,
  packDocNo,
  packFileName,
  packFinish,
  packLinks,
  packPartNo,
  packScope,
  parsePackInput,
  subIndex,
  type MachineCtx,
  type MarkLink,
  type OpenPoint,
  type PackHole,
  type PackMarkIn,
  type PackOrderIn,
  type PackPartPage,
  type ScopeRow,
  type SubAssembly,
  type SubKind,
} from '@/lib/fabdrawing/drawingPack';
import { renderGaPack, renderPdPack, renderSaPack, splitPages, type PackHeader, type PackValidationRow, type PdPackModel } from '@/lib/fabdrawing/packRender';

export const DRAWING_PACK_LABEL =
  'Drawing pack per open order (Puja 11-12-2026, rule 247): PART DRAWINGS with full production-stage detailing (one A4 page per mark: data box, views, 3D finished part with stage balloons, HOLE SCHEDULE, PRODUCTION STAGES with machines; holes / tolerances only from the approved drawing data, else orange TO CONFIRM – never guessed) + SHOP ASSEMBLY sheets (datum 0, ordinates, parts table, weld notes, fit-up, hold points, tick-sheet; fencing: post + hinge pin, gate frame + infill, K1 / latch, belting, mesh clamp, KESCo panel frame; loose = bundle by mark) + one GA reference sheet per structure type, LCC R1 / R2 layout. Excludes order 2 (Lanarsy …/112) and order 5 (LCC 42008150). step=0 = scope report only; step=3 dry run = the PDFs in this run\'s files (nothing on any order); Apply (step=3) = filed on the order as "Draft – for approval" + one approval request per order – Puja\'s Approve releases (older revs superseded, kept), Reject = remark. Orders without MC / PO stamped ADVANCE. Order 29 links order 9\'s sheets. No AI. Undo = files and requests of the run deleted, superseded drawings current again.';
export const DRAWING_PACK_INPUT_HELP =
  'step=0 – STEP 0 scope report (no drawing, no AI); step=3 – the drawing packs (dry run: PDFs in this run\'s files; Apply: Draft – for approval + approval request per order). orders=<PO>|<PO> – only these orders (any spelling; links only between the orders named – name 9 and 29 together). Empty = step=0, all open orders.';

type Row = Record<string, unknown>;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 1 });
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const dmy = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10).split('-').reverse().join('-') : null);
const nmark = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '');
const tbc = (note: string | null | undefined) => /\bto confirm\b|\bTBC\b/i.test(note ?? '');

interface OrderBase {
  id: number;
  poNumber: string;
  docketNo: string | null;
  client: string | null;
  status: string;
  onHold: boolean;
  holdReason: string | null;
}

interface MarkData extends PackMarkIn {
  saKey?: string | null;
  saKind?: SubKind | null;
}

interface OrderData {
  o: OrderBase;
  scope: ScopeRow;
  mcText: string;
  note: string | null;
  bomVersion: string;
  marks: MarkData[];
  boughtOut: string[];
  approved: string[];
  existing: { part: string; assembly: string; packs: string };
  supplyHold: string[];
  subs: SubAssembly[];
  fencing: boolean;
  rev: number;
  materialText: string;
  header: Omit<PackHeader, 'statusText'>;
  pendingRequest: number | null;
}

const qtyText = (m: Pick<PackMarkIn, 'qtyPerSet' | 'sets' | 'totalQty'>) => (m.qtyPerSet && m.sets ? `${r3(m.qtyPerSet)}/set × ${r3(m.sets)} = ${m.totalQty ?? '?'} nos` : `${m.totalQty ?? '?'} nos`);

export async function runDrawingPack1112(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const startedAt = new Date();
  const opts = parsePackInput(ctx.input);
  if (opts.errors.length) throw new Error(opts.errors.join('; '));
  if (ctx.apply && opts.step !== 3) throw new Error('Apply is only for step=3 – run step=3 as a dry run first and check its report / PDFs.');
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const { ORDER_STATS, STATUS_SQL } = await import('@/modules/orders/server/query');
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);
  const exists = async (t: string) => !!(await q<{ t: string | null }>(`SELECT to_regclass($1)::text AS t`, t))[0]?.t;

  // ---------------------------------------------------------------- STEP 0: scope
  const orders = await prisma.$queryRaw<{ id: number; po_number: string; docket_no: string | null; client: string | null; status: string; on_hold: boolean; hold_reason: string | null }[]>(Prisma.sql`
    SELECT o.id, o.po_number, o.docket_no, o.client, ${STATUS_SQL} AS status, o.on_hold, o.hold_reason FROM orders o ${ORDER_STATS} ORDER BY o.id`);
  const mc = await (async () => {
    try {
      const { orderMcMap } = await import('@/modules/orders/server/mfgClearance');
      return await orderMcMap(orders.map((o) => o.id));
    } catch {
      return new Map<number, { state: 'MC' | 'TO_CONFIRM' | 'PENDING'; text: string }>();
    }
  })();
  const base: (PackOrderIn & { holdReason: string | null })[] = orders.map((o) => ({ id: o.id, poNumber: o.po_number, docketNo: o.docket_no, client: o.client, status: o.status, onHold: o.on_hold, holdReason: o.hold_reason, mcState: mc.get(o.id)?.state ?? (mc.size ? 'PENDING' : null), mcText: mc.get(o.id)?.text ?? null }));
  const scope = packScope(base, { only: opts.orders });
  const included = scope.filter((s) => s.included);
  const errors: Row[] = [];

  // Shared masters (machines, section map, kg/m, weight tolerance, logo).
  const { autoContext } = await import('@/modules/drawingmap/server/autoApprove');
  const { allRates } = await import('@/modules/costing/server/master');
  const { pickRate } = await import('@/lib/costing/calc');
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const [actx, rates, machines] = await Promise.all([autoContext(), allRates(), prisma.machine.findMany({ where: { active: true }, select: { code: true, name: true, operation: true, machineStatus: true } })]);
  const tolPct = pickRate(rates, 'BOM_CHECK', 'WT_TOL_PCT', today, false)?.value ?? pickRate(rates, 'BOM_CHECK', 'AUTO_APPROVE_WT_PCT', today, false)?.value ?? null;
  const sectionMachines = new Map<string, string>();
  if (await exists('section_machine_map'))
    for (const r of await q<{ sk: string; type: string; code: string }>(`SELECT upper(btrim(s.section_key)) AS sk, upper(s.machine_type) AS type, m.code FROM section_machine_map s JOIN machines m ON m.id = s.machine_id WHERE m.active`)) sectionMachines.set(`${r.sk}|${r.type}`, r.code);
  const mctx: MachineCtx = { machines: machines.map((m) => ({ code: m.code, name: m.name, operation: String(m.operation ?? '').toUpperCase(), working: !/not\s*working/i.test(m.machineStatus ?? '') })), sectionMachines };

  const data: OrderData[] = [];
  for (const s of included) {
    try {
      data.push(await loadOrder(s, base.find((b) => b.id === s.orderId)!, { tolPct, mctx, sections: actx.sections }));
    } catch (e) {
      errors.push({ PO: s.po, Step: 'Load', Error: (e as Error).message });
    }
  }

  const scopeRows: Row[] = scope.map((s) => ({ Order: s.orderId, PO: s.po, Docket: s.docket ?? '', Client: s.client ?? '', Status: s.status, 'In scope': s.included ? 'yes' : 'no', Why: s.why, Notes: s.notes.join(' · '), Stamp: s.advance ?? '' }));
  const step0Rows: Row[] = data.map((d) => ({
    Order: d.o.id,
    Docket: d.o.docketNo ?? '',
    Client: d.o.client ?? '',
    PO: d.o.poNumber,
    'PO / MC status': `${d.scope.notes.length ? d.scope.notes.join(' · ') : 'PO on file'} · ${d.mcText}`,
    'Approved drawing(s) + rev': d.approved.join('; ') || 'none linked',
    'BOM version': d.bomVersion,
    Marks: d.marks.length,
    'Bought-out lines': d.boughtOut.length,
    'Existing part drawings': d.existing.part,
    'Existing assembly drawings': d.existing.assembly,
    'Earlier drawing packs': d.existing.packs,
    'Marks on hold': [d.o.onHold ? `order on hold${d.o.holdReason ? ` (${d.o.holdReason})` : ''}` : '', d.supplyHold.length ? `supply hold: ${d.supplyHold.join(', ')}` : ''].filter(Boolean).join(' · ') || 'none',
    'Sub-assemblies found': d.subs.length ? d.subs.map((x) => `${x.key} ${x.title}${x.kind === 'LOOSE' ? ` (${x.members.length} marks)` : ` (${x.kind.toLowerCase()}, parent ${x.parent ?? '–'}, ${x.members.length} marks)`}`).join('; ') : 'none',
    'Next rev': `r${d.rev}`,
    Stamp: d.scope.advance ?? '',
    Note: d.note ?? '',
  }));
  const subRows: Row[] = data.flatMap((d) => d.subs.map((x) => ({ PO: d.o.poNumber, Sheet: x.key, 'Sub-assembly': x.title, Kind: x.kind, Parent: x.parent ?? '', Nos: x.nos ?? '', Marks: x.members.map((m) => `${m.mark}${m.qtyPerAssy != null ? ` ×${m.qtyPerAssy}` : ''}`).join(', '), 'kg / assy': x.kgAssy ?? '', Weld: x.weld.text, 'To confirm': x.toConfirm.join(' | ') })));
  const summary0: Row[] = [
    { Item: 'Mode', Value: opts.step === 0 ? 'STEP 0 – scope report only (no drawing generated, no AI)' : apply ? 'STEP 3 APPLY – filed as Draft – for approval, one approval request per order' : 'STEP 3 dry run – PDFs in this run\'s files, nothing on any order' },
    { Item: 'Input', Value: `step=${opts.step}${opts.orders.length ? ` · orders=${opts.orders.join('|')}` : ' · all open orders'}` },
    { Item: 'Orders checked', Value: scope.length },
    { Item: 'In scope (open, incl. advance / on hold / no MC)', Value: included.length },
    { Item: 'Excluded by Puja', Value: scope.filter((s) => /^Excluded/.test(s.why)).map((s) => `${s.po} (#${s.orderId})`).join(', ') || 'none found' },
    { Item: 'Fabricated marks in scope', Value: data.reduce((a, d) => a + d.marks.length, 0) },
    { Item: 'Weight tolerance (Costing Master BOM_CHECK)', Value: tolPct === null ? 'not set – weight differences shown, not judged' : `±${tolPct} %` },
    { Item: 'Machines (master, active)', Value: `${mctx.machines.length}${sectionMachines.size ? ` · section map ${sectionMachines.size} rows` : ' · no section map'}` },
  ];
  if (opts.step === 0) {
    const report: JobReport = { Summary: [...summary0, { Item: 'Errors', Value: errors.length }], Scope: scopeRows, 'STEP 0 per order': step0Rows, 'Sub-assemblies found': subRows };
    if (errors.length) report.Errors = errors;
    return report;
  }

  // ---------------------------------------------------------------- STEP 3: links, pages, PDFs
  const links = packLinks(data.map((d) => ({ id: d.o.id, poNumber: d.o.poNumber, client: d.o.client, marks: d.marks.map((m) => ({ mark: m.mark, section: m.section, lengthMm: m.lengthMm, approvedNo: m.approvedNo, description: m.description })) })));
  const byId = new Map(data.map((d) => [d.o.id, d]));
  // Used by (qty per order) on the source page of a linked mark.
  const usedBy = new Map<string, string[]>();
  for (const [bid, lm] of links) {
    const b = byId.get(bid)!;
    for (const [mk, l] of lm) {
      const a = byId.get(l.sourceOrderId);
      const am = a?.marks.find((x) => nmark(x.mark) === nmark(l.mark));
      const bm = b.marks.find((x) => nmark(x.mark) === mk);
      if (!a || !am || !bm) continue;
      const k = `${a.o.id}|${nmark(am.mark)}`;
      usedBy.set(k, [...(usedBy.get(k) ?? [`${a.o.poNumber}: ${qtyText(am)}`]), `${b.o.poNumber}: ${qtyText(bm)}`]);
    }
  }
  const { ceebuildLogoPng } = await import('@/lib/ceebuildLogo');
  const logo = ceebuildLogoPng();
  const au = user ? ({ id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } as AuthUser) : null;
  const orderRows: Row[] = [];
  const markRows: Row[] = [];
  const openRows: Row[] = [];
  const fileRows: Row[] = [];
  const requestRows: Row[] = [];
  // Per order + mark: the per-mark sheet made by this run (links of later orders point to it).
  const sheetOf = new Map<string, { fileId: number | null; s3Key: string | null; fileName: string; docNo: string; rev: number; page: number; hold: string | null; po: string }>();
  const packOf = new Map<number, Partial<Record<'SA' | 'GA', { fileId: number; s3Key: string; fileName: string; docNo: string; rev: number }>>>();

  for (const d of data) {
    const po = d.o.poNumber;
    try {
      const lk = links.get(d.o.id) ?? new Map<string, MarkLink>();
      const own = d.marks.filter((m) => !lk.has(nmark(m.mark)));
      const subOf = subIndex(d.subs);
      const parts: PackPartPage[] = own.map((m) => buildPartPage(m, { docket: d.o.docketNo, poNumber: po, rev: d.rev, materialText: d.materialText, tolPct, machines: mctx, subOf }, usedBy.get(`${d.o.id}|${nmark(m.mark)}`) ?? []));
      const linkedRows = d.marks
        .filter((m) => lk.has(nmark(m.mark)))
        .map((m) => {
          const l = lk.get(nmark(m.mark))!;
          const src = sheetOf.get(`${l.sourceOrderId}|${nmark(l.mark)}`);
          return { m, l, src };
        });
      const open: OpenPoint[] = [...parts.flatMap((p) => p.open), ...d.subs.flatMap((s) => s.toConfirm.map((t) => ({ mark: s.key, point: t, who: 'Office (drawing) / Satya', hold: false })))];
      for (const lr of linkedRows) if (!lr.src) open.push({ mark: lr.m.mark, point: `Linked to ${lr.l.sourcePo} ${lr.l.mark}, but that sheet was not made in this run`, who: 'Office', hold: true });
      const holdMarks = [...new Set([...parts.filter((p) => p.hold).map((p) => p.mark), ...linkedRows.filter((lr) => !lr.src || lr.src.hold).map((lr) => lr.m.mark)])];
      const header: PackHeader = { ...d.header, statusText: apply ? 'DRAFT – FOR APPROVAL' : 'DRY RUN – NOT ISSUED' };
      const pdNo = packDocNo(d.o.docketNo, 'PD');
      const saNo = packDocNo(d.o.docketNo, 'SA');
      const gaNo = packDocNo(d.o.docketNo, 'GA');
      const valRows: PackValidationRow[] = parts.map((p) => {
        const m = own.find((x) => x.mark === p.mark)!;
        return { mark: p.mark, section: m.section ?? TO_CONFIRM, lengthMm: m.lengthMm, qty: m.totalQty, weight: p.weight, drawing: m.approvedNo ? `${m.approvedNo}${m.approvedRev ? ` r${m.approvedRev}` : ''}${m.approvedOnFile ? '' : ' (not on file)'}` : 'not linked', holes: m.holes === null ? TO_CONFIRM : m.holes.length ? `${m.holes.length} captured` : 'none', toConfirm: p.open.filter((o) => o.hold).length, status: p.hold ? 'On hold – drawing' : DRAFT_LABEL };
      });
      const structures = [...new Set(own.map((m) => m.itemLabel))].map((item) => {
        const ms = own.filter((m) => m.itemLabel === item);
        return { item, marks: ms.length, pcs: ms.reduce((a, m) => a + (m.totalQty ?? 0), 0), kg: ms.reduce((a, m) => a + (m.totalWtKg ?? 0), 0) };
      });
      const wOk = parts.filter((p) => p.weight.ok === true).length;
      const wBad = parts.filter((p) => p.weight.ok === false).length;
      const fullyLinked = !own.length && linkedRows.length > 0;
      const model: PdPackModel = {
        header,
        docNo: pdNo,
        basis: [
          `Order: ${d.header.client ?? d.o.client ?? ''} PO ${po}${d.header.poDate ? ` dt ${d.header.poDate}` : ''}, docket ${d.o.docketNo ?? '–'}; status ${d.o.status}${d.scope.notes.length ? ` (${d.scope.notes.join(' · ')})` : ''}.`,
          `BOM: ${d.bomVersion}; ${d.marks.length} fabricated mark(s) (${own.length} drawn here${linkedRows.length ? `, ${linkedRows.length} linked to an earlier order's sheet` : ''}); ${d.boughtOut.length} bought-out line(s) get no part drawing.`,
          `Approved drawing(s): ${d.approved.join('; ') || 'none linked on the BOM lines (TO CONFIRM)'}.`,
          `MC / PO: ${d.mcText}${d.scope.advance ? ` – every sheet is stamped "${d.scope.advance}"` : ''}.`,
          'Holes, slots, notches, bends and welds only from the captured approved-drawing data (Drawing features / holes capture); anything not captured is orange TO CONFIRM and the mark stays "On hold – drawing". Cut length tolerance only from the approved drawing, else nominal – "tolerance not in drawing".',
          'Stages: the app\'s stage table (edited route > drawing steps > register route, else the part geometry); machines from the Ceebuild machine master (section → machine map first). Galvanising only for a galvanised finish (never defaulted).',
          `Material: ${d.materialText}. Weight check: BOM vs section master kg/m × cut length × qty${tolPct === null ? ' (tolerance not set in the Costing Master)' : `, ±${tolPct} % (Costing Master BOM_CHECK)`}.`,
          `Generated by ${DRAWING_PACK_JOB} (Puja 11-12-2026) as ${DRAFT_LABEL}: released only by Puja's approval; older revisions are then superseded (kept).`,
        ],
        structures,
        checks: [
          ['Marks vs BOM', `${own.length} fabricated mark(s) drawn 1:1 from the BOM (section, size, qty)`],
          ['Approved drawing linked', `${own.filter((m) => m.approvedNo).length} / ${own.length}${own.some((m) => !m.approvedNo) ? ' – rest not linked (TO CONFIRM)' : ''}`],
          ['Approved sheet / letter on file', `${own.filter((m) => m.approvedNo && m.approvedOnFile).length} / ${own.filter((m) => m.approvedNo).length}`],
          ['Weight BOM vs computed', `${wOk} OK, ${wBad} differ, ${parts.length - wOk - wBad} not checkable`],
          ['Holes captured', `${own.filter((m) => m.holes !== null).length} mark(s) with data (${own.filter((m) => m.holes !== null && !m.holes.length).length} none on the drawing); ${own.filter((m) => m.holes === null).length} not captured – TO CONFIRM`],
          ['Marks on hold – drawing', `${holdMarks.length}`],
          ['Shop sub-assemblies', `${d.subs.filter((s) => s.kind === 'WELDED').length} welded, ${d.subs.filter((s) => s.kind === 'BOLTED').length} bolted, ${d.subs.find((s) => s.kind === 'LOOSE')?.members.length ?? 0} loose mark(s)`],
          ...(linkedRows.length ? ([['Linked marks (not duplicated)', `${linkedRows.length} to ${[...new Set(linkedRows.map((lr) => lr.l.sourcePo))].join(', ')}`]] as [string, string][]) : []),
        ],
        rows: valRows,
        open,
        boughtOut: d.boughtOut,
        linked: linkedRows.map((lr) => ({ mark: lr.m.mark, to: `${lr.src ? `${lr.src.docNo} r${lr.src.rev}` : packPartNo(byId.get(lr.l.sourceOrderId)?.o.docketNo, lr.l.mark)} (${lr.l.sourcePo}) – ${lr.l.basis}`, qty: qtyText(lr.m) })),
        parts,
      };
      const pd = await renderPdPack(model, logo);
      const ga = gaSheets(d.marks);
      const saNote = (() => {
        const users = [...links.entries()].filter(([bid, lm]) => bid !== d.o.id && [...lm.values()].some((l) => l.sourceOrderId === d.o.id)).map(([bid]) => byId.get(bid)!.o.poNumber);
        return users.length ? `Also the sheets of ${users.join(', ')} (same parts – linked, never duplicated; quantities per order on their part-drawing validation pages).` : null;
      })();
      const saBytes = fullyLinked ? null : await renderSaPack(header, saNo, d.subs, logo, saNote);
      const gaBytes = fullyLinked ? null : await renderGaPack(header, gaNo, ga, logo);
      const partBytes = await splitPages(pd.bytes, parts.map((p) => pd.partPage.get(p.mark)!));
      const names = { pd: packFileName(pdNo, d.rev), sa: packFileName(saNo, d.rev), ga: packFileName(gaNo, d.rev) };

      // Files of the dry run / apply.
      const made: { label: string; fileId: number | null; kind: string; docNo: string; name: string; pages: number | string; bytes: number }[] = [];
      let requestText = '';
      if (!apply) {
        if (ctx.saveFile) {
          await ctx.saveFile(`${d.o.id}_${names.pd}`, Buffer.from(pd.bytes));
          if (saBytes) await ctx.saveFile(`${d.o.id}_${names.sa}`, Buffer.from(saBytes));
          if (gaBytes) await ctx.saveFile(`${d.o.id}_${names.ga}`, Buffer.from(gaBytes));
        }
        made.push({ label: 'PD', fileId: null, kind: 'PD', docNo: pdNo, name: `${d.o.id}_${names.pd}`, pages: pd.pages, bytes: pd.bytes.length });
        if (saBytes) made.push({ label: 'SA', fileId: null, kind: 'SA', docNo: saNo, name: `${d.o.id}_${names.sa}`, pages: '', bytes: saBytes.length });
        if (gaBytes) made.push({ label: 'GA', fileId: null, kind: 'GA', docNo: gaNo, name: `${d.o.id}_${names.ga}`, pages: '', bytes: gaBytes.length });
        parts.forEach((p) => sheetOf.set(`${d.o.id}|${nmark(p.mark)}`, { fileId: null, s3Key: null, fileName: '', docNo: p.docNo, rev: d.rev, page: (pd.partPage.get(p.mark) ?? 0) + 1, hold: p.hold, po }));
        requestText = d.pendingRequest ? `Apply would skip: approval request #${d.pendingRequest} is still pending for this order` : `Apply would add: approval request "${DRAWING_PACK_REQUEST}" for Puja`;
      } else if (d.pendingRequest) {
        requestText = `Skipped – drawing pack request #${d.pendingRequest} is still pending (decide or undo it first)`;
        errors.push({ PO: po, Step: 'Apply', Error: requestText });
      } else {
        const { archiveFile } = await import('@/lib/s3');
        const store = async (name: string, bytes: Uint8Array) => {
          const key = await archiveFile(`drawing-files/order-${d.o.id}`, name, Buffer.from(bytes), 'application/pdf');
          if (!key) throw new Error('File storage (S3) is not configured on the server.');
          return key;
        };
        const create = async (f: { kind: string; drawingNo: string; basis: string | null; marks: string[]; fileName: string; s3Key: string; size: number; meta: Row }) => {
          const row = await prisma.drawingFile.create({
            data: { kind: f.kind, orderId: d.o.id, approvedDrawingId: null, drawingNo: f.drawingNo, basisDrawingNo: f.basis, revision: String(d.rev), sheet: null, marks: f.marks.length ? f.marks.join(',') : null, fileName: f.fileName, s3Key: f.s3Key, mimeType: 'application/pdf', sizeBytes: f.size, status: DRAFT_STATUS, source: 'GENERATED', uploadedById: user!.id, uploadedByName: user!.name, meta: f.meta as never },
          });
          await prisma.editLog.create({ data: { tableName: 'drawing_files', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ kind: f.kind, orderId: d.o.id, drawingNo: f.drawingNo, revision: d.rev, marks: f.marks.slice(0, 40), status: `${DRAFT_STATUS} (${DRAFT_LABEL})`, job: DRAWING_PACK_JOB }).slice(0, 4000), userId: user!.id, userName: user!.name } });
          return row.id;
        };
        const pdKey = await store(names.pd, pd.bytes);
        const pdId = await create({ kind: DRAWING_PACK_KIND, drawingNo: pdNo, basis: null, marks: [], fileName: names.pd, s3Key: pdKey, size: pd.bytes.length, meta: { pack: { kind: 'PD', job: DRAWING_PACK_JOB, rev: d.rev, parts: parts.map((p) => ({ mark: p.mark, page: (pd.partPage.get(p.mark) ?? 0) + 1 })), open: open.length, holdMarks, advance: d.scope.advance } } });
        made.push({ label: `PD r${d.rev} – validation + ${parts.length} part page(s)`, fileId: pdId, kind: 'PD', docNo: pdNo, name: names.pd, pages: '', bytes: pd.bytes.length });
        const packIds: Record<string, number> = { PD: pdId };
        const packFile = async (k: 'SA' | 'GA', no: string, name: string, bytes: Uint8Array | null, label: string) => {
          if (bytes) {
            const key = await store(name, bytes);
            const id = await create({ kind: DRAWING_PACK_KIND, drawingNo: no, basis: null, marks: [], fileName: name, s3Key: key, size: bytes.length, meta: { pack: { kind: k, job: DRAWING_PACK_JOB, rev: d.rev, advance: d.scope.advance } } });
            packIds[k] = id;
            packOf.set(d.o.id, { ...(packOf.get(d.o.id) ?? {}), [k]: { fileId: id, s3Key: key, fileName: name, docNo: no, rev: d.rev } });
            made.push({ label: `${k} r${d.rev} – ${label}`, fileId: id, kind: k, docNo: no, name, pages: '', bytes: bytes.length });
            return;
          }
          // Fully linked order: its SA / GA are the source order's (same file, never a duplicate).
          const srcId = [...lk.values()][0]?.sourceOrderId;
          const src = srcId ? packOf.get(srcId)?.[k] : undefined;
          if (!src) return;
          const id = await create({ kind: DRAWING_PACK_KIND, drawingNo: src.docNo, basis: null, marks: [], fileName: src.fileName, s3Key: src.s3Key, size: 0, meta: { pack: { kind: k, job: DRAWING_PACK_JOB, rev: src.rev, linkedFrom: { orderId: srcId, po: byId.get(srcId!)?.o.poNumber ?? '', fileId: src.fileId } } } });
          packIds[k] = id;
          made.push({ label: `${k} – linked to ${src.docNo} r${src.rev}`, fileId: id, kind: k, docNo: src.docNo, name: src.fileName, pages: '', bytes: 0 });
        };
        await packFile('SA', saNo, names.sa, saBytes, `${d.subs.length} shop assembly sheet(s)`);
        await packFile('GA', gaNo, names.ga, gaBytes, `${ga.length} GA reference sheet(s)`);
        // One production sheet per mark (page split), mapped to the mark; the TO CONFIRM points hold it.
        const partIds: number[] = [];
        for (const [i, p] of parts.entries()) {
          const fileName = packFileName(p.docNo, d.rev);
          const key = await store(fileName, partBytes[i]);
          const m = own.find((x) => x.mark === p.mark)!;
          const id = await create({
            kind: 'PRODUCTION',
            drawingNo: p.docNo,
            basis: m.approvedNo,
            marks: [norm(p.mark)],
            fileName,
            s3Key: key,
            size: partBytes[i].length,
            meta: { pageMarks: [norm(p.mark)], pack: { kind: 'PART', job: DRAWING_PACK_JOB, rev: d.rev, hold: p.hold, packFileId: pdId, page: (pd.partPage.get(p.mark) ?? 0) + 1, toConfirm: p.open.map((o) => o.point).slice(0, 30), stages: p.stages.map((s) => `${s.no}. ${s.stage} – ${s.machine}`) } },
          });
          partIds.push(id);
          sheetOf.set(`${d.o.id}|${nmark(p.mark)}`, { fileId: id, s3Key: key, fileName, docNo: p.docNo, rev: d.rev, page: (pd.partPage.get(p.mark) ?? 0) + 1, hold: p.hold, po });
        }
        // Linked marks: the source order's sheet (same file) mapped to this order's mark – never a duplicate.
        for (const lr of linkedRows) {
          if (!lr.src?.fileId || !lr.src.s3Key) continue;
          const id = await create({ kind: 'PRODUCTION', drawingNo: lr.src.docNo, basis: lr.m.approvedNo, marks: [norm(lr.m.mark)], fileName: lr.src.fileName, s3Key: lr.src.s3Key, size: 0, meta: { pageMarks: [norm(lr.m.mark)], pack: { kind: 'PART', job: DRAWING_PACK_JOB, rev: lr.src.rev, hold: lr.src.hold, linkedFrom: { orderId: lr.l.sourceOrderId, po: lr.l.sourcePo, fileId: lr.src.fileId }, qty: qtyText(lr.m) } } });
          partIds.push(id);
        }
        // One approval request per order in Puja's queue (never approved here).
        const files = made.filter((f) => f.fileId).map((f) => ({ label: f.label, fileId: f.fileId }));
        const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
        const req = await createApprovalRequest(
          {
            type: DRAWING_PACK_REQUEST,
            orderId: d.o.id,
            reason: `Drawing pack r${d.rev} of PO ${po} made by ${DRAWING_PACK_JOB} (Puja 11-12-2026): check the PDFs (links) and the ${open.length} open point(s) TO CONFIRM, then approve to release for production – older revisions are superseded (kept); marks with TO CONFIRM stay On hold – drawing. Reject = remark, nothing released.`,
            payload: {
              orderId: d.o.id,
              poNumber: po,
              docketNo: d.o.docketNo,
              rev: d.rev,
              packFileIds: packIds,
              partFileIds: partIds,
              files,
              parts: parts.length,
              linked: linkedRows.length,
              sa: d.subs.length,
              ga: ga.length,
              openCount: open.length,
              open: open.slice(0, 60).map((o) => `${o.mark}: ${o.point}${o.hold ? ' (hold)' : ''}`),
              holdMarks,
              advance: d.scope.advance,
              job: DRAWING_PACK_JOB,
            },
          },
          au!,
        );
        requestText = `Approval request #${req.id} for Puja (pending)`;
        requestRows.push({ PO: po, Request: req.id, Rev: `r${d.rev}`, Files: files.map((f) => `${f.label} (#${f.fileId})`).join('; '), Parts: partIds.length });
      }

      for (const f of made) fileRows.push({ PO: po, Kind: f.kind, 'Doc no.': `${f.docNo} r${d.rev}`, File: f.name, 'File id': f.fileId ?? '(dry run – run files)', KB: Math.round(f.bytes / 1024) });
      for (const p of parts)
        markRows.push({ PO: po, Mark: p.mark, 'Doc no.': `${p.docNo} r${d.rev}`, 'PD page': (pd.partPage.get(p.mark) ?? 0) + 1, Stages: p.stages.length, 'Machines TO CONFIRM': p.stages.filter((s) => s.machine.startsWith(TO_CONFIRM)).length, 'Hole rows': p.holeRows.length, 'Open points': p.open.length, Hold: p.hold ?? '', 'Used by': p.usedBy.join('; '), Linked: '' });
      for (const lr of linkedRows) markRows.push({ PO: po, Mark: lr.m.mark, 'Doc no.': lr.src ? `${lr.src.docNo} r${lr.src.rev}` : '–', 'PD page': lr.src?.page ?? '', Stages: '', 'Machines TO CONFIRM': '', 'Hole rows': '', 'Open points': '', Hold: lr.src?.hold ?? '', 'Used by': '', Linked: `${lr.l.sourcePo} ${lr.l.mark} – ${lr.l.basis}` });
      for (const o of open) openRows.push({ PO: po, Mark: o.mark, Point: o.point, Who: o.who, Hold: o.hold ? 'On hold – drawing' : 'note' });
      orderRows.push({
        Order: d.o.id,
        PO: po,
        Docket: d.o.docketNo ?? '',
        Rev: `r${d.rev}`,
        'Marks drawn': parts.length,
        'Marks linked (not duplicated)': linkedRows.length ? `${linkedRows.length} → ${[...new Set(linkedRows.map((lr) => lr.l.sourcePo))].join(', ')}` : '',
        'PD pages': pd.pages,
        'Sub-assemblies': d.subs.map((s) => `${s.key} ${s.title}`).join('; '),
        'GA sheets': ga.length,
        'Open points': open.length,
        'Marks on hold – drawing': holdMarks.join(', '),
        'Doc nos': `${pdNo} r${d.rev}; ${fullyLinked ? `SA / GA linked to ${[...new Set(linkedRows.map((lr) => lr.l.sourcePo))].join(', ')}` : `${saNo} r${d.rev}; ${gaNo} r${d.rev}`}`,
        Stamp: d.scope.advance ?? '',
        Request: requestText,
      });
    } catch (e) {
      errors.push({ PO: po, Step: 'Drawings', Error: (e as Error).message });
    }
  }

  const aiCalls = (await exists('ai_calls')) ? Number((await q<{ n: number }>(`SELECT count(*)::int AS n FROM ai_calls WHERE created_at >= $1`, startedAt))[0]?.n ?? 0) : null;
  const report: JobReport = {
    Summary: [
      ...summary0,
      { Item: apply ? 'Packs filed (Draft – for approval)' : 'Packs generated (dry run – Runs › files)', Value: orderRows.length },
      { Item: 'Part pages', Value: markRows.filter((r) => !r.Linked).length },
      { Item: 'Linked marks (not duplicated)', Value: markRows.filter((r) => r.Linked).length },
      { Item: 'Open points TO CONFIRM', Value: openRows.length },
      { Item: 'Marks on hold – drawing', Value: markRows.filter((r) => r.Hold).length },
      { Item: apply ? 'Approval requests for Puja' : 'Approval requests the apply would add', Value: apply ? requestRows.length : orderRows.filter((r) => String(r.Request).startsWith('Apply would add')).length },
      { Item: 'AI calls', Value: `0 by this job${aiCalls === null ? '' : ` · ${aiCalls} AI call(s) logged in the app while it ran (all users)`}` },
      { Item: 'Errors', Value: errors.length },
    ],
    Scope: scopeRows,
    'STEP 0 per order': step0Rows,
    'Per order (final)': orderRows,
    Marks: markRows,
    'Open points': openRows,
    'Sub-assemblies': subRows,
    Files: fileRows,
  };
  if (apply) report['Approval requests'] = requestRows;
  if (errors.length) report.Errors = errors;
  return report;
}

/** Everything the pack needs about one order (BOM marks, captured features, routes, finish, existing drawings). */
async function loadOrder(s: ScopeRow, o0: PackOrderIn & { holdReason: string | null }, shared: { tolPct: number | null; mctx: MachineCtx; sections: Map<string, { kgPerM: number; locked: boolean }> }): Promise<OrderData> {
  const { prisma } = await import('@/lib/prisma');
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);
  const { loadMapping } = await import('@/modules/drawingmap/server/load');
  const { markCaptured } = await import('@/modules/drawingValidation/server/service');
  const { stageInfoFor, routeOf } = await import('@/modules/production/server/markRoutes');
  const { approvedRefs } = await import('@/modules/drawingmap/server/approvedRefs');
  const { approvalRefText, isApprovedForProduction } = await import('@/lib/drawingmap/approvedRef');
  const { drawingKey } = await import('@/lib/drawingmap/mapping');
  const { clientLabel, projectRef } = await import('@/lib/orders/clientRef');
  const { qapNotRequiredReason } = await import('@/modules/qa/server/qapScope');
  const o = { id: o0.id, poNumber: o0.poNumber, docketNo: o0.docketNo, client: o0.client, status: o0.status, onHold: o0.onHold, holdReason: o0.holdReason };
  const ord = await prisma.order.findUnique({ where: { id: o.id }, select: { poDate: true, client: true, state: true, project: true, endClient: true, scheme: true, galvSpec: true } });
  const header: Omit<PackHeader, 'statusText'> = {
    poNumber: o.poNumber,
    poDate: dmy(ord?.poDate),
    docket: o.docketNo,
    client: ord ? clientLabel(ord) || ord.client : o.client,
    projectRef: ord ? projectRef(ord) : null,
    date: new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('-'),
    rev: 0,
    advance: s.advance,
  };
  const pending = await prisma.approvalRequest.findFirst({ where: { type: DRAWING_PACK_REQUEST, orderId: o.id, status: { in: ['PENDING', 'APPLYING'] } }, select: { id: true } });
  const qap = await prisma.qapParamSet.findFirst({ where: { orderId: o.id, deletedAt: null }, orderBy: { id: 'desc' }, select: { qapNo: true, rev: true, status: true } }).catch(() => null);
  const notReq = qap ? null : await qapNotRequiredReason(o.id).catch(() => null);
  const materialText = `IS 2062 – grade as the approved drawing / QAP; standard makes as per IS 2062${qap ? ` (QAP ${qap.qapNo} rev ${qap.rev}, ${qap.status})` : notReq ? ` (${notReq})` : ` (QAP not on file – ${TO_CONFIRM})`}`;
  const files = await prisma.drawingFile.findMany({ where: { orderId: o.id, kind: { in: ['PRODUCTION', 'ASSEMBLY', 'ASSEMBLY_LITE', DRAWING_PACK_KIND] } }, select: { kind: true, drawingNo: true, revision: true, status: true, marks: true } });
  const gens = await prisma.generatedDrawing.findMany({ where: { orderId: o.id, kind: 'PART' }, select: { rev: true, status: true } });
  const rev = nextPackRev([...files.filter((f) => f.kind === 'PRODUCTION' || f.kind === DRAWING_PACK_KIND).map((f) => f.revision), ...gens.map((g) => g.rev)]);
  header.rev = rev;
  const cur = files.filter((f) => f.kind === 'PRODUCTION' && f.status === 'CURRENT');
  const curMarks = new Set(cur.flatMap((f) => String(f.marks ?? '').split(',').map(norm).filter(Boolean)));
  const revs = (xs: { revision: string }[]) => [...new Set(xs.map((x) => x.revision))].sort().join(' / ');
  const existing = {
    part: cur.length || gens.length ? `${cur.length} current file(s) for ${curMarks.size} mark(s), rev ${revs(cur) || '–'}${gens.filter((g) => g.status !== 'SUPERSEDED').length ? ` · ${gens.filter((g) => g.status !== 'SUPERSEDED').length} drawing-capture part drawing(s)` : ''}` : 'none',
    assembly: files.filter((f) => f.kind.startsWith('ASSEMBLY') && f.status === 'CURRENT').map((f) => `${f.drawingNo} r${f.revision}`).slice(0, 8).join('; ') || 'none',
    packs: files.filter((f) => f.kind === DRAWING_PACK_KIND).map((f) => `${f.drawingNo} r${f.revision} (${f.status})`).slice(0, 6).join('; ') || 'none',
  };
  const mcText = o0.mcText ?? (o0.mcState === null ? 'MC status not readable' : o0.mcState === 'MC' ? 'MC on file' : 'MC pending');
  const empty: OrderData = { o, scope: s, mcText, note: null, bomVersion: 'no BOM', marks: [], boughtOut: [], approved: [], existing, supplyHold: [], subs: [], fencing: false, rev, materialText, header, pendingRequest: pending?.id ?? null };

  const m = await loadMapping(o.id, { sync: false });
  if (!m.bomUploadId) return { ...empty, note: 'No BOM on the order – nothing to draw (upload / read the BOM first)' };
  const uploads = await prisma.bomUpload.findMany({ where: { orderId: o.id }, select: { id: true, status: true, fileName: true, createdAt: true }, orderBy: { id: 'asc' } });
  const ui = uploads.findIndex((u) => u.id === m.bomUploadId);
  const bu = uploads[ui];
  const bomVersion = `Rev ${ui + 1} – upload #${m.bomUploadId} ${m.bomStatus ?? ''}${bu ? ` (${bu.fileName}, ${ymd(bu.createdAt)})` : ''}`.replace(/\s+/g, ' ');
  const pieces = await q<{ id: number; mark_no: string | null; assembly_prefix: string | null; assembly: string | null; category: string | null; fab_override: string | null; supply_hold: boolean; supply_hold_reason: string | null; scope_removed: boolean; client_supply: boolean; kg_per_m: number | null }>(
    `SELECT id, mark_no, assembly_prefix, raw->>'Assembly' AS assembly, raw->>'Category' AS category, raw->>'fabOverride' AS fab_override, supply_hold, supply_hold_reason, scope_removed, client_supply, kg_per_m::float AS kg_per_m FROM bom_pieces WHERE upload_id = $1`,
    m.bomUploadId,
  );
  const pieceById = new Map(pieces.map((p) => [p.id, p]));
  const [captured, stage, cards] = await Promise.all([
    markCaptured(o.id),
    stageInfoFor(o.id),
    q<{ mark: string; cards: string }>(`SELECT upper(btrim(mark_no)) AS mark, string_agg(DISTINCT card_no, ', ') AS cards FROM production_card_line WHERE order_id = $1 GROUP BY 1`, o.id).catch(() => [] as { mark: string; cards: string }[]),
  ]);
  const cardsOf = new Map(cards.map((c) => [c.mark, c.cards.split(', ').filter(Boolean)]));
  const refs = await approvedRefs(m.rows.map((r) => r.approved?.drawingNo ?? r.approvedNo), o.id);
  const itemBomIds = [...new Set(m.rows.map((r) => r.itemBomId).filter((x): x is number => !!x))];
  const itemBoms = new Map((itemBomIds.length ? await prisma.itemBom.findMany({ where: { id: { in: itemBomIds } }, select: { id: true, galvanised: true, painted: true, galvSpec: true } }) : []).map((b) => [b.id, b]));

  const byMark = new Map<string, typeof m.rows>();
  const boughtOut: string[] = [];
  const supplyHold: string[] = [];
  for (const r of m.rows) {
    const p = pieceById.get(r.pieceId);
    if (p && (p.scope_removed || p.client_supply)) continue;
    const bo = r.boughtOut || isBoughtOutLine({ markNo: p?.mark_no ?? r.markNo, section: r.section, totalWtKg: r.totalWtKg, category: p?.category, fabOverride: p?.fab_override });
    if (bo) {
      if (!boughtOut.includes(r.markNo)) boughtOut.push(r.markNo);
      continue;
    }
    if (!String(r.markNo ?? '').trim()) continue;
    byMark.set(norm(r.markNo), [...(byMark.get(norm(r.markNo)) ?? []), r]);
  }
  const marks: MarkData[] = [];
  const approved = new Set<string>();
  for (const [mk, rows] of byMark) {
    const r = rows[0];
    const p = pieceById.get(r.pieceId);
    const c = captured.get(mk) ?? (r.approved?.mark ? captured.get(norm(r.approved.mark)) : undefined);
    const approvedNo = r.approved?.drawingNo ?? r.approvedNo ?? null;
    const ref = approvedNo ? refs.get(drawingKey(approvedNo)) : undefined;
    const approvedRev = ref?.revision ?? r.approved?.revision ?? null;
    if (approvedNo) approved.add(`${approvedNo}${approvedRev ? ` rev ${approvedRev}` : ''}${ref ? (isApprovedForProduction(ref) ? '' : ' (sheet not on file)') : ''}`);
    const route = routeOf(stage.routes, r.markNo, r.approved?.mark);
    const feats: PartFeature[] = c?.features ?? [];
    const holes: PackHole[] | null = c?.captured.holes ? c.captured.holes.map((h) => ({ diaMm: h.diaMm, positionMm: h.positionMm, gaugeMm: h.gaugeMm ?? null, source: h.source ?? 'DRAWING', note: h.note ?? null, toConfirm: tbc(h.note) })) : null;
    const ib = r.itemBomId ? itemBoms.get(r.itemBomId) : undefined;
    const fin = packFinish({ galvanised: ib?.galvanised, painted: ib?.painted, itemGalvSpec: ib?.galvSpec, orderGalvSpec: ord?.galvSpec });
    const totalQty = rows.reduce((a, x) => a + (x.totalQty ?? 0), 0) || null;
    const totalWtKg = rows.every((x) => x.totalWtKg == null) ? null : r3(rows.reduce((a, x) => a + (x.totalWtKg ?? 0), 0));
    const conflicting = rows.some((x) => (x.sectionKey ?? x.section) !== (r.sectionKey ?? r.section) || x.lengthMm !== r.lengthMm);
    if (p?.supply_hold) supplyHold.push(r.markNo);
    const kgPerM = (r.sectionKey ? shared.sections.get(r.sectionKey.toUpperCase())?.kgPerM : undefined) ?? p?.kg_per_m ?? null;
    marks.push({
      mark: r.markNo.trim(),
      description: r.description,
      itemKey: r.itemKey,
      itemLabel: r.itemLabel,
      section: r.section,
      sectionKey: r.sectionKey,
      lengthMm: r.lengthMm,
      qtyPerSet: r.qtyPerSet,
      sets: r.sets,
      totalQty,
      unitWtKg: r.totalWtKg && r.totalQty ? r3(r.totalWtKg / r.totalQty) : null,
      totalWtKg,
      kgPerM,
      approvedNo,
      approvedRev,
      approvedSheet: r.approved?.file?.sheet ?? null,
      approvedOnFile: !!ref && isApprovedForProduction(ref),
      approvalRef: ref ? approvalRefText(ref) || null : null,
      holes,
      bends: c?.captured.bends ?? null,
      features: feats,
      toleranceText: null,
      route: route?.ops ?? null,
      routeSource: route?.source ?? null,
      weldRecord: !!route?.ops.includes('WELDING') || feats.some((f) => f.kind === 'WELD') || /WELD/i.test(p?.category ?? ''),
      cards: cardsOf.get(mk) ?? [],
      partCode: r.partCode && !/suggested/i.test(r.partCode) ? r.partCode : null,
      assemblyPrefix: p?.assembly_prefix ?? null,
      assembly: p?.assembly ?? null,
      supplyHold: p?.supply_hold ? (p.supply_hold_reason ?? 'client confirmation pending') : null,
      boughtOut: false,
      bomLines: rows.length,
      conflictingLines: conflicting,
      finish: { ...fin, painted: !!ib?.painted },
    });
  }
  const fencing = isFencingOrder(marks);
  const subMarks = marks.map((x) => ({ mark: x.mark, description: x.description, itemKey: x.itemKey, itemLabel: x.itemLabel, section: x.section, lengthMm: x.lengthMm, qtyPerSet: x.qtyPerSet, totalQty: x.totalQty, unitWtKg: x.unitWtKg, assemblyPrefix: x.assemblyPrefix, assembly: x.assembly, weldRecord: x.weldRecord, weldSizeMm: x.features.filter((f) => f.kind === 'WELD' && f.source === 'DRAWING').reduce<number | null>((a, f) => (f.sizeMm && f.sizeMm > (a ?? 0) ? f.sizeMm : a), null) }));
  const mentions = mentionsFrom(marks.map((x) => ({ mark: x.mark, features: [...x.features.map((f) => ({ positionMm: f.positionMm, note: f.note })), ...(x.holes ?? []).map((h) => ({ positionMm: h.positionMm, note: h.note }))] })));
  const subs = applyOrdinates(groupSubAssemblies(subMarks, { fencing, prefix: 'SA' }), mentions);
  const idx = subIndex(subs);
  for (const x of marks) {
    const sa = idx.get(nmark(x.mark));
    const sub = sa ? subs.find((y) => y.key === sa.key) : undefined;
    x.saKey = sa?.key ?? null;
    x.saKind = sub?.kind ?? null;
  }
  return { ...empty, note: null, bomVersion, marks, boughtOut, approved: [...approved], supplyHold, subs, fencing };
}

/** Undo of DRAWING_PACK_1112 (see the header). */
export async function undoDrawingPack(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const made = (await c.query<{ id: number; meta: { pack?: { released?: { supersededGenerated?: { id: number; status: string }[] } } } | null }>('SELECT id, meta FROM drawing_files WHERE uploaded_by_name = $1', [runUser])).rows;
  const ids = made.map((r) => r.id);
  let back = 0;
  let gen = 0;
  let cards = 0;
  let del = 0;
  if (ids.length) {
    const bdf = bk('drawing_files');
    back = bdf
      ? ((await c.query(`UPDATE drawing_files x SET status = b.status, superseded_by_id = b.superseded_by_id FROM ${bdf} b WHERE x.id = b.id AND x.superseded_by_id = ANY($1::int[])`, [ids])).rowCount ?? 0)
      : ((await c.query(`UPDATE drawing_files SET status = 'CURRENT', superseded_by_id = NULL WHERE superseded_by_id = ANY($1::int[])`, [ids])).rowCount ?? 0);
    const genRows = made.flatMap((r) => r.meta?.pack?.released?.supersededGenerated ?? []);
    if (genRows.length) {
      const bgd = bk('generated_drawings');
      if (bgd) gen = (await c.query(`UPDATE generated_drawings x SET status = b.status, superseded_at = b.superseded_at FROM ${bgd} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [genRows.map((g) => g.id)])).rowCount ?? 0;
      else for (const g of genRows) gen += (await c.query('UPDATE generated_drawings SET status = $2, superseded_at = NULL WHERE id = $1', [g.id, g.status])).rowCount ?? 0;
    }
    if ((await c.query("SELECT to_regclass('production_card_line') AS t")).rows[0]?.t) {
      const bcl = bk('production_card_line');
      cards = bcl
        ? ((await c.query(`UPDATE production_card_line x SET part_drawing_file_id = b.part_drawing_file_id FROM ${bcl} b WHERE x.card_line_id = b.card_line_id AND x.part_drawing_file_id = ANY($1::int[])`, [ids])).rowCount ?? 0)
        : ((await c.query('UPDATE production_card_line SET part_drawing_file_id = NULL WHERE part_drawing_file_id = ANY($1::int[])', [ids])).rowCount ?? 0);
    }
    del = (await c.query('DELETE FROM drawing_files WHERE id = ANY($1::int[])', [ids])).rowCount ?? 0;
  }
  const req = await c.query(`DELETE FROM approval_requests WHERE type = $1 AND requested_by_name = $2`, [DRAWING_PACK_REQUEST, runUser]);
  return `${del} drawing-pack file(s) of the run deleted (PDFs stay in S3, unlinked); ${back} drawing file(s) and ${gen} generated part drawing(s) superseded by the release current again; ${cards} card line(s) back to their earlier sheet; ${req.rowCount ?? 0} approval request(s) of the run deleted`;
}
