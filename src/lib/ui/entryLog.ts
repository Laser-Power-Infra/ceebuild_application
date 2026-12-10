// Entry log rows shared by every "Entries done and what the app mapped them to" log (user 05-12-2026): production
// stages, receipts, galvanising out / in, job work, inspection. Client-safe.

export type EntryStatus = 'MAPPED' | 'TO_BE_MAPPED' | 'VOIDED';
export interface EntryLogRow {
  id: string;
  at: string;
  by: string | null;
  orderId: number | null;
  order: string | null;
  section: string | null;
  lengthMm: number | null;
  mark: string | null;
  partCode: string | null;
  stage: string;
  pcs: number;
  kg: number | null;
  cardNo: string | null;
  mappedTo: string | null;
  remark: string | null;
  status: EntryStatus;
  /** Production manual entries: the card-entry id (for Map now / Delete). */
  entryId?: number | null;
  /** Kanta slips of the record (rule 218): "Net 10,250 kg" / "Slip pending – …"; absent = none attached. */
  kanta?: string | null;
  candidates?: { value: string; label: string }[];
}

export interface EntryLogFilter { from: string; to: string; order: string; section: string; mark: string; stage: string; by: string; status: string; q: string }
export const NO_LOG_FILTER: EntryLogFilter = { from: '', to: '', order: '', section: '', mark: '', stage: '', by: '', status: '', q: '' };

export function filterLog(rows: EntryLogRow[], f: EntryLogFilter): EntryLogRow[] {
  const q = f.q.trim().toUpperCase();
  return rows.filter(
    (r) =>
      (!f.from || r.at.slice(0, 10) >= f.from) &&
      (!f.to || r.at.slice(0, 10) <= f.to) &&
      (!f.order || r.order === f.order) &&
      (!f.section || r.section === f.section) &&
      (!f.mark || (r.mark ?? '').toUpperCase().includes(f.mark.toUpperCase()) || (r.partCode ?? '').toUpperCase().includes(f.mark.toUpperCase())) &&
      (!f.stage || r.stage === f.stage) &&
      (!f.by || r.by === f.by) &&
      (!f.status || r.status === f.status) &&
      (!q || [r.order, r.section, r.mark, r.partCode, r.stage, r.by, r.cardNo, r.mappedTo, r.remark].some((x) => (x ?? '').toUpperCase().includes(q))),
  );
}
