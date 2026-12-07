import { hasAnyRole, isAdminRole } from '@/lib/auth/session';
import { drillHref } from '@/lib/ui/drill';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { scrapLists, scrapYard } from '@/modules/stores/server/scrap';
import { todayIst, ymd } from '@/modules/stores/server/common';
import { addManualScrapForm, addScrapSaleForm, deleteScrapForm, generateScrapForm } from '@/app/actions/stores';
import { Back, btn, btnGrey, Card, field, kg, Msg } from '@/modules/stores/ui/kit';
import { StatusPill, TemplateHeader, TemplateTable, TemplateTiles } from '@/components/ui/templateF';
import { FACTORY_SCREENS } from '@/lib/ui/factoryScreens';
import { CopiesCell } from '@/modules/registers/ui/CopyUpload';

export const metadata = { title: 'Scrap · Ceebuild' };
export const dynamic = 'force-dynamic';

const S = FACTORY_SCREENS['FAC-05'];

// Scrap (Puja 01-12-2026; UI template FAC-05): auto from the cuts (end pieces below the minimum usable offcut), square
// bar pieces never scrap (keyway bin – G.M. Dalui), "scrap ready" tile, weekly Hindi voice note to the MD on scrap
// ready or at the threshold (n8n: GET /api/n8n/scrap-voice).

export default async function Page_({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'stock.edit');
  const office = isAdminRole(role) || hasAnyRole(role, ['User']);
  // User 04-12-2026: no account figures on factory screens, whoever opens them (money stays on the office / accounts pages).
  const money = false as boolean;
  const back = '/factory/scrap';
  const [y, l] = await Promise.all([scrapYard(), scrapLists()]);
  const auto = l.entries.filter((e) => e.source === 'CUT_AUTO');
  return (
    <div className="space-y-3 p-3 text-slate-900">
      <TemplateHeader
        screen="FAC-05"
        title={S.title}
        sub={`Auto from cuts (remnant < ${y.minOffcutMm} mm, Planning Settings min. usable offcut). Square bar pieces are never scrap → G.M. Dalui keyway bin.`}
        help={S.help}
      />
      <Msg msg={sp.msg} />
      <TemplateTiles
        money={money}
        // Tile rule (Puja 06-12-2026): each kg tile opens its entries / sales (all of them, kg adds up to the tile).
        hrefFor={{ yard: drillHref('scrap-yard', back), booked: drillHref('scrap-booked', back), auto: drillHref('scrap-auto', back), sold: drillHref('scrap-sold', back), voice: '#scrap-voice' }}
        tiles={[
          { key: 'yard', label: 'Scrap ready (yard)', kg: y.yardKg, sub: y.ready ? 'Threshold reached – ready for sale' : `Threshold ${kg(y.thresholdKg)}`, tone: y.ready ? 'due' : 'neutral' },
          { key: 'booked', label: 'Booked', kg: y.bookedKg, count: l.entries.length, countLabel: 'entries' },
          { key: 'auto', label: 'Auto from cuts', kg: auto.reduce((t, e) => t + Number(e.kg), 0), count: auto.length, countLabel: 'entries', tone: 'info' },
          { key: 'sold', label: 'Sold', kg: y.soldKg, count: l.sales.length, countLabel: 'sales', rs: money ? l.sales.reduce((t, s) => t + (s.rate === null ? 0 : Number(s.rate) * Number(s.kg)), 0) : null, tone: 'ok' },
          {
            key: 'voice',
            label: "Voice note to Rakhi ma'am",
            sub: `${y.due ? (y.due === 'THRESHOLD' ? 'Due – threshold' : 'Due – weekly') : 'Not due'} · ${y.settings.scrapVoiceAutoSend ? 'auto-send ON' : 'auto-send OFF (logged only)'} · ${y.settings.mdWhatsapp ? 'number set' : 'number pending input'}`,
            tone: y.due ? 'due' : 'neutral',
          },
        ]}
      />
      <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
        Trigger: weekly, or when the yard reaches {kg(y.thresholdKg)} – Hindi WhatsApp voice note to Rakhi ma&apos;am &quot;X kg ready for sale&quot; (n8n, Stores settings).
        {y.bySection.length > 0 && <> By section: {y.bySection.map((s) => `${s.label} ${kg(s.kg)}`).join(' · ')}</>}
      </p>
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
      <Card title="Scrap entries" id="scrap-entries">
        <TemplateTable
          exportName="scrap-entries"
          searchPlaceholder="Search section, ref, remarks"
          kgKey="kg"
          tiles={[
            { key: 'CUT_AUTO', label: 'Auto from cuts', tone: 'info' },
            { key: 'MANUAL', label: 'Manual', tone: 'neutral' },
          ]}
          columns={[
            { key: 'date', label: 'Date' },
            { key: 'source', label: 'Source', filter: true },
            { key: 'section', label: 'Section', filter: true },
            { key: 'ref', label: 'Ref' },
            { key: 'endMm', label: 'End mm', align: 'right' },
            { key: 'kg', label: 'Kg', align: 'right' },
            { key: 'by', label: 'By', filter: true },
          ]}
          rows={l.entries.map((e) => ({
            id: e.id,
            tags: [e.source],
            values: { date: ymd(e.entryDate), source: e.source === 'CUT_AUTO' ? 'Auto from cuts' : 'Manual', section: e.sectionLabel ?? e.sectionKey ?? '', ref: [e.ref, e.remarks].filter(Boolean).join(' – '), endMm: e.endMm ?? null, kg: Number(e.kg), by: e.createdByName ?? '' },
            cells: { ref: <>{e.ref ?? '–'}{e.remarks ? <div className="text-xs text-slate-500">{e.remarks}</div> : null}</> },
            action: office ? (
              <form action={deleteScrapForm}>
                <Back to={back} />
                <input type="hidden" name="entryId" value={e.id} />
                <button className="text-xs text-red-700 underline">remove</button>
              </form>
            ) : undefined,
          }))}
        />
      </Card>
      <Card title="Sales" id="scrap-sales">
        <TemplateTable
          exportName="scrap-sales"
          money={money}
          maxHeight="40vh"
          columns={[
            { key: 'date', label: 'Date' },
            { key: 'buyer', label: 'Buyer', filter: true },
            { key: 'kg', label: 'Kg', align: 'right' },
            { key: 'rate', label: 'Rate (Rs/kg)', align: 'right', money: true },
            { key: 'challan', label: 'Challan' },
          ]}
          rows={l.sales.map((s) => ({ id: s.id, values: { date: ymd(s.saleDate), buyer: s.buyer, kg: Number(s.kg), rate: money && s.rate !== null ? Number(s.rate) : null, challan: s.challanNo ?? '' }, action: money ? <CopiesCell register="scrap" entryId={s.id} canAttach={edit} /> : undefined }))}
        />
      </Card>
      <Card title="Voice notes to Rakhi ma'am" id="scrap-voice">
        <TemplateTable
          exportName="scrap-voice-notes"
          maxHeight="40vh"
          columns={[
            { key: 'date', label: 'Date' },
            { key: 'reason', label: 'Trigger', filter: true },
            { key: 'kg', label: 'Yard kg', align: 'right' },
            { key: 'status', label: 'Status', filter: true },
            { key: 'text', label: 'Text (Hindi)' },
          ]}
          rows={l.notices.map((n) => ({
            id: n.id,
            values: { date: ymd(n.noticeDate), reason: n.reason === 'THRESHOLD' ? 'Threshold' : n.reason === 'WEEKLY' ? 'Weekly' : n.reason, kg: Number(n.yardKg), status: n.status, text: n.textHi },
            cells: { status: <StatusPill status={n.status} /> },
          }))}
        />
      </Card>
    </div>
  );
}
