// Offcut cut instruction to Pandeyji (Puja 21-12-2026, rule 291): every offcut the app allocates to an order (no
// approval) goes as a PERSONAL WhatsApp to Pandeyji – take this offcut, cut it to this length; when the mark has holes,
// get its part drawing from Tanmay and match. ONE message at a time: the next goes only after a reply to the previous
// one (or it is marked done). Pure (tests/offcutCut.test.ts).

export interface OffcutCutItem {
  allocationId: number;
  poNumber: string;
  markNo: string;
  source: string;
  sectionKey: string;
  sourceLengthMm: number;
  bars: number;
  cutLengthMm: number;
  pcs: number;
  hasHoles: boolean;
  drawingLink: string | null;
}

export function offcutCutText(i: OffcutCutItem, tanmay: { name: string; mobile: string } | null): string {
  const lines = [
    `Offcut se katai (allocation #${i.allocationId}):`,
    `${i.source} – ${i.sectionKey} × ${i.sourceLengthMm} mm${i.bars > 1 ? `, ${i.bars} pcs` : ''} – is offcut maal se ${i.cutLengthMm} mm ke ${i.pcs} piece katwaiye.`,
    `Order ${i.poNumber}, mark ${i.markNo}.`,
  ];
  if (i.hasHoles) {
    const who = tanmay ? `${tanmay.name}${tanmay.mobile ? ` (${tanmay.mobile})` : ''}` : 'Tanmay';
    lines.push(`Is mark mein holes hain – ${who} se is mark ki part drawing nikalwa kar match karwaiye.${i.drawingLink ? ` Drawing: ${i.drawingLink}` : ''}`);
  }
  lines.push('Kaam ho jaye to isi message pe reply kijiye – uske baad agla bhejenge.');
  return lines.join('\n');
}

/** Outbox statuses of a message still with the person (sent / about to be sent): the next waits. */
export const OFFCUT_ACTIVE = ['QUEUED', 'QUEUED_URGENT', 'HELD_HOURS', 'SENDING', 'SENT', 'OPEN'] as const;
/** Waiting for the previous message's reply. */
export const OFFCUT_WAITING = 'WAITING_PREV';

/** Which waiting row goes now: per number, the oldest waiting one when nothing is active for that number. */
export function offcutRelease(rows: { id: number; toNumber: string | null; status: string }[]): number[] {
  const byNo = new Map<string, { id: number; status: string }[]>();
  for (const r of rows) byNo.set(r.toNumber ?? '', [...(byNo.get(r.toNumber ?? '') ?? []), r]);
  const out: number[] = [];
  for (const list of byNo.values()) {
    if (list.some((r) => (OFFCUT_ACTIVE as readonly string[]).includes(r.status))) continue;
    const next = list.filter((r) => r.status === OFFCUT_WAITING).sort((a, b) => a.id - b.id)[0];
    if (next) out.push(next.id);
  }
  return out;
}
