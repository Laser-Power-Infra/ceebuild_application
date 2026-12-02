// n8n inspection reply (client / TPIA mail -> confirmed date, inspector, MICC). Pure: decides what to do
// with one reply for a call in a given state, so a repeated post changes nothing (idempotent).

export interface ReplyCallState {
  status: string;
  scheduledDate: string | null;
  inspector: string | null;
  miccNo: string | null;
  miccDate: string | null;
}

export interface ReplyInput {
  scheduledDate?: string | null;
  inspector?: string | null;
  miccNo?: string | null;
  miccDate?: string | null;
}

export type ScheduleStep = { kind: 'SCHEDULE' } | { kind: 'UNCHANGED' } | { kind: 'SKIP'; why: string } | null;
export type MiccStep = { kind: 'RECORD' } | { kind: 'UNCHANGED' } | { kind: 'HOLD'; why: string } | { kind: 'CONFLICT'; why: string } | null;

const same = (a: string | null | undefined, b: string | null | undefined) => String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase();

export function planReply(call: ReplyCallState, r: ReplyInput): { schedule: ScheduleStep; micc: MiccStep } {
  let schedule: ScheduleStep = null;
  if (r.scheduledDate) {
    if (call.status === 'SENT') schedule = { kind: 'SCHEDULE' };
    else if (call.status === 'SCHEDULED') {
      schedule = call.scheduledDate === r.scheduledDate && (!r.inspector || same(r.inspector, call.inspector)) ? { kind: 'UNCHANGED' } : { kind: 'SCHEDULE' };
    } else if (['INSPECTED', 'ACCEPTED', 'REWORK', 'MICC_RECEIVED'].includes(call.status)) {
      schedule = call.scheduledDate === r.scheduledDate ? { kind: 'UNCHANGED' } : { kind: 'SKIP', why: `call already ${call.status}; date not changed` };
    } else schedule = { kind: 'SKIP', why: `call is ${call.status} (not sent yet / cancelled)` };
  }
  let micc: MiccStep = null;
  if (r.miccNo) {
    if (call.status === 'MICC_RECEIVED') micc = same(call.miccNo, r.miccNo) ? { kind: 'UNCHANGED' } : { kind: 'CONFLICT', why: `MICC ${call.miccNo} already recorded` };
    else if (call.status === 'ACCEPTED' || call.status === 'REWORK') micc = r.miccDate ? { kind: 'RECORD' } : { kind: 'HOLD', why: 'MICC date missing' };
    else if (call.status === 'CANCELLED') micc = { kind: 'CONFLICT', why: 'call cancelled' };
    else micc = { kind: 'HOLD', why: `inspection result not recorded yet (call ${call.status}) – record it, then the MICC` };
  }
  return { schedule, micc };
}

/** "28-11-2026", "28/11/2026", "2026-11-28" -> "2026-11-28"; anything else -> null. */
export function isoDate(v: unknown): string | null {
  const t = String(v ?? '').trim();
  if (!t) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}
