'use server';

import { revalidatePath } from 'next/cache';
import { write, UserError } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';

/** Puja 26-12-2026: photo of the hand-filled card → rows to confirm (factory staff upload, supervisor confirms). */
export async function uploadCardPhotoAction(fd: FormData) {
  return write(
    async (u) => {
      const f = fd.get('photo');
      if (!(f instanceof File) || !f.size) throw new UserError('Take / pick a photo of the filled card.');
      const { uploadBuffer } = await import('@/modules/factory/server/photos');
      const { readCardPhoto } = await import('@/modules/factory/server/cardPhoto');
      const b = await uploadBuffer(f);
      const r = await readCardPhoto({ name: f.name || 'card.jpg', ...b }, u);
      revalidatePath('/receive');
      return r;
    },
    { roles: rolesWith('productionEntry.edit'), fallback: 'Could not read the card photo – try a clearer photo' },
  );
}

export async function confirmCardPhotoAction(readId: number) {
  return write(
    async (u) => {
      const { confirmCardPhoto } = await import('@/modules/factory/server/cardPhoto');
      const r = await confirmCardPhoto(Number(readId), u);
      revalidatePath('/receive');
      return r;
    },
    { roles: rolesWith('productionEntry.edit'), fallback: 'Could not book the entries' },
  );
}

export async function rejectCardPhotoLineAction(lineId: number, why: string) {
  return write(
    async (u) => {
      const { rejectCardPhotoLine } = await import('@/modules/factory/server/cardPhoto');
      await rejectCardPhotoLine(Number(lineId), u, String(why ?? ''));
      revalidatePath('/receive');
    },
    { roles: rolesWith('productionEntry.edit') },
  );
}
