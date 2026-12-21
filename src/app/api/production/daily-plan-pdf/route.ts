import { dailyPlanPdf } from '@/modules/factory/server/stagePlanWa';

// Today's daily plan (cutting + stage plans) as the portrait A4 PDF that goes to WhatsApp at 08:00 (Puja 21-12-2026).
export async function GET() {
  const { bytes, fileName } = await dailyPlanPdf();
  return new Response(Buffer.from(bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${fileName}"` } });
}
