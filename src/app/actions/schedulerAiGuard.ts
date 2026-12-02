'use server';

import { read, write } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { assertCan } from '@/lib/useCanEdit';
import { runJobNow, schedulerView, setJobDelivery, setJobEnabled, setJobSchedule } from '@/modules/scheduler/server/admin';
import { aiGuardView, pauseAi, resumeAi, setAiGuardSetting } from '@/modules/aiGuard/server/admin';

// In-app scheduler + AI spend guard (02-12-2026 r2). Admin only.

export async function schedulerViewAction() {
  return read(async () => {
    await assertCan('users.manage');
    return schedulerView();
  });
}
export async function setJobEnabledAction(jobKey: unknown, enabled: unknown) {
  return write((u) => setJobEnabled(String(jobKey ?? ''), enabled === true, u), { roles: ADMIN_ROLES });
}
export async function setJobScheduleAction(jobKey: unknown, schedule: unknown) {
  return write((u) => setJobSchedule(String(jobKey ?? ''), String(schedule ?? ''), u), { roles: ADMIN_ROLES });
}
export async function setJobDeliveryAction(jobKey: unknown, input: { autoSend?: unknown; mailTo?: unknown; whatsappTo?: unknown }) {
  return write((u) => setJobDelivery(String(jobKey ?? ''), input ?? {}, u), { roles: ADMIN_ROLES });
}
export async function runJobNowAction(jobKey: unknown) {
  return write((u) => runJobNow(String(jobKey ?? ''), u), { roles: ADMIN_ROLES });
}

export async function aiGuardViewAction(month?: unknown) {
  return read(async () => {
    await assertCan('users.manage');
    return aiGuardView(typeof month === 'string' && month ? month : undefined);
  });
}
export async function setAiGuardSettingAction(key: unknown, value: unknown) {
  return write((u) => setAiGuardSetting(String(key ?? ''), value, u), { roles: ADMIN_ROLES });
}
export async function resumeAiAction() {
  return write((u) => resumeAi(u), { roles: ADMIN_ROLES });
}
export async function pauseAiAction(reason: unknown) {
  return write((u) => pauseAi(u, String(reason ?? '')), { roles: ADMIN_ROLES });
}
