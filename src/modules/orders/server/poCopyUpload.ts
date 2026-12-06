import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { archiveFile, s3Configured } from '@/lib/s3';

/**
 * Upload slot for the client's PO copy (Puja 06-12-2026: supply-history orders "PO copy pending – upload gradually").
 * The file is stored as the order's PO document; the "PO copy pending" flag clears. Logged in edit_logs.
 */
export async function uploadPoCopy(orderId: number, file: { name: string; type: string; buffer: Buffer } | null, user: AuthUser): Promise<string> {
  if (!file) throw new UserError('Choose the PO copy file.');
  if (file.buffer.length > 20 * 1024 * 1024) throw new UserError('The PO copy is larger than 20 MB.');
  if (!s3Configured) throw new UserError('File storage (S3) is not configured on this server.');
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, poNumber: true } });
  if (!order) throw new UserError('Order not found.');
  const s3Key = await archiveFile(`orders/${orderId}/po`, file.name, file.buffer, file.type);
  const doc = await prisma.orderDocument.create({ data: { orderId, kind: 'PO', fileName: file.name.slice(0, 300), s3Key, mimeType: file.type || null, sizeBytes: file.buffer.length, source: 'UPLOAD', uploadedByName: user.name } });
  await prisma.$executeRaw`UPDATE order_supply_history SET po_copy_pending = false WHERE order_id = ${orderId}`.catch(() => 0);
  await prisma.editLog.create({ data: { tableName: 'order_documents', recordId: doc.id, fieldName: 'PO_COPY', oldValue: null, newValue: JSON.stringify({ order: order.poNumber, file: file.name, how: 'uploaded on the order page' }), ...auditUser(user) } });
  return `PO copy ${file.name} attached to PO ${order.poNumber}.`;
}
