// Rule 242 (Puja 11-12-2026: "auto read and populate BOM and indent against any upload or attachment"): the one-line
// hook every path that stores a drawing / approved drawing / GTP / BOM file calls right after its save. It only says what
// was stored; the reading (once per file hash) and the rules after it (src/modules/drawingCapture/server/autoRead.ts) run
// after the response (Next `after`) – or in the background outside a request (scheduler, n8n jobs, scripts). No switch:
// the file is read as soon as it arrives. Never throws and never waits: a failure cannot break the save, and a file not
// read (AI down) is read again by the catch-up job 'drawing-read-catchup'.
import 'server-only';
import { after } from 'next/server';

export type ArrivalEvent =
  /** order_documents row of kind DRAWING / GTP / BOM / APPROVED_DRAWING (upload, PO intake, mail, Drive link). */
  | { kind: 'ORDER_DOCUMENT'; documentId: number; why: string }
  /** drawing_files row uploaded directly (approved drawing / GTP of an order, Approved Drawing Library sheet). */
  | { kind: 'DRAWING_FILE'; drawingFileId: number; why: string }
  /** BOM sheet imported on the BOM tab: the draft indent follows. */
  | { kind: 'BOM_UPLOAD'; uploadId: number; why: string }
  /** Drawing capture read on Drawings › capture (or offer stage): the steps after the reading. */
  | { kind: 'CAPTURE'; captureId: number; why: string; retry?: boolean }
  /** Enquiry / docket attachments saved: lines without a BOM get one from the attachments. */
  | { kind: 'DOCKET'; docketId: number; why: string };

export function arrivalKey(e: ArrivalEvent): string {
  switch (e.kind) {
    case 'ORDER_DOCUMENT':
      return `od:${e.documentId}`;
    case 'DRAWING_FILE':
      return `df:${e.drawingFileId}`;
    case 'BOM_UPLOAD':
      return `bu:${e.uploadId}`;
    case 'CAPTURE':
      return `cap:${e.captureId}`;
    case 'DOCKET':
      return `dk:${e.docketId}`;
  }
}

/** Read the stored file(s) of this event and apply the rules – after the response, never blocking the save. */
export function readOnArrival(e: ArrivalEvent): void {
  const run = () =>
    import('./autoRead')
      .then((m) => m.processArrival(e))
      .then(() => undefined)
      .catch((err) => console.error('[read on arrival]', arrivalKey(e), err));
  try {
    after(run);
  } catch {
    // Outside a request (scheduler, n8n job, script): in the background.
    void run();
  }
}

/** Several stored files at once (one background run each, in order). */
export function readAllOnArrival(events: ArrivalEvent[]): void {
  if (!events.length) return;
  const run = async () => {
    const m = await import('./autoRead');
    for (const e of events) await m.processArrival(e).catch((err) => console.error('[read on arrival]', arrivalKey(e), err));
  };
  try {
    after(run);
  } catch {
    void run().catch(() => undefined);
  }
}
