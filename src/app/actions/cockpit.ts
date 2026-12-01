'use server';

import { toId, write, UserError, auditUser } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { prisma } from '@/lib/prisma';
import { saveCockpitSettings } from '@/modules/cockpit/server/settings';

const CHANNELS = ['MAIL', 'WHATSAPP', 'CALL', 'OTHER'];

/** "Follow up" on a cockpit follow-up line: logs the date (the mail / WhatsApp draft opens in the browser). */
export async function logFollowUpAction(input: { itemKey: unknown; orderId?: unknown; who?: unknown; what?: unknown; channel?: unknown; note?: unknown }) {
  return write(async (user) => {
    const itemKey = String(input.itemKey ?? '').trim().slice(0, 200);
    if (!itemKey) throw new UserError('Follow-up item missing');
    const channel = CHANNELS.includes(String(input.channel)) ? String(input.channel) : 'MAIL';
    const orderId = input.orderId === null || input.orderId === undefined || input.orderId === '' ? null : toId(input.orderId, 'order');
    const row = await prisma.cockpitFollowupLog.create({
      data: {
        itemKey,
        orderId,
        who: input.who ? String(input.who).slice(0, 200) : null,
        what: input.what ? String(input.what).slice(0, 500) : null,
        channel,
        note: input.note ? String(input.note).slice(0, 1000) : null,
        byName: user.name,
      },
    });
    await prisma.editLog.create({
      data: { tableName: 'cockpit_followup_log', recordId: row.id, fieldName: 'follow_up', oldValue: null, newValue: `${channel} ${itemKey}`, ...auditUser(user) },
    });
    return { id: row.id, at: row.followedUpAt.toISOString() };
  });
}

/** Supplier's promised date for an issued indent's RM (forecast RM stage). */
export async function setRmPromisedDateAction(indentId: unknown, date: unknown) {
  return write(async (user) => {
    const id = toId(indentId, 'indent');
    const s = String(date ?? '').trim();
    if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new UserError('Enter the date as yyyy-mm-dd');
    const before = await prisma.rmIndent.findUnique({ where: { id }, select: { supplierPromisedDate: true } });
    if (!before) throw new UserError('Indent not found');
    const value = s ? new Date(`${s}T00:00:00Z`) : null;
    await prisma.$transaction([
      prisma.rmIndent.update({ where: { id }, data: { supplierPromisedDate: value } }),
      prisma.editLog.create({
        data: {
          tableName: 'rm_indents',
          recordId: id,
          fieldName: 'supplier_promised_date',
          oldValue: before.supplierPromisedDate ? before.supplierPromisedDate.toISOString().slice(0, 10) : null,
          newValue: s || null,
          ...auditUser(user),
        },
      }),
    ]);
    return { ok: true };
  });
}

/** Cockpit defaults (forecast fallbacks, flag thresholds): Admin only. */
export async function saveCockpitSettingsAction(input: Record<string, unknown>) {
  return write((user) => saveCockpitSettings(input, user), { roles: ADMIN_ROLES });
}
