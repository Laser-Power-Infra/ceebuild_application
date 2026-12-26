import { dailyPlanPdf, stagePlanFiles } from '@/modules/factory/server/stagePlanWa';

export const maxDuration = 300;

// Preview of what goes to WhatsApp at 08:00 (Puja 24-12-2026): ?stage=1..7 = one stage's own PDF, ?drawings=1 = all live
// marks with part drawings, neither = all stages in one PDF. Read only, nothing is sent.
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  let f: { bytes: Uint8Array; fileName: string };
  if (q.get('drawings')) {
    const { liveDrawingsPdf } = await import('@/modules/factory/server/liveDrawings');
    f = await liveDrawingsPdf(new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('-'));
  } else if (q.get('stage')) {
    const { files, empty } = await stagePlanFiles();
    const one = files.find((x) => x.fileName.startsWith(`Ceebuild_${q.get('stage')}_`));
    if (!one) return new Response(`Nothing ready for this stage today. Stages with nothing: ${empty.join(', ') || '-'}`, { status: 404 });
    f = one;
  } else f = await dailyPlanPdf();
  return new Response(Buffer.from(f.bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${f.fileName}"` } });
}
