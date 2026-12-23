'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { write } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import type { AuthUser } from '@/lib/auth/server';
import { addMadeStock, fixOffcutMarks, removeMadeStock, settleMadeMark } from '@/modules/stores/server/madeStock';
import type { MadeFormState } from '@/lib/factory/madeStock';

// Offcuts + old stock with work done (rule 303, Puja 22-12-2026), Factory › Stock.
const ROLES = { roles: rolesWith('stock.edit') };
const obj = (fd: FormData) => Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === 'string'));

/** The entry form keeps what was typed when something is wrong, and shape + section for the next piece when saved. */
export async function addMadeStockForm(prev: MadeFormState, fd: FormData): Promise<MadeFormState> {
  const v = obj(fd) as Record<string, string>;
  const r = await write((user) => addMadeStock(v, user), ROLES);
  if (!r.success) return { n: prev.n + 1, error: r.error, msg: null, values: v };
  revalidatePath('/factory/stock');
  return { n: prev.n + 1, error: null, msg: r.data, values: { shape: v.shape, stage: v.stage, sectionKey: v.sectionKey, location: v.location } };
}

async function run(back: string, fn: (user: AuthUser) => Promise<string>) {
  const r = await write(fn, ROLES);
  redirect(`${back}&msg=${encodeURIComponent((r.success ? r.data : `ERR:${r.error}`).slice(0, 600))}`);
}
export async function settleMadeMarkForm(fd: FormData) {
  const v = obj(fd);
  await run(`/factory/stock?f=made&m=${Number(v.id) || ''}`, (u) => settleMadeMark(v, u));
}
export async function removeMadeStockForm(fd: FormData) {
  await run('/factory/stock?f=made', (u) => removeMadeStock(fd.get('id'), u));
}
export async function fixOffcutMarksForm(fd: FormData) {
  await run('/factory/stock?f=offcut&t=as', (u) => fixOffcutMarks(fd.get('id'), u));
}
