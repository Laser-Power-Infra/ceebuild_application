// Inspection report F-13 (rule 364, Puja 25-12-2026): the internal check is complete only once the production entry is
// complete, and no report is made before that. Pure. A mark made here is on the report only with its ready pieces
// (stage accepted and galvanised); a mark with none is named as pending; no ready mark at all = no report.
export interface ReportMark {
  markNo: string;
  bomQty: number;
  ready: number;
  /** Bought complete / sale item: not made here, no stage of ours to wait for. */
  bought: boolean;
}
export interface ReportGate {
  show: Set<string>;
  pending: { markNo: string; bomQty: number; ready: number }[];
  blocked: boolean;
}
export function reportGate(marks: ReportMark[]): ReportGate {
  const made = marks.filter((m) => !m.bought && m.bomQty > 0);
  const show = new Set(marks.filter((m) => m.bought || m.ready > 0).map((m) => m.markNo));
  const pending = made.filter((m) => m.ready < m.bomQty).map(({ markNo, bomQty, ready }) => ({ markNo, bomQty, ready }));
  return { show, pending, blocked: made.length > 0 && made.every((m) => m.ready <= 0) };
}
