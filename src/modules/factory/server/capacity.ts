import 'server-only';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { requestSummary } from '@/lib/approvalRequests';
import { bandLabel } from '@/lib/factory/maintenance';
import { logEdit, numOf, obj, optNum, reqNum, str } from '@/modules/registers/server/parse';

// Machine capacity master by section band (spec 7B): Satya proposes, Puja approves through the existing
// approval_requests (type MACHINE_CAPACITY). The band stays PROPOSED until approved; approval supersedes the
// band it replaces. Machines themselves stay in `machines` (no second machine table).

const label = (b: { sectionFamily: string; sizeFromMm: unknown; sizeToMm: unknown; thicknessMaxMm: unknown }) =>
  bandLabel({ sectionFamily: b.sectionFamily, sizeFromMm: numOf(b.sizeFromMm as never), sizeToMm: numOf(b.sizeToMm as never), thicknessMaxMm: numOf(b.thicknessMaxMm as never) });

export async function listCapacityBands() {
  const [machines, bands] = await Promise.all([
    prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, name: true, operation: true, capacityQty: true, capacityUnit: true, capacity: true } }),
    prisma.machineCapacityBand.findMany({ where: { deletedAt: null }, orderBy: [{ machineId: 'asc' }, { sectionFamily: 'asc' }, { sizeFromMm: 'asc' }, { id: 'desc' }] }),
  ]);
  return {
    machines: machines.map((m) => ({ id: m.id, code: m.code, name: m.name, operation: m.operation, capacity: m.capacityQty ? `${numOf(m.capacityQty)} ${m.capacityUnit ?? ''}`.trim() : (m.capacity ?? null) })),
    bands: bands.map((b) => ({
      id: b.id,
      machineId: b.machineId,
      sectionFamily: b.sectionFamily,
      sizeFromMm: numOf(b.sizeFromMm),
      sizeToMm: numOf(b.sizeToMm),
      thicknessMaxMm: numOf(b.thicknessMaxMm),
      band: label(b),
      capacityQty: numOf(b.capacityQty)!,
      capacityUnit: b.capacityUnit,
      status: b.status,
      replacesId: b.replacesId,
      approvalRequestId: b.approvalRequestId,
      remarks: b.remarks,
      proposedByName: b.proposedByName,
      proposedAt: b.proposedAt.toISOString(),
      approvedByName: b.approvedByName,
      approvedAt: b.approvedAt?.toISOString() ?? null,
    })),
  };
}

/**
 * Propose a band (new, or a change of an ACTIVE band via replacesId). Creates the approval request for Puja.
 * An Admin's own proposal is applied at once (she is the approver), still recorded as a request.
 */
export async function proposeCapacityBand(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const machineId = reqNum(i.machineId, 'Machine', { min: 1 });
  const sectionFamily = String(i.sectionFamily ?? '').trim().toUpperCase().slice(0, 30);
  if (!sectionFamily) throw new UserError('Section family is required (ISA, ISMC, FLAT, ROUND, PLATE … or ALL).');
  const sizeFromMm = optNum(i.sizeFromMm, 'Size from (mm)', { max: 5000 });
  const sizeToMm = optNum(i.sizeToMm, 'Size to (mm)', { max: 5000 });
  if (sizeFromMm !== null && sizeToMm !== null && sizeToMm < sizeFromMm) throw new UserError('"Size to" is below "size from".');
  const thicknessMaxMm = optNum(i.thicknessMaxMm, 'Max thickness (mm)', { max: 500 });
  const capacityQty = reqNum(i.capacityQty, 'Capacity', { min: 0.001, max: 1e9 });
  const capacityUnit = str(i.capacityUnit, 40);
  if (!capacityUnit) throw new UserError('Capacity unit is required (kg/shift, pcs/hour, holes/hour …).');
  const reason = str(i.reason, 1000) ?? '';
  if (reason.length < 5) throw new UserError('Give the reason / basis (5+ characters), e.g. measured output.');
  const replacesId = i.replacesId ? Number(i.replacesId) : null;

  const created = await prisma.$transaction(async (tx) => {
    const m = await tx.machine.findUnique({ where: { id: machineId }, select: { code: true } });
    if (!m) throw new UserError('Machine not found.');
    let previous: string | null = null;
    if (replacesId) {
      const old = await tx.machineCapacityBand.findUnique({ where: { id: replacesId } });
      if (!old || old.machineId !== machineId || old.status !== 'ACTIVE') throw new UserError('The band to change is not an active band of this machine.');
      previous = `${numOf(old.capacityQty)} ${old.capacityUnit}`;
    }
    const band = await tx.machineCapacityBand.create({
      data: { machineId, sectionFamily, sizeFromMm, sizeToMm, thicknessMaxMm, capacityQty, capacityUnit, replacesId, remarks: reason, proposedByName: user.name },
    });
    const payload = { bandId: band.id, machine: m.code, band: label(band), capacity: `${capacityQty} ${capacityUnit}`, previous };
    const req = await tx.approvalRequest.create({
      data: { type: 'MACHINE_CAPACITY', refTable: 'machine_capacity_bands', refId: band.id, summary: requestSummary('MACHINE_CAPACITY', payload), payload: payload as Prisma.InputJsonValue, reason, requestedById: user.id, requestedByName: user.name },
    });
    await tx.machineCapacityBand.update({ where: { id: band.id }, data: { approvalRequestId: req.id } });
    await logEdit(tx, user, 'machine_capacity_bands', band.id, 'PROPOSED', null, payload);
    await tx.editLog.create({ data: { tableName: 'approval_requests', recordId: req.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ type: 'MACHINE_CAPACITY', ...payload }), ...auditUser(user) } });
    return { bandId: band.id, requestId: req.id };
  });
  return created;
}

/** Applied by the approval request (Admin approve): band ACTIVE, replaced band SUPERSEDED. */
export async function applyCapacityBand(bandId: number, admin: AuthUser): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const b = await tx.machineCapacityBand.findUnique({ where: { id: bandId } });
    if (!b || b.deletedAt) throw new UserError('Proposed band not found.');
    if (b.status !== 'PROPOSED') throw new UserError(`Band is ${b.status.toLowerCase()}, not proposed.`);
    if (b.replacesId) {
      await tx.machineCapacityBand.updateMany({ where: { id: b.replacesId, status: 'ACTIVE' }, data: { status: 'SUPERSEDED' } });
      await logEdit(tx, admin, 'machine_capacity_bands', b.replacesId, 'status', 'ACTIVE', `SUPERSEDED by #${b.id}`);
    }
    await tx.machineCapacityBand.update({ where: { id: b.id }, data: { status: 'ACTIVE', approvedByName: admin.name, approvedAt: new Date() } });
    await logEdit(tx, admin, 'machine_capacity_bands', b.id, 'status', 'PROPOSED', 'ACTIVE');
    return `Capacity band active: ${label(b)} = ${numOf(b.capacityQty)} ${b.capacityUnit}.`;
  });
}

/** Approval request rejected / withdrawn: band REJECTED. */
export async function rejectCapacityBand(bandId: number, user: AuthUser) {
  await prisma.$transaction(async (tx) => {
    const b = await tx.machineCapacityBand.findUnique({ where: { id: bandId } });
    if (!b || b.status !== 'PROPOSED') return;
    await tx.machineCapacityBand.update({ where: { id: bandId }, data: { status: 'REJECTED' } });
    await logEdit(tx, user, 'machine_capacity_bands', bandId, 'status', 'PROPOSED', 'REJECTED');
  });
}

/** Soft delete of an active band (Admin): kept with deleted_at. */
export async function deleteCapacityBand(id: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const b = await tx.machineCapacityBand.findUnique({ where: { id } });
    if (!b || b.deletedAt) throw new UserError('Band not found.');
    await tx.machineCapacityBand.update({ where: { id }, data: { deletedAt: new Date() } });
    await logEdit(tx, user, 'machine_capacity_bands', id, 'DELETED', { status: b.status, band: label(b) }, null);
    return { id };
  });
}
