import Link from 'next/link';
import { hasAnyRole, isAdminRole } from '@/lib/auth/session';
import { filterHeading, filterHref } from '@/lib/ui/drill';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { gradedStock, purchaseRefs, stockTakes } from '@/modules/stores/server/trace';
import { ymd } from '@/modules/stores/server/common';
import { addPurchaseRefForm, autoMatchRefsForm, closeTakeForm, confirmRefForm, countTakeForm, setGradeForm, startTakeForm } from '@/app/actions/stores';
import { Back, btn, btnGrey, field, Msg, Page, Table, Tabs, td, Tile } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Stock traceability · Ceebuild' };
export const dynamic = 'force-dynamic';

// Backward traceability (Puja 01-12-2026): stock graded A / B / C, purchase reference (old indent sheet x PO,
// 484 lines – load with scripts/import_store_items.ts --refs), "physical verification pending" until a stock take
// counts the lot, full stock-take screen.

const GRADE_TONE: Record<string, string> = { A: 'bg-green-100 text-green-800', B: 'bg-amber-100 text-amber-900', C: 'bg-red-100 text-red-800' };

export default async function Page_({ searchParams }: { searchParams: Promise<{ tab?: string; take?: string; msg?: string; grade?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'stock.edit');
  const office = isAdminRole(role) || hasAnyRole(role, ['User']);
  const tab = sp.tab ?? 'grades';
  const back = `/stores/traceability?tab=${tab}${sp.take ? `&take=${sp.take}` : ''}`;
  return (
    <Page title="Stock traceability & stock take" sub="Grade A = purchase ref + TC clear + verified · B = ref but TC / verification pending · C = no purchase ref">
      <Tabs base="/stores/traceability" active={tab} tabs={[['grades', 'Stock grades'], ['refs', 'Purchase reference (old indent × PO)'], ['take', 'Stock take']]} />
      <Msg msg={sp.msg} />
      {tab === 'grades' && <Grades edit={edit} back={back} grade={sp.grade ?? null} />}
      {tab === 'refs' && <Refs edit={edit} back={back} />}
      {tab === 'take' && <Take edit={edit} office={office} takeId={Number(sp.take) || 0} back={back} />}
    </Page>
  );
}

async function Grades({ edit, back, grade }: { edit: boolean; back: string; grade: string | null }) {
  const [all, refs] = await Promise.all([gradedStock(), purchaseRefs()]);
  // Tile rule (Puja 06-12-2026): a tile filters the list below to exactly its rows (heading repeats tile + figure).
  const pick = (g: string | null) => (g === 'PV' ? all.filter((r) => r.pvPending) : g && ['A', 'B', 'C'].includes(g) ? all.filter((r) => r.grade === g) : all);
  const sel = grade && (grade === 'PV' || ['A', 'B', 'C'].includes(grade)) ? grade : null;
  const rows = pick(sel);
  const label = (g: string) => (g === 'PV' ? 'Physical verification pending' : `Grade ${g}`);
  const href = (g: string) => filterHref('/stores/traceability', { tab: 'grades', grade: sel === g ? null : g }, 'grades-list');
  const kg = Math.round(rows.reduce((t, r) => t + r.kg, 0));
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {['A', 'B', 'C', 'PV'].map((g) => <Tile key={g} label={label(g)} value={pick(g).length} tone={GRADE_TONE[g]} href={href(g)} active={sel === g} />)}
      </div>
      {sel && (
        <p id="grades-list" className="text-sm font-semibold text-slate-800">
          <Link className="mr-2 text-blue-700 underline" href="/stores/traceability?tab=grades">← All stock</Link>
          {filterHeading(label(sel), rows.length, { figure: `${kg.toLocaleString('en-IN')} kg`, noun: ['stock line', 'stock lines'], filter: 'store stock in hand' })}
          {!rows.length && <span className="ml-2 font-normal text-amber-700">Why 0: no store stock line is {sel === 'PV' ? 'waiting for physical verification' : `graded ${sel}`} today.</span>}
        </p>
      )}
      <Table head={['Stock', 'Qty', 'Kg', 'Grade', 'Why', 'Purchase ref / manual grade / verified']} min={1100}>
        {rows.map((r) => (
          <tr key={r.id}>
            <td className={td}>{r.section} × {r.lengthMm} mm<div className="text-xs text-slate-500">{r.kind}{r.location ? ` @ ${r.location}` : ''}</div></td>
            <td className={td}>{r.qty}</td>
            <td className={td}>{r.kg}</td>
            <td className={td}><span className={`rounded px-2 py-0.5 text-xs font-bold ${GRADE_TONE[r.grade]}`}>{r.grade}{r.manual ? ' (manual)' : ''}</span></td>
            <td className={td}>{r.manualReason ?? r.auto.reasons.join('; ')}{r.pvPending && <div className="text-xs font-semibold text-amber-800">Physical verification pending</div>}</td>
            <td className={td}>
              {edit ? (
                <form action={setGradeForm} className="flex flex-wrap gap-1">
                  <Back to={back} />
                  <input type="hidden" name="lotId" value={r.id} />
                  <select name="purchaseRefId" defaultValue={r.ref?.id ?? ''} className={`${field} w-44`}>
                    <option value="">No purchase ref</option>
                    {refs.filter((x) => x.sectionKey === r.sectionKey || x.id === r.ref?.id).map((x) => <option key={x.id} value={x.id}>{x.oldIndentRef} · {x.poNo ?? 'no PO'}</option>)}
                  </select>
                  <select name="manualGrade" defaultValue={r.manual ?? ''} className={field}>
                    <option value="">Auto</option>
                    <option value="A">A</option>
                    <option value="B">B</option>
                    <option value="C">C</option>
                  </select>
                  <input name="manualReason" defaultValue={r.manualReason ?? ''} placeholder="Reason" className={`${field} w-32`} />
                  <label className="text-xs"><input type="checkbox" name="verified" defaultChecked={!r.pvPending} /> verified</label>
                  <button className={btnGrey}>Save</button>
                </form>
              ) : (
                r.ref ? `${r.ref.oldIndentRef} · ${r.ref.poNo ?? ''}` : '–'
              )}
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

async function Refs({ edit, back }: { edit: boolean; back: string }) {
  const refs = await purchaseRefs();
  return (
    <>
      {edit && (
        <div className="flex flex-wrap gap-3">
          <form action={autoMatchRefsForm}>
            <Back to={back} />
            <button className={btn}>Propose POs for unmatched lines</button>
          </form>
          <form action={addPurchaseRefForm} className="flex flex-wrap gap-2">
            <Back to={back} />
            <input name="oldIndentRef" placeholder="Old indent ref / line" className={`${field} w-40`} required />
            <input name="sectionKey" placeholder="Section key" className={`${field} w-32`} required />
            <input name="lengthMm" type="number" placeholder="Length" className={`${field} w-24`} />
            <input name="qty" type="number" step="0.001" placeholder="Qty" className={`${field} w-20`} />
            <input name="poNo" placeholder="PO no." className={`${field} w-28`} />
            <input name="poDate" type="date" className={field} />
            <input name="vendorName" placeholder="Vendor" className={`${field} w-32`} />
            <button className={btnGrey}>Add</button>
          </form>
        </div>
      )}
      <p className="text-xs text-slate-600">{refs.length} line(s) · {refs.filter((r) => r.poNo).length} with a PO · {refs.filter((r) => r.confirmed).length} confirmed</p>
      <Table head={['Old indent ref', 'Section', 'Length', 'Qty', 'PO', 'Vendor', 'Match', '']} min={900}>
        {refs.map((r) => (
          <tr key={r.id}>
            <td className={td}>{r.oldIndentRef}</td>
            <td className={td}>{r.sectionKey}</td>
            <td className={td}>{r.lengthMm ?? '–'}</td>
            <td className={td}>{r.qty === null ? '–' : Number(r.qty)}</td>
            <td className={td}>{r.poNo ?? '–'}{r.poDate ? <div className="text-xs text-slate-500">{ymd(r.poDate)}</div> : null}</td>
            <td className={td}>{r.vendorName ?? '–'}</td>
            <td className={td}>{r.matchHow.replace('_', ' + ')}{r.confirmed ? ' ✓' : r.poNo ? ' (proposed)' : ''}</td>
            <td className={td}>
              {edit && r.poNo && !r.confirmed && (
                <form action={confirmRefForm}>
                  <Back to={back} />
                  <input type="hidden" name="refId" value={r.id} />
                  <button className={btnGrey}>Confirm</button>
                </form>
              )}
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

async function Take({ edit, office, takeId, back }: { edit: boolean; office: boolean; takeId: number; back: string }) {
  const takes = await stockTakes();
  const t = takes.find((x) => x.id === takeId) ?? takes.find((x) => x.status === 'OPEN') ?? null;
  return (
    <>
      {edit && (
        <form action={startTakeForm} className="flex gap-2">
          <Back to={back} />
          <select name="scope" className={field}>
            <option value="RM">Full RM stock take (store stock)</option>
            <option value="STORES">Stores items</option>
          </select>
          <button className={btn}>Start stock take</button>
        </form>
      )}
      <div className="flex flex-wrap gap-2 text-sm">
        {takes.map((x) => (
          <a key={x.id} href={`/stores/traceability?tab=take&take=${x.id}`} className={`rounded border px-2 py-1 ${t?.id === x.id ? 'border-blue-600' : 'border-slate-200'}`}>
            {x.takeNo} · {x.scope} · {x.status} · {x.summary.counted}/{x.lines.length} counted
          </a>
        ))}
      </div>
      {t && (
        <form action={countTakeForm} className="space-y-2">
          <Back to={`/stores/traceability?tab=take&take=${t.id}`} />
          <input type="hidden" name="takeId" value={t.id} />
          <p className="text-sm">
            <b>{t.takeNo}</b> ({t.scope}, {ymd(t.takeDate)}) · counted {t.summary.counted}, pending {t.summary.pending}, matched {t.summary.matched}, difference {t.summary.diffQty} pcs / {t.summary.diffKg} kg
          </p>
          <Table head={['Line', 'Book qty', 'Counted', 'Diff', 'Remark']} min={800}>
            {t.lines.map((l) => {
              const c = l.countedQty === null ? null : Number(l.countedQty);
              const d = c === null ? null : c - Number(l.bookQty);
              return (
                <tr key={l.id} className={d ? 'bg-amber-50' : ''}>
                  <td className={td}>{l.label}</td>
                  <td className={td}>{Number(l.bookQty)}</td>
                  <td className={td}>{t.status === 'OPEN' && edit ? <input name={`c_${l.id}`} type="number" step="0.001" defaultValue={c ?? ''} className={`${field} w-24`} /> : (c ?? '–')}</td>
                  <td className={td}>{d ?? '–'}</td>
                  <td className={td}>{t.status === 'OPEN' && edit ? <input name={`r_${l.id}`} defaultValue={l.remark ?? ''} className={`${field} w-48`} /> : l.remark}</td>
                </tr>
              );
            })}
          </Table>
          {t.status === 'OPEN' && edit && <button className={btn}>Save counts</button>}
        </form>
      )}
      {t && t.status === 'OPEN' && office && (
        <form action={closeTakeForm}>
          <Back to={`/stores/traceability?tab=take&take=${t.id}`} />
          <input type="hidden" name="takeId" value={t.id} />
          <button className={btnGrey}>Close stock take (RM: clears “physical verification pending”; stores: adjusts the balance)</button>
        </form>
      )}
    </>
  );
}
