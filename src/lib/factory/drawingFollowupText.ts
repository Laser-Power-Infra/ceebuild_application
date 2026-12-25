// Approved-drawing follow-up to Arpan in CEEBUILD ORDERS (Puja 20-12-2026). Pure text and rules.
export type DrawingGap = { client: string; po: string; marks: string[] };

export interface GapCheck extends DrawingGap { orderId: number; /** Client drawing files on the order. */ filesOnOrder: number; /** Marks already asked for. */ asked: string[] }
/**
 * Checked before every message (Puja 25-12-2026 "ye whatsapp kyun ja rha h"; 24-12 "revalidate before each message, no
 * duplicates"): not for a client without reminders (LCC), not when the client's drawing is on the order (we link it),
 * and each mark is asked for once.
 */
export function gapsToAsk(gaps: GapCheck[], skip: string): { ask: GapCheck[]; left: string[] } {
  const words = skip.split(/[,;]+/).map((w) => w.trim().toLowerCase()).filter(Boolean);
  const ask: GapCheck[] = [];
  const left: string[] = [];
  for (const g of gaps) {
    const marks = [...new Set(g.marks)];
    const fresh = marks.filter((m) => !g.asked.includes(m));
    if (words.some((w) => `${g.client} ${g.po}`.toLowerCase().includes(w))) left.push(`${g.po}: no reminders to this client (${marks.length} mark(s))`);
    else if (g.filesOnOrder > 0) left.push(`${g.po}: ${g.filesOnOrder} client drawing file(s) on the order – to be linked by us: ${marks.join(', ')}`);
    else if (!fresh.length) left.push(`${g.po}: already asked – ${marks.join(', ')}`);
    else ask.push({ ...g, marks: fresh });
  }
  return { ask, left };
}

export function drawingFollowupText(gaps: DrawingGap[], day: string, mention: string | null): string | null {
  const rows = gaps.filter((g) => g.marks.length).sort((a, b) => a.client.localeCompare(b.client) || a.po.localeCompare(b.po));
  if (!rows.length) return null;
  const nat = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  const lines = rows.map((g, i) => `${i + 1}. ${g.client} – PO ${g.po}: ${[...new Set(g.marks)].sort(nat).join(', ')} (${new Set(g.marks).size})`);
  return [
    `${mention ? `@${mention} ` : ''}Approved drawings pending – ${day}`,
    'Ye marks cutting plan mein hain lekin client ki approved drawing app mein nahi hai. Kripya approved drawing / approval letter bhej dijiye:',
    ...lines,
    '_Auto message from Ceebuild app._',
  ].join('\n');
}
