// Read-only view of the migrated planning register (Samrat's sheet, snapshot 28-11-2026) for one order
// or PO, so Satya can validate open orders. Server component: no editing here.
import { FLAG_LABELS, TBC, poLabel } from '@/lib/register/transform';
import type { RegisterLineView, RegisterView as View } from '../server/query';

const fmt = (v: number | null | undefined, dp = 3) =>
  v === null || v === undefined ? '' : v.toLocaleString('en-IN', { maximumFractionDigits: dp });
const SHORT: Record<string, string> = {
  CUTTING: 'Cut', PUNCHING: 'Punch', BENDING: 'Bend', WELDING: 'Weld', NOTCHING: 'Notch', MARKING: 'Mark',
  THREADING: 'Thread', PACKING: 'Pack', DRILLING: 'Drill', HIT_BENDING: 'Hit bend', SEGREGATION: 'Segr.',
  READY_FOR_SALE: 'Ready', SALE: 'Sale', ANL_OUT: 'Anl out', ANL_IN: 'Anl in', GAL_OUT: 'Gal out', GAL_IN: 'Gal in',
};
// Flags Satya acts on, in the colour they show.
const FLAG_STYLE: Record<string, string> = {
  TBC: 'bg-amber-100 text-amber-900',
  QTY_SPLIT_UNCLEAR: 'bg-red-100 text-red-900',
  KGM_DIFF_IS: 'bg-violet-100 text-violet-900',
  PO_REF_NOT_PO: 'bg-slate-200 text-slate-800',
  DRAWING_PENDING: 'bg-red-100 text-red-900',
  MARK_NOT_IN_APP_BOM: 'bg-orange-100 text-orange-900',
};

function Flag({ f, title }: { f: string; title?: string }) {
  return (
    <span title={title} className={`mr-1 inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold ${FLAG_STYLE[f] ?? 'bg-slate-100 text-slate-700'}`}>
      {FLAG_LABELS[f] ?? f}
    </span>
  );
}

function q(x: { nos: number | string | null; kg: number | string | null } | undefined) {
  if (!x) return '';
  if (x.nos === TBC || x.kg === TBC) return 'To be confirmed';
  return [x.nos !== null ? `${fmt(x.nos as number, 2)} nos` : null, x.kg !== null && x.kg !== 0 ? `${fmt(x.kg as number, 1)} kg` : null].filter(Boolean).join(' / ');
}

function Done({ l }: { l: RegisterLineView }) {
  const parts = Object.entries(l.processDone).filter(([, v]) => v.nos !== null && v.nos !== 0 && v.nos !== TBC);
  const tbc = Object.entries(l.processDone).filter(([, v]) => v.nos === TBC || v.kg === TBC).map(([k]) => SHORT[k] ?? k);
  return (
    <>
      {parts.map(([k, v]) => (
        <div key={k} className="whitespace-nowrap">{SHORT[k] ?? k}: {q(v)}</div>
      ))}
      {tbc.length > 0 && <div className="whitespace-nowrap text-amber-800">{tbc.join(', ')}: to be confirmed</div>}
    </>
  );
}

function yn(v: string | null) {
  return v === 'YES' ? 'Yes' : v === 'NOT_REQUIRED' ? 'Not required' : v === TBC ? 'To be confirmed' : '';
}

export function RegisterView({ data, title, orderLink }: { data: View; title: string; orderLink?: { id: number; po: string } | null }) {
  const { lines, lots } = data;
  const count = (f: string) => lines.filter((l) => l.flags.includes(f)).length;
  const reqKg = lines.reduce((a, l) => a + (l.reqKg ?? 0), 0);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-xs font-bold text-slate-500">
          {orderLink ? (
            <>
              <a href="/orders" className="hover:underline">Orders</a> / <a href={`/orders/${orderLink.id}`} className="hover:underline">PO {orderLink.po}</a> / Planning register
            </>
          ) : (
            <a href="/planning/register" className="hover:underline">Planning register</a>
          )}
        </p>
        <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
        <p className="text-xs text-slate-500">
          {data.client ?? '–'}
          {data.project ? ` · ${data.project}` : ''}
          {data.state ? ` · ${data.state}` : ''} · migrated from Samrat&apos;s register &quot;CEEBUILD ORDER TO EXECUTION&quot; (snapshot 28-11-2026), read-only.
          Done / balance columns of the sheet are not shown: the app computes them from its own entries.
        </p>
      </div>

      {lines.length === 0 ? (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">No register rows for this order.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-lg border border-slate-200 px-3 py-2"><b>{lines.length}</b> BOM lines</span>
            <span className="rounded-lg border border-slate-200 px-3 py-2"><b>{lots.length}</b> planning lots</span>
            {data.hiddenDuplicates > 0 && (
              <span className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800" title="Same planning no + PO + mark + item + qty repeated in the sheet: the first line is kept, the repeats are not counted">
                <b>{data.hiddenDuplicates}</b> repeated lines hidden
              </span>
            )}
            <span className="rounded-lg border border-slate-200 px-3 py-2"><b>{fmt(reqKg / 1000, 3)}</b> MT required (this PO&apos;s share)</span>
            <span className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2"><b>{count('TBC')}</b> To be confirmed</span>
            <span className="rounded-lg border border-red-300 bg-red-50 px-3 py-2"><b>{count('QTY_SPLIT_UNCLEAR')}</b> Qty split unclear</span>
            <span className="rounded-lg border border-violet-300 bg-violet-50 px-3 py-2"><b>{count('KGM_DIFF_IS')}</b> kg/m differs from IS</span>
          </div>

          <section>
            <h2 className="mb-1 text-sm font-bold text-slate-700">Planning lots and MC</h2>
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    {['Planning no', 'Planning date', 'Planning qty', 'MC no', 'MC date', 'MC qty', 'Require date', 'Lines', ''].map((h) => (
                      <th key={h} className="px-2 py-1.5 font-bold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lots.map((l) => (
                    <tr key={`${l.planningNo}|${l.poNumber}`} className="border-t border-slate-100">
                      <td className="px-2 py-1 font-mono">{l.planningNo}</td>
                      <td className="px-2 py-1">{l.planningDate ?? ''}</td>
                      <td className="px-2 py-1">{l.splitUnclear ? <Flag f="QTY_SPLIT_UNCLEAR" /> : `${fmt(l.planningQty)} ${l.uom ?? ''}`}</td>
                      <td className="px-2 py-1">{l.mcNo ?? ''}</td>
                      <td className="px-2 py-1">{l.mcDate ?? ''}</td>
                      <td className="px-2 py-1">{l.splitUnclear ? '' : fmt(l.mcQty)}</td>
                      <td className="px-2 py-1">{l.requireDate ?? ''}</td>
                      <td className="px-2 py-1">{l.lineCount}</td>
                      <td className="px-2 py-1 text-slate-500">{l.poNumber}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h2 className="mb-1 text-sm font-bold text-slate-700">BOM against planning (one row per mark per lot)</h2>
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    {['Row', 'Planning', 'Sl', 'Mark', 'Item / member', 'Section', 'Length mm', 'Unit wt', 'Cut length / prod wt', 'Qty/set', 'Sets', 'Req nos', 'Req kg', 'Indent / stock', 'RM kg/m (IS)', 'RM ordered / recd', 'Route', 'Done (snapshot)', 'Job work', 'Insp / DI', 'Drawing', 'Flags'].map((h) => (
                      <th key={h} className="whitespace-nowrap px-2 py-1.5 font-bold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.id} className="border-t border-slate-100 align-top">
                      <td className="px-2 py-1 text-slate-500">{l.sheetRow}</td>
                      <td className="whitespace-nowrap px-2 py-1 font-mono">{l.planningNo}<div className="font-sans text-slate-500">{l.planningDate ?? ''}</div></td>
                      <td className="px-2 py-1">{l.bomSlNo ?? ''}</td>
                      <td className="whitespace-nowrap px-2 py-1 font-bold">{l.markNo ?? ''}</td>
                      <td className="min-w-[14rem] px-2 py-1">{l.member ?? ''}<div className="text-slate-500">{l.item ?? ''}</div></td>
                      <td className="whitespace-nowrap px-2 py-1">{[l.rmType, l.section].filter(Boolean).join(' ')}</td>
                      <td className="px-2 py-1 text-right">{fmt(l.lengthMm, 1)}</td>
                      <td className="px-2 py-1 text-right">{fmt(l.unitWtKg)}</td>
                      <td className="whitespace-nowrap px-2 py-1 text-right">{fmt(l.cuttingLengthMm, 1)}{l.prodUnitWtKg !== null ? ` / ${fmt(l.prodUnitWtKg)}` : ''}</td>
                      <td className="px-2 py-1 text-right">{fmt(l.qtyPerSet)}</td>
                      <td className="px-2 py-1 text-right">{fmt(l.sets)}</td>
                      <td className="px-2 py-1 text-right">
                        {l.reqNos !== null ? fmt(l.reqNos) : l.combinedReqNos !== null ? <span title={`Combined for ${l.poNumberRaw.replace(/\n/g, ' / ')}`}>({fmt(l.combinedReqNos)} combined)</span> : ''}
                      </td>
                      <td className="px-2 py-1 text-right">{l.reqKg !== null ? fmt(l.reqKg, 1) : l.combinedReqKg !== null ? `(${fmt(l.combinedReqKg, 1)} combined)` : ''}</td>
                      <td className="whitespace-nowrap px-2 py-1">
                        {l.indentKind === 'INDENT' ? l.indentNo : l.indentKind === 'FROM_STOCK' ? <span className="font-bold text-emerald-800">From stock</span> : ''}
                        {l.indentNote ? <div className="text-slate-500">{l.indentNote}</div> : null}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1 text-right">
                        {fmt(l.rmKgPerM)}
                        {l.rmKgPerMIs !== null ? <span className="text-slate-500"> ({fmt(l.rmKgPerMIs)})</span> : ''}
                        {l.flags.includes('KGM_DIFF_IS') && l.kgmDiffPct !== null ? <div className="font-bold text-violet-800">{l.kgmDiffPct > 0 ? '+' : ''}{l.kgmDiffPct}%</div> : null}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1 text-right">
                        {l.rmOrderLengthMm !== null ? `${fmt(l.rmOrderLengthMm, 0)} mm × ` : ''}{fmt(l.rmOrderQty)}{l.rmReceivedQty !== null ? ` / ${fmt(l.rmReceivedQty)}` : ''}
                      </td>
                      <td className="min-w-[10rem] px-2 py-1">{l.route.join(' › ')}</td>
                      <td className="px-2 py-1"><Done l={l} /></td>
                      <td className="whitespace-nowrap px-2 py-1">
                        {[l.anlParty ? `Anl: ${l.anlParty}` : null, l.giParty ? `GI: ${l.giParty}` : null].filter(Boolean).join(' · ')}
                        {Object.keys(l.jobWork).length > 0 && <div className="text-amber-800">{Object.values(l.jobWork).some((v) => v.nos === TBC || v.kg === TBC) ? 'Out / in: to be confirmed' : Object.entries(l.jobWork).map(([k, v]) => `${SHORT[k]} ${q(v)}`).join(', ')}</div>}
                        {l.jobAllocatedTo ? <div className="text-slate-500">Job: {l.jobAllocatedTo}{l.jobTargetDate ? ` by ${l.jobTargetDate}` : ''}{l.jobActualReturnDate ? `, back ${l.jobActualReturnDate}` : ''}</div> : null}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1">
                        {[l.inspectionOffer && `Offer: ${yn(l.inspectionOffer)}`, l.inspectionDone && `Done: ${yn(l.inspectionDone)}`, l.diReceived && `DI: ${yn(l.diReceived)}`].filter(Boolean).join(' · ')}
                      </td>
                      <td className="px-2 py-1">{l.drawingUrl ? <a href={l.drawingUrl} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">Drawing</a> : ''}</td>
                      <td className="min-w-[10rem] px-2 py-1">
                        {l.flags.filter((f) => f !== 'NO_APP_ORDER').map((f) => (
                          <Flag key={f} f={f} title={f === 'TBC' ? `Error cells in the sheet: ${l.tbcFields.join(', ')}` : f === 'QTY_SPLIT_UNCLEAR' ? `PO cell: ${l.poNumberRaw.replace(/\n/g, ' / ')}` : undefined} />
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

export const registerTitle = (po: string, data: View) => `Planning register · ${poLabel(po, data.client, data.project, data.state)}`;
