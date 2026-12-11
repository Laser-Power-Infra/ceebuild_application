import * as XLSX from 'xlsx';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSessionUser } from '@/lib/auth/server';

/**
 * Excel of an order's BOM (user 11-12-2026, button on the order's "Drawings & mapping" tab): the latest BOM upload of
 * the order, one row per BOM line as stored (mark, part no., section, length, qty, kg). No money.
 *   /api/orders/<orderId>/bom-export
 */
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const s = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser().catch(() => null);
  if (!user) return NextResponse.json({ error: 'Sign in to export the BOM' }, { status: 401 });
  const orderId = Number((await params).id);
  if (!Number.isInteger(orderId) || orderId <= 0) return NextResponse.json({ error: 'Invalid order id' }, { status: 400 });
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true, client: true } });
  if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
  const upload = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
  if (!upload)
    return new NextResponse('This order has no BOM yet.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  const pieces = await prisma.bomPiece.findMany({ where: { uploadId: upload.id }, orderBy: { rowNo: 'asc' } });

  // Rule 228: every row is exported with its scope (removed – not in PO scope / client supply / switched / scope check);
  // the total is the BOM weight without the removed rows.
  const head = ['Sl', 'Mark no.', 'Part no.', 'Drawing no.', 'Description', 'Section', 'Length (mm)', 'Qty / set', 'Sets', 'Total qty', 'kg/m', 'Unit wt (kg)', 'Total wt (kg)', 'Assembly', 'Supply hold', 'Issues', 'Scope', 'Scope reason'];
  const rows = pieces.map((p, i) => {
    const raw = (p.raw ?? {}) as Record<string, unknown>;
    return [
      i + 1,
      s(p.markNo),
      s(p.partNo),
      s(raw.approvedDrawingNo ?? raw.drawingNo ?? raw['Drawing No'] ?? raw['Drawing No.']),
      s(p.description),
      s(p.section),
      p.lengthMm,
      n(p.qtyPerSet),
      n(p.sets),
      n(p.totalQty),
      n(p.kgPerM),
      n(p.unitWtKg),
      n(p.totalWtKg),
      s(p.assemblyPrefix),
      p.supplyHold ? `On hold${p.supplyHoldReason ? ` – ${p.supplyHoldReason}` : ''}` : null,
      s(p.issues),
      [p.scopeRemoved ? 'Removed – not in PO scope' : p.clientSupply ? 'Client supply' : null, raw.fabOverride === 'FABRICATED' ? 'Switched to fabricated' : raw.fabOverride === 'BOUGHT_OUT' ? 'Switched to bought-out' : null, p.scopeCheck && !p.scopeRemoved ? p.scopeCheck : null].filter(Boolean).join(' · ') || null,
      s(p.scopeNote),
    ];
  });
  const totalKg = Math.round(pieces.filter((p) => !p.scopeRemoved).reduce((t, p) => t + (n(p.totalWtKg) ?? 0), 0) * 1000) / 1000;
  const now = new Date(Date.now() + 5.5 * 3600_000).toISOString();
  const title = [`BOM – PO ${order.poNumber}${order.client ? ` – ${order.client}` : ''} (BOM #${upload.id}, ${upload.status ?? '–'}) – as of ${now.slice(0, 10).split('-').reverse().join('-')}`];
  const aoa = [title, head, ...rows, [], ['', '', '', '', '', '', '', '', '', '', '', 'Total', totalKg]];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = head.map((h, k) => ({ wch: k === 4 ? 40 : k === 3 ? 22 : k === 15 ? 40 : Math.max(8, h.length + 2) }));
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 1, c: 0 }, e: { r: Math.max(1, rows.length + 1), c: head.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'BOM');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const file = `BOM_${order.poNumber.replace(/[^A-Za-z0-9._-]+/g, '_')}_${now.slice(0, 10)}.xlsx`;
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${file}"`,
      'Cache-Control': 'no-store',
    },
  });
}
