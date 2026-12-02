import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { scrapLists, scrapYard } from '@/modules/stores/server/scrap';
import { todayIst, ymd } from '@/modules/stores/server/common';
import { addManualScrapForm, addScrapSaleForm, deleteScrapForm, generateScrapForm } from '@/app/actions/stores';
import { Back, btn, btnGrey, Card, field, kg, Msg, Page, Table, td, Tile } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Scrap · Ceebuild' };
export const dynamic = 'force-dynamic';

// Scrap (Puja 01-12-2026): auto from the cuts (end pieces below the minimum usable offcut), square bar pieces never
// scrap (keyway bin – G.M. Dalui), "scrap ready" tile, weekly Hindi voice note to the MD on scrap ready or at the
// threshold (n8n: GET /api/n8n/scrap-voice).

export default async function Page_({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'stock.edit');
  const office = role === 'Admin' || role === 'User';
  const money = can(role, 'money.view');
  const back = '/stores/scrap';
  const [y, l] = await Promise.all([scrapYard(), scrapLists()]);
  return (
    <Page title="Scrap" sub="Auto from cuts · square bar pieces are never scrap (keyway bin) · voice note to MD weekly or at the threshold">
      <Msg msg={sp.msg} />
      <div className="flex flex-wrap gap-2">
        <Tile label="Scrap ready (yard)" value={kg(y.yardKg)} sub={y.ready ? 'Threshold reached' : `Threshold ${kg(y.thresholdKg)}`} tone={y.ready ? 'bg-amber-100' : 'bg-white'} />
        <Tile label="Booked" value={kg(y.bookedKg)} />
        <Tile label="Sold" value={kg(y.soldKg)} />
        <Tile label="Voice note to MD" value={y.due ? (y.due === 'THRESHOLD' ? 'Due – threshold' : 'Due – weekly') : 'Not due'} sub={`${y.settings.scrapVoiceAutoSend ? 'auto-send ON' : 'auto-send OFF'} · ${y.settings.mdWhatsapp ? 'number set' : 'number pending input'}`} />
      </div>
      {y.bySection.length > 0 && <p className="text-xs text-slate-600">By section: {y.bySection.map((s) => `${s.label} ${kg(s.kg)}`).join(' · ')}</p>}
      {edit && (
        <div className="flex flex-wrap gap-3">
          <form action={generateScrapForm}>
            <Back to={back} />
            <button className={btn}>Book scrap from cuts</button>
          </form>
          <form action={addManualScrapForm} className="flex flex-wrap gap-2">
            <Back to={back} />
            <input name="date" type="date" defaultValue={todayIst()} className={field} required />
            <input name="sectionKey" placeholder="Section key (ISA50X50X6)" className={`${field} w-48`} />
            <input name="kg" type="number" step="0.001" placeholder="kg" className={`${field} w-24`} required />
            <input name="ref" placeholder="Ref (NCR / card)" className={`${field} w-32`} />
            <input name="remarks" placeholder="Remarks" className={`${field} w-48`} />
            <button className={btnGrey}>Add manual scrap</button>
          </form>
        </div>
      )}
      {office && (
        <Card title="Scrap sale">
          <form action={addScrapSaleForm} className="flex flex-wrap gap-2">
            <Back to={back} />
            <input name="date" type="date" defaultValue={todayIst()} className={field} required />
            <input name="buyer" placeholder="Buyer" className={`${field} w-40`} required />
            <input name="kg" type="number" step="0.001" placeholder="kg" className={`${field} w-24`} required />
            {money && <input name="rate" type="number" step="0.01" placeholder="Rs/kg" className={`${field} w-24`} />}
            <input name="challanNo" placeholder="Challan" className={`${field} w-28`} />
            <input name="weighbridgeSlip" placeholder="Weighbridge slip" className={`${field} w-32`} />
            <label className="text-sm"><input type="checkbox" name="squareConfirm" /> No square bar pieces in this lot</label>
            <button className={btn}>Save sale</button>
          </form>
        </Card>
      )}
      <Card title="Scrap entries">
        <Table head={['Date', 'Source', 'Section', 'Ref', 'End mm', 'Kg', 'By', '']} min={800}>
          {l.entries.map((e) => (
            <tr key={e.id}>
              <td className={td}>{ymd(e.entryDate)}</td>
              <td className={td}>{e.source === 'CUT_AUTO' ? 'Auto from cuts' : 'Manual'}</td>
              <td className={td}>{e.sectionLabel ?? e.sectionKey ?? '–'}</td>
              <td className={td}>{e.ref ?? '–'}{e.remarks ? <div className="text-xs text-slate-500">{e.remarks}</div> : null}</td>
              <td className={td}>{e.endMm ?? '–'}</td>
              <td className={td}>{Number(e.kg)}</td>
              <td className={td}>{e.createdByName}</td>
              <td className={td}>
                {office && (
                  <form action={deleteScrapForm}>
                    <Back to={back} />
                    <input type="hidden" name="entryId" value={e.id} />
                    <button className="text-xs text-red-700 underline">remove</button>
                  </form>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Sales and voice notes">
        <Table head={['Date', 'Buyer', 'Kg', ...(money ? ['Rate'] : []), 'Challan']} min={600}>
          {l.sales.map((s) => (
            <tr key={s.id}>
              <td className={td}>{ymd(s.saleDate)}</td>
              <td className={td}>{s.buyer}</td>
              <td className={td}>{Number(s.kg)}</td>
              {money && <td className={td}>{s.rate === null ? '–' : Number(s.rate)}</td>}
              <td className={td}>{s.challanNo ?? '–'}</td>
            </tr>
          ))}
        </Table>
        <div className="mt-2 space-y-1 text-xs text-slate-700">
          {l.notices.map((n) => <div key={n.id}>{ymd(n.noticeDate)} · {n.reason} · {kg(Number(n.yardKg))} · {n.status} – {n.textHi}</div>)}
        </div>
      </Card>
    </Page>
  );
}
