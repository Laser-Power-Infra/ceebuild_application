import { prisma } from '@/lib/prisma';
import { tr, type Lang } from '@/lib/ui/hub';
import { savePurchaseEntryForm } from '@/app/actions/stores';
import { rmVendors } from '@/modules/stores/server/inward';
import { StagedFileField } from '@/modules/factory/ui/StagedFileField';
import { KantaSlipsFormField } from '@/modules/factory/ui/KantaSlips';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { btn, field } from '@/modules/stores/ui/kit';
import { ManualInwardRows } from '@/modules/stores/ui/ManualInwardRows';
import { sectionKey } from '@/lib/bom/parse';

/**
 * Manual RM inward entry (user 14-12-2026): party, section, length received, bars and kg typed by hand – no open PO
 * line needed (savePurchaseEntry manual). Used on Factory › Material in (/receive) and Factory › RM inward.
 */
export async function ManualInwardForm({ lang, back, showOrderNo, vendorId = 0 }: { lang: Lang; back: string; showOrderNo: boolean; vendorId?: number }) {
  const [mVendors, mSections, mOrders] = await Promise.all([
    rmVendors().catch(() => []),
    prisma.sectionMaster.findMany({ where: { approved: true }, select: { sectionKey: true, label: true, kgPerM: true }, orderBy: { label: 'asc' } }).catch(() => []),
    prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true }, orderBy: { id: 'desc' } }).catch(() => []),
  ]);
  const kgPerM: Record<string, number> = {};
  for (const x of mSections) { const k = Number(x.kgPerM); kgPerM[x.sectionKey] = k; kgPerM[x.label] = k; kgPerM[x.label.toUpperCase().replace(/\s+/g, '')] = k; const sk = sectionKey(x.sectionKey); if (sk && !(sk in kgPerM)) kgPerM[sk] = k; }
  return (
    <form id="purchase-entry-form" action={savePurchaseEntryForm} className="space-y-3" style={{ marginTop: 12, border: '2px solid #b45309', borderRadius: 10, padding: 12 }}>
                <input type="hidden" name="_back" value={back} />
                <input type="hidden" name="manual" value="1" />
                <p className="small" style={{ margin: 0 }}><b>{tr(lang, 'Manual entry', 'मैनुअल एंट्री')}</b> – {tr(lang, 'party, section, length received, pcs and kg typed by hand (no open PO line needed). Ordered length = length received; the app gives the bars to the orders by priority.', 'पार्टी, सेक्शन, लंबाई, पीस और kg हाथ से भरें (PO लाइन ज़रूरी नहीं)।')}</p>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="text-sm">{tr(lang, '1. Party', '1. पार्टी')}<br />
                    <select name="vendorId" className={field} required defaultValue={vendorId || ''}>
                      <option value="">–</option>
                      {mVendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                    </select>
                  </label>
  <label className="text-sm">{tr(lang, '2. Section (pick or type; each row can have its own)', '2. सेक्शन (चुनें या टाइप करें)')}<br />
                  <input name="sectionKey" list="manual-sec-list" placeholder="Flat 75x6" className={field} />
                  <datalist id="manual-sec-list">{mSections.map((x) => <option key={x.sectionKey} value={x.label} />)}</datalist>
                </label>
                  <label className="text-sm">{tr(lang, 'For works order (optional)', 'किस WO के लिए (वैकल्पिक)')}<br />
                    <select name="orderId" className={field} defaultValue="">
                      <option value="">{tr(lang, 'Auto – an order with this section', 'ऑटो')}</option>
                      {mOrders.map((o) => <option key={o.id} value={o.id}>{worksOrderNo(o.id)}{showOrderNo && o.poNumber ? ` · ${o.poNumber}` : ''}{/* party-ok: office logins only */}</option>)}
                    </select>
                  </label>
                </div>
                <ManualInwardRows
                  formId="purchase-entry-form"
                  kgPerM={kgPerM}
                  field={field}
                  text={{
                    section: tr(lang, 'Section (blank = as above)', 'सेक्शन (खाली = ऊपर वाला)'),
                    length: tr(lang, '3. Length received (mm)', '3. आई लंबाई (mm)'),
                    bars: tr(lang, 'No. of bars', 'बार / पीस'),
                    kg: tr(lang, 'Weight (kg) – auto', 'वज़न (kg) – ऑटो'),
                    same: tr(lang, 'e.g. Flat 75x6', 'जैसे Flat 75x6'),
                    add: tr(lang, 'Add section row', 'नई लाइन जोड़ें'),
                    remove: tr(lang, 'Remove row', 'लाइन हटाएँ'),
                    hint: tr(lang, 'Type section, length and bars – weight (kg) = kg/m × length × bars comes by itself (type over it to change). "+" adds a row.', 'सेक्शन, लंबाई, बार भरें – वज़न अपने आप आएगा। "+" से नई लाइन।'),
                    noKgm: tr(lang, 'kg/m not found – type kg', 'kg/m नहीं मिला – kg भरें'),
                  }}
                />
                <div className="flex flex-wrap items-center gap-3">
                  <label className="text-sm">{tr(lang, 'Material received on', 'माल आने की तारीख')} <input type="date" name="recvDate" defaultValue={new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)} max={new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)} className={field} required /></label>
                  <StagedFileField name="tc" label={tr(lang, '4. TC (photo / PDF)', '4. TC (फोटो / PDF)')} />
                  <label className="text-sm"><input type="checkbox" name="tcNot" /> {tr(lang, 'TC not received', 'TC नहीं आया')}</label>
                  <StagedFileField name="invoice" label={tr(lang, '5. Invoice / e-way bill (photo / PDF)', '5. बिल / ई-वे बिल (फोटो / PDF)')} />
                </div>
                <KantaSlipsFormField stage="RM_INWARD" formId="purchase-entry-form" title={tr(lang, '6. Kanta slips (empty / loaded vehicle)', '6. कांटा पर्ची (खाली / भरी गाड़ी)')} />
                <button className={btn}>{tr(lang, 'Save manual entry', 'मैनुअल एंट्री सेव करें')}</button>
              </form>
  );
}
