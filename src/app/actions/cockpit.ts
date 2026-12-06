'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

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

/**
 * Home "Needs you today": Hold / release an action (Puja 06-12-2026). A hold pauses the due date (the held days push
 * it); a reason is required; both steps are in edit_logs. Plain form post, back to /home.
 */
export async function holdActionForm(fd: FormData) {
  const key = String(fd.get('key') ?? '').trim().slice(0, 300);
  const reason = String(fd.get('reason') ?? '').trim().slice(0, 500);
  const release = fd.get('release') === '1';
  const r = await write(async (user) => {
    if (!key) throw new UserError('Action missing');
    if (release) {
      const open = await prisma.cockpitActionHold.findFirst({ where: { actionKey: key, releasedAt: null } });
      if (!open) throw new UserError('This action is not on hold.');
      await prisma.cockpitActionHold.update({ where: { id: open.id }, data: { releasedAt: new Date(), releasedByName: user.name } });
      await prisma.editLog.create({ data: { tableName: 'cockpit_action_holds', recordId: open.id, fieldName: 'released', oldValue: open.reason, newValue: key, ...auditUser(user) } });
      return 'Hold released – the due date carries on from where it stopped.';
    }
    if (!reason) throw new UserError('Say why it is on hold.');
    if (await prisma.cockpitActionHold.findFirst({ where: { actionKey: key, releasedAt: null } })) throw new UserError('Already on hold.');
    const row = await prisma.cockpitActionHold.create({ data: { actionKey: key, reason, heldByName: user.name } });
    await prisma.editLog.create({ data: { tableName: 'cockpit_action_holds', recordId: row.id, fieldName: 'held', oldValue: null, newValue: `${key} – ${reason}`, ...auditUser(user) } });
    return 'On hold – the due date is paused.';
  });
  revalidatePath('/home');
  redirect(`/home?${r.success ? `ok=${encodeURIComponent(String(r.data))}` : `err=${encodeURIComponent(r.error)}`}#todo`);
}
