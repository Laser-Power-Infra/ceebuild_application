import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { FAB_OVERRIDE_KEY } from '@/lib/bom/fabOverride';
import { PRE_GALV_KEY } from '@/lib/bom/preGalv';

// Puja 16/17-12-2026, Bihar UA25Y-00013 (CEE-000330) pipe earthing, inspection call of 600 sets on 22-12-2026:
// "pipe GI hi aaya tha", "driling punching ghr pr hua h", "100 pcs ready made purchase hue h", bolts / washers bought.
// One-time data fix: HBN / PW / SW = Bought-out (rule 228 switch), PI = made from pre-galvanised GI pipe, and the 600 PI
// pieces (500 drilled here + 100 bought ready-made) accepted at the drilling stage on her statement. Checks first,
// skips what is already right, every change in edit_logs.

const PO = 'UA25Y-00013';
const BY = { id: 0, username: 'system', name: 'Puja Agarwal statement 16/17-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
const NOTE = 'Puja Agarwal 16/17-12-2026: GI pipe 40 NB bought galvanised (Utkarsh India Ltd); 500 pcs drilled / punched at Ceebuild + 100 pcs bought ready-made; checked, as per drawing, no ± deviation. Recorded by the system on her statement (not measured in the app).';

export async function biharPipeCall(): Promise<string[]> {
  const out: string[] = [];
  const audit = auditUser(BY);
  const order = await prisma.order.findFirst({ where: { poNumber: PO, orderType: { not: 'REWORK' } }, select: { id: true } }).catch(() => null)
    ?? (await prisma.order.findFirst({ where: { poNumber: PO }, select: { id: true } }));
  if (!order) return [`order ${PO} not found – nothing done`];
  const upload = await prisma.bomUpload.findFirst({ where: { orderId: order.id }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!upload) return [`order ${PO}: no BOM – nothing done`];
  const rows = await prisma.bomPiece.findMany({ where: { uploadId: upload.id }, select: { id: true, markNo: true, raw: true } });
  const set = async (marks: string[], key: string, value: unknown, label: string) => {
    let n = 0;
    for (const r of rows.filter((x) => marks.includes((x.markNo ?? '').trim().toUpperCase()))) {
      const raw = (r.raw && typeof r.raw === 'object' ? r.raw : {}) as Record<string, unknown>;
      if (raw[key] === value) continue;
      await prisma.$transaction([
        prisma.bomPiece.update({ where: { id: r.id }, data: { raw: { ...raw, [key]: value } as object } }),
        prisma.editLog.create({ data: { tableName: 'bom_pieces', recordId: r.id, fieldName: `raw.${key}`, oldValue: raw[key] === undefined ? null : String(raw[key]), newValue: `${String(value)} – ${label}`.slice(0, 1000), ...audit } }),
      ]);
      n++;
    }
    out.push(`${marks.join(' / ')}: ${label} on ${n} BOM row(s)`);
  };
  await set(['HBN', 'PW', 'SW'], FAB_OVERRIDE_KEY, 'BOUGHT_OUT', 'Bought-out (bolts / washers bought)');
  await set(['PI'], PRE_GALV_KEY, true, 'made from GI pipe bought galvanised');

  const acc = await prisma.stageInspection.aggregate({ where: { orderId: order.id, markNo: 'PI' }, _sum: { piecesAccepted: true } });
  const gap = 600 - (acc._sum.piecesAccepted ?? 0);
  if (gap > 0) {
    const si = await prisma.stageInspection.create({ data: { orderId: order.id, inspectionDate: new Date('2026-12-16T00:00:00Z'), stage: 'Drilling', markNo: 'PI', piecesOffered: gap, piecesAccepted: gap, piecesRejected: 0, inspector: 'Puja Agarwal (statement)', remarks: NOTE, createdByName: BY.name } });
    await prisma.editLog.create({ data: { tableName: 'stage_inspections', recordId: si.id, fieldName: 'created', oldValue: null, newValue: `${PO} · PI · Drilling · accepted ${gap} – ${NOTE}`.slice(0, 1000), ...audit } });
    out.push(`PI: ${gap} pcs accepted at drilling (stage inspection ${si.id})`);
  } else out.push('PI: 600 pcs already accepted – no stage inspection added');
  return out;
}
