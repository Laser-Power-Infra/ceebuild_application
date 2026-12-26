// Which WhatsApp number a Ceebuild message goes from (Puja 25-12-2026, voice: "Ceebuild ke saare messages mere number se
// hi jaaye"). Pure part, tests/waSender.test.ts. EVOLUTION_SEND_INSTANCE + EVOLUTION_SEND_KEY = Puja's own number on the
// office Evolution server; both set = every message goes from it. Two exceptions stay on the app's number (AI Team):
// a message TO Puja herself (never her "message yourself" chat), and everything while the two values are not set.

export interface WaSender { instance: string; key: string; own: boolean }
type Env = Record<string, string | undefined>;
const clean = (v: string | undefined | null) => (v || '').replace(/^["']|["']$/g, '').trim();
const last10 = (v: string) => (v.endsWith('@g.us') ? '' : v.replace(/@.*$/, '').replace(/\D/g, '').slice(-10));

export function botSender(env: Env, key?: string | null): WaSender | null {
  const k = clean(env.EVOLUTION_API_KEY) || clean(key);
  return k ? { instance: clean(env.EVOLUTION_INSTANCE) || 'reminder-bot', key: k, own: false } : null;
}

export function pujaSender(env: Env): WaSender | null {
  const instance = clean(env.EVOLUTION_SEND_INSTANCE);
  const key = clean(env.EVOLUTION_SEND_KEY);
  return instance && key ? { instance, key, own: true } : null;
}

/** The sender of a message to `to` (number or group). `ownNumber` = the mobile the send instance is logged in with. */
export function pickSender(to: string, env: Env, key?: string | null): WaSender | null {
  const puja = pujaSender(env);
  const own = last10(clean(env.EVOLUTION_SEND_NUMBER) || '8820044755');
  if (puja && !(own && last10(to) === own)) return puja;
  return botSender(env, key);
}
