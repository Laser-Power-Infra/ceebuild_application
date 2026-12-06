import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import type { AwaySettings, MatrixRow } from '@/lib/controls/approvals';

/** approval_settings row 1 as plain values (defaults when the migration is not applied yet). */
export interface ControlSettings extends AwaySettings {
  awayNote: string | null;
  escalationWhatsappOn: boolean;
  tokenTtlHours: number;
  poSplitWindowDays: number;
  backdateFlagDays: number;
  leakageReasonWd: number;
  pendingInputReminderDays: number;
  pendingInputWhatsappOn: boolean;
  syncAlertWhatsappOn: boolean;
  syncAlertPhones: string | null;
  updatedByName: string | null;
}

export const DEFAULT_CONTROL_SETTINGS: ControlSettings = {
  pujaAway: false,
  awayFrom: null,
  awayTo: null,
  awayDelegateName: 'Deepakji',
  awayDelegateUserId: null,
  awayDelegatePhone: null,
  awayNote: null,
  escalationWhatsappOn: false,
  tokenTtlHours: 72,
  poSplitWindowDays: 7,
  backdateFlagDays: 2,
  leakageReasonWd: 2,
  pendingInputReminderDays: 3,
  pendingInputWhatsappOn: false,
  syncAlertWhatsappOn: false,
  syncAlertPhones: null,
  updatedByName: null,
};

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export async function loadControlSettings(): Promise<ControlSettings> {
  const r = await prisma.approvalSettings.findUnique({ where: { id: 1 } }).catch(() => null);
  if (!r) return DEFAULT_CONTROL_SETTINGS;
  return {
    pujaAway: r.pujaAway,
    awayFrom: ymd(r.awayFrom),
    awayTo: ymd(r.awayTo),
    awayDelegateName: r.awayDelegateName,
    awayDelegateUserId: r.awayDelegateUserId,
    awayDelegatePhone: r.awayDelegatePhone,
    awayNote: r.awayNote,
    escalationWhatsappOn: r.escalationWhatsappOn,
    tokenTtlHours: r.tokenTtlHours,
    poSplitWindowDays: r.poSplitWindowDays,
    backdateFlagDays: r.backdateFlagDays,
    leakageReasonWd: r.leakageReasonWd,
    pendingInputReminderDays: r.pendingInputReminderDays,
    pendingInputWhatsappOn: r.pendingInputWhatsappOn,
    syncAlertWhatsappOn: r.syncAlertWhatsappOn,
    syncAlertPhones: r.syncAlertPhones,
    updatedByName: r.updatedByName,
  };
}

const INT_FIELDS = ['tokenTtlHours', 'poSplitWindowDays', 'backdateFlagDays', 'leakageReasonWd', 'pendingInputReminderDays'] as const;
const BOOL_FIELDS = ['pujaAway', 'escalationWhatsappOn', 'pendingInputWhatsappOn', 'syncAlertWhatsappOn'] as const;
const TEXT_FIELDS = ['awayDelegateName', 'awayDelegatePhone', 'awayNote', 'syncAlertPhones'] as const;
const DATE_FIELDS = ['awayFrom', 'awayTo'] as const;

/** Admin: save the control settings (Puja away, switches, defaults). Every changed field in edit_logs. */
export async function saveControlSettings(input: Record<string, unknown>, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can change these settings.');
  const before = await loadControlSettings();
  const data: Record<string, unknown> = {};
  for (const k of INT_FIELDS) {
    if (!(k in input)) continue;
    const n = Number(input[k]);
    if (!Number.isInteger(n) || n < 0 || n > 10000) throw new UserError(`${k}: whole number 0–10000.`);
    data[k] = n;
  }
  for (const k of BOOL_FIELDS) if (k in input) data[k] = input[k] === true || input[k] === 'on' || input[k] === 'true';
  for (const k of TEXT_FIELDS) if (k in input) data[k] = String(input[k] ?? '').trim().slice(0, 300) || null;
  for (const k of DATE_FIELDS) {
    if (!(k in input)) continue;
    const s = String(input[k] ?? '').trim();
    if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new UserError('Dates as yyyy-mm-dd.');
    data[k] = s ? new Date(`${s}T00:00:00Z`) : null;
  }
  if ('awayDelegateUserId' in input) {
    const n = Number(input.awayDelegateUserId);
    data.awayDelegateUserId = Number.isInteger(n) && n > 0 ? n : null;
  }
  await prisma.approvalSettings.upsert({ where: { id: 1 }, create: { id: 1, ...data, updatedByName: user.name }, update: { ...data, updatedByName: user.name, updatedAt: new Date() } });
  const b = before as unknown as Record<string, unknown>;
  const logs = Object.entries(data)
    .map(([k, v]) => [k, b[k] === null || b[k] === undefined ? null : String(b[k]), v instanceof Date ? v.toISOString().slice(0, 10) : v === null ? null : String(v)] as const)
    .filter(([, o, n]) => o !== n);
  if (logs.length) await prisma.editLog.createMany({ data: logs.map(([k, o, n]) => ({ tableName: 'approval_settings', recordId: 1, fieldName: k, oldValue: o, newValue: n, ...auditUser(user) })) });
  return { changed: logs.length };
}

// ---------------------------------------------------------------- approval matrix

export async function loadMatrix(): Promise<MatrixRow[]> {
  const rows = await prisma.approvalMatrix.findMany({ orderBy: [{ sort: 'asc' }, { id: 'asc' }] }).catch(() => []);
  return rows.map((r) => ({
    id: r.id,
    approvalType: r.approvalType,
    label: r.label,
    valueLimit: r.valueLimit === null ? null : Number(r.valueLimit),
    approverName: r.approverName,
    approverUserId: r.approverUserId,
    approverPhone: r.approverPhone,
    backupName: r.backupName,
    backupUserId: r.backupUserId,
    backupPhone: r.backupPhone,
    escalationHours: r.escalationHours,
    pendingInput: r.pendingInput,
    active: r.active,
  }));
}

const MATRIX_TEXT = ['approvalType', 'label', 'approverName', 'approverPhone', 'backupName', 'backupPhone', 'pendingInput'] as const;

/** Admin: create (id null) or update an approval-matrix row. Changes in edit_logs. */
export async function saveMatrixRow(id: number | null, input: Record<string, unknown>, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can change the approval matrix.');
  const data: Record<string, unknown> = {};
  for (const k of MATRIX_TEXT) if (k in input) data[k] = String(input[k] ?? '').trim().slice(0, 300) || null;
  if ('approvalType' in data) {
    const t = String(data.approvalType ?? '').toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    if (!t) throw new UserError('Give the approval type (e.g. PO).');
    data.approvalType = t;
  }
  if ('label' in data && !data.label) throw new UserError('Give a label.');
  if ('valueLimit' in input) {
    const s = String(input.valueLimit ?? '').replace(/,/g, '').trim();
    const n = Number(s);
    if (s && (!Number.isFinite(n) || n < 0)) throw new UserError('Value limit: a Rs amount, or empty for no limit.');
    data.valueLimit = s ? n : null;
  }
  for (const k of ['approverUserId', 'backupUserId'] as const) {
    if (!(k in input)) continue;
    const n = Number(input[k]);
    data[k] = Number.isInteger(n) && n > 0 ? n : null;
  }
  if ('escalationHours' in input) {
    const n = Number(input.escalationHours);
    if (!Number.isInteger(n) || n < 1 || n > 720) throw new UserError('Escalation hours: 1–720.');
    data.escalationHours = n;
  }
  if ('active' in input) data.active = input.active === true || input.active === 'on' || input.active === 'true';
  if ('sort' in input) data.sort = Number(input.sort) || 0;
  if (id === null) {
    if (!data.approvalType || !data.label) throw new UserError('Type and label are needed.');
    const r = await prisma.approvalMatrix.create({ data: { ...(data as { approvalType: string; label: string }), updatedByName: user.name } });
    await prisma.editLog.create({ data: { tableName: 'approval_matrix', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify(data), ...auditUser(user) } });
    return { id: r.id };
  }
  const before = await prisma.approvalMatrix.findUnique({ where: { id } });
  if (!before) throw new UserError('Row not found.');
  await prisma.approvalMatrix.update({ where: { id }, data: { ...data, updatedByName: user.name, updatedAt: new Date() } });
  const b = before as unknown as Record<string, unknown>;
  const logs = Object.entries(data)
    .map(([k, v]) => [k, b[k] === null || b[k] === undefined ? null : String(b[k]), v === null ? null : String(v)] as const)
    .filter(([, o, n]) => o !== n);
  if (logs.length) await prisma.editLog.createMany({ data: logs.map(([k, o, n]) => ({ tableName: 'approval_matrix', recordId: id, fieldName: k, oldValue: o, newValue: n, ...auditUser(user) })) });
  return { id };
}

/** Active users for approver pickers. */
export async function approverUsers() {
  return prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true, role: true }, orderBy: { name: 'asc' } }).catch(() => []);
}
