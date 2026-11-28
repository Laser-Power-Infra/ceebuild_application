import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { DEFAULT_PLACE, fyOf, nextCallNo } from '@/lib/inspection/core';
import type { InspectionSettingsValues } from '../types';

/** Today in India (yyyy-mm-dd). */
export function todayIst(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

/** Inspection call defaults (single row id = 1; created by the migration, re-created if missing). */
export async function getInspectionSettings(): Promise<InspectionSettingsValues> {
  const row = await prisma.inspectionSettings.findUnique({ where: { id: 1 } });
  const last = { no: row?.lastCallNo ?? 0, fy: row?.lastCallFy ?? null };
  return {
    contactPerson: row?.contactPerson ?? null,
    contactMobile: row?.contactMobile ?? null,
    place: row?.place?.trim() || DEFAULT_PLACE,
    lastCallNo: last.no,
    lastCallFy: last.fy,
    defaultLeadDays: row?.defaultLeadDays ?? 10,
    nextCallNo: nextCallNo(last, new Date(`${todayIst()}T00:00:00Z`)).callNo,
    updatedByName: row?.updatedByName ?? null,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

const s = (v: unknown, max = 300) => {
  const t = String(v ?? '').trim();
  return t ? t.slice(0, max) : null;
};

/** Admin-only; every changed value goes to the audit log. */
export async function updateInspectionSettings(input: Record<string, unknown>, user: AuthUser): Promise<InspectionSettingsValues> {
  const data: { contactPerson?: string | null; contactMobile?: string | null; place?: string | null; lastCallNo?: number; lastCallFy?: string | null; defaultLeadDays?: number } = {};
  if ('contactPerson' in input) data.contactPerson = s(input.contactPerson, 100);
  if ('contactMobile' in input) {
    data.contactMobile = s(input.contactMobile, 40);
    if (data.contactMobile && !/^[+\d][\d\s-]{6,}$/.test(data.contactMobile)) throw new UserError('Mobile should be digits (spaces / + / - allowed).');
  }
  if ('place' in input) data.place = s(input.place, 300);
  if ('lastCallNo' in input) {
    const n = Number(input.lastCallNo);
    if (!Number.isInteger(n) || n < 0 || n > 9999) throw new UserError('Last CCPL no must be a whole number from 0 to 9999.');
    data.lastCallNo = n;
  }
  if ('lastCallFy' in input) {
    const fy = s(input.lastCallFy, 7);
    if (fy && !/^\d{4}-\d{2}$/.test(fy)) throw new UserError(`FY must look like ${fyOf(new Date())}.`);
    data.lastCallFy = fy;
  }
  if ('defaultLeadDays' in input) {
    const n = Number(input.defaultLeadDays);
    if (!Number.isInteger(n) || n < 0 || n > 90) throw new UserError('Default lead days must be a whole number from 0 to 90.');
    data.defaultLeadDays = n;
  }
  const before = await getInspectionSettings();
  await prisma.$transaction(async (tx) => {
    await tx.inspectionSettings.upsert({ where: { id: 1 }, create: { id: 1, ...data, updatedByName: user.name }, update: { ...data, updatedByName: user.name } });
    const changes = (Object.keys(data) as (keyof typeof data)[]).filter((k) => String(before[k] ?? '') !== String(data[k] ?? ''));
    if (changes.length) {
      await tx.editLog.createMany({
        data: changes.map((k) => ({ tableName: 'inspection_settings', recordId: 1, fieldName: k, oldValue: before[k] === null ? null : String(before[k]), newValue: data[k] === null ? null : String(data[k]), ...auditUser(user) })),
      });
    }
  });
  return getInspectionSettings();
}
