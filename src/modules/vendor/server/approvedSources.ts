import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';

/** Approved sources / makes per section or material of one vendor (Satya 01-12-2026). */
export async function listApprovedSources(vendorId: number) {
  const rows = await prisma.vendorApprovedSource.findMany({ where: { vendorId }, orderBy: [{ active: 'desc' }, { material: 'asc' }, { id: 'asc' }] });
  return rows.map((r) => ({ id: r.id, material: r.material, makes: r.makes, remarks: r.remarks, active: r.active, updatedByName: r.updatedByName, updatedAt: r.updatedAt.toISOString() }));
}
export type ApprovedSourceView = Awaited<ReturnType<typeof listApprovedSources>>[number];

const clip = (v: unknown, n: number) => {
  const t = String(v ?? '').trim();
  return t ? t.slice(0, n) : null;
};

export async function addApprovedSource(vendorId: number, input: Record<string, unknown>, user: AuthUser) {
  const material = clip(input.material, 60)?.toUpperCase();
  const makes = clip(input.makes, 300);
  if (!material) throw new UserError('Section / material is required (e.g. ISA, ISMC, FLAT, PLATE, PIPE, ALL or a section like ISA50X50X5).');
  if (!makes) throw new UserError('Approved makes / sources are required (comma separated).');
  const v = await prisma.partyMaster.findUnique({ where: { id: vendorId }, select: { id: true } });
  if (!v) throw new UserError('Vendor not found.');
  const row = await prisma.vendorApprovedSource.create({ data: { vendorId, material, makes, remarks: clip(input.remarks, 300), updatedByName: user.name } });
  await prisma.editLog.create({ data: { tableName: 'vendor_approved_sources', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ vendorId, material, makes }), ...auditUser(user) } });
  return { id: row.id };
}

export async function setApprovedSourceActive(id: number, active: boolean, user: AuthUser) {
  const row = await prisma.vendorApprovedSource.findUnique({ where: { id } });
  if (!row) throw new UserError('Entry not found.');
  if (row.active === active) return { id };
  await prisma.vendorApprovedSource.update({ where: { id }, data: { active, updatedByName: user.name } });
  await prisma.editLog.create({ data: { tableName: 'vendor_approved_sources', recordId: id, fieldName: 'active', oldValue: String(row.active), newValue: String(active), ...auditUser(user) } });
  return { id };
}
