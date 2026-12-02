import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { N8N_USER, callN8n, n8nConfigured } from '@/lib/n8n';
import { createPayload, decideCreate, decideMove, movePayload, parseCallback, runDrive } from '@/lib/enquiry/driveFolder';
import { orderFolderName } from '@/lib/orderExec/driveFolders';
import { itemSettings } from '@/modules/itemMaster/server/items';

// Per enquiry (Puja 01-12-2026 §1): state (district / site) read from the enquiry and editable, end client,
// and the Drive folder (anyone with link – editor) moved under the order folder when won.

const t = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max) || null;

async function log(user: AuthUser | typeof N8N_USER, id: number, field: string, oldValue: unknown, newValue: unknown) {
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));
  if (s(oldValue) === s(newValue)) return;
  await prisma.editLog.create({ data: { tableName: 'enquiry_meta', recordId: id, fieldName: field, oldValue: s(oldValue), newValue: s(newValue), ...auditUser(user as AuthUser) } });
}

export async function enquiryMetaMap(intakeIds: number[]) {
  if (!intakeIds.length) return new Map<number, Awaited<ReturnType<typeof prisma.enquiryMeta.findMany>>[number]>();
  const rows = await prisma.enquiryMeta.findMany({ where: { intakeId: { in: intakeIds } } });
  return new Map(rows.map((r) => [r.intakeId, r]));
}

/** Edits the enquiry's state / district / end client (the docket's billing state is not touched). */
export async function setEnquiryPlace(intakeId: number, input: Record<string, unknown>, user: AuthUser) {
  const intake = await prisma.enquiryIntake.findUnique({ where: { id: intakeId }, select: { id: true } });
  if (!intake) throw new UserError('Enquiry not found.');
  const old = await prisma.enquiryMeta.findUnique({ where: { intakeId } });
  const data = { stateName: t(input.state, 100), district: t(input.district, 100), endClient: t(input.endClient, 200), stateEditedBy: user.name, updatedAt: new Date() };
  const row = await prisma.enquiryMeta.upsert({ where: { intakeId }, create: { intakeId, ...data }, update: data });
  await log(user, row.id, 'place', old ? { state: old.stateName, district: old.district, endClient: old.endClient } : null, { state: data.stateName, district: data.district, endClient: data.endClient });
}

/** Asks n8n to create the enquiry's Drive folder (only when switched on in enquiry_item_settings). */
export async function requestEnquiryFolder(intakeId: number, user: AuthUser) {
  const intake = await prisma.enquiryIntake.findUnique({ where: { id: intakeId } });
  if (!intake) throw new UserError('Enquiry not found.');
  const [s, meta] = await Promise.all([itemSettings(), prisma.enquiryMeta.findUnique({ where: { intakeId } })]);
  const d = decideCreate({ enabled: s.enquiryDriveEnabled, n8n: n8nConfigured(), status: meta?.driveStatus ?? 'NONE' });
  const r = await runDrive(d, createPayload({ intakeId, docketNo: intake.docketNo, enquiryNo: intake.enquiryNo, party: intake.partyName }, s.enquiryDriveRoot), callN8n);
  if (r.send) {
    const row = await prisma.enquiryMeta.upsert({ where: { intakeId }, create: { intakeId, driveStatus: r.status, driveNote: r.note }, update: { driveStatus: r.status, driveNote: r.note, updatedAt: new Date() } });
    await log(user, row.id, 'drive_status', meta?.driveStatus ?? 'NONE', r.status);
  }
  return { requested: r.send, note: r.note };
}

/**
 * Moves the Drive folders of the enquiries behind an order under the order's folder (won). Called when the
 * order folders are created (n8n callback) and from the enquiry row; does nothing while Drive is off.
 */
export async function moveEnquiryFoldersForOrder(orderId: number) {
  const o = await prisma.order.findUnique({ where: { id: orderId }, include: { docket: { select: { partyName: true } } } });
  if (!o) return { moved: 0 };
  const [s, sub, intakes] = await Promise.all([
    itemSettings(),
    prisma.orderDriveFolder.findFirst({ where: { orderId, driveFolderId: { not: null } }, select: { driveFolderId: true } }),
    prisma.enquiryIntake.findMany({ where: { docketId: o.docketId }, select: { id: true } }),
  ]);
  let moved = 0;
  for (const i of intakes) {
    const meta = await prisma.enquiryMeta.findUnique({ where: { intakeId: i.id } });
    if (!meta) continue;
    const d = decideMove({ enabled: s.enquiryDriveEnabled, n8n: n8nConfigured(), status: meta.driveStatus, folderId: meta.driveFolderId, orderSubFolderId: sub?.driveFolderId ?? null });
    const r = await runDrive(
      d,
      d.send ? movePayload({ intakeId: i.id, folderId: meta.driveFolderId!, orderId, orderSubFolderId: sub!.driveFolderId!, orderParentName: orderFolderName({ poNumber: o.poNumber, docketNo: o.docketNo, client: o.client || o.docket.partyName }) }) : null,
      callN8n,
    );
    if (!r.send) continue;
    await prisma.enquiryMeta.update({ where: { id: meta.id }, data: { driveStatus: r.status, driveOrderId: orderId, driveNote: r.note, updatedAt: new Date() } });
    await log(N8N_USER, meta.id, 'drive_status', meta.driveStatus, r.status);
    moved++;
  }
  return { moved };
}

/** Manual "Move under order folder" on a won enquiry. */
export async function moveEnquiryFolder(intakeId: number) {
  const intake = await prisma.enquiryIntake.findUnique({ where: { id: intakeId }, select: { docketId: true } });
  if (!intake?.docketId) throw new UserError('The enquiry has no docket.');
  const order = await prisma.order.findFirst({ where: { docketId: intake.docketId }, orderBy: { id: 'asc' }, select: { id: true } });
  if (!order) throw new UserError('No order yet – the folder moves when the enquiry is won.');
  return moveEnquiryFoldersForOrder(order.id);
}

/** n8n callback: { intakeId, action: "create" | "move", id?, url?, error? }. */
export async function applyEnquiryDriveCallback(body: Record<string, unknown>) {
  let p: ReturnType<typeof parseCallback>;
  try {
    p = parseCallback(body);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  const intake = await prisma.enquiryIntake.findUnique({ where: { id: p.intakeId }, select: { id: true } });
  if (!intake) throw new UserError('Enquiry not found.');
  const old = await prisma.enquiryMeta.findUnique({ where: { intakeId: p.intakeId } });
  const data = {
    driveStatus: p.status,
    ...(p.folderId ? { driveFolderId: p.folderId } : {}),
    ...(p.url ? { driveUrl: p.url } : {}),
    driveNote: p.error ? `n8n: ${p.error}` : null,
    updatedAt: new Date(),
  };
  const row = await prisma.enquiryMeta.upsert({ where: { intakeId: p.intakeId }, create: { intakeId: p.intakeId, ...data }, update: data });
  await log(N8N_USER, row.id, 'drive', old ? { status: old.driveStatus, id: old.driveFolderId } : null, { status: p.status, id: p.folderId, error: p.error });
  return { status: 'OK', driveStatus: p.status };
}
