import { cleanFilters, dailyWorkbook } from '@/modules/production/server/dailyEntry';

// Excel of the daily production entries (filters: from, to, machineId, orderId). No money in it.
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const f = cleanFilters(Object.fromEntries(sp.entries()));
  const buf = await dailyWorkbook(f);
  const name = `Daily_production_${f.from}${f.to !== f.from ? `_to_${f.to}` : ''}.xlsx`;
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    },
  });
}
