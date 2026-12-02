/**
 * Social publishing readiness (WP12 r3). Pure. Real publishing through the official APIs (LinkedIn
 * Community Management, Google Business Profile localPosts, WhatsApp Business Cloud) is NOT built:
 * the queue run logs per post what would happen and why it was not sent.
 */

export interface ChannelCfg {
  platform: string;
  enabled: boolean;
  accountRef: string | null;
  tokenEnv: string | null;
  phase: number;
  dailyLimit: number;
}

export type PublishGate = 'DISABLED' | 'CHANNEL_OFF' | 'NOT_CONFIGURED' | 'DAILY_LIMIT' | 'NOT_BUILT';

/** Env variable names a channel may point to (never anything else, so the setting cannot read other secrets' presence). */
export const TOKEN_ENV_OK = /^(LINKEDIN|GBP|WHATSAPP_BUSINESS|META|YOUTUBE)_[A-Z_]{2,40}$/;

export function publishGate(globalOn: boolean, ch: ChannelCfg | null, env: Record<string, string | undefined>, postedToday: number): { gate: PublishGate; text: string } {
  if (!globalOn) return { gate: 'DISABLED', text: 'Would publish – social_publish_enabled is OFF' };
  if (!ch || !ch.enabled) return { gate: 'CHANNEL_OFF', text: `Not published – channel ${ch?.platform ?? ''} is switched off`.trim() };
  if (!ch.accountRef || !ch.tokenEnv || !TOKEN_ENV_OK.test(ch.tokenEnv) || !(env[ch.tokenEnv] ?? '').trim())
    return { gate: 'NOT_CONFIGURED', text: `Not published – ${ch.platform} needs the account id and the token in ${ch.tokenEnv ?? '(env name)'}` };
  if (postedToday >= ch.dailyLimit) return { gate: 'DAILY_LIMIT', text: `Held – ${ch.platform} daily limit ${ch.dailyLimit} reached` };
  return { gate: 'NOT_BUILT', text: `Not published – ${ch.platform} API integration not built yet (account ready)` };
}
