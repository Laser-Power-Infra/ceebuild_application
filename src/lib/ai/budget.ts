// Keeping AI calls (Gemini, paid per call) to the minimum. Pure (tested).
//
// 30-11-2026 (Minmoy): the order mail check re-read every order's threads every 6 h whether or not a
// new mail had come, cancelled orders included; inspection-call / packing-list mails were sent to the
// AI as possible POs / enquiries; and while Gemini was down every 15-min run sent the full batch again.

/** Same threads, same message counts, same last dates = nothing new to read. */
export function threadFingerprint(threads: { threadId: string; msgCount: number; date: string | null }[]): string {
  return threads
    .map((t) => `${t.threadId}:${t.msgCount}:${t.date ?? ''}`)
    .sort()
    .join('|');
}

/** Mails that are never a customer PO or an enquiry: decided from the subject, no AI needed. */
export const NOT_PO_OR_ENQUIRY_SUBJECT = /inspection call|call letter|packing list|ledger (account|vouchers?)|e-?way bill|payment (advice|receipt)|tds certificate/i;

/** While the AI service is down (credits / quota), each run sends one mail only, as a probe. */
export const probeLimit = (down: boolean, limit: number) => (down ? 1 : limit);
