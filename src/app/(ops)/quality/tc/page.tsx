import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { itcStatus, ordersWithReceipts, tcRegister } from '@/modules/stores/server/inward';
import { getStoresSettings, ymd } from '@/modules/stores/server/common';
import { readTcAiForm, reviewTcForm, saveHeatForm, uploadTcForm } from '@/app/actions/stores';
import { Back, btn, btnGrey, Card, field, Msg, Page, Table, td } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Mill TCs · Ceebuild' };
export const dynamic = 'force-dynamic';

// Mill TCs at RM inward (Puja 01-12-2026): heat nos from the TC (typed, or AI – optional, cached per file);
// heat flags are INTERNAL only; the client internal TC (ITC) only when every heat of the order is clear;
// a corrected mill TC auto-approves when only clerical fields changed.

const STATUS_TONE: Record<string, string> = { APPROVED: 'text-green-700', AUTO_APPROVED_CLERICAL: 'text-green-700', PENDING_REVIEW: 'text-amber-700', REJECTED: 'text-red-700', SUPERSEDED: 'text-slate-400 line-through' };
type Flag = { param: string; value: number | null; limit: string; kind: string };
const CHEM = ['C', 'Mn', 'S', 'P', 'Si', 'CE'];
const MECH = ['YS', 'UTS', 'EL'];

export default async function Page_({ searchParams }: { searchParams: Promise<{ q?: string; order?: string; msg?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'receipt.edit');
  const reviewer = can(role, 'lot.decide');
  const q = sp.q ?? '';
  const back = `/quality/tc?q=${encodeURIComponent(q)}${sp.order ? `&order=${sp.order}` : ''}`;
  const [rows, settings, orders] = await Promise.all([tcRegister({ q }), getStoresSettings(), ordersWithReceipts()]);
  const orderId = Number(sp.order) || 0;
  const itc = orderId ? await itcStatus(orderId) : null;
  return (
    <Page title="Mill test certificates (RM inward)" sub="Heat flags are internal only – never on a client document · client ITC only when all heats are clear">
      <Msg msg={sp.msg} />
      <div className="flex flex-wrap items-end gap-3">
        <form action="/quality/tc" className="flex gap-2">
          <input name="q" defaultValue={q} placeholder="Receipt / supplier / PO" className={field} />
          <button className={btnGrey}>Search</button>
        </form>
        <form action="/quality/tc" className="flex gap-2">
          <input type="hidden" name="q" value={q} />
          <select name="order" defaultValue={orderId || ''} className={field}>
            <option value="">Client ITC status – pick order</option>
            {orders.map((o) => <option key={o.id} value={o.id}>{o.poNumber}</option>)}
          </select>
          <button className={btnGrey}>Check</button>
        </form>
        {itc && (
          <span className={`rounded px-2 py-1 text-sm font-semibold ${itc.allowed ? 'bg-green-100 text-green-800' : 'bg-red-50 text-red-800'}`}>
            Client ITC {itc.allowed ? 'allowed' : `not allowed – ${itc.reason}`} ({itc.heats} heat(s), {itc.lots} lot(s))
          </span>
        )}
        <span className="text-xs text-slate-500">AI reading of TCs: {settings.tcAiEnabled ? 'ON (cached per file)' : 'OFF (Stores settings)'} · default grade {settings.tcDefaultGrade}</span>
      </div>
      {rows.map((r) => (
        <Card key={r.id} title={`${r.receiptNo} · ${r.supplier ?? ''} · ${r.order.poNumber} · ${ymd(r.receiptDate)}`}>
          <div className="mb-2 text-xs text-slate-600">Lots: {r.lots.map((l) => `${l.sectionLabel ?? l.sectionKey} × ${l.measuredLengthMm} × ${l.nos}${l.heatNo ? ` [${l.heatNo}]` : ''}`).join(' · ')}</div>
          {r.tcs.map((t) => (
            <div key={t.id} className="mb-3 rounded border border-slate-100 p-2">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <b>TC v{t.version}</b> {t.tcNo ?? ''} {t.mill ? `· ${t.mill}` : ''}
                <span className={`font-semibold ${STATUS_TONE[t.status] ?? ''}`}>{t.status.replace(/_/g, ' ')}</span>
                {t.fileKey && <a className="text-blue-700 underline" href={`/api/attachments/${encodeURIComponent(t.fileKey)}`} target="_blank" rel="noreferrer">{t.fileName}</a>}
                {t.diff && <span className="text-xs text-slate-600">changes: {JSON.stringify(t.diff)}</span>}
                {t.active && edit && t.fileKey && settings.tcAiEnabled && (
                  <form action={readTcAiForm}>
                    <Back to={back} />
                    <input type="hidden" name="tcId" value={t.id} />
                    <button className={btnGrey}>Read heats (AI){t.aiAt ? ' again – cached' : ''}</button>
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
            </div>
          ))}
          {edit && (
            <form action={uploadTcForm} className="flex flex-wrap items-end gap-2 border-t pt-2">
              <Back to={back} />
              <input type="hidden" name="receiptId" value={r.id} />
              <input type="file" name="file" accept=".pdf,.png,.jpg,.jpeg" className="text-sm" />
              <input name="tcNo" placeholder="TC no." className={`${field} w-28`} />
              <input name="tcDate" type="date" className={field} />
              <input name="mill" placeholder="Mill / make" className={`${field} w-32`} />
              <input name="grade" placeholder="Grade (E250)" className={`${field} w-24`} />
              <input name="poRef" placeholder="PO ref on TC" className={`${field} w-28`} />
              <input name="invoiceNo" placeholder="Invoice no." className={`${field} w-28`} />
              <input name="consignee" placeholder="Consignee" className={`${field} w-28`} />
              <input name="heats" placeholder="Heat nos (comma separated)" className={`${field} w-56`} />
              <select name="supersedesId" className={field} defaultValue="">
                <option value="">New TC</option>
                {r.tcs.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>Corrected TC of v{t.version} {t.tcNo ?? ''}</option>)}
              </select>
              <button className={btn}>Add TC</button>
            </form>
          )}
        </Card>
      ))}
      {!rows.length && <p className="text-sm text-slate-600">No receipts found.</p>}
    </Page>
  );
}
