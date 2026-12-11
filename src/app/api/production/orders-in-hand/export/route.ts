import * as XLSX from 'xlsx';
import { orderStageProgress } from '@/modules/production/server/dailyPlan';
import { cleanInHandSort, inHandSheets, sortInHand } from '@/lib/orders/inHand';

// Excel of Orders in hand (user 05-12-2026), same order as the screen (?osort=due|po|mc|indent|prod&odir=asc|desc).
// Dates, kg and stage progress only – no money; the order by its works order no. (rule 241, no PO no. / client).
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const sort = cleanInHandSort(sp.get('osort'));
  const desc = sp.get('odir') === 'desc';
  const now = new Date(Date.now() + 5.5 * 3600_000).toISOString();
  const asOf = `${now.slice(0, 10).split('-').reverse().join('-')} ${now.slice(11, 16)}`;
  const rows = sortInHand(await orderStageProgress(), sort, desc);
  const { summary, details } = inHandSheets(rows, { asOf, sort, desc });
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(summary);
  ws['!cols'] = summary[1].map((h, k) => ({ wch: k === 0 ? 12 : Math.max(9, String(h).length + 2) }));
  ws['!freeze'] = { xSplit: 1, ySplit: 2 };
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 1, c: 0 }, e: { r: summary.length - 1, c: summary[1].length - 1 } }) };
  XLSX.utils.book_append_sheet(wb, ws, 'Orders in hand');
  const wd = XLSX.utils.aoa_to_sheet(details);
  wd['!cols'] = [{ wch: 12 }, { wch: 18 }, { wch: 6 }, { wch: 90 }];
  XLSX.utils.book_append_sheet(wb, wd, 'Stage details');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="Orders_in_hand_${now.slice(0, 10)}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  });
}
