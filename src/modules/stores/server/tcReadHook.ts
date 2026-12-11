// Mill TC read on upload (Puja 11-12-2026: "remove any switch and keep it auto on – as soon as a TC is uploaded, data is
// extracted from the TC"). The one-line hook every save that stores a mill TC file calls AFTER its transaction has
// committed: TC box on Mill TCs / RM inward "TC pending" (addTcToReceipt), factory purchase entry (savePurchaseEntry),
// the order's RM Receipt tab (addReceipt with the mill TC) and a QA "Mill test certificate" record on an RM lot
// (addQaRecord). The read runs after the response (Next `after`), or in the background outside a request (scheduler /
// scripts) – the user never waits for it. One cached AI call per file hash (readTcWithAi); a failure is logged
// (edit_logs ai_read_failed) and the hourly `tc-read` job is the catch-up. Never throws and never waits.
import 'server-only';
import { after } from 'next/server';
import type { AuthUser } from '@/lib/auth/server';

export interface TcReadTrigger {
  /** TC records just made with a file (rm_tc_docs). */
  tcIds?: number[];
  /** Receipts whose mill TC (rm_receipts.mill_tc_key) was just stored: the TC record is made, then read. */
  receiptIds?: number[];
  /** QA "Mill test certificate" records on an RM lot: the file becomes a TC record of the lot's receipt, then read. */
  qaRecordIds?: number[];
  /** The bytes just uploaded (not fetched from storage again). */
  file?: { buf: Buffer | null; mime: string | null } | null;
}

async function work(t: TcReadTrigger, user: AuthUser): Promise<void> {
  const m = await import('./inward');
  await m.readTcsNow({ tcIds: t.tcIds ?? [], receiptIds: t.receiptIds ?? [], qaRecordIds: t.qaRecordIds ?? [], file: t.file ?? null }, user);
}

/** Read the TC file(s) of this upload in the background (see the header). */
export function readTcOnUpload(t: TcReadTrigger, user: AuthUser): void {
  if (!t.tcIds?.length && !t.receiptIds?.length && !t.qaRecordIds?.length) return;
  const run = () => work(t, user).catch((err) => console.error('[tc read on upload]', err));
  try {
    after(run);
  } catch {
    // Outside a request (scheduler, scripts): in the background.
    void run();
  }
}
