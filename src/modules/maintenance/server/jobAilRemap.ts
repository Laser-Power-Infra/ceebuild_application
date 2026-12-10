// Aanchal Ispat receipts 04/05-12-2026 (inv AIL/P/26-27/1340, 1344) – Puja 06-12-2026, one maintenance job.
//  1. R-PO-138 amendment (02-12-2026): ISA 75x75x6 × 4700 mm × 84 bars, Rs 49.80/kg, +20/+30 mm, for Badarpur DTR
//     fencing 33 sets (OZ26826-003) – booked as a mail PO line (src/modules/purchase/server/mailPo.ts).
//  2. RCV-261205-191833, Angle 75x75x6 5000 mm × 84: off Lanarsy IND-2-2 "5496 mm" onto that 4700 mm line (a receipt of
//     the same no. on OZ26826-003 carries it); status Over length +300 mm; offcut 300 mm/bar = 25.2 m ≈ 171 kg, decision
//     pending the vendor's reply (accept at scrap value / reject) – recorded as VENDOR_HOLD, not decided.
//  3. Lanarsy angle line 5496 mm: lots re-judged with the supplier length step (5500 mm; 5510 = OK); the false
//     "Excess: 154 received vs 84 ordered" goes because the 84 bars of 5000 mm left the line (vendor checks re-run).
//  4. RCV-261205-191833, Angle 75x75x6 4270 mm × 1 (not ordered): accepted at actual length. Puja 08-12-2026 (T8):
//     it is LANARSY – it stays on the Lanarsy receipt / angle line (no longer moved to LCC 42008150 4P-6).
//  7. Puja 08-12-2026 (T8): every lot of RCV-261205-192052, -153714, -191833 (69 × 5510 + 1 × 4270), -153513 and
//     invoice AIL/P/26-27/1340 is listed lot → Lanarsy indent line (by receipt no. / section / length only).
//  5. RCV-261205-153513, Flat 50x8 5550 mm × 27 (ordered 5522): accepted at the supplied length 5550 mm.
//  6. Weights of every lot on these receipts / invoices = measured length × nos × section master kg/m; a typed figure
//     stays in weighed_kg.
// Every lookup is by receipt no. / PO no. / section / length – a row not found is reported, never guessed. Idempotent.
// Undo (maintenance page) restores rm_receipt_lots / rm_receipts / rm_indent_lines from the run's copy.
import { needUser, type JobCtx, type JobReport } from './jobTypes';

const RECEIPT_A = 'RCV-261205-191833';
const RECEIPT_B = 'RCV-261205-153513';
const INVOICES = ['AIL/P/26-27/1340', 'AIL/P/26-27/1344'];
const BADARPUR = 'OZ26826-003';
const LCC = '42008150';
// Lanarsy order 2: PO LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112.
const LANARSY_ORDER_ID = 2;
const MAP_RECEIPTS = ['RCV-261205-192052', 'RCV-261205-153714', RECEIPT_A, RECEIPT_B];

type Row = Record<string, unknown>;

export async function runAilRemap(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const who = user ? { id: user.id, name: user.name } : { id: null, name: 'dry run' };
  const { prisma } = await import('@/lib/prisma');
  const { sectionKey: toKey } = await import('@/lib/bom/parse');
  const { recordMailPo, orderByPo } = await import('@/modules/purchase/server/mailPo');
  const { supplyStepMm } = await import('@/modules/rm/server/receiptWeight');
  const { getPlanSettings } = await import('@/modules/settings/server');
  const { supplyLengthStatus, supplyLengthText, offcutOf } = await import('@/lib/rm/supplyLength');
  const { lotWeights } = await import('@/lib/stores/inward');
  const { normNo } = await import('@/lib/dedupe');

  const steps: Row[] = [];
  const changes: Row[] = [];
  const note = (step: string, result: string, detail = '') => steps.push({ Step: step, Result: result, Detail: detail });
  const [stepMm, ps] = await Promise.all([supplyStepMm().catch(() => 0), getPlanSettings()]);
  // Section keys differ by how the section was typed (ISA75X75X6 / ANGLE75X75X6 …): matched on the size part.
  void toKey;
  const isAngle = (k: string) => /(^|[^0-9])75X75X6$/.test(k.toUpperCase());
  const isFlat = (k: string) => /(^|[^0-9])50X8$/.test(k.toUpperCase());
  const kgm = new Map((await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } })).map((s) => [s.sectionKey, Number(s.kgPerM)]));
  const log = (tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) =>
    apply ? prisma.editLog.create({ data: { tableName, recordId, fieldName: `${fieldName} (AIL remap 06-12)`.slice(0, 100), oldValue: oldValue == null ? null : String(oldValue), newValue: String(newValue), userId: user!.id, userName: user!.name } }) : Promise.resolve(null);

  // ---------------------------------------------------------------- 1. the R-PO-138 amendment line
  const mail = await recordMailPo(
    { poNo: 'R-PO-138', vendorName: 'Aanchal', poDate: '2026-12-02', rate: 49.8, tolText: '+20/+30 mm (amendment 02-12-2026)', lines: [{ orderPo: BADARPUR, section: 'ISA 75x75x6', lengthMm: 4700, bars: 84, forMark: 'DTR fencing 33 sets' }] },
    who,
    { apply },
  ).catch((e) => ({ vendor: '?', rows: [{ order: BADARPUR, action: 'ERROR', note: (e as Error).message }] as Row[] }));
  for (const r of mail.rows) note('1 R-PO-138 line 4700 mm × 84 (Badarpur)', String(r.action), `${mail.vendor} · ${r.order} · ${r.note ?? ''}`);

  const bad = await orderByPo(BADARPUR);
  const lcc = await orderByPo(LCC);
  const badId = typeof bad === 'string' ? null : bad.id;
  const lccId = typeof lcc === 'string' ? null : lcc.id;
  if (!badId) note('order lookup', 'NOT FOUND', `${BADARPUR}: ${bad}`);
  if (!lccId) note('order lookup', 'NOT FOUND', `${LCC}: ${lcc}`);
  const line4700 = badId
    ? await prisma.rmIndentLine.findFirst({ where: { indent: { orderId: badId, status: { notIn: ['CANCELLED', 'LEGACY'] } }, sectionKey: { endsWith: '75X75X6', mode: 'insensitive' }, barLengthMm: 4700 }, orderBy: { id: 'desc' }, select: { id: true, indentId: true } })
    : null;
  if (badId && !line4700) note('2 target line', apply ? 'NOT FOUND' : 'made by step 1 on apply', `${BADARPUR} ISA 75x75x6 × 4700 mm`);

  /** The receipt of the same no. on another order (made from the source receipt when missing). */
  async function receiptOn(orderId: number, src: { id: number; receiptNo: string }, indentId: number | null): Promise<number | null> {
    const have = await prisma.rmReceipt.findUnique({ where: { orderId_receiptNo: { orderId, receiptNo: src.receiptNo } }, select: { id: true } });
    if (have) return have.id;
    if (!apply) return null;
    const s = await prisma.rmReceipt.findUniqueOrThrow({ where: { id: src.id } });
    const made = await prisma.rmReceipt.create({
      data: { orderId, indentId, receiptNo: s.receiptNo, receiptDate: s.receiptDate, supplier: s.supplier, vendorId: s.vendorId, invoiceNo: s.invoiceNo, invoiceRate: s.invoiceRate, vehicleNo: s.vehicleNo, millTcKey: s.millTcKey, millTcName: s.millTcName, millTcMake: s.millTcMake, remarks: `Part of ${s.receiptNo} moved here (AIL remap 06-12-2026)`, createdById: user!.id, createdByName: user!.name },
      select: { id: true },
    });
    await log('rm_receipts', made.id, 'created', null, `same no. as receipt #${src.id}, carries lots moved from it`);
    return made.id;
  }

  // ---------------------------------------------------------------- 2 + 4. RCV-261205-191833
  const recA = await prisma.rmReceipt.findMany({ where: { receiptNo: RECEIPT_A }, select: { id: true, receiptNo: true, orderId: true, order: { select: { poNumber: true } } } });
  const srcA = recA.find((r) => r.orderId !== badId && r.orderId !== lccId) ?? recA[0];
  if (!srcA) note('2 / 4 receipt', 'NOT FOUND', RECEIPT_A);
  const touched = new Set<number>();
  if (srcA) {
    const lots = await prisma.rmReceiptLot.findMany({ where: { receiptId: { in: recA.map((r) => r.id) } }, select: { id: true, sectionKey: true, receiptId: true, measuredLengthMm: true, orderedLengthMm: true, nos: true, indentLineId: true, lengthStatus: true, decision: true, remarks: true } });
    // 2: 5000 mm × 84 → the 4700 mm line
    const angleLots = lots.filter((l) => isAngle(l.sectionKey));
    const l5000 = angleLots.filter((l) => l.measuredLengthMm === 5000 && l.nos === 84);
    if (l5000.length !== 1) note('2 lot 5000 mm × 84', l5000.length ? 'MORE THAN ONE – not guessed' : 'NOT FOUND', `${RECEIPT_A} angle lots: ${angleLots.map((l) => `${l.measuredLengthMm}×${l.nos}`).join(', ')}`);
    else if (badId) {
      const lot = l5000[0];
      const v = supplyLengthStatus(4700, lot.measuredLengthMm, ps.tolPlusMm, stepMm);
      const off = offcutOf({ orderedMm: 4700, measuredMm: lot.measuredLengthMm, nos: lot.nos, kgPerM: kgm.get(lot.sectionKey) ?? null });
      const remark = `Over length +${v.diffMm} mm on the R-PO-138 4700 mm line: offcut ${off.mm} mm/bar = ${off.metres} m ≈ ${off.kg === null ? '?' : Math.round(off.kg)} kg – decision pending the vendor's reply (accept at scrap value / reject)`;
      // VENDOR_HOLD (Puja 06-12-2026), not PENDING: a later re-mapping keeps it (PENDING was turned into ACCEPTED).
      changes.push({ Lot: lot.id, Receipt: RECEIPT_A, From: `${srcA.order.poNumber} · ordered ${lot.orderedLengthMm} mm · ${lot.lengthStatus}`, To: `${BADARPUR} · ordered 4700 mm · ${supplyLengthText(v)}`, Decision: 'VENDOR_HOLD (vendor reply)', Note: remark });
      if (apply && line4700) {
        const rid = await receiptOn(badId, { id: srcA.id, receiptNo: srcA.receiptNo }, line4700.indentId);
        await prisma.rmReceiptLot.update({ where: { id: lot.id }, data: { receiptId: rid!, indentLineId: line4700.id, orderedLengthMm: 4700, lengthStatus: v.status, decision: 'VENDOR_HOLD', decisionReason: remark.slice(0, 2000), remarks: remark.slice(0, 500) } });
        await log('rm_receipt_lots', lot.id, 'moved to the R-PO-138 4700 mm line', `receipt #${lot.receiptId}, line ${lot.indentLineId ?? '-'}, ordered ${lot.orderedLengthMm} mm, ${lot.lengthStatus}`, `receipt #${rid}, line ${line4700.id}, ordered 4700 mm, ${v.status}`);
        touched.add(lot.receiptId).add(rid!);
      }
      note('2 lot 5000 mm × 84 → 4700 mm line', apply ? (line4700 ? 'MOVED' : 'NOT MOVED – target line missing') : 'WILL MOVE', remark);
    }
    // 4 (Puja 08-12-2026): 4270 mm × 1 stays on LANARSY (its receipt / angle line), accepted at actual length.
    const l4270 = angleLots.filter((l) => l.measuredLengthMm === 4270 && l.nos === 1);
    if (l4270.length !== 1) note('4 lot 4270 mm × 1', l4270.length ? 'MORE THAN ONE – not guessed' : 'NOT FOUND', RECEIPT_A);
    else {
      const lot = l4270[0];
      const onLanarsy = lot.receiptId === srcA.id && srcA.orderId === LANARSY_ORDER_ID;
      const remark = 'Not ordered – accepted at actual length 4270 mm, kept for Lanarsy (Puja 08-12-2026)';
      changes.push({ Lot: lot.id, Receipt: RECEIPT_A, From: `${srcA.order.poNumber} · ${lot.decision}`, To: `${srcA.order.poNumber} · ACCEPTED · line ${lot.indentLineId ?? '-'}`, Decision: 'ACCEPTED', Note: onLanarsy ? remark : `${remark} – NOT on the Lanarsy receipt, not moved` });
      if (apply && onLanarsy && lot.decision !== 'ACCEPTED') {
        await prisma.rmReceiptLot.update({ where: { id: lot.id }, data: { decision: 'ACCEPTED', decisionReason: 'Puja 08-12-2026: accepted at actual length, Lanarsy', remarks: remark } });
        await log('rm_receipt_lots', lot.id, 'accepted for Lanarsy', `${lot.decision}`, 'ACCEPTED (4270 mm, Lanarsy)');
        touched.add(lot.receiptId);
      }
      note('4 lot 4270 mm × 1 → Lanarsy (stays)', onLanarsy ? (apply ? 'DONE' : 'WILL DO') : 'NOT ON LANARSY – check', remark);
    }
  }

  // ---------------------------------------------------------------- 5. RCV-261205-153513 Flat 50x8 5550 × 27
  const recB = await prisma.rmReceipt.findMany({ where: { receiptNo: RECEIPT_B }, select: { id: true } });
  const lb = recB.length ? await prisma.rmReceiptLot.findMany({ where: { receiptId: { in: recB.map((r) => r.id) }, measuredLengthMm: 5550, nos: 27 }, select: { id: true, sectionKey: true, receiptId: true, decision: true, lengthStatus: true, orderedLengthMm: true } }) : [];
  const lbF = lb.filter((l) => isFlat(l.sectionKey));
  if (lbF.length !== 1) note('5 Flat 50x8 5550 mm × 27', lbF.length ? 'MORE THAN ONE – not guessed' : 'NOT FOUND', RECEIPT_B);
  else {
    const lot = lbF[0];
    const remark = `Accepted at the supplied length 5550 mm (ordered ${lot.orderedLengthMm} mm)`;
    changes.push({ Lot: lot.id, Receipt: RECEIPT_B, From: `${lot.decision} · ${lot.lengthStatus}`, To: 'ACCEPTED · OK', Decision: 'ACCEPTED', Note: remark });
    if (apply) {
      await prisma.rmReceiptLot.update({ where: { id: lot.id }, data: { decision: 'ACCEPTED', lengthStatus: 'OK', decisionReason: 'Puja 06-12-2026: accept at supplied length', remarks: remark } });
      await log('rm_receipt_lots', lot.id, 'accepted at supplied length', `${lot.decision} / ${lot.lengthStatus}`, 'ACCEPTED / OK (5550 mm)');
      touched.add(lot.receiptId);
    }
    note('5 Flat 50x8 5550 mm × 27', apply ? 'ACCEPTED' : 'WILL ACCEPT', remark);
  }

  // ---------------------------------------------------------------- 3 + 6. re-judge lengths and weights of the Aanchal receipts
  const invKeys = new Set(INVOICES.map((i) => normNo(i)));
  const recs = await prisma.rmReceipt.findMany({ where: { OR: [{ receiptNo: { in: [RECEIPT_A, RECEIPT_B] } }, { invoiceNo: { not: null } }] }, select: { id: true, receiptNo: true, invoiceNo: true } });
  const mine = recs.filter((r) => r.receiptNo === RECEIPT_A || r.receiptNo === RECEIPT_B || (r.invoiceNo && invKeys.has(normNo(r.invoiceNo))));
  const all = await prisma.rmReceiptLot.findMany({ where: { receiptId: { in: mine.map((r) => r.id) } }, select: { id: true, receiptId: true, sectionKey: true, sectionLabel: true, orderedLengthMm: true, measuredLengthMm: true, nos: true, wtKg: true, lengthStatus: true, decision: true } });
  const weighed = new Map((await prisma.$queryRaw<{ id: number; w: number | null }[]>`SELECT id, weighed_kg::float AS w FROM rm_receipt_lots WHERE id = ANY(${all.map((l) => l.id)})`.catch(() => [] as { id: number; w: number | null }[])).map((r) => [r.id, r.w]));
  let kgBefore = 0;
  let kgAfter = 0;
  let bars = 0;
  const wtRows: Row[] = [];
  for (const l of all) {
    const typed = l.wtKg === null ? null : Number(l.wtKg);
    const w = lotWeights({ typedKg: weighed.get(l.id) ?? typed, lengthMm: l.measuredLengthMm, nos: l.nos, kgPerM: kgm.get(l.sectionKey) ?? null });
    const status = l.decision === 'ACCEPTED' && l.lengthStatus === 'OK' ? 'OK' : supplyLengthStatus(l.orderedLengthMm, l.measuredLengthMm, ps.tolPlusMm, stepMm).status;
    kgBefore += typed ?? 0;
    kgAfter += w.wtKg ?? typed ?? 0;
    bars += l.nos;
    const wChange = w.standard && w.wtKg !== null && Math.abs((typed ?? 0) - w.wtKg) > 0.001;
    const sChange = status !== l.lengthStatus;
    if (!wChange && !sChange) continue;
    wtRows.push({ Lot: l.id, Section: l.sectionLabel ?? l.sectionKey, Nos: l.nos, 'Ordered mm': l.orderedLengthMm, 'Measured mm': l.measuredLengthMm, 'Kg stored': typed, 'Kg standard': w.wtKg, 'Weighed (kept)': w.weighedKg, 'Length status': l.lengthStatus, 'New status': status });
    if (apply) {
      await prisma.rmReceiptLot.update({ where: { id: l.id }, data: { ...(wChange ? { wtKg: w.wtKg! } : {}), ...(sChange ? { lengthStatus: status } : {}) } });
      if (wChange) await prisma.$executeRaw`UPDATE rm_receipt_lots SET weighed_kg = coalesce(weighed_kg, ${typed}) WHERE id = ${l.id}`.catch(() => 0);
      await log('rm_receipt_lots', l.id, 'weight / length status', `${typed ?? '-'} kg · ${l.lengthStatus}`, `${w.wtKg ?? typed ?? '-'} kg (standard) · ${status}`);
      touched.add(l.receiptId);
    }
  }
  note('3 + 6 lots re-judged (length step, standard kg)', apply ? `${wtRows.length} lots updated` : `${wtRows.length} lots to update`, `${mine.length} receipts · ${bars} bars · ${Math.round(kgBefore) / 1000} MT stored → ${Math.round(kgAfter) / 1000} MT standard · supplier step ${stepMm} mm, + tolerance ${ps.tolPlusMm} mm`);

  // vendor checks of the touched receipts re-run (no vendor message) – drops the false "Excess 154 vs 84"
  if (apply && touched.size) {
    const { checkReceiptAndNotify } = await import('@/modules/vendor/server/notices');
    for (const rid of touched) await checkReceiptAndNotify(rid, user!.name, { notify: false }).catch((e) => note('vendor checks', 'ERROR', `receipt #${rid}: ${(e as Error).message}`));
    note('vendor checks re-run (no message to the vendor)', 'DONE', `${touched.size} receipt(s)`);
  }

  // ---------------------------------------------------------------- 7. lot → Lanarsy indent line (report)
  const mapRows: Row[] = [];
  const mapRecs = await prisma.rmReceipt.findMany({ where: { OR: [{ receiptNo: { in: MAP_RECEIPTS } }, { invoiceNo: { not: null } }] }, select: { id: true, receiptNo: true, invoiceNo: true, orderId: true } });
  const inv1340 = normNo('AIL/P/26-27/1340');
  const mapMine = mapRecs.filter((r) => MAP_RECEIPTS.includes(r.receiptNo) || (r.invoiceNo && normNo(r.invoiceNo) === inv1340));
  for (const no of MAP_RECEIPTS) if (!mapMine.some((r) => r.receiptNo === no)) note('7 receipt', 'NOT FOUND', no);
  const mapLots = await prisma.rmReceiptLot.findMany({ where: { receiptId: { in: mapMine.map((r) => r.id) } }, select: { id: true, receiptId: true, sectionKey: true, measuredLengthMm: true, orderedLengthMm: true, nos: true, indentLineId: true, decision: true }, orderBy: { id: 'asc' } });
  const lineIds = [...new Set(mapLots.map((l) => l.indentLineId).filter((x): x is number => !!x))];
  const lines = new Map((await prisma.rmIndentLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, sectionKey: true, barLengthMm: true, indent: { select: { orderId: true, indentNo: true } } } })).map((l) => [l.id, l]));
  for (const l of mapLots) {
    const rec = mapMine.find((r) => r.id === l.receiptId)!;
    const ln = l.indentLineId ? lines.get(l.indentLineId) : null;
    const lanarsy = ln?.indent.orderId === LANARSY_ORDER_ID;
    const sameSec = ln ? ln.sectionKey.replace(/^(ISA|ANGLE|L)/i, '') === l.sectionKey.replace(/^(ISA|ANGLE|L)/i, '') : false;
    mapRows.push({ Lot: l.id, Receipt: rec.receiptNo, Invoice: rec.invoiceNo, Section: l.sectionKey, 'Measured mm': l.measuredLengthMm, Nos: l.nos, Line: ln ? `#${ln.id} ${ln.indent.indentNo} ${ln.sectionKey} ${ln.barLengthMm} mm` : '–', Order: ln ? (lanarsy ? 'Lanarsy (order 2)' : `order ${ln.indent.orderId}`) : '–', Check: !ln ? 'NO LINE' : !sameSec ? 'SECTION DIFFERS' : 'OK', Decision: l.decision });
  }
  note('7 lot → indent line (Lanarsy)', `${mapRows.filter((r) => r.Check === 'OK').length} of ${mapRows.length} lots OK`, `${mapMine.length} receipts`);

  return {
    'Lot → line (T8)': mapRows,
    Summary: [{ Item: 'Mode', Value: apply ? 'APPLY' : 'DRY RUN – nothing written' }, ...steps.map((s) => ({ Item: `${s.Step}: ${s.Result}`, Value: s.Detail }))],
    'Lots moved / decided': changes,
    'Weights and lengths': wtRows,
  };
}
