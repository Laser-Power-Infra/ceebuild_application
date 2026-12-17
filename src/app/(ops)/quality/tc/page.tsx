import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { itcStatus, ordersWithReceipts, tcRegister } from '@/modules/stores/server/inward';
import { getStoresSettings, ymd } from '@/modules/stores/server/common';
import { addPurchaseTcForm, readTcAiForm, reviewTcForm, saveHeatForm } from '@/app/actions/stores';
import { listPurchaseTcs, orderSections, ordersForPurchaseTc } from '@/modules/stores/server/purchaseTc';
import { Back, btn, btnGrey, Card, field, Msg, Page, Table, td } from '@/modules/stores/ui/kit';
import { TcUploadBox } from '@/modules/stores/ui/TcUploadBox';
import { BlockNote } from '@/components/hub/BlockNote';
import { fixHref } from '@/lib/ui/fixHref';
import { NABL_PARAMS, storeLotsNabl } from '@/modules/exceptions/server/nablStore';
import { storeLotNablForm } from '@/app/actions/exceptions';
import Link from 'next/link';
import { isCurrentExtract, NOT_READABLE, tcExtractView } from '@/lib/stores/tcExtract';
import { parseWorksOrderNo, worksOrderNo } from '@/lib/orders/worksOrder';

export const metadata = { title: 'Mill TCs · Ceebuild' };
export const dynamic = 'force-dynamic';

// Mill TCs at RM inward (Puja 01-12-2026): heat nos from the TC (typed, or read by AI – cached per file);
// heat flags are INTERNAL only; the client internal TC (ITC) only when every heat of the order is clear;
// a corrected mill TC auto-approves when only clerical fields changed.
// Puja 11-12-2026: no switch – every TC is read as soon as it is uploaded, ALL values printed on it (header, every heat /
// size line with full chemistry and mechanical values, footer) shown read-only under "All data read from the TC".

const STATUS_TONE: Record<string, string> = { APPROVED: 'text-green-700', AUTO_APPROVED_CLERICAL: 'text-green-700', PENDING_REVIEW: 'text-amber-700', REJECTED: 'text-red-700', SUPERSEDED: 'text-slate-400 line-through' };
type Flag = { param: string; value: number | null; limit: string; kind: string };
const CHEM = ['C', 'Mn', 'S', 'P', 'Si', 'CE'];
const MECH = ['YS', 'UTS', 'EL'];

export default async function Page_({ searchParams }: { searchParams: Promise<{ q?: string; order?: string; msg?: string; view?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  if (sp.view === 'store') return <StoreLots role={role} msg={sp.msg} />;
  const edit = can(role, 'receipt.tc');
  const reviewer = can(role, 'lot.decide');
  const q = sp.q ?? '';
  const back = `/quality/tc?q=${encodeURIComponent(q)}${sp.order ? `&order=${sp.order}` : ''}`;
  const [rows, settings, orders] = await Promise.all([tcRegister(parseWorksOrderNo(q) ? { orderId: parseWorksOrderNo(q) } : { q }), getStoresSettings(), ordersWithReceipts()]);
  // Rule 241 (Puja 11-12-2026): orders by their works order no. (WO-<id>); the supplier / mill stays.
  const orderId = parseWorksOrderNo(sp.order) ?? (Number(sp.order) || 0);
  const itc = orderId ? await itcStatus(orderId) : null;
  return (
    <Page title="Mill test certificates (RM inward)" sub="Heat flags are internal only – never on a client document · client ITC only when all heats are clear">
      <ViewTabs store={false} />
      <Msg msg={sp.msg} />
      <div className="flex flex-wrap items-end gap-3">
        <form action="/quality/tc" className="flex gap-2">
          <input name="q" defaultValue={q} placeholder="Receipt / supplier / WO no." className={field} />
          <button className={btnGrey}>Search</button>
        </form>
        <form action="/quality/tc" className="flex gap-2">
          <input type="hidden" name="q" value={q} />
          <select name="order" defaultValue={orderId || ''} className={field}>
            <option value="">Client ITC status – pick order</option>
            {orders.map((o) => <option key={o.id} value={o.id}>{worksOrderNo(o.id)}</option>)}
          </select>
          <button className={btnGrey}>Check</button>
        </form>
        {itc && (
          <span className={`rounded px-2 py-1 text-sm font-semibold ${itc.allowed ? 'bg-green-100 text-green-800' : 'bg-red-50 text-red-800'}`}>
            Client ITC {itc.allowed ? 'allowed' : `not allowed – ${itc.reason}`} ({itc.heats} heat(s), {itc.lots} lot(s))
          </span>
        )}
        {itc && !itc.allowed && (
          <BlockNote
            inline
            text="Client ITC blocked"
            clears="every lot has a heat no. from an uploaded mill TC and every heat is clear (or a NABL report is on the order's QA records)"
            href={fixHref(role, `/quality/tc?q=${encodeURIComponent(worksOrderNo(orderId))}&order=${orderId}`)}
            label="Show this order's receipts"
          />
        )}
        {itc && !itc.allowed && <BlockNote inline text="Open market / no TC" href={fixHref(role, `/factory/qc?order=${orderId}#compliance`)} label="NABL report on QA records" who="QC" />}
        <span className="text-xs text-slate-500">Every TC is read on upload (all values, one AI read per file) · default grade {settings.tcDefaultGrade}</span>
      </div>
      <PurchaseTcCard edit={edit} orderId={orderId} back={back} />
      {rows.map((r) => (
        <Card key={r.id} title={`${r.receiptNo} · ${r.supplier ?? ''} · ${worksOrderNo(r.order.id)} · ${ymd(r.receiptDate)}`}>
          <div className="mb-2 text-xs text-slate-600">Lots: {r.lots.map((l) => `${l.sectionLabel ?? l.sectionKey} × ${l.measuredLengthMm} × ${l.nos}${l.heatNo ? ` [${l.heatNo}]` : ''}`).join(' · ')}</div>
          {r.tcs.map((t) => (
            <div key={t.id} className="mb-3 rounded border border-slate-100 p-2">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <b>TC v{t.version}</b> {t.tcNo ?? ''} {t.mill ? `· ${t.mill}` : ''}
                <span className={`font-semibold ${STATUS_TONE[t.status] ?? ''}`}>{t.status.replace(/_/g, ' ')}</span>
                {t.fileKey && <a className="text-blue-700 underline" href={`/api/attachments/${encodeURIComponent(t.fileKey)}`} target="_blank" rel="noreferrer">{t.fileName}</a>}
                {t.diff && <span className="text-xs text-slate-600">changes: {JSON.stringify(t.diff)}</span>}
                {t.active && edit && t.fileKey && (
                  <form action={readTcAiForm}>
                    <Back to={back} />
                    <input type="hidden" name="tcId" value={t.id} />
                    <button className={btnGrey}>Read TC (AI){t.aiAt ? ' again – cached' : ''}</button>
                  </form>
                )}
                {t.active && reviewer && t.status === 'PENDING_REVIEW' && (
                  <form action={reviewTcForm} className="flex gap-1">
                    <Back to={back} />
                    <input type="hidden" name="tcId" value={t.id} />
                    <button name="status" value="APPROVED" className={btn}>Approve</button>
                    <button name="status" value="REJECTED" className={btnGrey}>Reject</button>
                  </form>
                )}
                {t.active && !reviewer && t.status === 'PENDING_REVIEW' && <BlockNote inline text="TC waits for review" clears="a lot decider approves it here" who="QC head / Admin" />}
              </div>
              {t.heats.length > 0 && (
                <Table head={['Heat', 'Grade', ...CHEM.map((c) => `${c} %`), 'YS', 'UTS', 'EL %', 'Lot', 'Internal flags', '']} min={1200}>
                  {t.heats.map((h) => {
                    const chem = (h.chem ?? {}) as Record<string, number | null>;
                    const mech = (h.mech ?? {}) as Record<string, number | null>;
                    const flags = (h.flags ?? []) as Flag[];
                    const fid = `heat-${h.id}`;
                    return (
                      <tr key={h.id} className={h.clear ? '' : 'bg-amber-50'}>
                        <td className={td}><b>{h.heatNo}</b></td>
                        <td className={td}><input form={fid} name="grade" defaultValue={h.grade ?? ''} className={`${field} w-20`} /></td>
                        {CHEM.map((c) => <td key={c} className={td}><input form={fid} name={`c_${c}`} defaultValue={chem[c] ?? ''} className={`${field} w-16`} /></td>)}
                        {MECH.map((m) => <td key={m} className={td}><input form={fid} name={`m_${m}`} defaultValue={mech[m] ?? ''} className={`${field} w-16`} /></td>)}
                        <td className={td}>
                          <select form={fid} name="lotId" defaultValue={h.lotId ?? ''} className={field}>
                            <option value="">–</option>
                            {r.lots.map((l) => <option key={l.id} value={l.id}>{l.sectionLabel ?? l.sectionKey} {l.measuredLengthMm}</option>)}
                          </select>
                        </td>
                        <td className={td}>{h.clear ? <span className="text-green-700">clear</span> : flags.map((f) => <div key={f.param} className="text-xs text-red-700">{f.param} {f.value ?? 'missing'} ({f.limit})</div>)}</td>
                        <td className={td}>
                          {edit && t.active && (
                            <form id={fid} action={saveHeatForm}>
                              <Back to={back} />
                              <input type="hidden" name="heatId" value={h.id} />
                              <button className={btnGrey}>Save</button>
                            </form>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </Table>
              )}
              <TcReadView t={t} />
            </div>
          ))}
          {/* Puja 10-12-2026 ("TC not added"): one TC box – photo / PDF up to 20 MB saved when picked, error shown here. */}
          {!edit && !r.tcs.some((t) => t.active) && <BlockNote text="No mill TC uploaded" clears="Stores uploads the TC here" who="Stores / receipt editor" />}
          {edit && (
            <div className="border-t pt-2">
              <TcUploadBox receiptId={r.id} receiptNo={r.receiptNo} supersedes={r.tcs.filter((t) => t.active).map((t) => ({ id: t.id, label: `v${t.version} ${t.tcNo ?? ''}`.trim() }))} />
            </div>
          )}
        </Card>
      ))}
      {!rows.length && <p className="text-sm text-slate-600">No receipts found.</p>}
    </Page>
  );
}

/**
 * Everything read from the TC file (Puja 11-12-2026 "ALL data will be extracted from the TC"), read-only, with the file
 * link: header, each heat / size line (all elements, mechanical, bend, impact, hardness, remarks), footer. A value that
 * is printed but could not be read shows "not readable" – never guessed. Corrections are made on the heat rows above.
 */
function TcReadView({ t }: { t: { aiExtract: unknown; aiAt: Date | null; fileKey: string | null; fileName: string | null; active: boolean } }) {
  if (!t.fileKey) return null;
  if (!t.aiExtract) return t.active ? <p className="mt-1 text-xs text-amber-700">Not read yet – the TC is read as soon as it is uploaded; a file that could not be read is tried again every hour. Heat values can still be typed above.</p> : null;
  const v = tcExtractView(t.aiExtract);
  const nr = (s: string) => (s === NOT_READABLE ? <i className="text-amber-700">{s}</i> : s);
  return (
    <details className="mt-2 rounded border border-slate-100 bg-slate-50 p-2 text-xs">
      <summary className="cursor-pointer font-semibold text-slate-700">
        All data read from the TC – {v.lines.length} line(s){t.aiAt ? ` · read ${ymd(t.aiAt)}` : ''} · read-only, check against the{' '}
        <a className="text-blue-700 underline" href={`/api/attachments/${encodeURIComponent(t.fileKey)}`} target="_blank" rel="noreferrer">{t.fileName ?? 'TC file'}</a>
      </summary>
      {!isCurrentExtract(t.aiExtract) && <p className="mt-1 text-amber-700">Read before 11-12-2026 (heat no. and 9 values only) – the full read of this file follows by itself (hourly TC reading); values on the heats above are kept.</p>}
      {v.header.length > 0 && (
        <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5 md:grid-cols-4">
          {v.header.map((h) => (
            <div key={h.label} className="flex gap-1">
              <dt className="text-slate-500">{h.label}:</dt>
              <dd className="font-medium">{nr(h.value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {v.lines.length > 0 && (
        <Table head={['Heat', 'Section / size', 'Length', 'Pcs', 'Bundles', 'Weight', 'Grade', 'Chemistry (%)', 'Mechanical', 'Remarks', 'Not readable']} min={1400}>
          {v.lines.map((l, n) => (
            <tr key={`${l.heat}-${n}`}>
              <td className={td}><b>{l.heat}</b></td>
              <td className={td}>{nr(l.size)}</td>
              <td className={td}>{nr(l.length)}</td>
              <td className={td}>{nr(l.pcs)}</td>
              <td className={td}>{nr(l.bundles)}</td>
              <td className={td}>{nr(l.weight)}</td>
              <td className={td}>{nr(l.grade)}</td>
              <td className={td}>{l.chem}</td>
              <td className={td}>{l.mech}</td>
              <td className={td}>{l.remarks}</td>
              <td className={`${td} text-amber-700`}>{l.notReadable}</td>
            </tr>
          ))}
        </Table>
      )}
      {v.footer.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-slate-700">
          {v.footer.map((f) => <li key={f}>{f}</li>)}
        </ul>
      )}
    </details>
  );
}

function ViewTabs({ store }: { store: boolean }) {
  const t = (on: boolean) => `rounded-full border px-3 py-1 text-xs ${on ? 'border-slate-900 font-bold' : 'border-slate-300'}`;
  return (
    <div className="flex gap-2">
      <Link href="/quality/tc" className={t(!store)}>Receipts (mill TCs)</Link>
      <Link href="/quality/tc?view=store" className={t(store)}>Store lots – NABL report</Link>
    </div>
  );
}

/**
 * Store lots with no traceable mill TC (management 11-12-2026): the NABL report is uploaded against the lot itself
 * (never another lot), its values checked against the TC limits; within limits = "NABL test to be arranged" clears.
 * An order the lot is assigned to later inherits the report (read by lot).
 */
async function StoreLots({ role, msg }: { role: string; msg?: string }) {
  const edit = can(role, 'qa.edit') || can(role, 'receipt.edit');
  const lots = await storeLotsNabl();
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return (
    <Page title="Store lots – NABL report" sub="Store stock / offcuts with no mill TC: upload the NABL lab report against the lot · values checked against the TC limits">
      <ViewTabs store />
      <Msg msg={msg} />
      {!lots.length && <p className="text-sm text-slate-600">No store lot needs a NABL report.</p>}
      {lots.map((l) => (
        <Card key={l.stockId} title={l.label}>
          <div id={`lot-${l.stockId}`} className="mb-2 text-xs">
            {l.open ? <span className="rounded bg-amber-200 px-1.5 py-0.5 font-bold text-amber-900">NABL TEST TO BE ARRANGED</span> : <span className="font-semibold text-green-700">NABL report on record – flag cleared</span>}
            {l.reports.map((r) => (
              <div key={r.id} className="mt-1">
                Report {r.reportNo ?? '–'} · {r.date} · <b className={r.result === 'FAIL' ? 'text-red-700' : 'text-green-700'}>{r.result}</b> · {r.by ?? ''}
                {r.fileKey ? <> · <a className="text-blue-700 underline" href={`/api/qa/file?key=${encodeURIComponent(r.fileKey)}`} target="_blank" rel="noreferrer">{r.fileName ?? 'file'}</a></> : null}
              </div>
            ))}
          </div>
          {edit && l.open && (
            <form action={storeLotNablForm} encType="multipart/form-data" className="grid gap-2 text-xs">
              <Back to={`/quality/tc?view=store#lot-${l.stockId}`} />
              <input type="hidden" name="stockId" value={l.stockId} />
              <div className="flex flex-wrap gap-2">
                <input name="lab" required placeholder="NABL lab" className={`${field} w-40`} />
                <input name="reportNo" placeholder="Report no." className={`${field} w-32`} />
                <input name="recordDate" type="date" defaultValue={today} max={today} required className={field} />
                <input name="heatNo" required placeholder="Heat no. / tag on the report" className={`${field} w-40`} />
                <input name="grade" placeholder="Grade found (E250 …)" className={`${field} w-36`} />
              </div>
              <div className="flex flex-wrap gap-2">
                {NABL_PARAMS.map((k) => <input key={k} name={`v_${k}`} placeholder={k} inputMode="decimal" className={`${field} w-16`} />)}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input name="file" type="file" accept="image/*,application/pdf" required className="text-xs" />
                <button className={btn}>Save NABL report</button>
              </div>
            </form>
          )}
        </Card>
      ))}
    </Page>
  );
}

/**
 * Mill TC with the purchase line (Puja 17-12-2026): the purchaser uploads the TC for an order + section when it comes
 * with the purchase – also when the material is bought ready and never entered as an RM receipt (GI pipe, bought-out).
 * It counts for the inspection call's mill TC check and goes on the receipt of that section by itself.
 */
async function PurchaseTcCard({ edit, orderId, back }: { edit: boolean; orderId: number; back: string }) {
  const [list, orders, sections] = await Promise.all([listPurchaseTcs(orderId || null), edit ? ordersForPurchaseTc() : Promise.resolve([]), orderId ? orderSections(orderId) : Promise.resolve([])]);
  if (!edit && !list.length) return null;
  return (
    <Card id="purchase-tc" title="Mill TC with the purchase (before / without an RM receipt)">
      <p className="mb-2 text-xs text-slate-600">For material bought for an order whose TC comes with the purchase – e.g. GI pipe bought galvanised or ready-made items. It counts for the inspection call&apos;s mill TC check and is put on the RM receipt of that section by itself when one is entered.</p>
      {edit && (
        <form action={addPurchaseTcForm} className="mb-3 flex flex-wrap items-end gap-2 text-sm">
          <input type="hidden" name="_back" value={`${back}#purchase-tc`} />
          <label className="flex flex-col text-xs">Order
            <select name="orderId" defaultValue={orderId || ''} required className={field}>
              <option value="">Pick order</option>
              {orders.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <label className="flex flex-col text-xs">Section / size
            <input name="section" list="ptc-sections" required placeholder="e.g. 40NB x 3.2 pipe" className={field} />
            <datalist id="ptc-sections">{sections.map((x) => <option key={x.key} value={x.text} />)}</datalist>
          </label>
          <label className="flex flex-col text-xs">Supplier<input name="vendor" className={field} placeholder="e.g. Utkarsh India Ltd" /></label>
          <label className="flex flex-col text-xs">Our PO / invoice ref<input name="purchaseRef" className={field} /></label>
          <label className="flex flex-col text-xs">TC no.<input name="tcNo" className={field} /></label>
          <label className="flex flex-col text-xs">TC date<input name="tcDate" type="date" className={field} /></label>
          <label className="flex flex-col text-xs">Heat nos<input name="heats" className={field} placeholder="comma separated" /></label>
          <label className="flex flex-col text-xs">TC file (PDF / photo)<input name="file" type="file" accept="application/pdf,image/*" className="text-xs" /></label>
          <button className={btn}>Save TC</button>
        </form>
      )}
      {!!list.length && (
        <Table head={['Order', 'Section', 'Supplier', 'TC no. / heat', 'File', 'On receipt', 'By']}>
          {list.map((t) => (
            <tr key={t.id}>
              <td className={td}>{worksOrderNo(t.orderId)}</td>
              <td className={td}>{t.sectionText ?? t.sectionKey}</td>
              <td className={td}>{t.vendorName ?? '–'}{t.purchaseRef ? ` · ${t.purchaseRef}` : ''}</td>
              <td className={td}>{[t.tcNo, t.heatNos].filter(Boolean).join(' · ') || '–'}</td>
              <td className={td}>{t.fileKey ? <a className="text-blue-700 hover:underline" href={`/api/attachments/${encodeURIComponent(t.fileKey)}`} target="_blank" rel="noreferrer">{t.fileName ?? 'TC'}</a> : '–'}</td>
              <td className={td}>{t.receiptId ? `receipt #${t.receiptId}` : 'not yet'}</td>
              <td className={td}>{t.createdByName ?? ''}</td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}
