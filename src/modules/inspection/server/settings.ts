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

/** Puja's mobile for LCC notices: the Satya setting the inspection trigger already reads (fix 21, 06-12-2026). */
const LCC_MOBILE_KEY = 'PUJA_NOTICE_MOBILE';
const MOBILE_RE = /^[+\d][\d\s-]{6,}$/;

/** Inspection call defaults (single row id = 1; created by the migration, re-created if missing). */
export async function getInspectionSettings(): Promise<InspectionSettingsValues> {
  const [row, lcc] = await Promise.all([prisma.inspectionSettings.findUnique({ where: { id: 1 } }), prisma.satyaSetting.findUnique({ where: { key: LCC_MOBILE_KEY } }).catch(() => null)]);
  const last = { no: row?.lastCallNo ?? 0, fy: row?.lastCallFy ?? null };
  return {
    contactPerson: row?.contactPerson ?? null,
    contactMobile: row?.contactMobile ?? null,
    lccNoticeMobile: lcc?.value?.trim() || null,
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
    if (data.contactMobile && !MOBILE_RE.test(data.contactMobile)) throw new UserError('Mobile should be digits (spaces / + / - allowed).');
  }
  let lccMobile: string | null | undefined;
  if ('lccNoticeMobile' in input) {
    lccMobile = s(input.lccNoticeMobile, 40);
    if (lccMobile && !MOBILE_RE.test(lccMobile)) throw new UserError("Puja's mobile (LCC notices) should be digits (spaces / + / - allowed).");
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
    if (lccMobile !== undefined && (lccMobile ?? '') !== (before.lccNoticeMobile ?? '')) {
      await tx.satyaSetting.upsert({
        where: { key: LCC_MOBILE_KEY },
        create: { key: LCC_MOBILE_KEY, value: lccMobile ?? '', label: 'Puja mobile (LCC notices, WhatsApp)', pendingInput: !lccMobile, updatedByName: user.name },
        update: { value: lccMobile ?? '', pendingInput: !lccMobile, updatedByName: user.name, updatedAt: new Date() },
      });
      await tx.editLog.create({ data: { tableName: 'satya_settings', recordId: 0, fieldName: LCC_MOBILE_KEY, oldValue: before.lccNoticeMobile, newValue: lccMobile, ...auditUser(user) } });
    }
    const changes = (Object.keys(data) as (keyof typeof data)[]).filter((k) => String(before[k] ?? '') !== String(data[k] ?? ''));
    if (changes.length) {
      await tx.editLog.createMany({
        data: changes.map((k) => ({ tableName: 'inspection_settings', recordId: 1, fieldName: k, oldValue: before[k] === null ? null : String(before[k]), newValue: data[k] === null ? null : String(data[k]), ...auditUser(user) })),
      });
    }
  });
  return getInspectionSettings();
}
