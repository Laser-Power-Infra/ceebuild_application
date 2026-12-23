import Link from 'next/link';
import { Card, Chip, Lnk, Tbl } from '@/components/hub/ui';
import { FilterHead } from '@/components/hub/FilterHead';
import { ds } from '@/components/ui/ds';
import { tr } from '@/lib/ui/hub';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { MADE_STAGES, SHAPES } from '@/lib/factory/madeStock';
import { STOCK_PAGE } from '@/lib/factory/stockFilter';
import { fixOffcutMarksForm, removeMadeStockForm, settleMadeMarkForm } from '@/app/actions/madeStock';
import { assignedOffcuts, listMadeStock, madeMatches, madeSections, type MadeRow } from '@/modules/stores/server/madeStock';
import type { SectionListRow } from '@/modules/satya/types';
import { MadeStockForm } from './MadeStockForm';

// Offcuts (assigned / unassigned) and old stock with work done, inside Factory › Stock (rule 303, Puja 22-12-2026).
type Lang = Parameters<typeof tr>[0];
const num = (v: number | null) => (v === null ? null : v.toLocaleString('en-IN'));
const tab = (href: string, label: string, on: boolean) => <Link key={href} href={href} className={on ? 'primary' : 'secondary'} aria-current={on ? 'page' : undefined}>{label}</Link>;

/** Plain pieces only: store offcuts and cut pieces without a mark or any work recorded on them. */
export const isPlainOffcut = (r: SectionListRow) => (r.group === 'UNCUT_FREE' && r.stage === 'Offcut') || (r.group === 'CUT_NOT_ASSIGNED' && (r.stage === 'Offcut' || r.stage === 'Cut piece') && !r.markNo);

export async function OffcutView({ lang, t, rows, canEdit }: { lang: Lang; t: string; rows: SectionListRow[]; canEdit: boolean }) {
  const free = rows.filter(isPlainOffcut).sort((a, b) => a.section.localeCompare(b.section) || (b.lengthMm ?? 0) - (a.lengthMm ?? 0));
  const as = await assignedOffcuts();
  const onAs = t !== 'un';
  const noMark = as.filter((r) => !r.marks.length);
  const planned = noMark.filter((r) => r.plan);
  const base = `${STOCK_PAGE}?f=offcut`;
  return (
    <Card id="stock-list" title={tr(lang, 'Offcuts', 'ऑफकट')} icon="stock">
      <div className="flex flex-wrap gap-2" style={{ marginBottom: 10 }}>
        {tab(`${base}&t=as`, `${tr(lang, 'Assigned', 'असाइंड')} (${as.length})`, onAs)}
        {tab(`${base}&t=un`, `${tr(lang, 'Unassigned', 'अनअसाइंड')} (${free.length})`, !onAs)}
      </div>
      {onAs ? (
        <>
          <FilterHead back={STOCK_PAGE} tile={tr(lang, 'Assigned offcuts', 'असाइंड ऑफकट')} n={as.length} noun={['row', 'rows']} filter={noMark.length ? `${noMark.length} ${tr(lang, 'without mark no.', 'बिना मार्क नं.')}` : null} />
          {canEdit && planned.length > 1 ? (
            <form action={fixOffcutMarksForm} style={{ margin: '8px 0' }}>
              <button type="submit" className="primary">{tr(lang, `Put the planned mark on all ${planned.length}`, `सब ${planned.length} पर प्लान वाला मार्क लगाएं`)}</button>
            </form>
          ) : null}
          <Tbl
            head={[tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Length mm', 'लंबाई'), tr(lang, 'Pcs', 'पीस'), tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Mark no.', 'मार्क नं.'), tr(lang, 'Cutting plan', 'कटिंग प्लान'), tr(lang, 'Place', 'जगह')]}
            rows={as.map((r) => [
              <b key="s">{r.section}</b>,
              num(r.lengthMm),
              <b key="q">{r.qty}</b>,
              r.orderId ? worksOrderNo(r.orderId) : r.indentNo,
              r.marks.length ? <span key="m" className="flex flex-col">{r.marks.map((m) => <span key={m}>{m}</span>)}</span> : <Chip key="m" s="red">{tr(lang, 'Mark no. missing', 'मार्क नं. नहीं लगा')}</Chip>,
              r.marks.length ? (
                '–'
              ) : r.plan ? (
                <span key="p" className="flex flex-col gap-1">
                  <span>{r.plan.mark}: {r.plan.cutLengthMm} mm × {r.plan.pcs} {tr(lang, 'pcs', 'पीस')} · {r.plan.leftMm} mm {tr(lang, 'left per bar', 'हर बार में बचेगा')}</span>
                  {canEdit ? (
                    <form action={fixOffcutMarksForm}>
                      <input type="hidden" name="id" value={r.id} />
                      <button type="submit" className="secondary">{tr(lang, 'Put this mark', 'यह मार्क लगाएं')}</button>
                    </form>
                  ) : null}
                </span>
              ) : (
                <span key="p" className="flex flex-col gap-1"><span>{tr(lang, 'No open mark of this order fits', 'इस ऑर्डर का कोई खुला मार्क फिट नहीं')}</span><Lnk href={`/stock/assign?id=${r.id}`}>{tr(lang, 'Give to another order', 'दूसरे ऑर्डर पर दें')}</Lnk></span>
              ),
              r.location ?? '–',
            ])}
            empty={tr(lang, 'No assigned offcut.', 'कोई असाइंड ऑफकट नहीं।')}
          />
        </>
      ) : (
        <>
          <FilterHead back={STOCK_PAGE} tile={tr(lang, 'Unassigned offcuts', 'अनअसाइंड ऑफकट')} n={free.length} noun={['row', 'rows']} filter={tr(lang, 'no hole, slot, notch or weld', 'बिना होल, स्लॉट, नॉच, वेल्डिंग')} />
          <p className="small muted">{tr(lang, 'A piece here that has a hole, slot, notch, bend or weld: enter it under Old stock – work done.', 'यहाँ किसी पीस में होल, स्लॉट, नॉच, बेंड या वेल्डिंग दिखे तो उसे "पुराना स्टॉक – काम हो चुका" में डालें।')}</p>
          <Tbl
            head={[tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Length mm', 'लंबाई'), tr(lang, 'Pcs', 'पीस'), 'kg', tr(lang, 'Remark', 'टिप्पणी'), '']}
            rows={free.slice(0, 500).map((r) => [
              <b key="s">{r.section}</b>,
              num(r.lengthMm),
              <b key="p">{r.pcs}</b>,
              r.kg.toLocaleString('en-IN', { maximumFractionDigits: 1 }),
              r.remark ?? '–',
              r.key.startsWith('STORE|') && r.sourceId && !r.remark ? <Lnk key="a" href={`/stock/assign?id=${r.sourceId}`}>{tr(lang, 'Assign to order', 'ऑर्डर पर दें')}</Lnk> : null,
            ])}
            empty={tr(lang, 'No unassigned offcut.', 'कोई अनअसाइंड ऑफकट नहीं।')}
          />
          {free.length > 500 ? <p className="small muted">{tr(lang, 'First 500 rows listed.', 'पहली 500 पंक्तियां।')}</p> : null}
        </>
      )}
    </Card>
  );
}

const sizesOf = (r: MadeRow, lang: Lang) =>
  [r.insideBendMm !== null && `${tr(lang, 'inside', 'अंदर')} ${r.insideBendMm}`, r.heightMm !== null && `${tr(lang, 'height', 'हाइट')} ${r.heightMm}`, r.finalLengthMm !== null && `${tr(lang, 'final', 'फाइनल')} ${r.finalLengthMm}`].filter(Boolean).join(' · ') || '–';

export async function MadeView({ lang, shape, m, canEdit }: { lang: Lang; shape: string; m: number | null; canEdit: boolean }) {
  const [{ ready, rows }, sections] = await Promise.all([listMadeStock(), madeSections()]);
  if (!ready) return <Card id="stock-list" title={tr(lang, 'Old stock – work done', 'पुराना स्टॉक – काम हो चुका')}><p>{tr(lang, 'The stock-take table is not on the server yet.', 'स्टॉक टेकिंग की टेबल अभी सर्वर पर नहीं है।')}</p></Card>;
  const open = m ? (rows.find((r) => r.id === m) ?? null) : null;
  const base = `${STOCK_PAGE}?f=made`;
  const list = shape ? rows.filter((r) => r.shape === shape) : rows;
  const shapeName = (k: string) => { const s = SHAPES.find((x) => x.key === k); return s ? tr(lang, s.en, s.hi) : k; };
  const stageName = (k: string) => { const s = MADE_STAGES.find((x) => x.key === k); return s ? tr(lang, s.en, s.hi) : k; };
  if (open) return <MatchCard lang={lang} r={open} canEdit={canEdit} name={`${shapeName(open.shape)} · ${open.section}`} sizes={sizesOf(open, lang)} back={base} />;
  return (
    <>
      {canEdit ? <Card title={tr(lang, 'Add a piece found', 'मिला हुआ माल डालें')}><MadeStockForm sections={sections} hi={lang === 'hi'} /></Card> : null}
      <Card id="stock-list" title={tr(lang, 'Old stock – work done', 'पुराना स्टॉक – काम हो चुका')} icon="stock">
        <div className="flex flex-wrap gap-2" style={{ marginBottom: 10 }}>
          {tab(base, `${tr(lang, 'All', 'सब')} (${rows.length})`, !shape)}
          {SHAPES.map((s) => tab(`${base}&t=${s.key}`, `${tr(lang, s.en, s.hi)} (${rows.filter((r) => r.shape === s.key).length})`, shape === s.key))}
        </div>
        <FilterHead back={STOCK_PAGE} tile={tr(lang, 'Old stock – work done', 'पुराना स्टॉक – काम हो चुका')} n={list.length} noun={['row', 'rows']} filter={shape ? shapeName(shape) : null} />
        <Tbl
          head={[tr(lang, 'Shape', 'आकार'), tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Cut length', 'कटी लंबाई'), tr(lang, 'Holes / slots', 'होल / स्लॉट'), tr(lang, 'Bend sizes', 'बेंड साइज'), tr(lang, 'Work done', 'काम'), tr(lang, 'Pcs', 'पीस'), tr(lang, 'Mark no.', 'मार्क नं.'), tr(lang, 'Place', 'जगह'), '']}
          rows={list.map((r) => [
            shapeName(r.shape),
            <b key="s">{r.section}</b>,
            num(r.cutLengthMm) ?? tr(lang, 'open', 'खाली'),
            r.workLine || '–',
            sizesOf(r, lang),
            stageName(r.stage),
            <b key="p">{r.pcs}</b>,
            r.settledMark ? <span key="m" className="flex flex-col"><Chip s="green">{r.settledMark}</Chip><span className="small muted">{worksOrderNo(r.settledOrderId)} · {r.settledHow}</span></span> : <span key="m" className="flex flex-col"><span>{r.typedMark ?? tr(lang, 'not readable', 'नहीं दिखा')}</span><Chip s="amber">{tr(lang, 'to be matched', 'मिलान बाकी')}</Chip></span>,
            r.location ?? '–',
            <span key="a" className="flex flex-col gap-1">
              {r.settledMark ? null : <Lnk href={`${base}&m=${r.id}`}>{tr(lang, 'Match with drawing', 'ड्राइंग से मिलाएं')}</Lnk>}
              {canEdit ? <form action={removeMadeStockForm}><input type="hidden" name="id" value={r.id} /><button type="submit" className="secondary">{tr(lang, 'Remove', 'हटाएं')}</button></form> : null}
            </span>,
          ])}
          empty={tr(lang, 'Nothing entered yet.', 'अभी कोई एंट्री नहीं।')}
        />
      </Card>
    </>
  );
}

async function MatchCard({ lang, r, canEdit, name, sizes, back }: { lang: Lang; r: MadeRow; canEdit: boolean; name: string; sizes: string; back: string }) {
  const { matches, tolMm } = await madeMatches(r);
  const label = { SAME: tr(lang, 'Same', 'मिल गया'), CHECK: tr(lang, 'Check by hand', 'हाथ से जांचें'), DIFFERENT: tr(lang, 'Different', 'फर्क है') };
  return (
    <Card id="stock-list" title={`${name} × ${r.pcs}`} icon="stock" right={<Link className="lnk small" href={back}>{tr(lang, 'Back to list', 'लिस्ट पर वापस')}</Link>}>
      <p>{tr(lang, 'Cut length', 'कटी लंबाई')}: <b>{num(r.cutLengthMm) ?? tr(lang, 'open', 'खाली')}</b> · {r.workLine || tr(lang, 'no hole', 'होल नहीं')} · {sizes} · {tr(lang, 'mark on piece', 'पीस पर मार्क')}: <b>{r.typedMark ?? '–'}</b></p>
      <p className="small muted">{tr(lang, `Live orders' marks of this section, tolerance ±${tolMm} mm.`, `चालू ऑर्डर के इसी सेक्शन के मार्क, टॉलरेंस ±${tolMm} mm।`)}</p>
      <Tbl
        head={[tr(lang, 'Mark no.', 'मार्क नं.'), tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Drawing length', 'ड्राइंग लंबाई'), tr(lang, 'Open pcs', 'बाकी पीस'), tr(lang, 'Result', 'नतीजा'), tr(lang, 'What differs / cannot be checked', 'क्या फर्क है'), '']}
        rows={matches.slice(0, 40).map((x) => [
          <b key="m">{x.mark}{x.isTyped ? ' ★' : ''}</b>,
          worksOrderNo(x.orderId),
          num(x.drawingLengthMm) ?? '–',
          x.openPcs,
          <Chip key="r" s={x.result === 'SAME' ? 'green' : x.result === 'CHECK' ? 'amber' : 'red'}>{label[x.result]}</Chip>,
          <span key="d" className="flex flex-col">{[...x.differences, ...x.notChecked].map((d) => <span key={d}>{d}</span>)}</span>,
          canEdit && !r.settledMark && x.result !== 'DIFFERENT' ? (
            <form key="a" action={settleMadeMarkForm} className="flex flex-col gap-1">
              <input type="hidden" name="id" value={r.id} />
              <input type="hidden" name="orderId" value={x.orderId} />
              <input type="hidden" name="mark" value={x.mark} />
              <input type="hidden" name="lengthMm" value={x.drawingLengthMm ?? ''} />
              {x.result === 'CHECK' ? <input name="remark" className={ds.field} required minLength={3} placeholder={tr(lang, 'what was checked', 'क्या जांचा')} aria-label={tr(lang, 'What was checked by hand', 'हाथ से क्या जांचा')} /> : null}
              <button type="submit" className="secondary">{tr(lang, 'Put this mark', 'यह मार्क लगाएं')}</button>
            </form>
          ) : null,
        ])}
        empty={tr(lang, 'No live order has this section.', 'किसी चालू ऑर्डर में यह सेक्शन नहीं है।')}
      />
      {matches.length > 40 ? <p className="small muted">{tr(lang, `First 40 of ${matches.length} marks.`, `${matches.length} में से पहले 40 मार्क।`)}</p> : null}
    </Card>
  );
}
