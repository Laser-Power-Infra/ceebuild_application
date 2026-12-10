'use server';

import { write, UserError } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { isPhotoKind } from '@/lib/factory/photoRead';
import type { AddPhotosResult } from '@/modules/factory/server/photos';

/**
 * "Add photos" (Puja 06-12-2026): RM inward needs receipt.edit, galvanising OUT / IN challans galv.edit. Returns the
 * read values as a form pre-fill; nothing is saved to the entry until the user saves the form.
 */
export async function addFactoryPhotosAction(fd: FormData) {
  const kind = fd.get('kind');
  const roles = kind === 'RM_INWARD' ? rolesWith('receipt.edit') : rolesWith('galv.edit');
  return write<AddPhotosResult>(
    async (u) => {
      if (!isPhotoKind(kind)) throw new UserError('Unknown photo kind.');
      const ref = String(fd.get('ref') ?? '').trim();
      if (!/^(vendor|challan):\d+$/.test(ref)) throw new UserError('Pick the vendor / challan first.');
      const files = fd.getAll('photos').filter((f): f is File => f instanceof File);
      const { addFactoryPhotos } = await import('@/modules/factory/server/photos');
      return addFactoryPhotos(kind, ref, files, u);
    },
    { roles, fallback: 'Could not save the file – try again, or type the values by hand' },
  );
}
