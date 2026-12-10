// AANCHAL_1340_0912 (Puja 09-12-2026) – incomplete RM inward of Aanchal Ispat invoice AIL/P/26-27/1340 dt 04-12-2026
// (e-way 841778470011, vehicle WB19J5093, 17.460 MT, received at Dhulagarh 04-12-2026) against our PO
// CB-PO/128/2026-27 dt 30-11-2026. The inward stopped because the PO (amended for the Assam short supply) read "not placed".
//  1. PO placed: CB-PO/128/2026-27 booked on the Flat 75x6 indent lines of OZ26826-003 (M1 / M2 short supply) and
//     "PO AWAITED – ADV-33SETS" with Puja's revision (5500 × 15, 5700 × 31, 5900 × 5; other lengths cancelled), and on
//     the IND-2-4 lines that carry this invoice when they have no PO no. yet. Lines on another PO are never taken over.
//  2. Invoice lines vs what is entered on the GRN (lot booked at the indent length still matches; lots of another
//     invoice never) – src/lib/rm/ail1340.ts.
//  3. The SAME GRN completed (missing lines only; a receipt of the same no. on another order when needed): Flat 50x8 on
//     the nearest IND-2-4 line (over-supply shown – Puja decides); Flat 75x6 × 6100 × the counted pcs (job input) on the
//     CB-PO/128 75x6 lines, length substitution approved by Puja 09-12-2026 (Admin override on the lot); ISMC only when
//     surely not entered. Lots booked at the indent length get the actual (invoice) length through the app's lot edit
//     (standard kg, mapping re-run). Receipt date = 04-12-2026.
//  4. Flat 75x6 6100 bars: M1 / M2 of OZ26826-003 first (pieces cut on the receipt day from these bars – Puja), then
//     ADV-33SETS open pieces (BOM less cut / allocated incl. planning 65, less assigned stock / pending requests), cutting
//     optimizer (planBars), rest free stock – saved as MANUAL lot allocations. ail1340Flat75x6Lots() lists the lots for
//     the back-dated cutting entries of ORDER9_M1M2_0912 (no cutting entry is posted here).
//  5. Open 75x6 balance on CB-PO/128 vs the revision (kg decides – delivered in another length).
//  6. Bill: invoice no., vehicle, Rs/kg and the amounts (remark – no amount column) on the GRN for Tally T05 matching.
// Nothing is mailed (Puja mails Aanchal herself), no vendor message. Undo (maintenance page) reverses every write.
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { PROVISIONAL_STATUS, sameAllocation, sharesOverLotsOwnFirst, splitRevisionByNeed, typedWeightFix, applyRevision, barsByOrder, cutsPerBar, invoiceVsEntered, ismcInside, poBalance, provisionalBars, relotPlan, revisionWithoutLine, spreadBars, type EnteredLot, type InvLine, type LotTag } from '@/lib/rm/ail1340';
import { barPatternLines, planBars, type OpenLine } from '@/lib/planning/dailyPlan';

export const AIL1340_JOB = 'AANCHAL_1340_0912';
export const AIL1340_LABEL =
  'Aanchal invoice AIL/P/26-27/1340 dt 04-12-2026 (PO CB-PO/128/2026-27, 17.460 MT, vehicle WB19J5093) – incomplete RM inward (Puja 09-12-2026): PO marked placed on the Flat 75x6 lines of OZ26826-003 / ADV-33SETS (revision 5500 × 15, 5700 × 31, 5900 × 5, 6000 cancelled), invoice lines vs entered, SAME GRN completed (Flat 50x8 5770 × 106 on IND-2-4 5760 – over-supply Puja decides; Flat 75x6 × 6100 × counted pcs, or provisional on the invoice weight ≈ 197 bars "COUNT TO CONFIRM" + factory task, re-run with the count corrects the same lots; length substitution approved; ISMC decided from the receipts behind the 545 at 5920), booked lengths corrected to actual, 6100 bars → M1 / M2 (1450 mm) first, ADV-33SETS, rest free, PO balance, bill on the GRN. No mail.';
export const AIL1340_INPUT_HELP = 'flat75x6Provisional=true (book ≈ 197 bars on the invoice weight, count to confirm) or flat75x6Pcs=<counted bars>; optional receiptNo=<GRN no.>, ismcAlreadyEntered=true|false (override), m1m2Pcs.M1=n, m1m2Pcs.M2=n, lengthTolMm=100 – or the same as JSON';
/** Kept in the remarks of every Flat 75x6 × 6100 lot of this invoice (found again by ail1340Flat75x6Lots). */
export const AIL1340_LOT_TAG = 'AIL/P/26-27/1340 Flat 75x6 6100';

const INVOICE = { no: 'AIL/P/26-27/1340', date: '2026-12-04', eway: '841778470011', vehicle: 'WB19J5093', taxable: 869508, gst: 156511.44, total: 1026019, totalKg: 17460 };
const PO = { no: 'CB-PO/128/2026-27', date: '2026-11-30' };
/** Invoice lines as printed (the 75x6 pcs are not on the invoice – job input). */
const INV_TEXT = [
  { no: 1, section: 'Flat 50x8', lengthMm: 5770, pcs: 106, kg: 1920 },
  { no: 2, section: 'Flat 50x8', lengthMm: 5680, pcs: 70, kg: 1250 },
  { no: 3, section: 'Flat 50x8', lengthMm: 5525, pcs: 27, kg: 490 },
  { no: 4, section: 'Flat 75x6', lengthMm: 6100, pcs: null as number | null, kg: 4250 },
  { no: 5, section: 'ISMC 75x40', lengthMm: 5910, pcs: 227, kg: 9550 },
];
/** Puja's reduction sent to Aanchal (09-12-2026): bars per length; 6000 × 34 cancelled. */
const REVISED: Record<string, number> = { 5500: 15, 5700: 31, 5900: 5 };
const LANARSY_INDENT = 'IND-2-4';
const OZ_PO = 'OZ26826-003';
const ADV_PO = 'PO AWAITED – ADV-33SETS';
const M1M2 = ['M1', 'M2'];
/** Puja 09-12-2026: M1 / M2 cut length. */
const M1M2_MM = 1450;
const M1M2_SRC = 'BOM CPL0000108 Rev 2 / drg RDSS/ASSAM/22';
/** Puja 09-12-2026: OZ26826-003 short supply to make – M1 225 pcs (without hole), M2 90 pcs (with hole). */
const M1M2_SHORT: Record<string, number> = { M1: 225, M2: 90 };
const ADV_MARKS = ['B1', 'B2', 'B3', 'G-1', 'G-1 KIT-2', 'M1', 'M2'];
/** Factory task (My tasks, Puja 09-12-2026) while the 6100 bars are provisional. */
export const TASK_SOURCE = 'AIL1340_COUNT';
const TASK_TITLE = 'Physical count Flat 75x6 × 6100 – Aanchal inv AIL/P/26-27/1340 – enter count; GRN corrected';
const SUBST = 'Length substitution approved by Puja 09-12-2026: 6100 mm supplied in place of the indented 5500–6000 mm (CB-PO/128/2026-27 75x6)';
const BILL_NOTE = `Bill ${INVOICE.no} dt 04-12-2026 · e-way ${INVOICE.eway} · taxable Rs 8,69,508 · GST Rs 1,56,511.44 · total Rs 10,26,019 (17.460 MT)`;

type Row = Record<string, unknown>;
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();
const nz = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const D = (s: string) => new Date(`${s}T00:00:00Z`);
const ymd = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : '');
const dmy = (s: string) => s.split('-').reverse().join('-');
const normNo = (s: unknown) => up(s).replace(/[^A-Z0-9]/g, '');
const wholeOrNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : NaN);

/** Flat 75x6 × 6100 lots of invoice 1340 (for the back-dated M1 / M2 cutting entries of ORDER9_M1M2_0912). */
export async function ail1340Flat75x6Lots(): Promise<{ lotId: number; receiptId: number; receiptNo: string; orderId: number; poNumber: string; nos: number; allocations: { orderId: number | null; bars: number }[] }[]> {
  const { prisma } = await import('@/lib/prisma');
  const lots = await prisma.rmReceiptLot.findMany({
    where: { remarks: { contains: AIL1340_LOT_TAG }, decision: { not: 'DELETED' } },
    orderBy: { id: 'asc' },
    select: { id: true, nos: true, receiptId: true, receipt: { select: { receiptNo: true, orderId: true, order: { select: { poNumber: true } } } } },
  });
  const { lotAllocTable } = await import('@/modules/rm/server/lotAllocations');
  const alloc = lots.length && (await lotAllocTable())
    ? await prisma.$queryRawUnsafe<{ lot_id: number; order_id: number | null; bars: number }[]>(`SELECT lot_id, order_id, bars FROM rm_lot_allocations WHERE active AND lot_id = ANY($1::int[]) ORDER BY id`, lots.map((l) => l.id))
    : [];
  return lots.map((l) => ({
    lotId: l.id, receiptId: l.receiptId, receiptNo: l.receipt.receiptNo, orderId: l.receipt.orderId, poNumber: l.receipt.order.poNumber, nos: l.nos,
    allocations: alloc.filter((a) => a.lot_id === l.id).map((a) => ({ orderId: a.order_id, bars: Number(a.bars) })),
  }));
}

export async function runAil1340(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { getPlanSettings } = await import('@/modules/settings/server');
  const { loadSectionMasterIndex } = await import('@/modules/sections/server/keys');
  const { sectionKeyWithMaster } = await import('@/lib/bom/parse');
  const { isNotFabricated } = await import('@/lib/bom/checks');
  const { markMatch, looseMark: loose } = await import('@/lib/rm/surplusTransfer');
  const { orderByPo } = await import('@/modules/purchase/server/mailPo');
  const { samePoNo } = await import('@/lib/purchase/mailPo');
  const { supplyStepMm, receiptWtLimitPct, hasWeighedKgColumn, saveWeighedKg, weighedKgOf, kgPerMOf } = await import('@/modules/rm/server/receiptWeight');
  const { supplyLengthStatus } = await import('@/lib/rm/supplyLength');
  const { lotWeights, receiptWtCheck } = await import('@/lib/stores/inward');
  const { assignedIndentNo, netOpenByBars } = await import('@/lib/stores/stockReservation');
  const { lotAllocTable } = await import('@/modules/rm/server/lotAllocations');
  const q = <T = Row>(s: string, ...p: unknown[]) => prisma.$queryRawUnsafe<T[]>(s, ...p);

  const inp = ctx.input ?? {};
  const pcs75 = wholeOrNull(inp.flat75x6Pcs);
  if (Number.isNaN(pcs75)) throw new Error('Input flat75x6Pcs must be a whole number of bars above 0.');
  const tolMm = nz(inp.lengthTolMm) > 0 ? nz(inp.lengthTolMm) : 100;
  const ismcIn = typeof inp.ismcAlreadyEntered === 'boolean' ? inp.ismcAlreadyEntered : null;
  const grnIn = String(inp.receiptNo ?? '').trim().toUpperCase() || null;
  const m1m2In = inp.m1m2Pcs && typeof inp.m1m2Pcs === 'object' ? (inp.m1m2Pcs as Record<string, unknown>) : null;
  const revised = inp.revisedBars && typeof inp.revisedBars === 'object' ? (inp.revisedBars as Record<string, number>) : REVISED;

  const st = await getPlanSettings();
  const [stepMm, wtLimit] = await Promise.all([supplyStepMm().catch(() => 0), receiptWtLimitPct().catch(() => 25)]);
  const idx = await loadSectionMasterIndex();
  const norm = (k: string | null | undefined) => sectionKeyWithMaster(k ?? '', idx, { storedKey: true }) ?? up(k);
  const kgpmMap = new Map<string, number>();
  for (const s of await q<{ k: string; kgpm: unknown }>(`SELECT section_key AS k, kg_per_m AS kgpm FROM section_master WHERE kg_per_m > 0`)) if (!kgpmMap.has(norm(s.k))) kgpmMap.set(norm(s.k), Number(s.kgpm));
  const K75 = norm('Flat 75x6');
  // Flat kg/m = width × thickness × 0.00785 (CLAUDE.md weights rule) when the master has no row.
  const kgpm75 = kgpmMap.get(K75) ?? 75 * 6 * 0.00785;
  // Puja 09-12-2026: the 6100 bars are not counted yet – with flat75x6Provisional=true they are booked on the invoice
  // weight (4250 kg ÷ standard kg per 6100 bar), marked COUNT TO CONFIRM; a later run with flat75x6Pcs corrects them.
  const provisionalIn = inp.flat75x6Provisional === true || String(inp.flat75x6Provisional ?? '').toLowerCase() === 'true';
  const kgPerBar75 = r3((6100 / 1000) * kgpm75);
  const estBars = provisionalBars(INV_TEXT[3].kg, 6100, kgpm75);
  const inv: InvLine[] = INV_TEXT.map((l) => ({ no: l.no, sectionKey: norm(l.section), label: l.section, lengthMm: l.lengthMm, pcs: l.no === 4 ? (pcs75 as number | null) : l.pcs, kg: l.kg }));

  const summary: Row[] = [];
  const changes: Row[] = [];
  const flags: Row[] = [];
  const note = (item: string, value: unknown) => summary.push({ Item: item, Value: value });
  const change = (area: string, record: string, oldV: unknown, newV: unknown, n = '') => changes.push({ Area: area, Record: record, OLD: String(oldV ?? '–'), NEW: String(newV ?? '–'), Note: n });
  const flag = (f: string) => flags.push({ Flag: f });
  const au = user ? ({ id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } as AuthUser) : null;
  const log = (tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) =>
    apply ? prisma.editLog.create({ data: { tableName, recordId, fieldName: `${fieldName} (AIL 1340)`.slice(0, 100), oldValue: oldValue == null ? null : String(oldValue).slice(0, 4000), newValue: String(newValue ?? '').slice(0, 4000), userId: user!.id, userName: user!.name } }) : Promise.resolve(null);
  note('Mode', apply ? 'APPLY' : 'DRY RUN – nothing written');
  note('Input', JSON.stringify(inp));

  // ---------------------------------------------------------------- vendor, orders, indent
  const vend = (await prisma.partyMaster.findMany({ where: { name: { startsWith: 'Aanchal', mode: 'insensitive' } }, select: { id: true, name: true, vendorTypes: true } })).filter((v) => v.vendorTypes.length > 0);
  if (vend.length !== 1) throw new Error(`Aanchal in the vendor master: ${vend.length} match(es) (${vend.map((v) => v.name).join(', ') || 'none'}) – not guessed.`);
  const v = vend[0];
  const ozR = await orderByPo(OZ_PO);
  const oz = typeof ozR === 'string' ? null : ozR;
  if (!oz) flag(`Order ${OZ_PO}: ${ozR}`);
  const adv = (await q<{ id: number; po_number: string }>(`SELECT id, po_number FROM orders WHERE (po_number = $1 OR (upper(po_number) LIKE 'PO AWAITED%' AND upper(po_number) LIKE '%ADV-33SETS%')) AND cancel_status IS NULL ORDER BY id LIMIT 1`, ADV_PO))[0] ?? null;
  if (!adv) flag(`Order "${ADV_PO}" not found`);
  const ind24 = await prisma.rmIndent.findUnique({ where: { indentNo: LANARSY_INDENT }, select: { id: true, orderId: true, status: true, order: { select: { poNumber: true } } } });
  if (!ind24) flag(`Indent ${LANARSY_INDENT} not found – Flat 50x8 / ISMC lines cannot be booked`);
  const poOf = new Map<number, string>([...(oz ? [[oz.id, oz.poNumber] as [number, string]] : []), ...(adv ? [[adv.id, adv.po_number] as [number, string]] : []), ...(ind24 ? [[ind24.orderId, ind24.order.poNumber] as [number, string]] : [])]);
  const ordersTouched = new Set<number>();

  // ---------------------------------------------------------------- 2. the GRN and what is entered
  const recs = await prisma.rmReceipt.findMany({
    where: { OR: [{ receiptDate: { gte: D('2026-11-30') }, OR: [{ vendorId: v.id }, { supplier: { startsWith: 'Aanchal', mode: 'insensitive' } }] }, { invoiceNo: { contains: '1340' } }] },
    include: { lots: true, indent: { select: { indentNo: true } }, order: { select: { poNumber: true } } },
    orderBy: { id: 'asc' },
  });
  const isThisInv = (s: string | null) => !!s && normNo(s) === normNo(INVOICE.no);
  const baseNo = (n: string) => n.replace(/-\d+$/, '');
  // Puja 09-12-2026 (dry run #54): every receipt carrying invoice 1340 (or its vehicle on 04-12-2026) is the GRN of this
  // invoice – lines 1 / 2-3 / 5 sit on different receipt nos.; the receiptNo input only overrides.
  void baseNo;
  let grnNo: string | null = grnIn;
  let grnRecs: typeof recs;
  if (grnIn) {
    grnRecs = await prisma.rmReceipt.findMany({ where: { OR: [{ receiptNo: grnIn }, { receiptNo: { startsWith: `${grnIn}-` } }] }, include: { lots: true, order: { select: { poNumber: true } }, indent: { select: { indentNo: true } } }, orderBy: { id: 'asc' } });
    grnRecs = grnRecs.filter((r) => r.receiptNo === grnIn || /^-\d+$/.test(r.receiptNo.slice(grnIn.length)));
    if (!grnRecs.length) flag(`GRN ${grnIn} not found – a new receipt of that no. is made for the missing lines`);
  } else {
    // Same vehicle, no other invoice no., entered 04–06-12 (the receipt date may be the entry day – set to 04-12 in step 6).
    grnRecs = recs.filter((r) => isThisInv(r.invoiceNo) || (!r.invoiceNo && normNo(r.vehicleNo) === INVOICE.vehicle && ymd(r.receiptDate) >= INVOICE.date && ymd(r.receiptDate) <= '2026-12-06'));
    if (!grnRecs.length) grnRecs = recs.filter((r) => ymd(r.receiptDate) === INVOICE.date && r.indent?.indentNo === LANARSY_INDENT && !r.invoiceNo);
    grnNo = (grnRecs.find((r) => normNo(r.receiptNo) === normNo(INVOICE.no)) ?? grnRecs[0])?.receiptNo ?? null;
    if (!grnNo) {
      grnNo = INVOICE.no;
      flag(`No receipt of invoice 1340 found (invoice no. / vehicle WB19J5093 on 04-12-2026 / IND-2-4 receipt of 04-12-2026) – missing lines go on a new receipt no. ${grnNo}`);
    }
  }
  for (const r of grnRecs) if (r.invoiceNo && !isThisInv(r.invoiceNo)) flag(`GRN ${r.receiptNo} carries invoice ${r.invoiceNo} (not 1340) – check the GRN no.`);
  note('2 GRN (all receipts of invoice 1340)', grnNo ? `${grnRecs.length} receipt(s): ${grnRecs.map((r) => `${r.receiptNo} (order ${r.order.poNumber}, indent ${r.indent?.indentNo ?? '–'}, dt ${dmy(ymd(r.receiptDate))}, invoice ${r.invoiceNo ?? '–'})`).join('; ') || 'not on file yet'}` : 'not identified');

  const grnIds = new Set(grnRecs.map((r) => r.id));
  const recById = new Map([...recs, ...grnRecs].map((r) => [r.id, r]));
  const tagOf = (r: (typeof recs)[number]): LotTag => (grnIds.has(r.id) ? 'GRN' : isThisInv(r.invoiceNo) ? 'THIS' : r.invoiceNo ? 'OTHER' : 'NONE');
  const entered: (EnteredLot & { indentLineId: number | null; heatNo: string | null; decision: string })[] = [];
  for (const r of recById.values())
    for (const l of r.lots)
      if (l.decision !== 'DELETED') entered.push({ lotId: l.id, receiptNo: r.receiptNo, sectionKey: norm(l.sectionKey), orderedLengthMm: l.orderedLengthMm, measuredLengthMm: l.measuredLengthMm, nos: l.nos, tag: tagOf(r), indentLineId: l.indentLineId, heatNo: l.heatNo, decision: l.decision });
  const lotRec = new Map<number, number>();
  for (const r of recById.values()) for (const l of r.lots) lotRec.set(l.id, r.id);
  const match = invoiceVsEntered(inv, entered, tolMm);
  // ISMC 75x40 5910 × 227 (Puja 09-12-2026: decide from the data): the receipts behind the ISMC received on IND-2-4
  // (545 at 5920) are listed; invoice 1340 / vehicle WB19J5093 on 04-12-2026 among them = the 227 are inside (only the
  // length 5920 -> 5910 is corrected for those 227, a bigger lot is split), else 227 at 5910 are added to the GRN.
  // ismcAlreadyEntered only overrides.
  const ismc = match.find((m) => m.line.no === 5)!;
  const ismcEvidence: Row[] = [];
  let ismcSplit: { lotId: number; receiptId: number; receiptNo: string; nos: number; measuredMm: number; heatNo: string | null; lineId: number | null } | null = null;
  if (ismc.status !== 'ENTERED') {
    const KC = ismc.line.sectionKey;
    const icLines = ind24 ? (await prisma.rmIndentLine.findMany({ where: { indentId: ind24.id }, select: { id: true, sectionKey: true, barLengthMm: true } })).filter((l) => norm(l.sectionKey) === KC) : [];
    const icLots = icLines.length
      ? await prisma.rmReceiptLot.findMany({ where: { indentLineId: { in: icLines.map((l) => l.id) }, decision: { not: 'DELETED' } }, orderBy: { id: 'asc' }, include: { receipt: { select: { id: true, receiptNo: true, invoiceNo: true, vehicleNo: true, receiptDate: true, supplier: true } } } })
      : [];
    for (const l of icLots) ismcEvidence.push({ Receipt: l.receipt.receiptNo, Date: dmy(ymd(l.receipt.receiptDate)), Supplier: l.receipt.supplier ?? '', Invoice: l.receipt.invoiceNo ?? '–', Vehicle: l.receipt.vehicleNo ?? '–', Lot: l.id, 'Length mm': l.measuredLengthMm, Nos: l.nos, Decision: l.decision });
    ismcEvidence.push({ Receipt: 'TOTAL on IND-2-4 ISMC lines', Nos: icLots.reduce((a, l) => a + l.nos, 0) });
    const recsBehind = [...new Map(icLots.map((l) => [l.receipt.id, l.receipt])).values()];
    const ev = ismcInside(recsBehind.map((r) => ({ receiptNo: r.receiptNo, invoiceNo: r.invoiceNo, vehicleNo: r.vehicleNo, date: ymd(r.receiptDate) })), INVOICE);
    const inside = ismcIn !== null ? ismcIn : ev.inside;
    const basis = ismcIn !== null ? `input ismcAlreadyEntered=${ismcIn}${ismcIn !== ev.inside ? ` (data says ${ev.inside ? 'inside' : 'not inside'}${ev.by ? `: ${ev.by}` : ''})` : ''}` : ev.inside ? `data: ${ev.by}` : 'data: no receipt behind the ISMC on IND-2-4 carries invoice 1340 or vehicle WB19J5093 on 04-12-2026';
    note('2 ISMC 75x40 5910 × 227', `${inside ? 'already inside the ISMC received' : 'NOT entered – added at 5910'} (${basis})`);
    if (!inside) Object.assign(ismc, { status: 'MISSING', lots: [], lengthToCorrect: [], note: `not inside (${basis})` });
    else {
      const recIds = new Set(recsBehind.filter((r) => isThisInv(r.invoiceNo) || (normNo(r.vehicleNo) === INVOICE.vehicle && ymd(r.receiptDate) === INVOICE.date)).map((r) => r.id));
      const cands = icLots.filter((l) => recIds.has(l.receipt.id) && l.nos >= 227 && Math.abs(l.measuredLengthMm - 5910) <= tolMm);
      const exact = cands.find((l) => l.nos === 227);
      const pick = exact ?? cands[0];
      if (!pick) {
        Object.assign(ismc, { status: 'ENTERED', lots: [], lengthToCorrect: [], note: `inside (${basis}) – no single lot of ≥ 227 on that receipt; length not corrected` });
        flag(`ISMC 75x40 227: inside the ISMC received (${basis}) but no lot of ≥ 227 bars on that receipt – length 5920 → 5910 not corrected`);
      } else {
        const lot: EnteredLot = { lotId: pick.id, receiptNo: pick.receipt.receiptNo, sectionKey: KC, orderedLengthMm: pick.orderedLengthMm, measuredLengthMm: pick.measuredLengthMm, nos: pick.nos, tag: 'GRN' };
        if (!entered.some((e) => e.lotId === pick.id)) entered.push({ ...lot, indentLineId: pick.indentLineId, heatNo: pick.heatNo, decision: pick.decision });
        lotRec.set(pick.id, pick.receipt.id);
        if (pick.nos === 227) Object.assign(ismc, { status: 'ENTERED', lots: [lot], lengthToCorrect: pick.measuredLengthMm !== 5910 ? [lot] : [], note: `inside (${basis}): ${pick.receipt.receiptNo} lot ${pick.id}` });
        else {
          Object.assign(ismc, { status: 'ENTERED', lots: [lot], lengthToCorrect: [], note: `inside (${basis}): 227 of ${pick.nos} on ${pick.receipt.receiptNo} lot ${pick.id} – split, 227 at 5910` });
          if (pick.measuredLengthMm !== 5910) ismcSplit = { lotId: pick.id, receiptId: pick.receipt.id, receiptNo: pick.receipt.receiptNo, nos: pick.nos, measuredMm: pick.measuredLengthMm, heatNo: pick.heatNo, lineId: pick.indentLineId };
        }
      }
    }
  } else if (ismcIn === false) flag(`ISMC 75x40: input says not entered, but a lot of exactly 227 is entered (${ismc.note}) – the receipts are followed`);
  const invSheet: Row[] = match.map((m) => {
    const got = m.status === 'ENTERED' ? m.lots.reduce((a, x) => a + x.nos, 0) : 0;
    return {
      Line: m.line.no, Section: m.line.label, 'Invoice length mm': m.line.lengthMm, 'Invoice pcs': m.line.pcs ?? 'not on invoice', 'Invoice kg': m.line.kg,
      'Already entered': m.lots.map((x) => `${x.receiptNo}: ${x.measuredLengthMm} mm × ${x.nos}${x.tag === 'GRN' ? '' : ` (${x.tag === 'THIS' ? 'other receipt, same invoice' : 'receipt without invoice no.'})`}`).join('; ') || '–',
      Missing: m.status === 'MISSING' ? (m.line.pcs ?? 'pcs to count') : m.status === 'UNCLEAR' ? '? (unclear)' : Math.max(0, (m.line.pcs ?? got) - got),
      Status: m.status, Note: m.note,
    };
  });

  // ---------------------------------------------------------------- 4. Flat 75x6 6100 bars: M1 / M2 first, ADV-33SETS, free
  const cut = { kerfMm: st.kerfMm, endAllowanceMm: st.endAllowanceMm };
  async function bomOf(orderId: number, marks: string[]) {
    const ups = await q<{ id: number; status: string; file_name: string | null }>(`SELECT id, status, file_name FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC`, orderId);
    const u = ups.find((x) => x.status === 'CORRECT') ?? ups[0];
    if (!u) return { lines: [] as Row[], bom: 'no BOM' };
    const ps = await q(`SELECT id, mark_no, section, section_key, length_mm, total_qty, qty_per_set, sets, supply_hold, raw FROM bom_pieces WHERE upload_id = $1 ORDER BY row_no, id`, u.id);
    const lines = ps.filter((p) => num(p.length_mm) > 0 && (norm((p.section_key as string) ?? (p.section as string)) === K75 || norm(p.section as string) === K75) && !isNotFabricated(p.raw) && marks.some((m) => markMatch(String(p.mark_no ?? ''), m)));
    return { lines, bom: `${u.status === 'CORRECT' ? 'validated BOM' : `latest BOM (${String(u.status).toLowerCase()})`}${u.file_name ? ` ${u.file_name}` : ''}` };
  }
  function num(v: unknown) { return nz(v); }
  const pcsOf = (p: Row) => num(p.total_qty) || num(p.qty_per_set) * (num(p.sets) || 1);
  /** Pieces cut (cutting entries, optionally only before a date) + pending / approved allocations (planning 65 etc.) per mark. */
  async function doneOf(orderId: number, cutsBefore: string | null) {
    const done = new Map<string, number>();
    // Entries posted by ORDER9_M1M2_0912 are the M1 / M2 pieces cut FROM these 6100 bars – not netted again (a re-run
    // keeps the 6100 plan stable after those entries are in).
    const cuts = await q<{ mark: string; pcs: number }>(`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE order_id = $1 AND operation IN ('CROPPING', 'SHEARING') AND ($2::date IS NULL OR entry_date < $2::date) AND coalesce(created_by_name, '') NOT LIKE '%order9-m1m2%' GROUP BY 1`, orderId, cutsBefore);
    const allocs = await q<{ mark: string; pcs: number }>(`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pcs), 0)::int AS pcs FROM stock_allocations WHERE order_id = $1 AND status IN ('PENDING', 'APPROVED') AND NOT (status = 'APPROVED' AND source_kind = 'CUT_PIECE') GROUP BY 1`, orderId).catch(() => [] as { mark: string; pcs: number }[]);
    for (const r of [...cuts, ...allocs]) done.set(loose(r.mark), (done.get(loose(r.mark)) ?? 0) + Number(r.pcs));
    return done;
  }
  const needRows: Row[] = [];
  const openLines: OpenLine[] = [];
  let m1Len: number | null = null;
  if (oz) {
    const b = await bomOf(oz.id, M1M2);
    // Puja 09-12-2026: the M1 / M2 need is the short-supply qty she confirmed (M1 225 without hole, M2 90 with hole –
    // not the BOM total), less pieces already cut.
    const done = await doneOf(oz.id, null);
    for (const mk of M1M2) {
      const ls = b.lines.filter((p) => markMatch(String(p.mark_no ?? ''), mk));
      // M1 / M2 = 1450 mm (BOM CPL0000108 Rev 2 / drg RDSS/ASSAM/22); a BOM line of another length is shown, never changed.
      if (!ls.length) flag(`${OZ_PO} mark ${mk}: no Flat 75x6 line on the ${b.bom} – ${M1M2_MM} mm (Puja) used`);
      const bomLen = ls.length ? num(ls[0].length_mm) : M1M2_MM;
      if (bomLen !== M1M2_MM) flag(`${OZ_PO} ${mk}: the ${b.bom} has ${bomLen} mm – Puja: ${M1M2_MM} mm (${M1M2_SRC}); ${M1M2_MM} mm used here, BOM not changed`);
      const len = M1M2_MM;
      m1Len ??= len;
      const short = M1M2_SHORT[mk];
      const d = Math.min(short, done.get(loose(mk)) ?? 0);
      const given = m1m2In && m1m2In[mk] !== undefined ? Number(m1m2In[mk]) : null;
      const open = given !== null && Number.isFinite(given) && given >= 0 ? Math.round(given) : Math.max(0, short - d);
      needRows.push({ Order: oz.poNumber, Mark: mk, 'Length mm': len, 'Short-supply pcs (Puja)': short, 'Already cut / allocated': d, 'To cut from 6100': open, Basis: given !== null ? 'input m1m2Pcs' : `short-supply qty confirmed by Puja less pieces cut (BOM total ${ls.reduce((a, p) => a + pcsOf(p), 0)} not used)` });
      if (open > 0) openLines.push({ key: `${oz.id}|${mk}`, orderId: oz.id, poNumber: oz.poNumber, markNo: mk, lengthMm: len, open, reservedRank: 0, priority: null, deliveryDue: null, planDate: null, partCode: null });
    }
    const keepRows = (await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, lengthMm: 6000 } })).filter((s) => norm(s.sectionKey) === K75);
    const keepReq = await q<{ id: number; status: string; ref_id: number | null; payload: Row }>(`SELECT id, status, ref_id, payload FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND status IN ('PENDING', 'APPLYING', 'APPROVED') AND order_id = $1`, oz.id);
    const keep75 = keepReq.filter((r) => norm(String(r.payload.section ?? '')) === K75);
    // Store row #27 (Flat 75x6 6000 × 7) stays KEPT for M1 / M2 (Puja 09-12-2026) – reported only.
    const per = cutsPerBar(6000, M1M2_MM, cut.kerfMm, cut.endAllowanceMm).cuts;
    note('4 Flat 75x6 6000 kept for M1 / M2', `${keepRows.map((s) => `store row #${s.id} × ${s.qty}${s.reservedIndentNo ? ` (${s.reservedIndentNo})` : ''}`).join(', ') || 'no 6000 row found'}; stock-assign requests ${keep75.map((r) => `#${r.id} ${r.status}`).join(', ') || '–'} (${per} × ${M1M2_MM} mm per 6000 bar) – stays KEPT for M1 / M2 (Puja 09-12-2026), not changed`);
    // Factory cutting entries of OZ26826-003 Flat 75x6 at another length than 1450 mm (shown only).
    const odd = [
      ...(await q<{ id: number; d: unknown; mark: string; len: number; pcs: number; sk: string | null }>(`SELECT id, entry_date AS d, mark_no AS mark, length_mm AS len, pieces AS pcs, section_key AS sk FROM production_entries WHERE order_id = $1 AND length_mm IS NOT NULL AND length_mm <> $2 ORDER BY id`, oz.id, M1M2_MM).catch(() => [])).map((r) => ({ ...r, t: 'production_entries' })),
      ...(await q<{ id: number; d: unknown; mark: string; len: number; pcs: number; sk: string | null }>(`SELECT entry_id AS id, entry_date AS d, coalesce(manual_mark_no, '') AS mark, length_mm AS len, qty_made AS pcs, section_key AS sk FROM production_entry WHERE order_id = $1 AND length_mm IS NOT NULL AND length_mm <> $2 ORDER BY entry_id`, oz.id, M1M2_MM).catch(() => [])).map((r) => ({ ...r, t: 'production_entry' })),
    ].filter((r) => norm(r.sk) === K75);
    for (const r of odd) flag(`${OZ_PO} Flat 75x6 cutting entry at another length than ${M1M2_MM} mm: ${r.t} #${r.id} dt ${dmy(ymd(r.d))} mark ${r.mark || '–'} ${r.len} mm × ${r.pcs} – shown only (BOM / entry not changed)`);
    if (!odd.length) note('4 OZ26826-003 Flat 75x6 entries at another length', `none (all at ${M1M2_MM} mm)`);
  }
  if (adv) {
    const b = await bomOf(adv.id, ADV_MARKS);
    const done = await doneOf(adv.id, null);
    const byLen = new Map<number, number>();
    const advNeeds: { mark: string; len: number; open: number; qps: number | null; bomPcs: number; d: number }[] = [];
    for (const mk of ADV_MARKS) {
      const ls = b.lines.filter((p) => loose(String(p.mark_no ?? '')) === loose(mk) || markMatch(String(p.mark_no ?? ''), mk)).filter((p) => !(mk === 'G-1' && /KIT/i.test(String(p.mark_no ?? ''))));
      if (!ls.length) { flag(`ADV-33SETS mark ${mk}: no Flat 75x6 line on the ${b.bom}`); continue; }
      const len = num(ls[0].length_mm);
      const bomPcs = ls.reduce((a, p) => a + pcsOf(p), 0);
      const d = Math.min(bomPcs, done.get(loose(mk)) ?? 0);
      advNeeds.push({ mark: mk, len, open: Math.max(0, bomPcs - d), qps: num(ls[0].qty_per_set) || null, bomPcs, d });
      byLen.set(len, (byLen.get(len) ?? 0) + Math.max(0, bomPcs - d));
    }
    // Stock already given to it (assigned rows + pending stock-assign requests of 75x6) is netted first.
    const own = (await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, reservedIndentNo: assignedIndentNo(adv.id) } })).filter((s) => norm(s.sectionKey) === K75);
    let pieces = [...byLen].map(([len, open]) => ({ len, open }));
    if (own.length) pieces = netOpenByBars(pieces, own.map((r) => ({ lengthMm: r.lengthMm, qty: r.qty })), st.endAllowanceMm, st.kerfMm);
    const pend = (await q<{ id: number; payload: Row }>(`SELECT id, payload FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND status IN ('PENDING', 'APPLYING') AND order_id = $1`, adv.id)).filter((r) => norm(String(r.payload.section ?? '')) === K75);
    for (const r of pend) {
      let pc = (Number(r.payload.piecesPerBar) || 1) * (Number(r.payload.pcs) || 0);
      for (const p of pieces.sort((a, b2) => b2.len - a.len)) { const c = Math.min(pc, p.open); p.open -= c; pc -= c; }
    }
    if (own.length || pend.length) flag(`ADV-33SETS Flat 75x6 already covered and netted: ${own.map((s) => `store row #${s.id} × ${s.qty}`).join(', ') || '–'}; pending requests ${pend.map((r) => `#${r.id}`).join(', ') || '–'}`);
    const left = new Map(pieces.map((p) => [p.len, p.open]));
    for (const n of advNeeds) {
      const open = Math.min(n.open, left.get(n.len) ?? 0);
      left.set(n.len, (left.get(n.len) ?? 0) - open);
      needRows.push({ Order: adv.po_number, Mark: n.mark, 'Length mm': n.len, 'BOM pcs': n.bomPcs, 'Done before 04-12 / allocated': n.d, 'To cut from 6100': open, Basis: `${b.bom} less cut / allocated (planning 65 incl.) less stock already given` });
      if (open > 0) openLines.push({ key: `${adv.id}|${n.mark}`, orderId: adv.id, poNumber: adv.po_number, markNo: n.mark, lengthMm: n.len, open, reservedRank: 1, priority: null, deliveryDue: null, planDate: null, partCode: null, qtyPerSet: n.qps });
    }
  }
  // ---------------------------------------------------------------- 1. PO CB-PO/128/2026-27 placed (75x6 lines)
  const orderIds75 = [oz?.id, adv?.id].filter((x): x is number => !!x);
  const l75all = orderIds75.length
    ? (await prisma.rmIndentLine.findMany({ where: { indent: { orderId: { in: orderIds75 }, status: { in: ['ISSUED', 'DRAFT'] } }, lineType: { not: 'STOCK' } }, include: { indent: { select: { indentNo: true, status: true, orderId: true } } }, orderBy: { id: 'asc' } })).filter((l) => norm(l.sectionKey) === K75 && l.orderedToKind !== 'STOCK')
    : [];
  const mine = l75all.filter((l) => !l.orderRef || samePoNo(l.orderRef, PO.no));
  for (const l of l75all.filter((x) => !mine.includes(x))) flag(`${l.indent.indentNo} Flat 75x6 ${l.barLengthMm} mm × ${l.bars} is on PO ${l.orderRef} – not taken over`);
  // Puja 09-12-2026 (dry run #54): CB-PO/128 has no Flat 75x6 indent line on these orders – a new ISSUED indent "by mail"
  // per order (as R-PO-138 in AIL_REMAP_0612) with the revision split by the orders' open 75x6 need; 6000 cancelled = none.
  const newIndentLines: typeof mine = [];
  if (!mine.length && orderIds75.length) {
    const needKg = orderIds75.map((oid) => ({ orderId: oid, kg: openLines.filter((l) => l.orderId === oid).reduce((a, l) => a + (l.open * l.lengthMm * kgpm75) / 1000, 0) }));
    const rawKey = (await q<{ k: string; label: string | null }>(`SELECT section_key AS k, label FROM section_master`)).find((x) => norm(x.k) === K75);
    let tmp = 0;
    for (const sl of splitRevisionByNeed(revised, needKg)) {
      tmp--;
      newIndentLines.push({ id: tmp, indentId: -sl.orderId, sectionKey: rawKey?.k ?? K75, sectionLabel: rawKey?.label ?? 'Flat 75x6', barLengthMm: sl.lengthMm, lineType: 'CUSTOM', forMark: null, piecesPerBar: null, bars: sl.bars, bufferBars: 0, kgPerM: null, wtKg: null, orderedToKind: 'NOT_ORDERED', orderedToName: null, orderRef: null, orderDate: null, orderRate: null, orderedBars: null, orderRev: null, orderNote: null, orderedByName: null, orderedAt: null, vendorId: null, deliveryDate: null, indent: { indentNo: `new ISSUED indent "by mail" of ${poOf.get(sl.orderId) ?? sl.orderId}`, status: 'ISSUED', orderId: sl.orderId } } as unknown as (typeof mine)[number]);
    }
    note('1 CB-PO/128 75x6 indent lines', `none on ${OZ_PO} / ADV-33SETS – new ISSUED indent "by mail" per order: ${newIndentLines.map((l) => `${poOf.get(l.indent.orderId)} ${l.barLengthMm} × ${l.bars}`).join(', ')} (split by open need ${needKg.map((n) => `${poOf.get(n.orderId)} ${Math.round(n.kg)} kg`).join(', ')}; 6000 × 34 cancelled = not created)`);
    mine.push(...newIndentLines);
  } else if (!mine.length) flag('No Flat 75x6 indent line and no order to book CB-PO/128/2026-27 on');
  const rev = applyRevision(mine.map((l) => ({ id: l.id, lengthMm: l.barLengthMm, bars: l.bars + l.bufferBars })), revised);
  for (const len of revisionWithoutLine(mine.map((l) => ({ id: l.id, lengthMm: l.barLengthMm, bars: l.bars })), revised)) flag(`Revision has ${len} mm × ${revised[String(len)]} but no Flat 75x6 indent line of ${len} mm – not booked`);
  const revOf = new Map(rev.map((r) => [r.id, r]));
  const poSheet: Row[] = [];
  const now = new Date();
  // Apply: the new indents / lines are made first (PO no. on them), then they are real lines for the receipt.
  if (apply && newIndentLines.length) {
    const { nextIndentNo } = await import('@/modules/rm/server/common');
    for (const oid of [...new Set(newIndentLines.map((l) => l.indent.orderId))]) {
      const ls = newIndentLines.filter((l) => l.indent.orderId === oid);
      await prisma.$transaction(async (tx) => {
        const indentNo = await nextIndentNo(tx, oid);
        const kgOf = (l: (typeof ls)[number]) => r3((l.barLengthMm / 1000) * l.bars * kgpm75);
        const ind = await tx.rmIndent.create({ data: { orderId: oid, indentNo, kind: 'SUPPLEMENTARY', strategy: 'MIXED', status: 'ISSUED', settings: { source: 'MAIL_PO', poNo: PO.no, job: AIL1340_JOB }, totalBars: ls.reduce((a, l) => a + l.bars, 0), totalWtKg: ls.reduce((a, l) => a + kgOf(l), 0), remarks: `Indented by mail – ${PO.no} dt ${dmy(PO.date)} (Aanchal), amended for Assam, revision 09-12-2026 (${AIL1340_JOB})`, createdById: user!.id, createdByName: user!.name, issuedByName: user!.name, issuedAt: now }, select: { id: true } });
        await tx.editLog.create({ data: { tableName: 'rm_indents', recordId: ind.id, fieldName: 'created (AIL 1340 indent by mail)', oldValue: null, newValue: `${indentNo} on ${poOf.get(oid)} – ${PO.no}`, userId: user!.id, userName: user!.name } });
        for (const l of ls) {
          const r = revOf.get(l.id)!;
          const noteText = `${PO.no} dt ${dmy(PO.date)} (amended for Assam: ${OZ_PO} M1 / M2 short supply + ADV-33SETS) – revision 09-12-2026: ${r.note}`.slice(0, 500);
          const made = await tx.rmIndentLine.create({ data: { indentId: ind.id, sectionKey: l.sectionKey, sectionLabel: l.sectionLabel, barLengthMm: l.barLengthMm, lineType: 'CUSTOM', bars: l.bars, kgPerM: kgpm75, wtKg: kgOf(l), orderRef: PO.no, orderedToKind: 'SUPPLIER', orderedToName: v.name, vendorId: v.id, orderDate: D(PO.date), orderedBars: r.orderedBars, orderNote: noteText, orderedByName: user!.name, orderedAt: now }, select: { id: true } });
          await tx.editLog.create({ data: { tableName: 'rm_indent_lines', recordId: made.id, fieldName: 'created (AIL 1340 indent by mail)', oldValue: null, newValue: `${indentNo} Flat 75x6 ${l.barLengthMm} mm × ${l.bars} – ${PO.no}`, userId: user!.id, userName: user!.name } });
          revOf.set(made.id, { ...r, id: made.id });
          Object.assign(l, { id: made.id, indentId: ind.id, orderRef: PO.no, orderedBars: r.orderedBars, vendorId: v.id, indent: { ...l.indent, indentNo } });
        }
      });
      ordersTouched.add(oid);
    }
  }
  for (const l of mine) {
    if (newIndentLines.includes(l)) {
      const r = revOf.get(l.id)!;
      poSheet.push({ PO: PO.no, Order: poOf.get(l.indent.orderId) ?? l.indent.orderId, Indent: `${l.indent.indentNo} (ISSUED, new)`, Line: l.id > 0 ? l.id : 'new', Mark: '', 'Length mm': l.barLengthMm, 'Indented bars': l.bars, OLD: 'no line', NEW: `${PO.no} · ${v.name} · ordered ${r.orderedBars} bars`, Action: apply ? 'CREATED' : 'WILL CREATE' });
      change('1 PO placed – new indent line', `${l.indent.indentNo} Flat 75x6 ${l.barLengthMm} mm`, 'no indent line', `${PO.no} dt ${dmy(PO.date)} · ${v.name} · ${r.orderedBars} bars`, r.note);
      continue;
    }
    const r = revOf.get(l.id)!;
    const was = `${l.orderRef ?? 'not placed'} · ${l.orderedToName ?? l.orderedToKind} · ordered ${l.orderedBars ?? l.bars + l.bufferBars} bars`;
    const noteText = `${PO.no} dt ${dmy(PO.date)} (amended for Assam: ${OZ_PO} M1 / M2 short supply + ADV-33SETS) – revision 09-12-2026: ${r.note}`.slice(0, 500);
    const want = { orderRef: PO.no, orderedToKind: 'SUPPLIER', orderedToName: v.name, vendorId: v.id, orderDate: D(PO.date), orderedBars: r.orderedBars, orderNote: noteText };
    const same = samePoNo(l.orderRef, PO.no) && l.orderedBars === r.orderedBars && l.vendorId === v.id;
    poSheet.push({ PO: PO.no, Order: poOf.get(l.indent.orderId) ?? l.indent.orderId, Indent: `${l.indent.indentNo} (${l.indent.status})`, Line: l.id, Mark: l.forMark ?? '', 'Length mm': l.barLengthMm, 'Indented bars': l.bars + l.bufferBars, OLD: was, NEW: `${PO.no} · ${v.name} · ordered ${r.orderedBars} bars`, Action: same ? 'ALREADY' : apply ? 'BOOKED' : 'WILL BOOK' });
    if (same) continue;
    change('1 PO placed', `${l.indent.indentNo} line ${l.id} Flat 75x6 ${l.barLengthMm} mm`, was, `${PO.no} dt ${dmy(PO.date)} · ${v.name} · ordered ${r.orderedBars} bars`, r.note);
    if (apply) {
      await prisma.rmIndentLine.update({ where: { id: l.id }, data: { ...want, orderedByName: user!.name, orderedAt: now } });
      await log('rm_indent_lines', l.id, 'PO placed CB-PO/128', was, `${PO.no} · ${v.name} · ${r.orderedBars} bars · ${noteText}`);
    }
  }
  const draft75 = mine.filter((l) => l.indent.status === 'DRAFT');
  if (draft75.length) flag(`Flat 75x6 lines on DRAFT indent(s) ${[...new Set(draft75.map((l) => l.indent.indentNo))].join(', ')}: PO booked, but no receipt can go on a Draft indent (Fix 18) – issue the indent, then run this job again`);

  // IND-2-4 lines of the Lanarsy order: the target lines.
  const lines24 = ind24 ? await prisma.rmIndentLine.findMany({ where: { indentId: ind24.id }, orderBy: { id: 'asc' } }) : [];
  if (ind24 && ind24.status !== 'ISSUED') flag(`${LANARSY_INDENT} is ${ind24.status} – no receipt can be added on it`);
  const recdOn = async (ids: number[]) =>
    new Map((ids.length ? await q<{ id: number; nos: number }>(`SELECT indent_line_id AS id, sum(nos)::int AS nos FROM rm_receipt_lots WHERE decision NOT IN ('REJECTED', 'DELETED') AND indent_line_id = ANY($1::int[]) GROUP BY 1`, ids) : []).map((r) => [r.id, Number(r.nos)]));
  const recd24 = await recdOn(lines24.map((l) => l.id));

  // ---------------------------------------------------------------- 3. complete the GRN – plan the new lots
  type NewLot = { orderId: number; indentId: number; line: { id: number; barLengthMm: number; sectionKey: string; sectionLabel: string | null }; measuredMm: number; nos: number; typedKg: number | null; decision: 'PENDING' | 'ACCEPTED'; override: string | null; remarks: string; inv: number; receiptId?: number; splitFrom?: { lotId: number; nos: number }; heatNo?: string | null };
  const newLots: NewLot[] = [];
  let recount: { rp: ReturnType<typeof relotPlan>; remark: (lineId: number) => string } | null = null;
  const grnSheet: Row[] = [];
  const kgm = (k: string) => kgpmMap.get(norm(k)) ?? null;
  for (const m of match.filter((x) => x.status === 'MISSING')) {
    const L = m.line;
    if (L.sectionKey === K75) continue;
    if (!ind24 || ind24.status !== 'ISSUED') continue;
    const cands = lines24.filter((l) => norm(l.sectionKey) === L.sectionKey && Math.abs(l.barLengthMm - L.lengthMm) <= tolMm).sort((a, b) => Math.abs(a.barLengthMm - L.lengthMm) - Math.abs(b.barLengthMm - L.lengthMm));
    if (!cands.length) {
      flag(`Invoice line ${L.no} ${L.label} ${L.lengthMm} × ${L.pcs}: no ${LANARSY_INDENT} line of this section within ${tolMm} mm – not booked`);
      continue;
    }
    const t = cands[0];
    const ordered = t.orderedBars ?? t.bars + t.bufferBars;
    const before = recd24.get(t.id) ?? 0;
    const over = Math.max(0, before + (L.pcs ?? 0) - ordered);
    const remark = `${INVOICE.no} line ${L.no}: ${L.label} ${L.lengthMm} mm × ${L.pcs} (completed by ${AIL1340_JOB})${over ? ` – over-supply ${over} bars beyond ordered ${ordered}: Puja decides` : ''}`;
    if (over) flag(`${L.label} ${L.lengthMm} × ${L.pcs} on ${LANARSY_INDENT} ${t.barLengthMm} mm line: ordered ${ordered}, received before ${before} → over-supply ${over} bars – Puja decides (not rejected)`);
    newLots.push({ orderId: ind24.orderId, indentId: ind24.id, line: t, measuredMm: L.lengthMm, nos: L.pcs ?? 0, typedKg: L.kg, decision: 'PENDING', override: null, remarks: remark, inv: L.no });
  }
  // ISMC inside a bigger lot: 227 split off at the actual 5910 mm on the same receipt (the rest keeps its length).
  if (ismcSplit) {
    const t = lines24.find((l) => l.id === ismcSplit!.lineId);
    if (!t || !ind24) flag(`ISMC split: lot ${ismcSplit.lotId} has no ${LANARSY_INDENT} line – not split`);
    else newLots.push({ orderId: ind24.orderId, indentId: ind24.id, line: t, measuredMm: 5910, nos: 227, typedKg: INV_TEXT[4].kg, decision: 'PENDING', override: null, remarks: `${INVOICE.no} line 5: ISMC 75x40 5910 mm × 227 split from lot ${ismcSplit.lotId} (${ismcSplit.nos} at ${ismcSplit.measuredMm} mm) – actual length (${AIL1340_JOB})`, inv: 5, receiptId: ismcSplit.receiptId, splitFrom: { lotId: ismcSplit.lotId, nos: ismcSplit.nos }, heatNo: ismcSplit.heatNo });
  }
  // Flat 75x6 × 6100 (Puja 09-12-2026): not counted yet – provisional on the invoice weight with the flag; the count
  // later corrects the SAME lots (relotPlan) and clears the status.
  const m75 = match.find((x) => x.line.no === 4)!;
  const tagged = await prisma.rmReceiptLot.findMany({ where: { remarks: { contains: AIL1340_LOT_TAG }, decision: { not: 'DELETED' } }, orderBy: { id: 'asc' }, include: { receipt: { select: { id: true, receiptNo: true, orderId: true, remarks: true } } } });
  const taggedTotal = tagged.reduce((a, l) => a + l.nos, 0);
  const isProv = tagged.some((l) => (l.remarks ?? '').includes(PROVISIONAL_STATUS));
  let mode75: 'NONE' | 'NEW' | 'RECOUNT' | 'KEEP' = 'NONE';
  let bars75: number | null = null;
  let provisional = false;
  if (!tagged.length) {
    if (m75.status === 'ENTERED') { mode75 = 'KEEP'; note('3 Flat 75x6 × 6100', `already entered (${m75.note}) – not added`); }
    else if (pcs75 !== null) { mode75 = 'NEW'; bars75 = pcs75; }
    else if (provisionalIn) { mode75 = 'NEW'; bars75 = estBars; provisional = true; }
    else flag(`Flat 75x6 × 6100 (4.250 MT): not counted yet – give "flat75x6Pcs" (factory count), or "flat75x6Provisional": true to book provisionally on the invoice weight: 4250 kg ÷ ${kgPerBar75} kg/bar (6.1 m × ${kgpm75} kg/m) ≈ ${estBars} bars`);
  } else if (isProv && pcs75 !== null) { mode75 = 'RECOUNT'; bars75 = pcs75; }
  else {
    mode75 = 'KEEP';
    bars75 = taggedTotal;
    if (isProv) note('3 Flat 75x6 × 6100', `${taggedTotal} bars booked provisionally – ${PROVISIONAL_STATUS}; count awaited (re-run with flat75x6Pcs = count)`);
    else if (pcs75 !== null && pcs75 !== taggedTotal) flag(`Flat 75x6 × 6100: already counted ${taggedTotal} bars – input ${pcs75} not applied (correct the lots on the receipt)`);
  }
  if (mode75 === 'NEW' || mode75 === 'RECOUNT') {
    const issued = mine.filter((l) => l.indent.status === 'ISSUED' && (revOf.get(l.id)?.orderedBars ?? 0) > 0);
    const recd75 = await recdOn(issued.map((l) => l.id));
    for (const l of tagged) if (l.indentLineId && recd75.has(l.indentLineId)) recd75.set(l.indentLineId, recd75.get(l.indentLineId)! - l.nos);
    const ordered = [...issued].sort((a, b) => Number(b.indent.orderId === oz?.id) - Number(a.indent.orderId === oz?.id) || a.barLengthMm - b.barLengthMm || a.id - b.id);
    const spread = spreadBars(bars75!, ordered.map((l) => ({ id: l.id, open: (revOf.get(l.id)?.orderedBars ?? 0) - (recd75.get(l.id) ?? 0) })));
    if (!spread.length) flag('Flat 75x6 × 6100: no ISSUED CB-PO/128 75x6 line to receive on – not booked (issue the indent first)');
    const wt = receiptWtCheck({ actualKg: 4250, lengthMm: 6100, nos: bars75!, kgPerM: kgpm75, limitPct: wtLimit });
    note('3 Flat 75x6 × 6100 weight', `${bars75} bars${provisional ? ' (PROVISIONAL on the invoice weight)' : ' (counted)'} × ${kgPerBar75} kg/bar (6.1 m × ${kgpm75} kg/m) = ${wt.stdKg} kg standard vs invoice 4250 kg (${wt.devPct ?? 0} %)${wt.ok ? '' : ` – ${wt.message}`}`);
    for (const s of spread) if (s.over) flag(`Flat 75x6 × 6100: ${s.over} bars beyond the revised CB-PO/128 75x6 bars – Puja decides (not rejected)`);
    const remarkOf = (l: { barLengthMm: number }, over: number) => `${AIL1340_LOT_TAG} (${INVOICE.no} line 4) on ${PO.no} ${l.barLengthMm} mm line${provisional ? ` – ${PROVISIONAL_STATUS}` : mode75 === 'RECOUNT' ? ` – counted ${bars75} bars (provisional ${taggedTotal} on invoice weight)` : ''}${over ? ` – over-supply ${over} bars beyond the revised PO: Puja decides` : ''}`;
    if (mode75 === 'NEW') {
      for (const s of spread) {
        const l = issued.find((x) => x.id === s.id)!;
        newLots.push({ orderId: l.indent.orderId, indentId: l.indentId, line: l, measuredMm: 6100, nos: s.nos, typedKg: null, decision: 'ACCEPTED', override: SUBST, remarks: remarkOf(l, s.over), inv: 4 });
      }
    } else {
      const rp = relotPlan(tagged.map((l) => ({ lotId: l.id, lineId: l.indentLineId ?? 0, nos: l.nos })), spread.map((s) => ({ id: s.id, nos: s.nos })));
      recount = { rp, remark: (lineId: number) => { const l = issued.find((x) => x.id === lineId); const s = spread.find((x) => x.id === lineId); return l ? remarkOf(l, s?.over ?? 0) : `${AIL1340_LOT_TAG} – counted ${bars75} bars` } };
      for (const u of rp.updates) change('3 Flat 75x6 count', `lot ${u.lotId}`, `${u.from} bars (provisional)`, `${u.nos} bars (counted)`);
      for (const d of rp.deletes) change('3 Flat 75x6 count', `lot ${d}`, `${tagged.find((l) => l.id === d)?.nos} bars (provisional)`, '0 – lot marked DELETED (kept for audit)');
      for (const c of rp.creates) {
        const l = issued.find((x) => x.id === c.lineId)!;
        newLots.push({ orderId: l.indent.orderId, indentId: l.indentId, line: l, measuredMm: 6100, nos: c.nos, typedKg: null, decision: 'ACCEPTED', override: SUBST, remarks: remarkOf(l, 0), inv: 4 });
      }
      for (const l of tagged) change('3 Flat 75x6 status', `lot ${l.id} (${l.receipt.receiptNo})`, PROVISIONAL_STATUS, `counted ${bars75} bars – status cleared`);
    }
  }
  if (provisional) note('3 Flat 75x6 × 6100 status', `${PROVISIONAL_STATUS}: ${estBars} bars × ${kgPerBar75} kg/bar ≈ 4250 kg; factory task on My tasks "${TASK_TITLE}"; no vendor checks / claim / debit note until counted`);
  if (mode75 === 'RECOUNT') note('3 Flat 75x6 × 6100 status', `counted ${bars75} bars (provisional ${taggedTotal}) – same lots corrected, status cleared, factory task closed`);
  // Lots booked at the indent length: the actual (invoice) length.
  const corrections = match.filter((m) => m.status === 'ENTERED').flatMap((m) => m.lengthToCorrect.map((x) => ({ m, x })));
  const weighedOld = await weighedKgOf(corrections.map((c) => c.x.lotId));
  // Run #58: the lot edit refuses a typed weight outside the receipt weight limit – a weight typed in MT (1.25 for
  // 1,250 kg) goes in ×1000 in the same edit (same rule as SECTION_REKEY / RM_FIX_0612), anything else is dropped.
  const storedKg = new Map((corrections.length ? await prisma.rmReceiptLot.findMany({ where: { id: { in: corrections.map((c) => c.x.lotId) } }, select: { id: true, wtKg: true, sectionKey: true } }) : []).map((l) => [l.id, l]));
  const corrKgm = await kgPerMOf([...storedKg.values()].map((l) => l.sectionKey));
  const corrWeight = new Map<number, ReturnType<typeof typedWeightFix>>();
  for (const { m, x } of corrections) {
    const sl = storedKg.get(x.lotId);
    const typed = weighedOld.get(x.lotId) ?? (sl?.wtKg == null ? null : Number(sl.wtKg));
    corrWeight.set(x.lotId, typedWeightFix(typed, m.line.lengthMm, x.nos, sl ? (corrKgm.get(sl.sectionKey) ?? null) : null, wtLimit));
  }
  for (const { m, x } of corrections) {
    const s = supplyLengthStatus(x.orderedLengthMm, m.line.lengthMm, st.tolPlusMm, stepMm);
    const w = corrWeight.get(x.lotId)!;
    change('3 Length corrected (actual governs cutting)', `${x.receiptNo} lot ${x.lotId} ${m.line.label} × ${x.nos}`, `${x.measuredLengthMm} mm (booked at the indent length)${w.how === 'MT' || w.how === 'DROPPED' ? ` · weight ${w.typed}` : ''}`, `${m.line.lengthMm} mm (invoice / actual) · ${s.status}${s.status === 'SHORT' ? ' – below the ordered length: mapping decides, Puja decides on a proposed reject' : ''} · standard kg${w.how === 'MT' ? ` · weight was typed in MT: ${w.typed} → ${w.kg} kg` : w.how === 'DROPPED' ? ` · typed weight ${w.typed} outside ±${wtLimit} % – dropped (standard kg)` : ''}`);
    grnSheet.push({ GRN: x.receiptNo, Lot: x.lotId, Section: m.line.label, Nos: x.nos, 'OLD length mm': x.measuredLengthMm, 'NEW length mm': m.line.lengthMm, Action: apply ? 'CORRECTED' : 'WILL CORRECT' });
  }
  for (const n of newLots) {
    const kg = lotWeights({ typedKg: n.typedKg, lengthMm: n.measuredMm, nos: n.nos, kgPerM: kgm(n.line.sectionKey) });
    grnSheet.push({ GRN: grnNo ?? '–', Lot: 'new', Order: poOf.get(n.orderId) ?? n.orderId, 'Indent line': `${n.line.id} (${n.line.barLengthMm} mm)`, Section: n.line.sectionLabel ?? n.line.sectionKey, Nos: n.nos, 'OLD length mm': '–', 'NEW length mm': n.measuredMm, 'Kg (standard)': kg.wtKg, 'Invoice kg': n.typedKg ?? '', Decision: n.override ? `ACCEPTED – ${n.override}` : 'auto mapping', Note: n.remarks, Action: !grnNo ? 'NOT BOOKED – GRN unknown' : apply ? 'ADDED' : 'WILL ADD' });
    change('3 GRN completed', `${grnNo ?? 'GRN?'} · ${poOf.get(n.orderId) ?? n.orderId} · line ${n.line.id}`, 'not entered', `${n.line.sectionLabel ?? n.line.sectionKey} ${n.measuredMm} mm × ${n.nos} (ordered ${n.line.barLengthMm} mm), ${kg.wtKg ?? '?'} kg standard`, n.remarks);
  }

  const barsFor = bars75 ?? (m75.status === 'ENTERED' ? null : estBars);
  const barsNote = mode75 === 'NONE' ? ' (estimate on the invoice weight – nothing booked)' : provisional || (mode75 === 'KEEP' && isProv) ? ' (provisional – count to confirm)' : '';
  const plan = barsFor ? planBars(6100, barsFor, openLines, cut) : null;
  const byOrder = plan ? barsByOrder(plan.patterns, plan.barsIdle) : [];
  const nameOf = (id: number | null) => (id === null ? 'Free stock' : (poOf.get(id) ?? `order #${id}`));
  const allocSheet: Row[] = [];
  if (plan) {
    const lines = barPatternLines(plan.patterns, 6100);
    plan.patterns.forEach((p, i) => allocSheet.push({ Pattern: lines[i], Bars: p.bars, 'Remnant mm / bar': p.scrapMm, 'Scrap %': p.scrapPct, 'Goes to': nameOf(barsByOrder([p], 0)[0]?.orderId ?? null) }));
    if (plan.barsIdle) allocSheet.push({ Pattern: `${plan.barsIdle} bars uncut`, Bars: plan.barsIdle, 'Goes to': 'Free stock' });
    for (const o of byOrder) note(`4 6100 bars → ${nameOf(o.orderId)}`, `${o.bars} bars${barsNote}`);
    const mmBars = plan.patterns.filter((p) => (p.tags ?? []).some((t) => t.orderId === oz?.id && M1M2.includes(up(t.markNo)))).reduce((a, p) => a + p.bars, 0);
    const mmOpen = openLines.filter((l) => l.orderId === oz?.id).reduce((a, l) => a + l.open, 0);
    const per = cutsPerBar(6100, M1M2_MM, cut.kerfMm, cut.endAllowanceMm).cuts;
    note('4 6100 bars taken by M1 / M2 (OZ26826-003)', `${mmBars} bars = ceil((M1 ${M1M2_SHORT.M1} + M2 ${M1M2_SHORT.M2} − cut) ${mmOpen} pcs ÷ ${per} per bar) = ${per ? Math.ceil(mmOpen / per) : '–'}; the rest of the ${barsFor} bars → ADV-33SETS (least wastage, priority), balance free stock`);
    for (const [k, n] of plan.alloc) note(`4 pieces ${k.split('|')[1]} (${nameOf(Number(k.split('|')[0]))})`, `${n} pcs`);
    const short = openLines.filter((l) => (plan.alloc.get(l.key) ?? 0) < l.open);
    for (const l of short) flag(`${nameOf(l.orderId)} ${l.markNo} ${l.lengthMm} mm: ${l.open - (plan.alloc.get(l.key) ?? 0)} pcs not covered by the 6100 bars`);
  }
  if (m1Len) {
    const c = cutsPerBar(6100, m1Len, cut.kerfMm, cut.endAllowanceMm);
    note('4 M1 / M2 per 6100 bar', `${c.cuts} × ${m1Len} mm + kerf ${cut.kerfMm} mm per cut${cut.endAllowanceMm ? ` + end trim ${cut.endAllowanceMm} mm` : ''} → remnant ${c.remnantMm} mm`);
  }

  // ---------------------------------------------------------------- 5. PO balance (75x6)
  const revByLen = new Map<number, number>();
  // Puja's revision (51 bars: 5500 × 15, 5700 × 31, 5900 × 5) vs what is received.
  for (const [k, n] of Object.entries(revised)) if (Number(n) > 0) revByLen.set(Number(k), Number(n));
  const before75 = await q<{ len: number; nos: number }>(`SELECT measured_length_mm AS len, sum(nos)::int AS nos FROM rm_receipt_lots WHERE decision NOT IN ('REJECTED', 'DELETED') AND indent_line_id = ANY($1::int[]) AND coalesce(remarks, '') NOT LIKE '%' || $2 || '%' GROUP BY 1`, mine.map((l) => l.id).filter((id) => id > 0), AIL1340_LOT_TAG);
  const enteredByOther = m75.status === 'ENTERED' && !tagged.length;
  const bal = poBalance({ revised: [...revByLen].map(([lengthMm, bars]) => ({ lengthMm, bars })), kgPerM: kgpm75, receivedBefore: before75.map((r) => ({ lengthMm: r.len, bars: r.nos })), delivery: !enteredByOther && bars75 !== null ? { lengthMm: 6100, bars: bars75 } : null, deliveryKg: enteredByOther ? 0 : 4250 });
  const balSheet: Row[] = [
    ...[...revByLen].map(([len, bars]) => ({ Item: `Revised CB-PO/128 75x6 ${len} mm`, Bars: bars, Kg: r3((len / 1000) * bars * kgpm75) })),
    { Item: 'Revised total', Bars: bal.orderedBars, Kg: bal.orderedKg },
    { Item: 'Received before on these lines', Bars: before75.reduce((a, r) => a + r.nos, 0), Kg: bal.receivedBeforeKg },
    { Item: `This delivery Flat 75x6 × 6100${barsNote}`, Bars: bars75 ?? `≈ ${estBars}`, Kg: bal.deliveryKg },
    { Item: bal.verdict === 'STILL DUE' ? 'Still due from Aanchal' : bal.verdict === 'EXCEEDS PO' ? 'Delivered beyond the revised PO (Puja decides)' : 'Covered', Bars: bal.dueBarsEq === null ? '–' : `${Math.abs(bal.dueBarsEq)} bar-equivalents`, Kg: Math.abs(bal.dueKg) },
  ];
  note('5 CB-PO/128 75x6 balance', `${bal.verdict}: revised ${bal.orderedBars} bars / ${bal.orderedKg} kg, received ${bal.receivedBeforeKg + bal.deliveryKg} kg → ${bal.dueKg > 0 ? `${bal.dueKg} kg still due` : `${Math.abs(bal.dueKg)} kg beyond the PO`}`);

  // ---------------------------------------------------------------- 6. bill on the GRN
  const rate = Math.round((INVOICE.taxable / INVOICE.totalKg) * 100) / 100;
  const billRecs = [...grnRecs, ...[...recById.values()].filter((r) => !grnIds.has(r.id) && match.some((m) => m.status === 'ENTERED' && m.lots.some((x) => lotRec.get(x.lotId) === r.id)))];
  const billPlan = billRecs.map((r) => {
    const data: Record<string, unknown> = {};
    if (!r.invoiceNo) data.invoiceNo = INVOICE.no;
    else if (!isThisInv(r.invoiceNo)) flag(`Receipt ${r.receiptNo} has invoice ${r.invoiceNo} – not overwritten`);
    if (!r.vehicleNo) data.vehicleNo = INVOICE.vehicle;
    if (r.invoiceRate === null) data.invoiceRate = rate;
    if (!String(r.remarks ?? '').includes(INVOICE.no)) data.remarks = [r.remarks, BILL_NOTE].filter(Boolean).join(' · ').slice(0, 1000);
    if (ymd(r.receiptDate) !== INVOICE.date) data.receiptDate = D(INVOICE.date);
    return { r, data };
  });
  for (const { r, data } of billPlan) if (Object.keys(data).length) change('6 Bill / GRN header', `${r.receiptNo} (${r.order.poNumber})`, `invoice ${r.invoiceNo ?? '–'} · vehicle ${r.vehicleNo ?? '–'} · Rs/kg ${r.invoiceRate ?? '–'} · date ${dmy(ymd(r.receiptDate))}`, `invoice ${data.invoiceNo ?? r.invoiceNo} · vehicle ${data.vehicleNo ?? r.vehicleNo} · Rs/kg ${data.invoiceRate ?? r.invoiceRate} · date ${dmy(INVOICE.date)} · ${BILL_NOTE}`, 'amounts in the remark (no amount column on a GRN); Tally T05 matches by invoice no.');

  // ---------------------------------------------------------------- APPLY
  const lots75: { lotId: number; nos: number; orderId: number; lineId: number; kgb: number; receiptId: number }[] = [];
  const kgb75 = (6100 / 1000) * kgpm75;
  // 4b. The 6100 lots' allocation = the plan (M1 / M2 bars → OZ26826-003, ADV-33SETS by need, rest free) as MANUAL rows,
  // own order first on each lot (run #59: lot #13 showed only 6 bars for OZ26826-003). Lots already allocated exactly
  // so are left alone (a re-run writes nothing); before / after per lot in the report.
  const alloc75Sheet: Row[] = [];
  async function allocate75(write: boolean) {
    const lots = lots75.length
      ? lots75.map((l) => ({ lotId: l.lotId, nos: l.nos, orderId: l.orderId, lineId: l.lineId }))
      : mode75 === 'KEEP' ? tagged.map((l) => ({ lotId: l.id, nos: l.nos, orderId: l.receipt.orderId, lineId: l.indentLineId ?? 0 })) : [];
    if (!lots.length || !byOrder.length) return;
    const planTotal = byOrder.reduce((a, s) => a + s.bars, 0);
    const lotTotal = lots.reduce((a, l) => a + l.nos, 0);
    if (planTotal !== lotTotal) flag(`6100 plan ${planTotal} bars vs lots ${lotTotal} bars – difference goes to free stock`);
    const want = sharesOverLotsOwnFirst(lots, byOrder);
    const haveRows = (await lotAllocTable()) ? await q<{ lot_id: number; order_id: number | null; bars: number; basis: string }>(`SELECT lot_id, order_id, bars, basis FROM rm_lot_allocations WHERE active AND lot_id = ANY($1::int[]) ORDER BY id`, lots.map((l) => l.lotId)) : [];
    const reason = `Puja 09-12-2026 (${INVOICE.no}): ${OZ_PO} M1 / M2 first, then ADV-33SETS (cutting optimizer on 6100), rest free stock`;
    for (const l of lots) {
      const have = haveRows.filter((h) => h.lot_id === l.lotId).map((h) => ({ orderId: h.order_id, bars: Number(h.bars), basis: h.basis }));
      const list = want.get(l.lotId) ?? [{ orderId: null, bars: l.nos }];
      const same = sameAllocation(have, list);
      const txt = (xs: { orderId: number | null; bars: number; basis?: string }[]) => xs.map((x) => `${nameOf(x.orderId)}: ${x.bars}${x.basis ? ` (${x.basis})` : ''}`).join(', ') || 'none';
      alloc75Sheet.push({ Lot: l.lotId, 'On order': nameOf(l.orderId), Bars: l.nos, Before: txt(have), After: txt(list.map((x) => ({ ...x, basis: 'MANUAL' }))), Action: same ? 'ALREADY' : write ? 'RE-ALLOCATED' : 'WILL RE-ALLOCATE' });
      if (same) continue;
      change('4 6100 allocation', `lot ${l.lotId} (${l.nos} bars on ${nameOf(l.orderId)})`, txt(have), txt(list), 'MANUAL – the automatic rebuild never touches it');
      if (!write) continue;
      await prisma.$executeRawUnsafe(`UPDATE rm_lot_allocations SET active = false WHERE lot_id = $1 AND active`, l.lotId);
      for (const s of list) await prisma.$executeRawUnsafe(`INSERT INTO rm_lot_allocations (lot_id, order_id, indent_line_id, bars, kg, basis, reason, created_by_name) VALUES ($1, $2, $3, $4, $5, 'MANUAL', $6, $7)`, l.lotId, s.orderId, s.orderId === l.orderId ? l.lineId : null, s.bars, r3(s.bars * kgb75), reason, user!.name);
      await log('rm_receipt_lots', l.lotId, 'allocation (Puja 09-12-2026)', txt(have), txt(list));
      for (const s of [...list, ...have]) if (s.orderId) ordersTouched.add(s.orderId);
    }
  }
  if (apply && au) {
    const { editReceiptLot, remapOrder } = await import('@/modules/rm/server/receipts');
    const { lockOrder } = await import('@/modules/rm/server/common');
    // 3a. lengths
    for (const { m, x } of corrections) {
      try {
        const w = corrWeight.get(x.lotId)!;
        await editReceiptLot(x.lotId, { measuredLengthMm: m.line.lengthMm, nos: x.nos, wtKg: w.kg, heatNo: entered.find((e) => e.lotId === x.lotId)?.heatNo ?? null }, au);
        if (w.how === 'MT') await log('rm_receipt_lots', x.lotId, 'weight was typed in MT', w.typed, `${w.kg} kg`);
        if (w.how === 'DROPPED') await log('rm_receipt_lots', x.lotId, 'typed weight outside the receipt limit – dropped', w.typed, 'standard kg');
        const r = recById.get(lotRec.get(x.lotId)!);
        if (r) ordersTouched.add(r.orderId);
      } catch (e) {
        flag(`Lot ${x.lotId} length not corrected: ${(e as Error).message}`);
      }
    }
    // 3b. new lots on the same GRN (a receipt of the same no. on the order when it has none)
    if (grnNo && newLots.length) {
      const weighCol = await hasWeighedKgColumn();
      const head = grnRecs[0] ?? null;
      for (const orderId of [...new Set(newLots.map((n) => n.orderId))]) {
        const mineLots = newLots.filter((n) => n.orderId === orderId);
        await prisma.$transaction(async (tx) => {
          await lockOrder(tx, orderId);
          let rec = mineLots[0].receiptId ? await tx.rmReceipt.findUnique({ where: { id: mineLots[0].receiptId }, select: { id: true, receiptNo: true, indentId: true } }) : await tx.rmReceipt.findFirst({ where: { orderId, OR: [{ id: { in: [...grnIds] } }, { invoiceNo: INVOICE.no }, { receiptNo: grnNo! }] }, orderBy: { id: 'asc' }, select: { id: true, receiptNo: true, indentId: true } });
          if (!rec) {
            rec = await tx.rmReceipt.create({
              data: { orderId, indentId: mineLots[0].indentId, receiptNo: grnNo!, receiptDate: D(INVOICE.date), supplier: v.name, vendorId: v.id, invoiceNo: INVOICE.no, invoiceRate: rate, vehicleNo: INVOICE.vehicle, millTcKey: head?.millTcKey ?? null, millTcName: head?.millTcName ?? null, millTcMake: head?.millTcMake ?? null, remarks: `${BILL_NOTE} · same GRN as ${grnNo} (lines of this order) – ${AIL1340_JOB}`, createdById: user!.id, createdByName: user!.name },
              select: { id: true, receiptNo: true, indentId: true },
            });
            await tx.editLog.create({ data: { tableName: 'rm_receipts', recordId: rec.id, fieldName: 'created (AIL 1340 – same GRN no.)', oldValue: null, newValue: `${grnNo} on ${poOf.get(orderId) ?? orderId}`, userId: user!.id, userName: user!.name } });
          }
          for (const n of mineLots) {
            // ISMC split: the 227 go on the receipt of the lot they are split from; that lot keeps the rest.
            if (n.receiptId) rec = (await tx.rmReceipt.findUnique({ where: { id: n.receiptId }, select: { id: true, receiptNo: true, indentId: true } })) ?? rec;
            if (n.splitFrom) {
              const src = await tx.rmReceiptLot.findUnique({ where: { id: n.splitFrom.lotId }, select: { nos: true, measuredLengthMm: true, sectionKey: true } });
              if (!src || src.nos !== n.splitFrom.nos) throw new Error(`ISMC lot ${n.splitFrom.lotId} changed since the dry run – run again`);
              const left = src.nos - n.nos;
              await tx.rmReceiptLot.update({ where: { id: n.splitFrom.lotId }, data: { nos: left, wtKg: lotWeights({ typedKg: null, lengthMm: src.measuredLengthMm, nos: left, kgPerM: kgm(src.sectionKey) }).wtKg } });
              await tx.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: n.splitFrom.lotId, fieldName: 'split (AIL 1340 ISMC 227 at 5910)', oldValue: `${src.nos} at ${src.measuredLengthMm} mm`, newValue: `${left} at ${src.measuredLengthMm} mm + 227 at 5910 mm (new lot)`, userId: user!.id, userName: user!.name } });
            }
            const w = lotWeights({ typedKg: n.typedKg, lengthMm: n.measuredMm, nos: n.nos, kgPerM: kgm(n.line.sectionKey) });
            const plaus = receiptWtCheck({ actualKg: n.typedKg, lengthMm: n.measuredMm, nos: n.nos, kgPerM: kgm(n.line.sectionKey), limitPct: wtLimit });
            // Length substitution approved by Puja = OK (as AIL_REMAP_0612 for a length accepted at actual).
            const status = n.override ? 'OK' : supplyLengthStatus(n.line.barLengthMm, n.measuredMm, st.tolPlusMm, stepMm).status;
            const lot = await tx.rmReceiptLot.create({
              data: { receiptId: rec.id, indentLineId: n.line.id, sectionKey: n.line.sectionKey, sectionLabel: n.line.sectionLabel ?? n.line.sectionKey, orderedLengthMm: n.line.barLengthMm, measuredLengthMm: n.measuredMm, nos: n.nos, wtKg: w.wtKg, lengthStatus: status, decision: n.decision, ...(n.override ? { overrideRemark: n.override, overrideByName: user!.name, decisionReason: n.override } : {}), heatNo: n.heatNo ?? null, remarks: n.remarks.slice(0, 500) },
              select: { id: true },
            });
            if (weighCol && plaus.ok && w.weighedKg !== null) await saveWeighedKg(tx, [{ lotId: lot.id, kg: w.weighedKg }]);
            await tx.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: lot.id, fieldName: 'created (AIL 1340 inward completed)', oldValue: null, newValue: `${rec.receiptNo}: ${n.line.sectionLabel ?? n.line.sectionKey} ${n.measuredMm} mm × ${n.nos} on line ${n.line.id} (ordered ${n.line.barLengthMm} mm), ${w.wtKg} kg std${n.override ? `, ACCEPTED – ${n.override}` : ''}`, userId: user!.id, userName: user!.name } });
            if (n.inv === 4) lots75.push({ lotId: lot.id, nos: n.nos, orderId, lineId: n.line.id, kgb: kgb75, receiptId: rec.id });
          }
          await remapOrder(tx, orderId);
        }, { timeout: 60_000, maxWait: 10_000 });
        ordersTouched.add(orderId);
      }
    }
    // 3c. count of the 6100 bars: the SAME lots corrected (relotPlan), status cleared on lots and receipts, task closed.
    if (mode75 === 'RECOUNT' && recount) {
      for (const u of recount.rp.updates) {
        await prisma.rmReceiptLot.update({ where: { id: u.lotId }, data: { nos: u.nos, wtKg: r3(u.nos * kgb75) } });
        await log('rm_receipt_lots', u.lotId, 'count of the 6100 bars', `${u.from} bars (provisional)`, `${u.nos} bars (counted)`);
      }
      for (const d of recount.rp.deletes) {
        await prisma.rmReceiptLot.update({ where: { id: d }, data: { decision: 'DELETED', remarks: `${AIL1340_LOT_TAG} – 0 bars after the count of ${bars75} (kept for audit)` } });
        await log('rm_receipt_lots', d, 'count of the 6100 bars', 'provisional lot', 'DELETED – 0 bars after the count');
      }
      for (const l of tagged) {
        if (recount.rp.deletes.includes(l.id)) continue;
        const nos = recount.rp.updates.find((u) => u.lotId === l.id)?.nos ?? l.nos;
        await prisma.rmReceiptLot.update({ where: { id: l.id }, data: { remarks: recount.remark(l.indentLineId ?? 0).slice(0, 500) } });
        await log('rm_receipt_lots', l.id, 'status COUNT TO CONFIRM cleared', l.remarks, recount.remark(l.indentLineId ?? 0));
        lots75.push({ lotId: l.id, nos, orderId: l.receipt.orderId, lineId: l.indentLineId ?? 0, kgb: kgb75, receiptId: l.receipt.id });
        ordersTouched.add(l.receipt.orderId);
      }
      for (const r of [...new Map(tagged.map((l) => [l.receipt.id, l.receipt])).values()]) {
        if (!(r.remarks ?? '').includes(PROVISIONAL_STATUS)) continue;
        const nr = (r.remarks ?? '').replace(`Flat 75x6 6100: ${PROVISIONAL_STATUS}`, `Flat 75x6 6100 counted ${bars75} bars`).slice(0, 1000);
        await prisma.rmReceipt.update({ where: { id: r.id }, data: { remarks: nr } });
        await log('rm_receipts', r.id, 'status COUNT TO CONFIRM cleared', r.remarks, nr);
      }
      for (const t of await prisma.adminTask.findMany({ where: { source: TASK_SOURCE, status: 'OPEN' }, select: { id: true } })) {
        await prisma.adminTask.update({ where: { id: t.id }, data: { status: 'CLOSED', closedAt: new Date(), closedByName: user!.name } });
        await log('admin_tasks', t.id, 'closed – count entered', 'OPEN', `CLOSED: counted ${bars75} bars`);
      }
    }
    // Provisional: status on the receipts of the 6100 lots + one factory task on My tasks (no mail / WhatsApp).
    if (provisional || (mode75 === 'KEEP' && isProv)) {
      for (const rid of provisional ? [...new Set(lots75.map((l) => l.receiptId))] : []) {
        const r = await prisma.rmReceipt.findUnique({ where: { id: rid }, select: { remarks: true } });
        if ((r?.remarks ?? '').includes(PROVISIONAL_STATUS)) continue;
        const nr = [r?.remarks, `Flat 75x6 6100: ${PROVISIONAL_STATUS}`].filter(Boolean).join(' · ').slice(0, 1000);
        await prisma.rmReceipt.update({ where: { id: rid }, data: { remarks: nr } });
        await log('rm_receipts', rid, 'status COUNT TO CONFIRM', r?.remarks ?? null, nr);
      }
      if (!(await prisma.adminTask.count({ where: { source: TASK_SOURCE, status: 'OPEN' } }))) {
        const sat = await prisma.$queryRawUnsafe<{ id: number; name: string }[]>(`SELECT id, name FROM users WHERE name ILIKE 'Satya%' AND coalesce(active, true) ORDER BY id`).catch(() => [] as { id: number; name: string }[]);
        const who = sat.length === 1 ? sat[0] : null;
        const t = await prisma.adminTask.create({ data: { title: TASK_TITLE, details: `${bars75 ?? taggedTotal} bars booked provisionally on the invoice weight (4250 kg ÷ ${kgPerBar75} kg/bar). Count the Flat 75x6 × 6100 bars of Aanchal invoice ${INVOICE.no} (04-12-2026) and give the count to the office – the GRN is corrected by Maintenance job ${AIL1340_JOB} with flat75x6Pcs = count.`, assignedToUserId: who?.id ?? null, assignedToName: who?.name ?? 'Satya / Stores', dueDate: D(ymd(new Date())), source: TASK_SOURCE, refTable: 'rm_receipt_lots', refId: lots75[0]?.lotId ?? tagged[0]?.id ?? null, createdByName: user!.name } });
        await log('admin_tasks', t.id, 'created (count Flat 75x6 6100)', null, `${TASK_TITLE} → ${who?.name ?? 'Satya / Stores (factory)'}`);
      }
    }
    // 4. allocation of the 6100 lots (MANUAL, Puja's order) – the other new lots through the app's automatic allocation
    const { lotAllocTable, allocateAndReserve, reserveOrders } = await import('@/modules/rm/server/lotAllocations');
    if (!(await lotAllocTable())) { if (lots75.length || tagged.length) flag('rm_lot_allocations missing (migration 20261211230000) – 6100 bars not allocated'); }
    else await allocate75(true);
    const own75 = new Set([...lots75.map((l) => l.lotId), ...tagged.map((l) => l.id)]);
    const otherLots = (await prisma.rmReceiptLot.findMany({ where: { receipt: { orderId: { in: [...ordersTouched] } }, remarks: { contains: `${INVOICE.no} line` } }, select: { id: true } })).map((l) => l.id).filter((id) => !own75.has(id));
    if (otherLots.length) { const a = await allocateAndReserve(otherLots, au, []); if (a) flag(a); }
    for (const n of await reserveOrders([...ordersTouched], au)) flag(`Reservation: ${n}`);
    // 6. bill on the GRN
    for (const { r, data } of billPlan) {
      if (!Object.keys(data).length) continue;
      await prisma.rmReceipt.update({ where: { id: r.id }, data });
      await log('rm_receipts', r.id, 'bill / GRN header', `invoice ${r.invoiceNo ?? '–'} · vehicle ${r.vehicleNo ?? '–'} · Rs/kg ${r.invoiceRate ?? '–'} · date ${ymd(r.receiptDate)} · ${r.remarks ?? ''}`, JSON.stringify(data));
      ordersTouched.add(r.orderId);
    }
    // 1b. IND-2-4 lines that carry this invoice: PO no. when they have none
    const lineIds = new Set<number>([...match.filter((m) => m.status === 'ENTERED').flatMap((m) => m.lots.map((x) => entered.find((e) => e.lotId === x.lotId)?.indentLineId ?? 0)), ...newLots.filter((n) => n.inv !== 4).map((n) => n.line.id)].filter(Boolean));
    for (const l of lines24.filter((x) => lineIds.has(x.id) && !x.orderRef)) {
      await prisma.rmIndentLine.update({ where: { id: l.id }, data: { orderRef: PO.no, orderDate: l.orderDate ?? D(PO.date), vendorId: l.vendorId ?? v.id, orderedToKind: l.orderedToKind === 'NOT_ORDERED' ? 'SUPPLIER' : l.orderedToKind, orderedToName: l.orderedToName ?? v.name } });
      await log('rm_indent_lines', l.id, 'PO no. CB-PO/128', `${l.orderedToKind} ${l.orderedToName ?? ''}`, PO.no);
    }
    // vendor checks re-run without any message to the vendor (Puja mails Aanchal herself)
    const { checkReceiptAndNotify } = await import('@/modules/vendor/server/notices');
    const { proposeReviews } = await import('@/modules/stores/server/inward');
    const rids = (await prisma.rmReceipt.findMany({ where: { orderId: { in: [...ordersTouched] }, OR: [{ receiptNo: grnNo ?? '-' }, { receiptNo: { startsWith: `${grnNo ?? '-'}-` } }] }, select: { id: true } })).map((r) => r.id);
    const provRids = new Set((await prisma.rmReceiptLot.findMany({ where: { remarks: { contains: PROVISIONAL_STATUS }, decision: { not: 'DELETED' } }, select: { receiptId: true } })).map((l) => l.receiptId));
    for (const rid of rids) {
      // No vendor claim / debit note / vendor notice until the 6100 bars are counted (Puja 09-12-2026).
      if (provRids.has(rid)) { flag(`Vendor checks not run on receipt #${rid} – Flat 75x6 6100 count to confirm`); continue; }
      await checkReceiptAndNotify(rid, user!.name, { notify: false }).catch((e) => flag(`Vendor checks receipt #${rid}: ${(e as Error).message}`));
      await proposeReviews(rid).catch(() => undefined);
    }
    await prisma.editLog.create({ data: { tableName: 'app_maintenance', recordId: 0, fieldName: `${AIL1340_JOB} orders touched`, oldValue: null, newValue: JSON.stringify([...ordersTouched]), userId: user!.id, userName: user!.name } });
  }
  if (!apply) await allocate75(false);
  // 1b (dry run view)
  for (const l of lines24.filter((x) => !x.orderRef && (match.some((m) => m.status === 'ENTERED' && m.lots.some((y) => entered.find((e) => e.lotId === y.lotId)?.indentLineId === x.id)) || newLots.some((n) => n.inv !== 4 && n.line.id === x.id))))
    change('1 PO placed', `${LANARSY_INDENT} line ${l.id} ${l.sectionLabel ?? l.sectionKey} ${l.barLengthMm} mm`, `${l.orderedToKind} ${l.orderedToName ?? ''} – no PO no.`, PO.no, 'line carries invoice 1340');

  const lotsSheet: Row[] = apply
    ? (await ail1340Flat75x6Lots()).map((l) => ({ Lot: l.lotId, GRN: l.receiptNo, 'On order': l.poNumber, Bars: l.nos, 'Allocated to': l.allocations.map((a) => `${nameOf(a.orderId)}: ${a.bars}`).join(', ') }))
    : [{ Note: 'Lots are made on apply; the M1 / M2 cutting entries (ORDER9_M1M2_0912) name them as material source (ail1340Flat75x6Lots).' }];
  note('Result', apply ? `${changes.length} change(s) written; ${flags.length} flag(s) – see the sheets` : `${changes.length} change(s) to make; ${flags.length} flag(s)`);
  return {
    Summary: summary,
    'OLD vs NEW': changes,
    Flags: flags,
    '1 PO lines CB-PO-128': poSheet,
    '2 Invoice vs entered': invSheet,
    '3 GRN completed': grnSheet,
    '4 Need from 6100': needRows,
    '4 Bars per mark': allocSheet,
    '4 6100 lots': lotsSheet,
    '4 6100 allocation per lot': alloc75Sheet,
    '5 PO balance 75x6': balSheet,
  };
}
