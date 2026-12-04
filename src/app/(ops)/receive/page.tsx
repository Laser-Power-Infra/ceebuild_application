import Link from 'next/link';
import { getSessionUser } from '@/lib/auth/server';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { lengthVsTolerance } from '@/lib/stores/inward';
import { recentReceipts, tcPendingReceipts, vendorsWithOpenPo } from '@/modules/stores/server/inward';
import { getNotifySettings } from '@/modules/vendor/server/master';
import { savePurchaseEntryForm } from '@/app/actions/stores';
import { orderIndentStatus } from '@/modules/drawingmap/server/validation';
import { entryLines } from '@/modules/production/server/dailyPlan';
import { saveStageEntryForm } from '@/app/actions/stores';
import { btn, field, Msg } from '@/modules/stores/ui/kit';
import { Screen, PageHead, Card, Tbl, Chip, Lnk, PBar } from '@/components/hub/ui';

export const metadata = { title: 'Factory entry · Ceebuild' };
export const dynamic = 'force-dynamic';

const ROWS = 8;

/** Stage tabs (Puja spec 04-12 FAC-PRD; user 04-12: entry tab per stage). Inspection / galvanising open their screens. */
const STAGES: { key: string; en: string; hi: string; ops: string[]; href?: string }[] = [
  { key: 'cut', en: 'Cutting', hi: 'कटिंग', ops: ['CROPPING', 'SHEARING'] },
  { key: 'hole', en: 'Holing / punching', hi: 'होल / पंचिंग', ops: ['PUNCHING', 'DRILLING', 'NOTCHING'] },
  { key: 'bend', en: 'Bending', hi: 'बेंडिंग', ops: ['BENDING'] },
  { key: 'weld', en: 'Welding / assembly', hi: 'वेल्डिंग', ops: ['WELDING'] },
  { key: 'mark', en: 'Marking', hi: 'मार्किंग', ops: ['NUMBERING'] },
  { key: 'insp', en: 'Stage inspection', hi: 'स्टेज इंस्पेक्शन', ops: [], href: '/factory/qc' },
  { key: 'galv', en: 'Galvanising OUT / IN', hi: 'गैल्वनाइजिंग', ops: [], href: '/factory/galvanising' },
];
type Tab = 'enter' | 'check' | 'tc' | 'history';

/**
 * Factory entry (Puja 04-12-2026, "Factory entry section – simplified redesign", FAC-PUR). Home tabs: Purchase entry |
 * Drawings | Production | Sampling. Purchase entry = party -> section -> rows (length received + pcs) -> TC or
 * "TC not received"; no PO / client order is ever picked. Entries are independent; the app maps them to the open
 * PO / indent lines in the background and shows the result back (length check, balance, TC pending).
 * Layout rule: one table per tab, never stacked.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ home?: string; stage?: string; tab?: string; vendor?: string; section?: string; msg?: string }> }) {
  const sp = await searchParams;
  const user = await getSessionUser().catch(() => null);
  const { lang } = await hubContext(user);
  const edit = can(await currentRole(), 'receipt.edit');
  const tab: Tab = (['enter', 'check', 'tc', 'history'] as const).includes(sp.tab as Tab) ? (sp.tab as Tab) : 'enter';
  // User 04-12-2026: Satya's first tab = indent approval (draft indents, line by line), then purchase entry.
  const home = sp.home === 'production' || sp.stage ? 'production' : sp.home === 'purchase' || sp.tab ? 'purchase' : 'indent';
  const stage = STAGES.find((x) => x.key === sp.stage) ?? STAGES[0];
  const stageLines = home === 'production' ? await entryLines({ operations: stage.ops }).catch(() => []) : [];
  const [indents, vendors, recent, tcPending, ns] = await Promise.all([
    orderIndentStatus().then((r) => r.filter((x) => x.state === 'DRAFT')).catch(() => []),
    vendorsWithOpenPo().catch(() => []),
    recentReceipts(40).catch(() => []),
    tcPendingReceipts().catch(() => []),
    getNotifySettings().catch(() => null),
  ]);
  const tol = ns?.defaultTolPlusMaxMm ?? 30;
  const vendorId = Number(sp.vendor) || 0;
  const vendor = vendors.find((v) => v.id === vendorId) ?? null;
  const section = vendor?.sections.find((s) => s.sectionKey === sp.section) ?? null;
  const checkRows = recent.flatMap((r) => r.lots.map((l) => ({ r, l, st: lengthVsTolerance(l.orderedLengthMm, l.measuredLengthMm, tol) })));
  const badLen = checkRows.filter((x) => x.st !== 'OK').length;
  const back = `/receive?home=purchase&tab=enter${vendorId ? `&vendor=${vendorId}` : ''}`;

  const homeTabs = (
    <div className="tabs" style={{ marginBottom: 12 }}>
      <Link aria-selected={home === 'indent'} href="/receive">{tr(lang, 'Indent approval', 'इंडेंट अप्रूवल')} <span className="small">({indents.length})</span></Link>
      <Link href="/factory/drawing-validation">{tr(lang, 'Part drawing approval', 'पार्ट ड्रॉइंग अप्रूवल')}</Link>
      <Link aria-selected={home === 'purchase'} href="/receive?home=purchase">{tr(lang, 'Purchase entry', 'माल आया')} <span className="small">({vendors.reduce((t, v) => t + v.sections.length, 0)})</span></Link>
      <Link aria-selected={home === 'production'} href="/receive?home=production">{tr(lang, 'Production', 'उत्पादन')}</Link>
      <Link href="/factory/qc">{tr(lang, 'Sampling (pending)', 'सैंपलिंग (बाकी)')}</Link>
    </div>
  );
  const sub = (t: Tab, label: string, n?: number) => (
    <Link key={t} aria-selected={tab === t} href={`/receive?home=purchase&tab=${t}`}>
      {label}
      {n !== undefined ? ` (${n})` : ''}
    </Link>
  );

  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'Factory entry', 'फैक्ट्री एंट्री')} title={home === 'indent' ? tr(lang, 'Indent approval', 'इंडेंट अप्रूवल') : tr(lang, 'Purchase entry – material received', 'माल आया – एंट्री')} />
      {homeTabs}
      <Msg msg={sp.msg} />
      {home === 'indent' && (
        <Card title={`${tr(lang, 'Draft indents to approve', 'अप्रूव करने वाले इंडेंट')} · ${indents.length}`} icon="purchase">
          <Tbl
            head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Client', 'क्लाइंट'), tr(lang, 'Indent', 'इंडेंट'), tr(lang, 'Lines approved', 'लाइन अप्रूव'), '']}
            rows={indents.map((v) => [
              v.poNumber,
              v.client ?? '–',
              v.indentNo ?? '–',
              <span key="p" style={{ minWidth: 140, display: 'block' }}><PBar pct={v.lines ? (100 * v.done) / v.lines : 0} /><span className="small muted num">{v.done} / {v.lines}</span></span>,
              <Lnk key="a" href={`/orders/${v.orderId}?tab=mapping`}>{tr(lang, 'Approve lines', 'लाइन अप्रूव करें')} →</Lnk>,
            ])}
            empty={tr(lang, 'No indent waiting for approval.', 'कोई इंडेंट बाकी नहीं।')}
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Check every line of the part list: Accept, or Correction with a remark. The indent is issued only when every line is approved.', 'हर लाइन जाँचें: Accept या Correction (रिमार्क के साथ)। सब लाइन अप्रूव होने पर ही इंडेंट जारी होगा।')}</p>
        </Card>
      )}
      {home === 'production' && (
        <>
          <div className="tabs" style={{ marginBottom: 12 }}>
            {STAGES.map((x) => (
              <Link key={x.key} aria-selected={x.key === stage.key} href={x.href ?? `/receive?home=production&stage=${x.key}`}>
                {tr(lang, x.en, x.hi)}
              </Link>
            ))}
          </div>
          <Card title={`${tr(lang, stage.en, stage.hi)} · ${tr(lang, 'pcs done today', 'आज के पीस')}`} icon="plan">
            <Tbl
              head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Part / mark', 'पार्ट / मार्क'), tr(lang, 'Section × length', 'सेक्शन × लंबाई'), tr(lang, 'Planned', 'प्लान'), tr(lang, 'Done', 'हुआ'), tr(lang, 'Ready now', 'अभी तैयार'), tr(lang, 'Pcs today + sample check', 'आज के पीस + सैंपल जाँच')]}
              rows={stageLines.map((l) => [
                l.poNumber,
                <span key="m">{l.partCode ? <b>{l.partCode}</b> : null} {l.partNo ?? ''} {l.markNo}<div className="small muted">{l.cardNo}</div></span>,
                `${l.sectionLabel} × ${l.cutLengthMm}`,
                l.plannedPcs,
                l.made,
                <b key="r">{l.ready}</b>,
                l.ready > 0 ? (
                  <form key="f" action={saveStageEntryForm} className="flex gap-1">
                    <input type="hidden" name="_back" value={`/receive?home=production&stage=${stage.key}`} />
                    <input type="hidden" name="cardLineId" value={l.cardLineId} />
                    <input type="hidden" name="machineId" value={l.machineId ?? ''} />
                    <input type="hidden" name="operation" value={l.operation} />
                    <input name="qty" type="number" min={1} max={l.ready} required placeholder={tr(lang, 'pcs', 'पीस')} className={`${field} w-20`} />
                    <input name="sampleValues" required placeholder={tr(lang, 'Sample: measured value(s)', 'सैंपल: नापी वैल्यू')} className={`${field} w-44`} />
                    <select name="sampleResult" required defaultValue="" className={field}>
                      <option value="" disabled>{tr(lang, 'Sample result', 'सैंपल रिज़ल्ट')}</option>
                      <option value="OK">OK</option>
                      <option value="FAIL">{tr(lang, 'Not OK', 'ठीक नहीं')}</option>
                    </select>
                    <button className={btn}>{tr(lang, 'Save', 'सेव')}</button>
                  </form>
                ) : (
                  <span key="f" className="small muted">{l.prevOp ? tr(lang, `waiting for ${l.prevOp}`, `${l.prevOp} बाकी`) : '–'}</span>
                ),
              ])}
              empty={tr(lang, 'Nothing released for this stage.', 'इस स्टेज के लिए कुछ नहीं।')}
            />
            <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Enter only the pieces done today with the sample check (actual measured values – never copied). A stage cannot take more than the previous stage has made; the app books it to the order and part. Sample Not OK = NCR to Puja.', 'सिर्फ़ आज के पीस भरें। पिछली स्टेज से ज़्यादा नहीं; ऑर्डर और पार्ट में ऐप ख़ुद जोड़ेगा।')}</p>
          </Card>
        </>
      )}
      {home === 'purchase' && (<>
      <div className="tabs" style={{ marginBottom: 12 }}>
        {sub('enter', tr(lang, 'Enter receipt', 'एंट्री करें'))}
        {sub('check', tr(lang, 'Length check', 'लंबाई जाँच'), badLen)}
        {sub('tc', tr(lang, 'TC pending', 'TC बाकी'), tcPending.length)}
        {sub('history', tr(lang, 'Received (history)', 'आया हुआ माल'), recent.length)}
      </div>

      {tab === 'enter' && (
        <Card title={tr(lang, 'Enter receipt', 'एंट्री करें')} icon="stock">
          <form className="flex flex-wrap items-end gap-2" action="/receive">
            <input type="hidden" name="tab" value="enter" />
            <label className="text-sm">
              {tr(lang, '1. Party', '1. पार्टी')}{' '}
              <select name="vendor" defaultValue={vendorId || ''} className={field} required>
                <option value="">–</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.sections.length} {tr(lang, 'sections on order', 'सेक्शन ऑर्डर पर')})</option>)}
              </select>
            </label>
            {vendor && (
              <label className="text-sm">
                {tr(lang, '2. Section', '2. सेक्शन')}{' '}
                <select name="section" defaultValue={section?.sectionKey ?? ''} className={field} required>
                  <option value="">–</option>
                  {vendor.sections.map((s) => <option key={s.sectionKey} value={s.sectionKey}>{s.label} · {s.lengths.join(' / ')} mm · {tr(lang, 'balance', 'बाकी')} {s.balance} {tr(lang, 'pcs', 'पीस')}</option>)}
                </select>
              </label>
            )}
            <button className={btn}>{vendor ? tr(lang, 'Next', 'आगे') : tr(lang, 'Show sections', 'सेक्शन दिखाएँ')}</button>
          </form>
          {vendor && !section && (
            <div style={{ marginTop: 12 }}>
              <Tbl
                head={[tr(lang, 'On order to this party: section / item', 'इस पार्टी को ऑर्डर: सेक्शन'), tr(lang, 'Length mm', 'लंबाई'), tr(lang, 'Indent', 'इंडेंट'), tr(lang, 'Ordered', 'ऑर्डर'), tr(lang, 'Received', 'आया'), tr(lang, 'Balance', 'बाकी')]}
                rows={vendor.onOrder.map((o) => [o.sectionLabel, o.lengthMm, o.indentNo, o.ordered, o.received, <b key="b">{o.balance}</b>])}
                empty="–"
              />
            </div>
          )}
          {!vendors.length && <p className="small muted">{tr(lang, 'No party has an open PO now.', 'अभी किसी पार्टी का खुला PO नहीं है।')}</p>}

          {vendor && section && edit && (
            <form action={savePurchaseEntryForm} className="space-y-3" style={{ marginTop: 12 }}>
              <input type="hidden" name="_back" value={back} />
              <input type="hidden" name="vendorId" value={vendor.id} />
              <input type="hidden" name="sectionKey" value={section.sectionKey} />
              <p className="small muted">
                {tr(lang, 'Indented lengths', 'इंडेंट लंबाई')}: {section.lengths.map((l) => `${l} mm`).join(', ')} · {tr(lang, 'balance', 'बाकी')} {section.balance} {tr(lang, 'pcs', 'पीस')} · {tr(lang, 'tolerance', 'टॉलरेंस')} +0 / +{tol} mm
              </p>
              <Tbl
                head={[tr(lang, '3. Length received (mm)', '3. आई लंबाई (mm)'), tr(lang, 'No. of pieces', 'पीस')]}
                rows={Array.from({ length: ROWS }, (_, n) => [
                  <input key="l" name={`len_${n}`} type="number" min={100} max={20000} placeholder={String(section.lengths[0] ?? 6000)} className={`${field} w-32`} />,
                  <input key="p" name={`pcs_${n}`} type="number" min={1} className={`${field} w-24`} />,
                ])}
              />
              <div className="flex flex-wrap items-center gap-3">
                <label className="text-sm">{tr(lang, '4. TC (photo / PDF)', '4. TC (फोटो / PDF)')} <input type="file" name="tc" accept="image/*,application/pdf" /></label>
                <label className="text-sm"><input type="checkbox" name="tcNot" /> {tr(lang, 'TC not received', 'TC नहीं आया')}</label>
              </div>
              <button className={btn}>{tr(lang, 'Save', 'सेव करें')}</button>
              <p className="small muted">{tr(lang, 'No PO or order to pick: the app matches each row to the open PO line with the same indented length (oldest first), works out the weight, checks length and pieces, and sends the vendor note. Rows outside the tolerance go to Puja – the factory never rejects.', 'PO / ऑर्डर नहीं चुनना है – ऐप ख़ुद मिलाएगा। टॉलरेंस से बाहर वाली लाइन पूजा जी के पास जाएगी।')}</p>
            </form>
          )}
        </Card>
      )}

      {tab === 'check' && (
        <Card title={tr(lang, 'Length check', 'लंबाई जाँच')} icon="qc">
          <Tbl
            head={[tr(lang, 'Receipt', 'रसीद'), tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Indented', 'इंडेंट'), tr(lang, 'Received', 'आया'), tr(lang, 'Pcs', 'पीस'), tr(lang, 'Check', 'जाँच')]}
            rows={checkRows.map(({ r, l, st }) => [
              r.receiptNo,
              l.sectionLabel ?? l.sectionKey,
              l.orderedLengthMm,
              l.measuredLengthMm,
              l.nos,
              <Chip key="c" s={st === 'OK' ? 'green' : 'red'}>{st === 'OK' ? 'OK' : st === 'SHORT' ? tr(lang, 'Short – to Puja', 'छोटा – पूजा जी') : tr(lang, 'Over – to Puja', 'लंबा – पूजा जी')}</Chip>,
            ])}
            empty={tr(lang, 'No receipts yet.', 'अभी कोई एंट्री नहीं।')}
          />
        </Card>
      )}

      {tab === 'tc' && (
        <Card title={tr(lang, 'TC pending – NABL test to be arranged', 'TC बाकी – NABL टेस्ट')} icon="tc" right={<Link className="lnk small" href="/quality/tc">{tr(lang, 'Upload TC', 'TC अपलोड')} →</Link>}>
          <Tbl
            head={[tr(lang, 'Receipt', 'रसीद'), tr(lang, 'Date', 'तारीख'), tr(lang, 'Party', 'पार्टी'), tr(lang, 'Section × length × pcs', 'सेक्शन × लंबाई × पीस')]}
            rows={tcPending.map((r) => [r.receiptNo, r.date ?? '–', r.supplier ?? '–', r.lots])}
            empty={tr(lang, 'No TC pending.', 'कोई TC बाकी नहीं।')}
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Material may go to production; the flag must be closed before the inspection offer.', 'माल उत्पादन में जा सकता है; इंस्पेक्शन से पहले TC/NABL ज़रूरी।')}</p>
        </Card>
      )}

      {tab === 'history' && (
        <Card title={tr(lang, 'Received (history)', 'आया हुआ माल')} icon="stock">
          <Tbl
            head={[tr(lang, 'Receipt', 'रसीद'), tr(lang, 'Party', 'पार्टी'), tr(lang, 'Section × length × pcs', 'सेक्शन × लंबाई × पीस')]}
            rows={recent.map((r) => [r.receiptNo, r.supplier ?? '–', r.lots.map((l) => `${l.sectionLabel ?? l.sectionKey} × ${l.measuredLengthMm} × ${l.nos}`).join('; ')])}
            empty={tr(lang, 'No receipts yet.', 'अभी कोई एंट्री नहीं।')}
          />
        </Card>
      )}
      </>)}
    </Screen>
  );
}
