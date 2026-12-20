import { hasAnyRole, isAdminRole } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { drillHref } from '@/lib/ui/drill';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { scrapLists, scrapYard } from '@/modules/stores/server/scrap';
import { barSplitCheck, scrapTotals } from '@/modules/production/server/stageScrap';
import { scrapSourceLabel, scrapStageLabel, type ScrapTotalRow } from '@/lib/production/stageScrap';
import { todayIst, ymd } from '@/modules/stores/server/common';
import { addManualScrapForm, addScrapSaleForm, deleteScrapForm, generateScrapForm } from '@/app/actions/stores';
import { Back, btn, btnGrey, Card, field, kg, Msg } from '@/modules/stores/ui/kit';
import { StatusPill, TemplateHeader, TemplateTable, TemplateTiles } from '@/components/ui/templateF';
import { FACTORY_SCREENS } from '@/lib/ui/factoryScreens';
import { CopiesCell } from '@/modules/registers/ui/CopyUpload';
import { KantaRecordCell, KantaSlipsFormField } from '@/modules/factory/ui/KantaSlips';
import { kantaTextsByRef } from '@/modules/factory/server/kantaSlips';

export const metadata = { title: 'Scrap · Ceebuild' };
export const dynamic = 'force-dynamic';

const S = FACTORY_SCREENS['FAC-05'];
const AUTO = new Set(['CUT_AUTO', 'STAGE_AUTO']);

// Scrap (Puja 01-12-2026; UI template FAC-05): auto from the stage entries (backlog 3.5, Puja 08-12-2026) – cutting = bars in
// − pieces out (offcuts of the minimum usable length back to stock), holing = hole slugs, notching = notch pieces, every
// stage = rejected pcs × piece kg + reason; bars of a cutting save split over the order · marks by pcs × length. Totals by
// stage / section / order / machine / date with scrap % of input. Manual scrap only as an Admin correction with a reason.
// Square bar pieces are never scrap (keyway bin – G.M. Dalui). Weekly Hindi voice note to the MD (n8n).

function TotalsTable({ title, rows, name, norms }: { title: string; rows: ScrapTotalRow[]; name: string; norms?: Map<string, number> }) {
  // Scrap norm (Costing Master SCRAP_NORM_PCT, per stage, DEFAULT = all – Puja 20-12-2026): above norm = amber flag.
  const normOf = (k: string) => (norms ? (norms.get(k.toUpperCase()) ?? norms.get('DEFAULT') ?? null) : null);
  const showNorm = name === 'stage' && !!norms;
  return (
    <TemplateTable
      exportName={`scrap-by-${name}`}
      maxHeight="40vh"
      pageSize={50}
      columns={[
        { key: 'key', label: title },
        { key: 'kg', label: 'Scrap kg', align: 'right' },
        { key: 'inputKg', label: 'Input kg', align: 'right' },
        { key: 'pct', label: 'Scrap % of input', align: 'right' },
        ...(showNorm ? [{ key: 'norm', label: 'Norm %', align: 'right' as const }, { key: 'check', label: 'Check' }] : []),
        { key: 'rows', label: 'Entries', align: 'right' },
      ]}
      rows={rows.map((r) => {
        const n = showNorm ? normOf(r.key) : null;
        const check = !showNorm ? null : n === null ? 'norm not set' : r.pct === null ? '–' : r.pct > n ? `above norm by ${Math.round((r.pct - n) * 10) / 10} %` : 'OK';
        return { id: `${name}-${r.key}`, values: { key: r.key, kg: r.kg, inputKg: r.inputKg || null, pct: r.pct, ...(showNorm ? { norm: n, check } : {}), rows: r.rows } };
      })}
      empty="No scrap booked yet."
    />
  );
}

export default async function Page_({ searchParams }: { searchParams: Promise<{ msg?: string; by?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'stock.edit');
  const admin = isAdminRole(role);
  const office = admin || hasAnyRole(role, ['User']);
  // User 04-12-2026: no account figures on factory screens, whoever opens them (money stays on the office / accounts pages).
  const money = false as boolean;
  const back = '/factory/scrap';
  const [y, l, t, chk] = await Promise.all([scrapYard(), scrapLists(), scrapTotals(), barSplitCheck({ wo: true }).catch(() => null)]);
  const saleKanta = await kantaTextsByRef('SCRAP_SALE', l.sales.map((s) => s.id));
  const allSales = await prisma.scrapSale.findMany({ where: { deletedAt: null }, select: { kg: true } }).catch(() => null);
  const norms = await prisma.$queryRawUnsafe<{ subject: string; value: number }[]>(
    `SELECT DISTINCT ON (upper(subject)) upper(subject) AS subject, value::float AS value FROM cost_rates
      WHERE kind = 'SCRAP_NORM_PCT' AND withdrawn_at IS NULL AND effective_from <= CURRENT_DATE AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)
      ORDER BY upper(subject), effective_from DESC, id DESC`,
  ).then((r) => new Map(r.map((x) => [x.subject, Number(x.value)]))).catch(() => new Map<string, number>());
  const auto =t.rows.filter((e) => AUTO.has(e.source));
  const by = (['stage', 'section', 'order', 'machine', 'date'] as const).includes(sp.by as never) ? (sp.by as 'stage') : 'stage';
  const byRows = { stage: t.byStage, section: t.bySection, order: t.byOrder, machine: t.byMachine, date: t.byDate }[by];
  const byLabel = { stage: 'Stage', section: 'Section', order: 'Order', machine: 'Machine', date: 'Date' }[by];
  const bad = chk ? chk.rows.filter((r) => r.status !== 'OK') : [];
  return (
    <div className="space-y-3 p-3 text-slate-900">
      <TemplateHeader
        screen="FAC-05"
        title={S.title}
        sub={`Booked by itself from every stage entry – cutting = bars in − pieces out (offcuts of ${y.minOffcutMm} mm and longer go back to stock), holing / notching from the drawing sizes, rejected pcs × piece weight. Square bar pieces are never scrap → G.M. Dalui keyway bin.`}
        help={S.help}
      />
      <Msg msg={sp.msg} />
      {!t.columns && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Migration 20261214130000_scrap_from_stage_entries is not applied yet – scrap rows are written with kg and card, but stage / order / machine / input kg (and the totals by them) start once it is applied (set up by the app on its next start).
        </p>
      )}
      <TemplateTiles
        money={money}
        // Tile rule (Puja 06-12-2026): each kg tile opens its entries / sales (all of them, kg adds up to the tile).
        hrefFor={{ yard: drillHref('scrap-yard', back), booked: drillHref('scrap-booked', back), auto: drillHref('scrap-auto', back), sold: drillHref('scrap-sold', back), voice: '#scrap-voice', pct: '#scrap-totals', missing: '#scrap-entries' }}
        tiles={[
          { key: 'yard', label: 'Scrap ready (yard)', kg: y.yardKg, sub: y.ready ? 'Threshold reached – ready for sale' : `Threshold ${kg(y.thresholdKg)}`, tone: y.ready ? 'due' : 'neutral' },
          { key: 'booked', label: 'Booked', kg: y.bookedKg, count: t.rows.length, countLabel: 'entries' },
          { key: 'auto', label: 'Auto from entries', kg: auto.reduce((s, e) => s + e.kg, 0), count: auto.length, countLabel: 'entries', tone: 'info' },
          { key: 'pct', label: 'Scrap % of input', sub: t.total.pct === null ? 'no input kg booked yet' : `${t.total.pct} % of ${kg(t.total.inputKg)} input · offcut to stock ${kg(t.total.offcutKg)}`, tone: 'neutral' },
          { key: 'missing', label: 'Size missing', count: t.total.sizeMissing, countLabel: 'entries', sub: 'hole / notch size or thickness not on the drawing – never guessed', tone: t.total.sizeMissing ? 'due' : 'ok' },
          { key: 'sold', label: 'Sold', kg: y.soldKg, count: l.sales.length, countLabel: 'sales', rs: money ? l.sales.reduce((s, x) => s + (x.rate === null ? 0 : Number(x.rate) * Number(x.kg)), 0) : null, tone: 'ok' },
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

      <Card title={`Scrap totals by ${byLabel.toLowerCase()}`} id="scrap-totals">
        <div className="mb-2 flex flex-wrap gap-2 text-sm">
          {(['stage', 'section', 'order', 'machine', 'date'] as const).map((k) => (
            <a key={k} href={`${back}?by=${k}#scrap-totals`} className={k === by ? 'rounded bg-slate-800 px-2 py-0.5 text-white' : 'rounded border border-slate-300 px-2 py-0.5'}>
              {{ stage: 'Stage', section: 'Section', order: 'Order', machine: 'Machine', date: 'Date' }[k]}
            </a>
          ))}
          <span className="text-xs text-slate-500">Scrap % = scrap of the entries with an input kg ÷ their input kg (cutting). Total {kg(t.total.kg)}.</span>
        </div>
        <TotalsTable title={byLabel} rows={byRows} name={by} norms={norms} />
      </Card>

      <Card title="Bar card → orders split (check)" id="bar-split">
        <p className="mb-2 text-xs text-slate-600">
          Every cutting save on a bar card: bars, input kg and pieces kg of its order · mark rows must add up to the card. {chk ? `${chk.summary.saves ?? 0} save(s) checked – OK ${chk.summary.OK ?? 0}, mismatch ${chk.summary.MISMATCH ?? 0}, not booked ${chk.summary['NOT BOOKED'] ?? 0}, over card ${chk.summary['OVER CARD'] ?? 0}.` : 'Check could not run.'} entries saved before the auto-scrap: SCRAP_REBOOK_0912.
        </p>
        {bad.length > 0 && (
          <TemplateTable
            exportName="bar-card-split-check"
            maxHeight="40vh"
            columns={[
              { key: 'card', label: 'Card', filter: true },
              { key: 'date', label: 'Date' },
              { key: 'status', label: 'Status', filter: true },
              { key: 'orders', label: 'Order · marks' },
              { key: 'detail', label: 'What does not add up' },
            ]}
            rows={bad.map((r, k) => ({ id: `${r.save}-${k}`, values: { card: r.card, date: r.date, status: r.status, orders: r.orders, detail: r.detail }, cells: { status: <StatusPill status={r.status === 'NOT BOOKED' ? 'PENDING' : 'FAILED'} /> } }))}
          />
        )}
      </Card>

      {edit && (
        <div className="flex flex-wrap gap-3">
          <form action={generateScrapForm}>
            <Back to={back} />
            <button className={btnGrey} title="Cards whose cutting entries have no scrap row of their own (entries before scrap auto)">Book scrap from older cuts</button>
          </form>
        </div>
      )}
      {admin && (
        <Card title="Admin correction (the only manual scrap)">
          <form action={addManualScrapForm} className="flex flex-wrap gap-2">
            <Back to={back} />
            <input name="date" type="date" defaultValue={todayIst()} className={field} required />
            <input name="sectionKey" placeholder="Section key (ISA50X50X6)" className={`${field} w-48`} />
            <input name="kg" type="number" step="0.001" placeholder="kg (+ / −)" className={`${field} w-28`} required />
            <input name="ref" placeholder="Ref (card / entry / NCR)" className={`${field} w-40`} />
            <input name="reason" placeholder="Reason (required, logged)" className={`${field} w-64`} required minLength={5} />
            <button className={btn}>Save correction</button>
          </form>
        </Card>
      )}
      {office && (
        <Card title="Scrap sale">
          {/* Puja 20-12-2026: sold vs booked – selling more than was scrapped is flagged. */}
          {(() => {
            const sold = (allSales ?? []).reduce((a, x) => a + Number(x.kg), 0);
            const booked = t.total.kg;
            return (
              <p className={`mb-2 text-sm ${sold > booked + 1 ? 'font-semibold text-red-700' : 'text-slate-600'}`}>
                Sold {kg(sold)} against scrap booked {kg(booked)}{sold > booked + 1 ? ` – ${kg(sold - booked)} sold more than booked: check the weighment / missing scrap entries` : ''}.
              </p>
            );
          })()}
          <form id="scrap-sale-form" action={addScrapSaleForm} className="flex flex-wrap gap-2">
            <Back to={back} />
            {/* Rule 218 (Puja 10-12-2026): kanta slips of the buyer's vehicle (empty / loaded) – net fills kg, slip no. fills Weighbridge slip (check, then save). */}
            <div className="w-full">
              <KantaSlipsFormField stage="SCRAP_SALE" formId="scrap-sale-form" netField="kg" slipNoField="weighbridgeSlip" />
            </div>
            <input name="date" type="date" defaultValue={todayIst()} className={field} required />
            <input name="buyer" placeholder="Buyer" className={`${field} w-40`} required />
            <input name="kg" type="number" step="0.001" max={y.yardKg} placeholder={`kg (≤ ${kg(y.yardKg)})`} title="Sale cannot exceed the scrap booked in the yard – book older cuts first" className={`${field} w-28`} required />
            {money && <input name="rate" type="number" step="0.01" placeholder="Rs/kg" className={`${field} w-24`} />}
            <input name="challanNo" placeholder="Challan" className={`${field} w-28`} />
            <input name="weighbridgeSlip" placeholder="Weighbridge slip" className={`${field} w-32`} />
            <label className="text-sm"><input type="checkbox" name="squareConfirm" /> No square bar pieces in this sale</label>
            <button className={btn}>Save sale</button>
          </form>
        </Card>
      )}
      <Card title="Scrap entries" id="scrap-entries">
        <TemplateTable
          exportName="scrap-entries"
          searchPlaceholder="Search section, order, mark, ref, reason"
          kgKey="kg"
          tiles={[
            { key: 'STAGE_AUTO', label: 'Auto from stage entries', tone: 'info' },
            { key: 'CUT_AUTO', label: 'Auto from cuts (card)', tone: 'info' },
            { key: 'ADMIN_CORRECTION', label: 'Admin correction', tone: 'neutral' },
            { key: 'MANUAL', label: 'Manual (old)', tone: 'neutral' },
            { key: 'SIZE_MISSING', label: 'Size missing', tone: 'due' },
          ]}
          columns={[
            { key: 'date', label: 'Date' },
            { key: 'source', label: 'Source', filter: true },
            { key: 'stage', label: 'Stage', filter: true },
            { key: 'section', label: 'Section', filter: true },
            { key: 'order', label: 'Order · mark', filter: true },
            { key: 'machine', label: 'Machine', filter: true },
            { key: 'doneBy', label: 'Done by', filter: true },
            { key: 'inputKg', label: 'Input kg', align: 'right' },
            { key: 'outputKg', label: 'Pieces kg', align: 'right' },
            { key: 'offcutKg', label: 'Offcut to stock kg', align: 'right' },
            { key: 'rej', label: 'Rejected pcs', align: 'right' },
            { key: 'kg', label: 'Scrap kg', align: 'right' },
            { key: 'ref', label: 'Ref / how' },
          ]}
          rows={t.rows.map((e) => ({
            id: e.id,
            tags: [e.source, ...(e.sizeMissing ? ['SIZE_MISSING'] : [])],
            values: { date: e.date, source: scrapSourceLabel(e.source), stage: e.stage ? scrapStageLabel(e.stage) : '', section: e.section ?? '', order: [e.order, e.mark].filter(Boolean).join(' · '), machine: e.machine ?? '', doneBy: e.doneBy ?? '', inputKg: e.inputKg, outputKg: e.outputKg, offcutKg: e.offcutKg, rej: e.rejectedPcs, kg: e.kg, ref: [e.ref, e.reason, e.basis].filter(Boolean).join(' – ') },
            cells: {
              ref: (
                <>
                  {e.ref ?? '–'}
                  {e.reason ? <div className="text-xs text-red-700">Reason: {e.reason}</div> : null}
                  {e.basis ? <div className="text-xs text-slate-500">{e.basis}</div> : null}
                </>
              ),
            },
            action: admin ? (
              <form action={deleteScrapForm} className="flex gap-1">
                <Back to={back} />
                <input type="hidden" name="entryId" value={e.id} />
                <input name="reason" placeholder="reason" required minLength={5} className={`${field} w-28 text-xs`} />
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
            { key: 'kanta', label: 'Kanta slips' },
          ]}
          rows={l.sales.map((s) => ({
            id: s.id,
            values: { date: ymd(s.saleDate), buyer: s.buyer, kg: Number(s.kg), rate: money && s.rate !== null ? Number(s.rate) : null, challan: s.challanNo ?? '', kanta: saleKanta.get(s.id) ?? '' },
            // Rule 218: the sale's kanta slips (+ attach later).
            cells: { kanta: <KantaRecordCell stage="SCRAP_SALE" refKind="SCRAP_SALE" refId={s.id} canEdit={edit} title={`Kanta slips – scrap sale ${s.challanNo ?? s.buyer}`} /> },
            action: money ? <CopiesCell register="scrap" entryId={s.id} canAttach={edit} /> : undefined,
          }))}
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
