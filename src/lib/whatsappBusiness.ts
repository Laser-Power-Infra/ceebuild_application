import 'server-only';
import { waNumber } from './whatsappText';

/**
 * WhatsApp Business (Cloud API) adapter for messages to vendors (Puja 01-12-2026). Vendor messages
 * go from the company's WhatsApp Business number with an APPROVED template – never from a personal
 * number, so the office Evolution API (src/lib/whatsapp.ts, internal alerts) is not used here.
 *
 * Env (server only, never in the repo):
 *   WHATSAPP_BUSINESS_TOKEN      permanent access token of the WhatsApp Business account
 *   WHATSAPP_BUSINESS_PHONE_ID   phone number id of the company number
 *   WHATSAPP_BUSINESS_API_URL    optional, default https://graph.facebook.com/v21.0
 * Without the token / phone id nothing is sent: the caller queues the message as
 * "PENDING_NOT_CONFIGURED" and it goes out on the next hourly run once configured.
 */
const clean = (v: string | undefined) => (v || '').replace(/^["']|["']$/g, '').trim();

export const waBusinessConfigured = () => !!(clean(process.env.WHATSAPP_BUSINESS_TOKEN) && clean(process.env.WHATSAPP_BUSINESS_PHONE_ID));

export type WaResult = { ok: true; id: string | null } | { ok: false; error: string; notConfigured?: boolean };

export async function sendWaTemplate(to: string, template: string, lang: string, params: string[]): Promise<WaResult> {
  if (!waBusinessConfigured()) return { ok: false, error: 'WhatsApp Business not configured', notConfigured: true };
  const number = waNumber(to);
  if (!number) return { ok: false, error: `not a mobile number: ${to}` };
  const base = (clean(process.env.WHATSAPP_BUSINESS_API_URL) || 'https://graph.facebook.com/v21.0').replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}/${encodeURIComponent(clean(process.env.WHATSAPP_BUSINESS_PHONE_ID))}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${clean(process.env.WHATSAPP_BUSINESS_TOKEN)}` },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: number,
        type: 'template',
        template: { name: template, language: { code: lang }, components: [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text: text.slice(0, 1000) })) }] },
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[]; error?: { message?: string } };
    return res.ok ? { ok: true, id: body.messages?.[0]?.id ?? null } : { ok: false, error: `${res.status} ${body.error?.message ?? ''}`.trim().slice(0, 300) };
  } catch (e) {
    return { ok: false, error: (e as Error).message.slice(0, 300) };
  }
}
