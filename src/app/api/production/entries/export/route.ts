import { cleanListFilters } from '@/lib/planning/entryDetails';
import { entriesWorkbook } from '@/modules/production/server/entryList';

// Excel of the production entries (production_entry + earlier daily entries of the range).
// Filters: from, to, machineId, orderId. No money in it.
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const f = cleanListFilters(Object.fromEntries(sp.entries()), new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10));
  const buf = await entriesWorkbook(f);
  const name = `Production_entries_${f.from}${f.to !== f.from ? `_to_${f.to}` : ''}.xlsx`;
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    },
  });
}
