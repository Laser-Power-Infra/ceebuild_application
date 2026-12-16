// Check WhatsApp of stock assigned by the rule (rule 255, Puja 16-12-2026: "ready unassigned stock auto assign kr skte ho,
// just check ka whatsapp jaega"). Pure part – tests/stockCheckMsg.test.ts. Works order no. only (factory reader).

export interface StockCheckLine { markNo: string | null; section: string; lengthMm: number | null; pcs: number; galvanised?: boolean }

export function stockCheckText(wo: string, lines: StockCheckLine[], requestId: number): string {
  const rows = lines.slice(0, 15).map((l) => `- ${l.markNo ?? '–'}: ${l.pcs} pcs, ${l.section}${l.lengthMm ? ` x ${l.lengthMm} mm` : ''}${l.galvanised ? ' (galvanised)' : ''}`);
  const more = lines.length > 15 ? [`- and ${lines.length - 15} more line(s) in the app`] : [];
  return [`Stock assigned to ${wo} from free stock (request #${requestId}):`, ...rows, ...more, 'Please check the pieces in the yard (count, length, holes). If anything is wrong, reply here – it will be taken back to free stock.'].join('\n');
}

/** Staff messages go Mon–Sat 9 am – 7 pm IST only; others wait in the outbox. */
export function staffHours(now: Date): boolean {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  const h = ist.getUTCHours();
  return ist.getUTCDay() !== 0 && h >= 9 && h < 19;
}
