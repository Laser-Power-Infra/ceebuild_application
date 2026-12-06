import { isN8nRequest } from '@/lib/n8n';
import { UserError } from '@/lib/actionResult';
import { ingestRmQuote } from '@/modules/costing/server/rmEnquiry';

export const dynamic = 'force-dynamic';

/**
 * Supplier reply to a steel rate enquiry (Puja 06-12-2026). n8n watches the Laser inbox for "[CB-RATE-<id>]" and posts:
 * { enquiry: "[CB-RATE-12]" | 12, supplier?: "Aanchal Ispat", from: "sales@…", date: "07-12-2026", messageId,
 *   lines: [{ size: "ISA 50x50x5" | family: "ANGLE", rate: 52.3, gst: "EXTRA" | "INCLUDED", basis: "FOR" | "EX_WORKS",
 *             tc: true, validityDays: 7, minQtyMt: 10 }] }
 * Each line is checked (rate Rs 35–90/kg, GST extra – included is divided by 1.18 and flagged, ex-works + FREIGHT_MT,
 * TC yes, qty >= RM_ENQUIRY_MIN_MT, validity >= 3 days, move within RM_AUTO_MAX_MOVE_PCT of the last firm rate).
 * Reply: { enquiryId, supplier, results: [{ line, subject, status: AUTO | AUTO_NOT_LOWER | PENDING | DUPLICATE, rate, fails, notes }] }.
 * The same reply posted again is stored once (DUPLICATE).
 */
export async function POST(req: Request) {
  if (!isN8nRequest(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await req.json();
    return Response.json(await ingestRmQuote(body ?? {}, { id: null, name: 'n8n (automatic)' }));
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[n8n rm-quote]', e);
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
