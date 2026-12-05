'use server';

import { read, write, toId, UserError } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { archiveFile } from '@/lib/s3';
import { cleanFilters, dailyOptions, listDaily, mapManualEntries, orderOptions, previewDaily, saveDaily } from '@/modules/production/server/dailyEntry';

// Daily production entry on the phone (Puja 30-11, items 10 + 6). Writes: production.edit (Satya).

const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
const PHOTO_TYPES = /^image\/(jpeg|png|webp|heic|heif)$/i;
const MAX_PHOTO = 8 * 1024 * 1024;

export async function dailyOptionsAction() {
  return read(() => dailyOptions());
}
export async function dailyOrderOptionsAction(orderId: unknown) {
  return read(() => orderOptions(toId(orderId, 'order')));
}
export async function previewDailyAction(input: unknown) {
  return read(() => previewDaily(obj(input)));
}
export async function listDailyAction(filters: unknown) {
  return read(() => listDaily(cleanFilters(obj(filters))));
}

/** FormData: `input` (JSON of the entry) and an optional `photo` file (stored in S3 first). */
export async function saveDailyAction(form: FormData) {
  return write(
    async (user) => {
      let input: Record<string, unknown>;
      try {
        input = obj(JSON.parse(String(form.get('input') ?? '{}')));
      } catch {
        throw new UserError('Invalid entry.');
      }
      const f = form.get('photo');
      let photo: { key: string | null; name: string } | null = null;
      if (f && typeof f === 'object' && 'arrayBuffer' in f && (f as File).size > 0) {
        const file = f as File;
        if (!PHOTO_TYPES.test(file.type)) throw new UserError('The photo must be a JPG, PNG or WEBP image.');
        if (file.size > MAX_PHOTO) throw new UserError('The photo is larger than 8 MB.');
        const key = await archiveFile(`production/daily/order-${Number(input.orderId) || 0}`, file.name || 'photo.jpg', Buffer.from(await file.arrayBuffer()), file.type);
        photo = { key, name: file.name || 'photo.jpg' };
      }
      return saveDaily(input, photo, user);
    },
    { roles: rolesWith('productionEntry.edit'), fallback: 'Could not save the production entry' },
  );
}

export async function mapManualAction(orderId: unknown) {
  return write((user) => mapManualEntries(toId(orderId, 'order'), user), { roles: rolesWith('production.edit') });
}
