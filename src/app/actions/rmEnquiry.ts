'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { UserError, write } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { ingestRmQuote, queueEnquiry } from '@/modules/costing/server/rmEnquiry';

// Steel rate enquiry on Purchase home (Puja 06-12-2026): Send a draft enquiry (queued for n8n – Laser mailbox; the app
// never mails itself) and enter a steel offer by hand (WhatsApp / phone), checked like a mailed reply.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const BACK = '/purchase/home';

async function run(fn: (user: AuthUser) => Promise<string>) {
  const r = await write(fn, { roles: rolesWith('purchase.edit') });
  revalidatePath(BACK);
  const q = r.success ? `msg=${encodeURIComponent(r.data || 'Saved.')}` : `err=${encodeURIComponent(r.error)}`;
  redirect(`${BACK}?${q}#steel-rate`);
}

export async function sendRmEnquiryAction(f: FormData) {
  await run(async (u) => {
    const id = Number(str(f, 'enquiryId'));
    if (!Number.isInteger(id) || id <= 0) throw new UserError('Choose the enquiry.');
    const mailId = str(f, 'mailId') ? Number(str(f, 'mailId')) : null;
    return queueEnquiry(id, mailId, u);
  });
}

export async function enterRmOfferAction(f: FormData) {
  await run(async (u) => {
    const what = str(f, 'size');
    const isFamily = /^(CHANNEL|ANGLE|FLAT|ROD)$/i.test(what);
    const r = await ingestRmQuote(
      {
        enquiry: str(f, 'enquiryId') || null,
        supplier: str(f, 'supplier'),
        date: str(f, 'date') || undefined,
        via: str(f, 'via') || 'WHATSAPP',
        lines: [
          {
            size: isFamily ? null : what,
            family: isFamily ? what.toUpperCase() : null,
            rate: str(f, 'rate'),
            gst: str(f, 'gst') || null,
            basis: str(f, 'basis') || null,
            tc: str(f, 'tc') || null,
            validityDays: str(f, 'validity') || null,
            minQtyMt: str(f, 'qty') || null,
          },
        ],
      },
      { id: u.id, name: u.name },
    );
    const x = r.results[0];
    if (!x) return 'Nothing saved.';
    if (x.status === 'DUPLICATE') return 'This offer was already entered.';
    if (x.status === 'AUTO') return `Rate ${x.rate}/kg is in the Costing Master (Auto – rule followed).`;
    if (x.status === 'AUTO_NOT_LOWER') return `Saved – ${x.notes.at(-1) ?? 'another regular supplier is lower'}.`;
    return `Saved for Puja's approval: ${x.fails.join(' ')}`;
  });
}
