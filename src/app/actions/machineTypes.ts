'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { UserError, write } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { boardFilter, boardType } from '@/lib/factory/machineTypeBoard';
import { cutFilterFields, readCutFilter } from '@/lib/factory/cutFilter';

// Orders on machines (backlog 3.3): section -> machine mapping, release selected cards. Form actions, back to the tab.

const PAGE = '/factory/production-plan';
const str = (fd: FormData, k: string, max = 200) => String(fd.get(k) ?? '').trim().slice(0, max);

function back(fd: FormData, r: { success: true; data: string } | { success: false; error: string }) {
  const q = new URLSearchParams({ tab: 'orders' });
  const t = boardType(str(fd, 'back_type', 30));
  if (t) q.set('type', t.toLowerCase());
  const f = boardFilter(str(fd, 'back_f', 10));
  if (f !== 'all') q.set('f', f);
  // Section filter of the cutting lists (Puja 10-12-2026) stays on after Save / Release.
  for (const [k, v] of Object.entries(cutFilterFields(readCutFilter({ fsec: str(fd, 'back_fsec', 80), flen: str(fd, 'back_flen', 10) })))) q.set(k, v);
  q.set(r.success ? 'ok' : 'err', r.success ? r.data : r.error);
  revalidatePath(PAGE);
  redirect(`${PAGE}?${q.toString()}#machine-types`);
}

/** Map a section to a machine of one machine type (blank = remove the mapping). Admin / production.edit. */
export async function sectionMachineFormAction(fd: FormData): Promise<void> {
  const r = await write<string>(
    async (u) => {
      const { setSectionMachine } = await import('@/modules/production/server/sectionMachines');
      // The "Sections not mapped" box sends type and machine together as "TYPE|id".
      const pair = str(fd, 'pick', 40);
      const [pt, pm] = pair.includes('|') ? pair.split('|') : [str(fd, 'type', 30), str(fd, 'machineId', 20)];
      const machineId = pm ? Number(pm) : null;
      if (machineId !== null && (!Number.isSafeInteger(machineId) || machineId <= 0)) throw new UserError('Choose a machine.');
      if (!pt) throw new UserError('Choose a machine type and machine.');
      const x = await setSectionMachine({ sectionKey: str(fd, 'sectionKey', 80), type: pt, machineId }, u);
      return x.changed ? `${x.sectionKey}: ${x.machineCode ? `${x.type.toLowerCase()} on ${x.machineCode}` : `${x.type.toLowerCase()} mapping removed`} – used for the next cards generated.` : `${x.sectionKey}: no change.`;
    },
    { roles: rolesWith('production.edit'), fallback: 'Could not save the machine' },
  );
  back(fd, r);
}

/** Release the draft plans of the ticked card lines (the existing plan release, Admin only). */
export async function releaseSelectedCardsFormAction(fd: FormData): Promise<void> {
  const r = await write<string>(
    async (u) => {
      const { releaseSelectedCards } = await import('@/modules/production/server/machineTypes');
      const ids = fd.getAll('cardId').map((v) => Number(v));
      return releaseSelectedCards(ids, u, str(fd, 'reason', 500) || null);
    },
    { roles: ['Admin'], fallback: 'Could not release the cards' },
  );
  back(fd, r);
}
