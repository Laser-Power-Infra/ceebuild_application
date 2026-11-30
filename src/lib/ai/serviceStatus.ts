// Is the AI mail reading (Gemini through n8n) working? Pure part (tested) + DB read.
//
// 27–30-11-2026: the Gemini "PAID API" project ran out of prepaid credits (402) and then hit its
// monthly spending cap (429). Every PO and enquiry mail failed, so no order or docket was made, and
// nothing on the dashboard said why. This shows it on the Orders and Enquiries pages.
import { SERVICE_ERROR } from '@/lib/po/threadHandled';

export interface ReadAttempt {
  at: Date;
  status: string;
  error?: string | null;
  kind: 'PO' | 'ENQUIRY';
}

export interface AiServiceStatus {
  down: boolean;
  since: string | null;
  reason: string | null;
  waiting: { po: number; enquiry: number };
}

/** Plain-language reason from the provider's error text. */
export function serviceReason(error: string): string {
  if (/spending cap/i.test(error)) return 'Gemini monthly spending cap reached (429)';
  if (/credits? (are )?depleted|prepay/i.test(error)) return 'Gemini prepaid credits used up (402)';
  if (/\b429\b|quota|RESOURCE_EXHAUSTED/i.test(error)) return 'Gemini quota exceeded (429)';
  if (/\b5\d\d\b|UNAVAILABLE|overloaded/i.test(error)) return 'Gemini is not available right now';
  return 'AI service error';
}

/**
 * Down = the latest reading attempt failed with a service error (credits / quota / outage) and no
 * reading has succeeded after it. `waiting` = mails failed for that reason since the last success
 * (they are read again automatically once the service works).
 */
export function aiServiceStatus(attempts: ReadAttempt[]): AiServiceStatus {
  const sorted = [...attempts].sort((a, b) => b.at.getTime() - a.at.getTime());
  const isService = (a: ReadAttempt) => a.status === 'FAILED' && SERVICE_ERROR.test(String(a.error ?? ''));
  const lastOk = sorted.find((a) => !isService(a) && a.status !== 'FAILED');
  const failedAfter = sorted.filter((a) => isService(a) && (!lastOk || a.at > lastOk.at));
  const latest = sorted[0];
  if (!latest || !isService(latest) || !failedAfter.length) return { down: false, since: null, reason: null, waiting: { po: 0, enquiry: 0 } };
  const first = failedAfter[failedAfter.length - 1];
  return {
    down: true,
    since: first.at.toISOString(),
    reason: serviceReason(String(latest.error ?? '')),
    waiting: { po: failedAfter.filter((a) => a.kind === 'PO').length, enquiry: failedAfter.filter((a) => a.kind === 'ENQUIRY').length },
  };
}
