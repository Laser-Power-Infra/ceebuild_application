// Daily approved-drawing follow-up to Arpan in CEEBUILD ORDERS (Puja 20-12-2026). Pure text.
export type DrawingGap = { client: string; po: string; marks: string[] };

export function drawingFollowupText(gaps: DrawingGap[], day: string, mention: string | null): string | null {
  const rows = gaps.filter((g) => g.marks.length).sort((a, b) => a.client.localeCompare(b.client) || a.po.localeCompare(b.po));
  if (!rows.length) return null;
  const nat = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  const lines = rows.map((g, i) => `${i + 1}. ${g.client} – PO ${g.po}: ${[...new Set(g.marks)].sort(nat).join(', ')} (${new Set(g.marks).size})`);
  return [
    `${mention ? `@${mention} ` : ''}Approved drawings pending – ${day}`,
    'Ye marks cutting plan mein hain lekin client ki approved drawing app mein nahi hai. Kripya approved drawing / approval letter bhej dijiye:',
    ...lines,
    '_Auto message from Ceebuild app (daily till received)._',
  ].join('\n');
}
