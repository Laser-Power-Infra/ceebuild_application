import 'server-only';
import { boolSetting } from '@/lib/orderExec/settings';
import { execSettings } from '@/modules/orderExec/server/common';

/**
 * Hold point 4.1 blocks galvanising OUT only while exec_settings GALV_41_HOLD = true (user 15-12-2026 "abhi ke liye ye
 * block hata do": default false – OUT is not held for the 4.1 release; the release can still be recorded). Set it back
 * to true on Admin › Order execution settings to block again.
 */
export async function galv41HoldOn(): Promise<boolean> {
  return boolSetting(await execSettings(), 'GALV_41_HOLD');
}
