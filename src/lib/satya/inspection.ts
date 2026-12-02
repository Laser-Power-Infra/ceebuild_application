// Inspection trigger (spec 7A): for every vehicle load (20 MT default, editable per order) ready and not
// yet offered, a notice goes to Arpan to arrange inspection, logged in the order's execution plan.
// Interim (pending Puja): held while a TO BE ARRANGED flag is open; LCC orders notify Puja only.
// Pure, tests in tests/satyaApp.test.ts.

export interface NoticeInput {
  /** Ready kg ever (not reduced by offers / dispatch). */
  readyKgCumulative: number;
  /** Ready and not yet offered for inspection / dispatched. */
  readyNotOfferedKg: number;
  vehicleMt: number;
  /** Highest load no. already noticed (sent / would send) for the order; 0 = none. */
  lastNoticedLoad: number;
  openFlags: number;
  isLcc: boolean;
  settings: { holdOnTba: boolean; lccPujaOnly: boolean; noticeTo: string; autoSend: boolean };
}

export type NoticeDecision =
  | { due: false; reason: string }
  | { due: true; loadNo: number; recipient: string; status: 'HELD' | 'SENT' | 'WOULD_SEND'; reason: string };

/** Is a notice due now, for which load, to whom, and is it held? */
export function inspectionNotice(i: NoticeInput): NoticeDecision {
  if (!(i.vehicleMt > 0)) return { due: false, reason: 'No vehicle load set' };
  const loadKg = i.vehicleMt * 1000;
  if (i.readyNotOfferedKg < loadKg) return { due: false, reason: `Ready not offered ${Math.round(i.readyNotOfferedKg)} kg < one vehicle load (${i.vehicleMt} MT)` };
  const loadNo = Math.max(1, Math.floor(i.readyKgCumulative / loadKg));
  if (loadNo <= i.lastNoticedLoad) return { due: false, reason: `Load ${loadNo} already noticed` };
  const recipient = i.isLcc && i.settings.lccPujaOnly ? 'Puja' : i.settings.noticeTo;
  if (i.openFlags > 0 && i.settings.holdOnTba) return { due: true, loadNo, recipient, status: 'HELD', reason: `${i.openFlags} TO BE ARRANGED flag(s) open – notice held` };
  return { due: true, loadNo, recipient, status: i.settings.autoSend ? 'SENT' : 'WOULD_SEND', reason: i.settings.autoSend ? 'sent' : 'auto-send OFF – logged as would send' };
}

/** LCC order: client / end client / project contains the match text (case-insensitive). */
export function isLccOrder(o: { client?: string | null; endClient?: string | null; project?: string | null }, match: string): boolean {
  const m = match.trim().toLowerCase();
  if (!m) return false;
  return [o.client, o.endClient, o.project].some((x) => (x ?? '').toLowerCase().includes(m));
}

export function noticeText(o: { poNumber: string; party: string | null }, loadNo: number, readyKg: number, vehicleMt: number): string {
  return `Inspection to arrange: ${o.poNumber}${o.party ? ` (${o.party})` : ''} – vehicle load ${loadNo} ready (${(readyKg / 1000).toFixed(2)} MT ready, not offered; load = ${vehicleMt} MT). Please arrange the inspection.`;
}
