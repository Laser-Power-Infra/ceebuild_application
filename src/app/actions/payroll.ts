'use server';

import { redirect } from 'next/navigation';
import { UserError, write } from '@/lib/actionResult';
import { isVaultOwner } from '@/modules/admin/server/settings';
import type { AuthUser } from '@/lib/auth/server';

// Salary & wages forms on Attendance (rule 308): Puja's own login only (25-12-2026).
type Fn = (i: Record<string, unknown>, u: AuthUser, fd: FormData) => Promise<string>;
async function run(fd: FormData, fn: Fn) {
  const i: Record<string, unknown> = {};
  for (const [k, v] of fd.entries()) if (typeof v === 'string') i[k] = v;
  const r = await write(async (u) => {
    if (!(await isVaultOwner(u))) throw new UserError('Only Puja can open salary & wages.');
    return fn(i, u, fd);
  }, { roles: ['Admin'] });
  const b = String(i._back ?? '');
  const u = new URL(b.startsWith('/attendance') ? b : '/attendance?tab=salary', 'http://x');
  u.searchParams.set('msg', (r.success ? r.data || 'Saved.' : `ERR:${r.error}`).slice(0, 600));
  redirect(u.pathname + u.search);
}
const mod = () => import('@/modules/payroll/server/payroll');

export async function importHrFileForm(fd: FormData) {
  await run(fd, async (_i, u) => {
    const files = fd.getAll('file').filter((f): f is File => typeof f === 'object' && f.size > 0);
    // Salary files first: they carry the codes the attendance file needs.
    files.sort((a, b) => Number(/attendance/i.test(a.name)) - Number(/attendance/i.test(b.name)) || a.name.localeCompare(b.name));
    const m = await mod();
    if (!files.length) return m.importHrFile(null, u);
    const out: string[] = [];
    for (const f of files) out.push(await m.importHrFile(f, u));
    return out.join(' ');
  });
}
export async function savePayEmployeeForm(fd: FormData) {
  await run(fd, async (i, u) => (await mod()).saveEmployee(i, u));
}
export async function savePayAdjustForm(fd: FormData) {
  await run(fd, async (i, u) => (await mod()).saveAdjust(i, u));
}
export async function savePayHolidayForm(fd: FormData) {
  await run(fd, async (i, u) => (await mod()).saveHoliday(i, u));
}
export async function savePaySettingForm(fd: FormData) {
  await run(fd, async (i, u) => (await mod()).saveSetting(i, u));
}
export async function closePayMonthForm(fd: FormData) {
  await run(fd, async (i, u) => (await mod()).closeMonth(i, u));
}
