import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { N8N_USER, callN8n, n8nConfigured } from '@/lib/n8n';
import { ORDER_DRIVE_FOLDERS, driveFolderRequest, isOutsideEdit } from '@/lib/orderExec/driveFolders';
import { boolSetting } from '@/lib/orderExec/settings';
import { execSettings, logEdit, txt } from './common';
import { moveEnquiryFoldersForOrder } from '@/modules/enquiry/server/meta';

export interface DriveFolderView {
  key: string;
  name: string;
  status: string;
  driveUrl: string | null;
  outsideEdit: boolean;
  lastSeenModifiedAt: string | null;
  lastModifiedBy: string | null;
}

export async function listDriveFolders(orderId: number): Promise<{ enabled: boolean; folders: DriveFolderView[] }> {
  const [rows, s] = await Promise.all([prisma.orderDriveFolder.findMany({ where: { orderId } }), execSettings()]);
  const by = new Map(rows.map((r) => [r.folderKey, r]));
  return {
    enabled: boolSetting(s, 'DRIVE_FOLDERS_ENABLED') && n8nConfigured(),
    folders: ORDER_DRIVE_FOLDERS.map((f) => {
      const r = by.get(f.key);
      return {
        key: f.key,
        name: r?.folderName ?? f.name,
        status: r?.status ?? 'PENDING',
        driveUrl: r?.driveUrl ?? null,
        outsideEdit: r?.outsideEdit ?? false,
        lastSeenModifiedAt: r?.lastSeenModifiedAt?.toISOString() ?? null,
        lastModifiedBy: r?.lastModifiedBy ?? null,
      };
    }),
  };
}

/**
 * Creates the 11 folder rows; when DRIVE_FOLDERS_ENABLED (default false) and n8n is set up, asks the
 * n8n "order-drive-folders" workflow to create them in Drive (it posts the ids back to
 * /api/n8n/order-drive-folders). Off = rows stay PENDING (listed, not created).
 */
export async function requestDriveFolders(orderId: number, user: AuthUser) {
  const o = await prisma.order.findUnique({ where: { id: orderId }, include: { docket: { select: { partyName: true } } } });
  if (!o) throw new UserError('Order not found.');
  for (const f of ORDER_DRIVE_FOLDERS)
    await prisma.orderDriveFolder.upsert({ where: { orderId_folderKey: { orderId, folderKey: f.key } }, create: { orderId, folderKey: f.key, folderName: f.name }, update: {} });
  const s = await execSettings();
  if (!boolSetting(s, 'DRIVE_FOLDERS_ENABLED')) return { requested: false, note: 'Drive folder creation is switched off (Execution settings DRIVE_FOLDERS_ENABLED) – folders listed only.' };
  if (!n8nConfigured()) return { requested: false, note: 'n8n is not set up on this server.' };
  await callN8n('order-drive-folders', driveFolderRequest({ orderId, poNumber: o.poNumber, docketNo: o.docketNo, client: o.client || o.docket.partyName }));
  await prisma.orderDriveFolder.updateMany({ where: { orderId, status: 'PENDING' }, data: { status: 'REQUESTED', updatedAt: new Date() } });
  await logEdit(user, 'order_drive_folders', orderId, 'status', 'PENDING', 'REQUESTED');
  return { requested: true, note: 'Requested from n8n – the links appear when Drive has created them.' };
}

export async function ackOutsideEdit(orderId: number, key: string, user: AuthUser) {
  const r = await prisma.orderDriveFolder.findUnique({ where: { orderId_folderKey: { orderId, folderKey: key } } });
  if (!r) throw new UserError('Folder not found.');
  await prisma.orderDriveFolder.update({ where: { id: r.id }, data: { outsideEdit: false, outsideEditAckBy: user.name, recordedModifiedAt: r.lastSeenModifiedAt ?? new Date(), updatedAt: new Date() } });
  await logEdit(user, 'order_drive_folders', r.id, 'outside_edit', true, false);
}

/** Records that the app itself wrote to a folder (so the change is not flagged as an outside edit). */
export async function recordAppWrite(orderId: number, key: string) {
  await prisma.orderDriveFolder.updateMany({ where: { orderId, folderKey: key }, data: { recordedModifiedAt: new Date() } });
}

/**
 * n8n callback. Body: { orderId, folders: [{ key, id?, url?, modifiedTime?, modifiedBy? }] }.
 * Creation posts ids / links; the periodic Drive watch posts modifiedTime – a change after the app's
 * last recorded write is flagged "edited outside the app".
 */
export async function applyDriveCallback(body: Record<string, unknown>) {
  const orderId = Number(body.orderId);
  if (!Number.isInteger(orderId) || orderId <= 0) throw new UserError('orderId missing.');
  const folders = Array.isArray(body.folders) ? (body.folders as Record<string, unknown>[]) : [];
  if (!folders.length) throw new UserError('folders missing.');
  let updated = 0;
  let flagged = 0;
  for (const f of folders) {
    const key = txt(f.key);
    const def = ORDER_DRIVE_FOLDERS.find((d) => d.key === key);
    if (!def) continue;
    const cur = await prisma.orderDriveFolder.upsert({ where: { orderId_folderKey: { orderId, folderKey: key } }, create: { orderId, folderKey: key, folderName: def.name }, update: {} });
    const seen = txt(f.modifiedTime) || null;
    const data: Record<string, unknown> = { updatedAt: new Date() };
    if (txt(f.id)) {
      data.driveFolderId = txt(f.id);
      data.status = 'CREATED';
      if (!cur.recordedModifiedAt) data.recordedModifiedAt = seen ? new Date(seen) : new Date();
    }
    if (txt(f.url)) data.driveUrl = txt(f.url);
    if (seen && !Number.isNaN(Date.parse(seen))) {
      data.lastSeenModifiedAt = new Date(seen);
      data.lastModifiedBy = txt(f.modifiedBy) || null;
      const recorded = (data.recordedModifiedAt as Date | undefined) ?? cur.recordedModifiedAt;
      if (isOutsideEdit(recorded?.toISOString() ?? null, seen)) {
        data.outsideEdit = true;
        flagged++;
      }
    }
    await prisma.orderDriveFolder.update({ where: { id: cur.id }, data: data as Prisma.OrderDriveFolderUpdateInput });
    await logEdit(N8N_USER, 'order_drive_folders', cur.id, 'n8n', null, JSON.stringify({ id: f.id ?? null, modifiedTime: seen }));
    updated++;
  }
  // Enquiry won (r3, Puja 01-12-2026 §1): its Drive folder moves under the order folder once that exists.
  await moveEnquiryFoldersForOrder(orderId).catch((e) => console.error('[enquiry drive move]', e));
  return { status: 'OK', updated, flagged };
}
