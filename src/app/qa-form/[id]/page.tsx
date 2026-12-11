import { notFound } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { LOT_TYPE_LABEL, STAGES, columnsFor, formDef, formNoFor, type QaLotType } from '@/lib/qa/forms';
import { getQaRecord, listInstruments } from '@/modules/qa/server/service';
import { PrintButton } from '@/app/job-card/[id]/PrintButton';
import { CalibratedInstrumentsBlock } from '@/modules/factory/ui/CalibratedInstrumentsBlock';
import { parseWorksOrderNo, worksOrderNo } from '@/lib/orders/worksOrder';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'QA format · Ceebuild' };

const BLANK_ROWS = 15;

/**
 * Printable QA formats (Satya's request, Puja 01-12-2026).
 *   /qa-form/<record id>                              a saved record, filled
 *   /qa-form/blank?form=STAGE&stage=WELDING&order=5   the blank format to fill by hand, tied to the order
 *   /qa-form/f09                                      instrument calibration register F-09
 */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const cell = 'border border-black px-1.5 py-1 align-top';

  if (id === 'f09') {
    const rows = await listInstruments();
    return (
      <Sheet title="F-09 · Instrument calibration register" sub={`Printed ${new Date().toISOString().slice(0, 10)}`}>
        <table className="mt-2 w-full border-collapse">
          <thead>
            <tr className="bg-gray-100">
              {['Sl', 'Instrument', 'ID no.', 'Range', 'Least count', 'Calibration date', 'Due date', 'Agency', 'Certificate', 'Status'].map((h) => (
                <th key={h} className={`${cell} text-left`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id}>
                <td className={cell}>{i + 1}</td>
                <td className={cell}>{r.name}</td>
                <td className={cell}>{r.instrumentNo}</td>
                <td className={cell}>{r.rangeText ?? ''}</td>
                <td className={cell}>{r.leastCount ?? ''}</td>
                <td className={cell}>{r.calibrationDate ?? ''}</td>
                <td className={cell}>{r.dueDate ?? ''}</td>
                <td className={cell}>{r.agency ?? ''}</td>
                <td className={cell}>{r.certName ?? (r.certKey ? 'on file' : '')}</td>
                <td className={cell}><b>{r.status.replace('_', ' ')}</b></td>
              </tr>
            ))}
            {Array.from({ length: Math.max(0, 10 - rows.length) }).map((_, i) => (
              <tr key={`b${i}`}>{Array.from({ length: 10 }).map((__, j) => <td key={j} className={`${cell} h-6`} />)}</tr>
            ))}
          </tbody>
        </table>
      </Sheet>
    );
  }

  let form = formDef(sp.form ?? '');
  let stage = sp.stage ?? null;
  let header: Record<string, string> = {};
  let rows: Record<string, string>[] = [];
  // Rule 241 (Puja 11-12-2026): these are in-house QC formats (shop-floor blanks and saved records) – the order by its
  // works order no. only, no client PO / client / project. The QA dossier for the client (/api/qa/dossier) keeps the party.
  let meta: { wo: string; lot: string; date: string; reportNo: string; result: string; mark: string; by: string; remarks: string } = {
    wo: '', lot: '', date: '', reportNo: '', result: '', mark: '', by: '', remarks: '',
  };

  if (id === 'blank') {
    if (!form) notFound();
    const orderId = parseWorksOrderNo(sp.order) ?? Number(sp.order);
    if (Number.isInteger(orderId) && orderId > 0) {
      const o = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
      if (o) meta = { ...meta, wo: worksOrderNo(o.id) };
    }
    meta.lot = sp.lot ?? '';
  } else {
    const n = Number(id);
    if (!Number.isInteger(n) || n <= 0) notFound();
    const r = await getQaRecord(n);
    if (!r) notFound();
    form = formDef(r.form);
    if (!form) notFound();
    stage = r.stage;
    header = r.data.header ?? {};
    rows = r.data.rows ?? [];
    meta = {
      wo: r.order ? worksOrderNo(r.order.id) : '',
      lot: `${LOT_TYPE_LABEL[r.lotType as QaLotType] ?? r.lotType}: ${r.lotLabel ?? ''}`,
      date: r.recordDate,
      reportNo: r.reportNo ?? '',
      result: r.voidedAt ? `VOID (${r.voidReason ?? ''})` : (r.result ?? ''),
      mark: r.markNo ?? '',
      by: r.createdByName ?? '',
      remarks: r.remarks ?? '',
    };
  }
  const cols = columnsFor(form, stage);
  const stageLabel = form.key === 'STAGE' ? STAGES.find((s) => s.key === stage)?.label ?? '' : '';
  const qapSl = form.key === 'STAGE' ? STAGES.find((s) => s.key === stage)?.qapSl ?? form.qapSl : form.qapSl;
  const body = rows.length ? rows : Array.from({ length: id === 'blank' ? BLANK_ROWS : 0 }, () => ({}) as Record<string, string>);

  return (
    <Sheet title={`${formNoFor(form, stage)} · ${form.title}${stageLabel ? ` – ${stageLabel}` : ''}`} sub={`QAP ref. ${qapSl}`}>
      <table className="mt-2 w-full border-collapse">
        <tbody>
          <tr>
            <td className={cell}><b>Works order</b></td>
            <td className={cell} colSpan={3}>{meta.wo}</td>
          </tr>
          <tr>
            <td className={cell}><b>Lot</b></td>
            <td className={cell}>{meta.lot}</td>
            <td className={cell}><b>Date · report no.</b></td>
            <td className={cell}>{[meta.date, meta.reportNo].filter(Boolean).join(' · ')}</td>
          </tr>
          {form.header.reduce<[typeof form.header[number], typeof form.header[number] | undefined][]>((acc, f, i, a) => (i % 2 === 0 ? [...acc, [f, a[i + 1]]] : acc), []).map(([a, b]) => (
            <tr key={a.key}>
              <td className={cell}><b>{a.label}{a.unit ? ` (${a.unit})` : ''}</b></td>
              <td className={`${cell} h-6`}>{header[a.key] ?? ''}</td>
              <td className={cell}><b>{b ? `${b.label}${b.unit ? ` (${b.unit})` : ''}` : ''}</b></td>
              <td className={cell}>{b ? header[b.key] ?? '' : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {cols.length > 0 && (
        <table className="mt-2 w-full border-collapse">
          <thead>
            <tr className="bg-gray-100">
              <th className={`${cell} text-left`}>Sl</th>
              {cols.map((c) => (
                <th key={c.key} className={`${cell} text-left`}>{c.label}{c.unit ? ` (${c.unit})` : ''}</th>
              ))}
              {form.key === 'GALVANIZING' && <th className={`${cell} text-left`}>Mean (µm)</th>}
            </tr>
          </thead>
          <tbody>
            {body.map((r, i) => {
              const v = ['r1', 'r2', 'r3', 'r4', 'r5'].map((k) => Number(r[k])).filter((x) => Number.isFinite(x) && x > 0);
              return (
                <tr key={i}>
                  <td className={`${cell} h-6`}>{i + 1}</td>
                  {cols.map((c) => <td key={c.key} className={cell}>{r[c.key] ?? ''}</td>)}
                  {form.key === 'GALVANIZING' && <td className={cell}>{v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(1) : ''}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <table className="mt-2 w-full border-collapse">
        <tbody>
          <tr>
            <td className={cell}><b>Result</b></td>
            <td className={cell}>{meta.result || 'Accepted / Rejected'}</td>
            <td className={cell}><b>Remarks</b></td>
            <td className={`${cell} h-10`}>{meta.remarks}</td>
          </tr>
          <tr>
            <td className={cell}><b>Inspected by (QC)</b></td>
            <td className={`${cell} h-10`}>{meta.by}</td>
            <td className={cell}><b>Witnessed by (Purchaser / TPI)</b></td>
            <td className={cell} />
          </tr>
        </tbody>
      </table>
      {/* Lab & Instruments (factory floor 02-12-2026): calibrated instrument list on every test report. */}
      <CalibratedInstrumentsBlock onDate={meta.date || null} only={form.header.filter((h) => h.instrument).map((h) => header[h.key] ?? '').filter(Boolean)} />
      {form.fileRequired && <p className="mt-1">Attach the {form.key === 'GALVANIZING' ? 'NABL Preece and stripping report' : form.key === 'DISPATCH_CLEARANCE' ? 'Dispatch Clearance Certificate' : 'report / certificate'} to this record in the app.</p>}
    </Sheet>
  );
}

function Sheet({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-[1100px] bg-white p-4 text-[11px] text-black print:p-0">
      <style>{'@page { size: A4 landscape; margin: 8mm } @media print { .no-print { display: none } }'}</style>
      <div className="no-print mb-2 flex justify-end">
        <PrintButton />
      </div>
      <div className="flex items-center justify-between gap-4 border-b-2 border-black pb-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/ceebuild-logo.png" alt="Ceebuild" className="h-10" />
        <div className="text-center">
          <div className="text-base font-bold">CEEBUILD COMPANY PRIVATE LIMITED – QUALITY RECORD</div>
          <div className="text-sm font-bold">{title}</div>
        </div>
        <div className="text-right">{sub}</div>
      </div>
      {children}
    </main>
  );
}
