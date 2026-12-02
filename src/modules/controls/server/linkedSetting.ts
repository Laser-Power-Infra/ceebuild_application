import 'server-only';
import type { Prisma } from '@prisma/client';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { logEdit } from '@/modules/registers/server/parse';
import { planSettingWrites, type SettingWrite } from '@/lib/controls/linkedSetting';

// Pending input Accept → write the value into its linked setting (whitelisted targets only), each field
// change in edit_logs. Runs inside the caller's transaction so a refused value leaves the line unaccepted.

type Tx = Prisma.TransactionClient;
const show = (v: unknown) => (v === null || v === undefined ? null : Array.isArray(v) ? v.join(',') : typeof v === 'object' && 'toString' in (v as object) ? String(v) : String(v));
const dataOf = (writes: SettingWrite[]) => Object.fromEntries(writes.map((w) => [w.prop, w.value]));

export async function applyLinkedSetting(tx: Tx, settingKey: string, raw: string, user: AuthUser): Promise<{ summary: string }> {
  const plan = planSettingWrites(settingKey, raw);
  if ('error' in plan) throw new UserError(`Linked setting not updated – ${plan.error}`);
  const { parsed, writes } = plan;
  const summary = writes.map((w) => `${w.label} = ${show(w.value)}`).join('; ');

  switch (parsed.kind) {
    case 'admin': {
      const w = writes[0];
      const before = await tx.adminSetting.findUnique({ where: { key: parsed.key } });
      await tx.adminSetting.upsert({ where: { key: parsed.key }, create: { key: parsed.key, value: String(w.value), pending: false, updatedByName: user.name }, update: { value: String(w.value), pending: false, updatedByName: user.name } });
      await logEdit(tx, user, 'admin_settings', 0, parsed.key, before?.value ?? null, w.value);
      break;
    }
    case 'acc': {
      const before = await tx.accSetting.findUnique({ where: { key: parsed.key } });
      if (!before) throw new UserError(`Accounts setting ${parsed.key} does not exist.`);
      const w = writes[0];
      await tx.accSetting.update({ where: { key: parsed.key }, data: { [w.prop]: w.value, pendingInput: false, updatedByName: user.name, updatedAt: new Date() } });
      await logEdit(tx, user, 'acc_settings', 0, parsed.key, show(w.prop === 'numValue' ? before.numValue : before.textValue), w.value);
      break;
    }
    case 'person': {
      const found = await tx.person.findFirst({ where: { deletedAt: null, name: { equals: parsed.name, mode: 'insensitive' } }, orderBy: { status: 'asc' } });
      if (!found) {
        const p = await tx.person.create({ data: { name: parsed.name, ...dataOf(writes), approvalStatus: 'APPROVED', approvedByName: user.name, approvedAt: new Date(), remarks: 'Created from a pending input' } as Prisma.PersonUncheckedCreateInput });
        await logEdit(tx, user, 'people', p.id, 'ALL_FIELDS', 'NONE (New Record)', { name: parsed.name, ...dataOf(writes) });
      } else {
        await tx.person.update({ where: { id: found.id }, data: dataOf(writes) });
        for (const w of writes) await logEdit(tx, user, 'people', found.id, w.prop, show((found as Record<string, unknown>)[w.prop]), w.value);
      }
      break;
    }
    case 'singleton': {
      const where = { id: 1 };
      const data = dataOf(writes);
      const stamp = { ...data, updatedByName: user.name, updatedAt: new Date() };
      let before: Record<string, unknown> | null = null;
      if (parsed.target === 'company_profile') {
        before = await tx.companyProfile.findUnique({ where });
        await tx.companyProfile.upsert({ where, create: { id: 1, ...data, updatedByName: user.name }, update: { ...data, updatedByName: user.name } });
      } else if (parsed.target === 'factory_settings') {
        before = await tx.factorySettings.findUnique({ where });
        await tx.factorySettings.upsert({ where, create: { id: 1, ...stamp }, update: stamp });
      } else if (parsed.target === 'stores_settings') {
        before = await tx.storesSettings.findUnique({ where });
        await tx.storesSettings.upsert({ where, create: { id: 1, ...stamp }, update: stamp });
      } else if (parsed.target === 'growth_settings') {
        before = await tx.growthSettings.findUnique({ where });
        await tx.growthSettings.upsert({ where, create: { id: 1, ...stamp }, update: stamp });
      } else throw new UserError(`No writer for ${parsed.target}.`);
      for (const w of writes) await logEdit(tx, user, parsed.target, 1, w.prop, show(before?.[w.prop]), w.value);
      break;
    }
  }
  return { summary };
}
