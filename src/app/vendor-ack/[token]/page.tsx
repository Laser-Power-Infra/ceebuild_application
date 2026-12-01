import { notFound } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { noticeByToken } from '@/modules/vendor/server/notices';
import { CHECK_LABEL, DECISION_TEXT, type NoticeDecision } from '@/lib/vendor/checks';
import type { NoticeFacts } from '@/lib/vendor/messages';
import { VendorAckForm } from '@/modules/vendor/ui/VendorAckForm';
import { VENDOR_RESPONSE_LABEL } from '@/modules/vendor/types';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Material discrepancy', robots: { index: false, follow: false } };

const dmy = (ymd: string | null) => (ymd && /^\d{4}-\d{2}-\d{2}/.test(ymd) ? `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}-${ymd.slice(0, 4)}` : (ymd ?? '–'));
const rs = (n: number) => `Rs ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Vendor's page (public, no login, Puja 01-12-2026): only this one discrepancy, from the vendor-safe
 * facts stored on the notice – never our client, project or order names.
 */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const n = await noticeByToken(token);
  if (!n) notFound();
  const f = n.facts as unknown as NoticeFacts;
  const r = await prisma.rmReceipt.findUnique({ where: { id: n.receiptId }, select: { photos: true } });
  const photos = Array.isArray(r?.photos) ? r.photos.length : 0;
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 p-4 text-sm">
      <header>
        <div className="text-xs text-slate-500">{f.company}</div>
        <h1 className="text-lg font-bold">Material discrepancy {f.noticeNo}</h1>
        <p className="text-slate-600">To: {f.vendorName}</p>
      </header>
      <section className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <div>PO no: <strong>{f.poNo}</strong>{f.poDate ? ` dated ${dmy(f.poDate)}` : ''}</div>
        <div>GRN: <strong>{f.grnNo}</strong> dated {dmy(f.grnDate)}</div>
        <div>Vehicle: {f.vehicleNo ?? '–'}</div>
        <div>Your invoice: {f.invoiceNo ?? '–'}</div>
      </section>
      <section className="rounded-lg border border-slate-200 bg-white p-3">
        <table className="min-w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500">
              {['Check', 'Section', 'Ordered', 'Received', 'Discrepancy', 'Decision', 'Debit'].map((h) => (
                <th key={h} className="px-1 font-semibold">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {f.items.map((i, k) => (
              <tr key={k} className="border-t border-slate-100 align-top">
                <td className="px-1 py-1">{CHECK_LABEL[i.code]}</td>
                <td className="px-1">{i.section ?? '–'}</td>
                <td className="px-1">{i.orderedLengthMm ? `${i.orderedLengthMm} mm` : ''}{i.orderedQty !== null ? ` × ${i.orderedQty}` : ''}</td>
                <td className="px-1">{i.receivedLengthMm ? `${i.receivedLengthMm} mm` : ''}{i.receivedQty !== null ? ` × ${i.receivedQty}` : ''}</td>
                <td className="px-1">{i.discrepancy}</td>
                <td className="px-1">{DECISION_TEXT[i.decision]}</td>
                <td className="px-1 text-right">{i.debit > 0 ? rs(i.debit) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 font-semibold">
          Decision: {DECISION_TEXT[f.decision as NoticeDecision]}
          {f.debitTotal > 0 ? ` – total debit ${rs(f.debitTotal)} (before GST)` : ''}
        </p>
        <p className="mt-1 text-xs text-slate-500">Rejection is per size lot in totality (never individual bars / pieces).</p>
      </section>
      {photos > 0 && (
        <section className="grid grid-cols-2 gap-2 md:grid-cols-3">
          {Array.from({ length: photos }, (_, k) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={k} id={`photo-${k + 1}`} src={`/api/vendor-ack/${token}/photo/${k + 1}`} alt={`Photo ${k + 1}`} className="w-full rounded border border-slate-200" />
          ))}
        </section>
      )}
      {n.status === 'CLOSED' ? (
        <p className="rounded bg-emerald-50 p-3 text-emerald-800">This discrepancy is closed.</p>
      ) : (
        <section className="rounded-lg border border-slate-200 bg-white p-3">
          {n.ackAt && (
            <p className="mb-2 text-xs text-slate-600">
              Acknowledged by {n.ackName} on {n.ackAt.toLocaleString('en-IN')} ({n.vendorResponse ? VENDOR_RESPONSE_LABEL[n.vendorResponse as keyof typeof VENDOR_RESPONSE_LABEL] : ''}). You can update your reply.
            </p>
          )}
          <VendorAckForm token={token} />
        </section>
      )}
    </main>
  );
}
