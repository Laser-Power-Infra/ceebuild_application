// Lanarsy PO 112 – Lot 1: the inspection call recorded in the app (sent by hand, no mail) + its marks = Priority 1, all stages (Puja 09-12-2026). Source: inspection call letter
// CCPL/LANARSY-SBPDCL/2026-27 dated 08-12-2026 (Insp_Lanarsy_SBPDCL-PO112.pdf, annexure 58 lines, 7868 nos, 31958.9 kg
// black, ready for inspection 18-12-2026). Each annexure line (drawing no. + drawing mark + length) is matched to the
// order's latest BOM mark ("<drawing>/<mark>" or "<drawing>/<mark>-<length>"); dry run = the match list, apply = P1 via
// setMarkPriority (edit_logs). Lines not matched exactly are listed, never guessed.
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';

const PO_KEY = 'LILSBPDCLRDSSGIFABRICATIONMATERIAL202627112';
const CALL_NO = 'CCPL/LANARSY-SBPDCL/2026-27';
const REASON = 'Offered to the client – Lot 1 inspection call 08-12-2026 (ready 18-12-2026)';
// [sl, drawing no., drawing mark ('' = none), length mm, item, offer nos, section, RM type, unit wt kg/pc black, PO nos]
const LOT1: [number, string, string, number, string, number, string, string, number, number][] = [
  [1, 'EPC-PD-2023-HT-011', 'R09', 1832, 'BRACING ANGLE', 9, 'L75X75X6', 'Angle', 12.458, 9],
  [2, 'EPC-PD-2023-HT-011', 'R10', 1832, 'BRACING ANGLE-A', 3, 'L75X75X6', 'Angle', 12.458, 3],
  [3, 'EPC-PD-2023-HT-011', 'R14', 437, 'DUMMY CLAMP-B', 12, 'FL 50X8', 'Flat', 1.372, 12],
  [4, 'EPC-PD-2023-HT-011', 'R15', 435, 'CLAMP FOR STAY SET-A', 24, 'FL 50X8', 'Flat', 1.366, 24],
  [5, 'EPC-PD-2023-HT-011', 'R16', 437, 'CLAMP FOR STAY SET-B', 6, 'FL 50X8', 'Flat', 1.372, 6],
  [6, 'EPC-PD-2023-HT-013', 'R09', 1832, 'BRACING ANGLE', 9, 'L75X75X6', 'Angle', 12.458, 9],
  [7, 'EPC-PD-2023-HT-013', 'R10', 1832, 'BRACING ANGLE-A', 3, 'L75X75X6', 'Angle', 12.458, 3],
  [8, 'EPC-PD-2023-HT-013', 'R14', 437, "DUMMY CLAMP 'B'", 12, 'FL 50X8', 'Flat', 1.372, 12],
  [9, 'EPC-PD-2023-HT-013', 'R15', 436, 'CLAMP FOR STAY SET-A', 12, 'FL 50X8', 'Flat', 1.369, 12],
  [10, 'EPC-PD-2023-HT-010', 'R09', 1832, 'BELTING ANGLE', 63, 'L75X75X6', 'Angle', 12.458, 63],
  [11, 'EPC-PD-2023-HT-010', 'R10', 1832, 'BELTING ANGLE-A', 21, 'L75X75X6', 'Angle', 12.458, 21],
  [12, 'EPC-PD-2023-HT-010', 'R14', 437, "DUMMY CLAMP 'A'", 84, 'FL 50X8', 'Flat', 1.372, 84],
  [13, 'EPC-PD-2023-HT-010', 'R15', 436, 'CLAMP FOR STAY SET-A', 168, 'FL 50X8', 'Flat', 1.369, 168],
  [14, 'EPC-PD-2023-HT-014', 'R09', 1832, 'BELTING ANGLE', 30, 'L75X75X6', 'Angle', 12.458, 30],
  [15, 'EPC-PD-2023-HT-014', 'R10', 1832, 'BELTING ANGLE-A', 10, 'L75X75X6', 'Angle', 12.458, 10],
  [16, 'EPC-PD-2023-HT-014', 'R11', 1832, 'BELTING ANGLE-B', 40, 'L75X75X6', 'Angle', 12.458, 40],
  [17, 'EPC-PD-2023-HT-014', 'R14', 437, "DUMMY CLAMP 'B'", 40, 'FL 50X8', 'Flat', 1.372, 40],
  [18, 'EPC-PD-2023-HT-014', 'R15', 436, 'CLAMP FOR STAY SET-A', 20, 'FL 50X8', 'Flat', 1.369, 20],
  [19, 'EPC-PD-2023-HT-014', 'R16', 437, 'CLAMP FOR STAY SET-B', 20, 'FL 50X8', 'Flat', 1.372, 20],
  [20, 'EPC-PD-2023-HT-007A', 'R03', 385, 'POLE TOP BRACKET', 5, 'ISMC 75X40', 'Channel', 2.749, 9],
  [21, 'EPC-PD-2023-HT-007A', 'R03', 75, 'WELDED FLAT', 9, 'ISMC 75X40', 'Channel', 0.535, 9],
  [22, 'EPC-PD-2023-HT-007A', 'R04', 1476, 'V-CROSS ARM', 9, 'ISMC 75X40', 'Channel', 10.539, 9],
  [23, 'EPC-PD-2023-HT-007A', 'R04', 50, 'WELDED FLAT', 36, 'FL 50X6', 'Flat', 0.12, 36],
  [24, 'EPC-PD-2023-HT-007A', 'R14', 437, 'DUMMY CLAMP-B', 18, 'FL 50X8', 'Flat', 1.372, 18],
  [25, 'EPC-PD-2023-HT-007A', 'R15', 436, 'STAY SET CLAMP-A', 18, 'FL 50X8', 'Flat', 1.369, 18],
  [26, 'EPC-PD-2023-HT-008', 'R14', 437, 'DUMMY CLAMP-B', 80, 'FL 50X8', 'Flat', 1.372, 80],
  [27, 'EPC-PD-2023-HT-007', 'R03', 75, 'WELDED FLAT', 55, 'ISMC 75X40', 'Channel', 0.535, 321],
  [28, 'EPC-PD-2023-HT-007', 'R04', 1476, 'V-CROSS ARM', 321, 'ISMC 75X40', 'Channel', 10.539, 321],
  [29, 'EPC-PD-2023-HT-007', 'R04', 50, 'WELDED FLAT', 1284, 'FL 50X6', 'Flat', 0.12, 1284],
  [30, 'EPC-PD-2023-HT-007', 'R14', 437, 'DUMMY CLAMP-B', 396, 'FL 50X8', 'Flat', 1.372, 642],
  [31, 'EPC-PD-2023-HT-009', 'R02', 1300, 'HOR. CROSS ARM FOR TAPPING STRUCTURE', 15, 'ISMC 100X50', 'Channel', 12.428, 15],
  [32, 'EPC-PD-2023-HT-015', 'R09', 1832, 'BELTING ANGLE', 24, 'L75X75X6', 'Angle', 12.458, 24],
  [33, 'EPC-PD-2023-HT-015', 'R10', 1832, 'BELTING ANGLE-A', 8, 'L75X75X6', 'Angle', 12.458, 8],
  [34, 'EPC-PD-2023-HT-015', 'R11', 1832, 'BELTING ANGLE-B', 32, 'L75X75X6', 'Angle', 12.458, 32],
  [35, 'PIL-RDSS-11KV-LINE 9/8 MTR PSC-001', '838', 1300, 'CUTPOINT CHANNEL 8MTR PSC POLE (ISMC)', 3, 'ISMC 100X50', 'Channel', 12.428, 3],
  [36, 'PIL-RDSS-11KV-LINE 9/8 MTR PSC-001', '937', 1300, 'CUTPOINT CHANNEL 9MTR PSC POLE (ISMC)', 3, 'ISMC 100X50', 'Channel', 12.428, 3],
  [37, 'PIL-RDSS-11KV-LINE 9/8 MTR PSC-001', '938', 502, 'BACK CLAMP FOR CUTPOINT CHANNEL FLAT SIDE', 3, 'FL 50X8', 'Flat', 1.576, 3],
  [38, 'EPC-PD-2023-HT-029', '910', 1737, 'BELTING ANGLE-A', 69, 'L50X50X6', 'Angle', 7.816, 108],
  [39, 'EPC-PD-2023-HT-029', '915', 761, 'BELTING ANGLE CLAMP-B', 70, 'FL 50X8', 'Flat', 2.39, 108],
  [40, 'EPC-PD-2023-HT-029', '909', 1940, 'BELTING ANGLE-B', 36, 'L50X50X6', 'Angle', 8.73, 108],
  [41, 'EPC-PD-2023-HT-029', '924', 412, 'DUMMY CLAMP', 54, 'FL 50X8', 'Flat', 1.294, 54],
  [42, 'EPC-PD-2023-HT-029', '923', 412, 'STAY SET CLAMP-A', 108, 'FL 50X8', 'Flat', 1.294, 108],
  [43, 'EPC-PD-2023-HT-028', '907', 2296, 'BRACING ANGLE', 36, 'L50X50X6', 'Angle', 10.332, 44],
  [44, 'EPC-PD-2023-HT-028', '924', 412, 'DUMMY CLAMP', 88, 'FL 50X8', 'Flat', 1.294, 88],
  [45, 'EPC-PD-2023-HT-028', '923', 412, 'STAY SET CLAMP-A', 176, 'FL 50X8', 'Flat', 1.294, 176],
  [46, 'EPC-PD-2023-HT-027', '923', 412, 'STAY SET CLAMP-A', 64, 'FL 50X8', 'Flat', 1.294, 64],
  [47, 'EPC-PD-2023-HT-026', '923', 412, 'STAY SET CLAMP-A', 96, 'FL 50X8', 'Flat', 1.294, 96],
  [48, 'EPC-PD-2023-HT-025', '923', 412, 'STAY SET CLAMP-A', 898, 'FL 50X8', 'Flat', 1.294, 904],
  [49, 'EPC-PD-2023-HT-024', '903', 1300, 'TAPPING CROSS ARM', 16, 'ISMC 100X50', 'Channel', 12.428, 16],
  [50, 'EPC-PD-2023-HT-023', '', 236, 'EYE HOOK/BOLT (RD 16)', 25, 'RD 16', 'Round', 0.372, 784],
  [51, 'EPC-PD-2023-HT-022C', '905', 1476, 'V-CROSS ARM', 1, 'ISMC 75X40', 'Channel', 10.539, 1],
  [52, 'EPC-PD-2023-HT-022C', '905', 50, 'WELDED FLAT', 4, 'FL 50X6', 'Flat', 0.118, 4],
  [53, 'EPC-PD-2023-HT-022C', '930', 338, 'FLAT FOR V-CROSS ARM TIE', 2, 'FL 65X6', 'Flat', 1.048, 2],
  [54, 'EPC-PD-2023-HT-022A', '905', 1476, 'V-CROSS ARM', 112, 'ISMC 75X40', 'Channel', 10.539, 112],
  [55, 'EPC-PD-2023-HT-022A', '922', 502, 'BACK CLAMP FOR V-CROSS ARM', 112, 'FL 50X8', 'Flat', 1.576, 112],
  [56, 'EPC-PD-2023-HT-022', '905', 1476, 'V-CROSS ARM', 1738, 'ISMC 75X40', 'Channel', 10.539, 2161],
  [57, 'EPC-PD-2023-HT-022', '905', 50, 'WELDED FLAT', 1076, 'FL 50X6', 'Flat', 0.118, 8644],
  [58, 'EPC-PD-2023-HT-022', '922', 502, 'BACK CLAMP FOR V-CROSS ARM', 182, 'FL 50X8', 'Flat', 1.576, 2161],
];

const norm = (s: string) => s.toUpperCase().replace(/\s+/g, '');

/** BOM marks of this annexure line: "<dwg>/<mark>" exactly, or "<dwg>/<mark>-<n>"; length decides between several. */
export function matchLot1(dwg: string, mark: string, len: number, bom: { mark: string; lengthMm: number | null }[]): { mark: string | null; note: string } {
  const base = `${norm(dwg)}/${norm(mark)}`;
  const cands = bom.filter((b) => {
    const m = norm(b.mark);
    if (!mark) return m.startsWith(`${norm(dwg)}/`) && b.lengthMm === len;
    return m === base || m.startsWith(`${base}-`);
  });
  const uniq = [...new Map(cands.map((c) => [norm(c.mark), c])).values()];
  if (!uniq.length) return { mark: null, note: 'not on the BOM' };
  const byLen = uniq.filter((c) => c.lengthMm === len || norm(c.mark) === `${base}-${len}`);
  if (byLen.length === 1) return { mark: byLen[0].mark, note: uniq.length > 1 ? `length ${len} picked of ${uniq.length}` : 'exact' };
  if (uniq.length === 1) return { mark: uniq[0].mark, note: `only mark (BOM length ${uniq[0].lengthMm ?? '–'})` };
  return { mark: null, note: `${uniq.length} BOM marks, length does not decide: ${uniq.map((c) => c.mark).join(', ')}` };
}

export async function runLot1Priority(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const [o] = await prisma.$queryRawUnsafe<{ id: number; po_number: string }[]>(
    `SELECT id, po_number FROM orders WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') = $1`,
    PO_KEY,
  );
  if (!o) throw new Error('Lanarsy PO 112 not found.');
  const bom = await prisma.$queryRawUnsafe<{ mark: string; length_mm: number | null }[]>(
    `SELECT DISTINCT btrim(p.mark_no)::text AS mark, p.length_mm::int AS length_mm FROM bom_pieces p
      WHERE p.upload_id = (SELECT max(id) FROM bom_uploads WHERE order_id = $1) AND coalesce(btrim(p.mark_no), '') <> ''`,
    o.id,
  );
  const list = bom.map((b) => ({ mark: b.mark, lengthMm: b.length_mm }));
  const rows = LOT1.map(([sl, dwg, mark, len, item, nos, section, rmType, wt, poNos]) => {
    const m = matchLot1(dwg, mark, len, list);
    return { sl, drawing: dwg, 'drawing mark': mark || '–', length: len, item, section, 'offer nos': nos, 'offer kg': Math.round(nos * wt * 100) / 100, 'PO nos': poNos, 'BOM mark': m.mark ?? '–', match: m.note, _rm: rmType, _wt: wt };
  });
  const marks = [...new Set(rows.map((r) => r['BOM mark']).filter((m) => m !== '–'))];
  const [copy] = await prisma.$queryRawUnsafe<{ s3_key: string; file_name: string }[]>(
    `SELECT s3_key, file_name FROM order_documents WHERE order_id = $1 AND s3_key IS NOT NULL AND file_name ILIKE '%Insp_Lanarsy_SBPDCL-PO112%' ORDER BY id DESC LIMIT 1`,
    o.id,
  );
  const copyCol = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'inspection_calls' AND column_name = 'sent_copy_key'`);
  const existing = await prisma.inspectionCall.findFirst({ where: { orderId: o.id, callNo: CALL_NO }, select: { id: true, status: true } });
  const applied: Record<string, unknown>[] = [];
  if (ctx.apply && user) {
    // 1. The call as mailed by hand on 08-12-2026 (no mail from the app: no To / cc, reminders marked done).
    if (existing) applied.push({ step: 'Inspection call', result: `${CALL_NO} already recorded (#${existing.id}, ${existing.status}) – not changed` });
    else {
      const call = await prisma.$transaction(async (tx) => {
        const c = await tx.inspectionCall.create({
          data: {
            orderId: o.id, callNo: CALL_NO, callDate: new Date('2026-12-08T00:00:00Z'), status: 'SENT',
            readinessDate: new Date('2026-12-18T00:00:00Z'), proposedDate: new Date('2026-12-18T00:00:00Z'),
            addresseeName: 'Lanarsy Infra Limited', addresseeAddress: 'Fourth Floor, Khata No 1 3, Priyadarshi Nagar, Patna, Bihar - 801503',
            sentMode: 'MANUAL', sentDate: new Date('2026-12-08T00:00:00Z'), sentByName: 'mailed by hand (letter of 08-12-2026)',
            remindersSent: 2, approvedByName: user.name, approvedAt: new Date(),
            remarks: 'Lot 1 – 11 kV GI fabrication materials, SBPDCL-RDSS. Recorded from the call letter mailed by hand on 08-12-2026 (Insp_Lanarsy_SBPDCL-PO112.pdf, 58 lines, 7868 nos, 31958.9 kg black). No mail / reminders from the app.',
            createdById: user.id, createdByName: user.name,
            lines: { create: rows.map((r) => ({ markNo: r['BOM mark'] !== '–' ? r['BOM mark'] : `${r.drawing}/${r['drawing mark']}`, drawingNo: r.drawing, section: r.section, rmType: r._rm, lengthMm: r.length, unitWtKg: r._wt, bomQty: r['PO nos'], inspQty: r['offer nos'], inspKg: r['offer kg'] })) },
          },
          select: { id: true },
        });
        await tx.editLog.create({ data: { tableName: 'inspection_calls', recordId: c.id, fieldName: 'created', oldValue: null, newValue: `${CALL_NO} Lot 1 recorded as SENT (by hand 08-12-2026), ${rows.length} lines`, userName: user.name } as never });
        return c;
      });
      applied.push({ step: 'Inspection call', result: `${CALL_NO} recorded (#${call.id}), ${rows.length} lines, status Sent (by hand), ready 18-12-2026` });
    }
    // 1b. Sent copy = the letter PDF already on the order (mapped, not uploaded again).
    const callId = existing?.id ?? (await prisma.inspectionCall.findFirst({ where: { orderId: o.id, callNo: CALL_NO }, select: { id: true } }))?.id;
    if (callId && copy && copyCol[0]?.n) {
      await prisma.$executeRawUnsafe(`UPDATE inspection_calls SET sent_copy_key = $1, sent_copy_name = $2 WHERE id = $3::int AND sent_copy_key IS DISTINCT FROM $1`, copy.s3_key, copy.file_name, callId);
      await prisma.editLog.create({ data: { tableName: 'inspection_calls', recordId: callId, fieldName: 'sent_copy', oldValue: null, newValue: copy.file_name, userName: user.name } as never });
      applied.push({ step: 'Sent copy', result: `${copy.file_name} linked to ${CALL_NO}` });
    } else applied.push({ step: 'Sent copy', result: !copy ? 'letter file not found on the order' : !copyCol[0]?.n ? 'migration 20261214150000_inspection_call_sent_copy not applied – not linked' : 'call not found' });
    // 2. Priority 1, all stages, for every matched mark.
    const { setMarkPriority } = await import('@/modules/production/server/markPriority');
    for (const m of marks) {
      try {
        applied.push({ step: 'P1', mark: m, result: await setMarkPriority(o.id, { markNo: m, stage: '', priority: '1', reason: REASON }, user as never) });
      } catch (e) {
        applied.push({ step: 'P1', mark: m, result: `NOT set: ${(e as Error).message}` });
      }
    }
  }
  const unmatched = rows.filter((r) => r['BOM mark'] === '–').length;
  return {
    Summary: [
      { item: ctx.apply ? 'APPLIED – Priority 1, all stages' : 'DRY RUN – nothing written', value: `${o.po_number}` },
      { item: 'Lot 1 lines (call letter 08-12-2026)', value: `${LOT1.length} lines · ${LOT1.reduce((t, r) => t + r[5], 0)} nos · ${Math.round(rows.reduce((t, r) => t + r['offer kg'], 0) * 10) / 10} kg` },
      { item: 'Inspection call in the app', value: existing ? `${CALL_NO} already recorded – not changed` : `${CALL_NO} to record: Sent by hand 08-12-2026, ready 18-12-2026, no mail / reminders` },
      { item: 'Sent copy (letter on the order)', value: copy ? `${copy.file_name}${copyCol[0]?.n ? '' : ' – apply migration 20261214150000 first'}` : 'NOT found on the order' },
      { item: 'BOM marks matched → P1', value: marks.length },
      { item: 'Lines not matched (listed, not guessed)', value: unmatched },
    ],
    'Lot 1 lines': rows.map(({ _rm: _r, _wt: _w, ...r }) => r),
    ...(applied.length ? { Applied: applied } : {}),
  };
}
