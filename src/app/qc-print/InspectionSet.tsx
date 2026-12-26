import { prisma } from '@/lib/prisma';
import { PrintButton } from '@/app/job-card/[id]/PrintButton';
import { saveInspectionReportAction } from '@/app/actions/inspectionReport';
import { isNotFabricated } from '@/lib/bom/checks';
import { reportGate } from '@/lib/inspection/reportRows';
import { callScope, materialOf, offeredOf, rowsOffered, REPORT_FIELDS, reportMissing, RESULT_KEYS, RESULT_TEXT, withLive, type OfferMark, type ReportData, type ReportMaterial } from '@/lib/inspection/reportFormat';
import { reportDetails } from '@/modules/inspection/server/reportDetails';
import { liveReport } from '@/modules/inspection/server/reportLive';
import { itcLabFeed } from '@/modules/qa/server/labLots';
import { AutoRefresh } from './AutoRefresh';
import { calibratedInstrumentList } from '@/modules/factory/server/lab';

// F-13 inspection report in the old accepted format (Puja 25-12-2026: "main report to wahi rakhni padegi"): Site Offer, Joint
// Inspection Report, BOM Annexure-1, Weight and Dimension Report, Routine Test Report per material, List of Calibrated
// Equipments. Only pieces whose production and internal check are complete (rule 364); results stay blank until entered.
const c = 'border border-black px-1.5 py-1 align-top';
const PLACE = 'M/s Ceebuild Company Pvt. Ltd., Clipcon Complex, NH-6, Dhulagore, Sankrail, Howrah - 711302, W.B.';
const MAKER = 'M/s Ceebuild Company Pvt. Ltd.';
const key = (m: string | null) => String(m ?? '').trim().toUpperCase();
const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 });

export async function InspectionSet({ orderId, msg }: { orderId: number; msg?: string }) {
  const det = await reportDetails(orderId);
  const live = await liveReport(det.orderIds).catch((e: Error) => (console.error('[inspection report] live entries', e.message), { data: {} as ReportData, accepted: null, failed: ['entries could not be read – reload the page'] }));
  const typed = det.data;
  const d = withLive(typed, live.data);
  const calls = await import('@/modules/inspection/server/calls');
  const orders = await prisma.order.findMany({ where: { id: { in: det.orderIds } }, select: { id: true, poNumber: true, client: true, endClient: true, project: true, scheme: true } });
  const marks: OfferMark[] = [];
  const gates: Parameters<typeof reportGate>[0] = [];
  const noBom: string[] = [];
  const fromCall: ReportMaterial[] = [];
  for (const id of det.orderIds) {
    const u = await prisma.bomUpload.findFirst({ where: { orderId: id }, orderBy: { id: 'desc' }, select: { id: true } });
    const pieces = u ? await prisma.bomPiece.findMany({ where: { uploadId: u.id, scopeRemoved: false, supplyHold: false, clientSupply: false }, orderBy: { rowNo: 'asc' } }) : [];
    if (!pieces.length) noBom.push(orders.find((o) => o.id === id)?.poNumber ?? String(id)); // party-ok: client document
    const v = await calls.getOrderInspection(id);
    const ready = new Map(v.marks.map((m) => [m.markNo, m]));
    // No saved material list: the latest inspection call of the order is the scope – its marks and pieces, not the whole BOM.
    const call = d.materials?.length ? undefined : v.calls.filter((x) => x.status !== 'CANCELLED').sort((a, b) => b.id - a.id)[0];
    const scope = call ? callScope(id, call.lines.map((l) => ({ markNo: l.markNo, inspQty: Number(l.inspQty ?? 0), inspKg: Number(l.inspKg ?? 0) }))) : null;
    if (scope) fromCall.push(scope.material);
    const seen = new Set<string>();
    for (const p of pieces) {
      const k = key(p.markNo);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      const m = ready.get(k);
      const same = pieces.filter((x) => key(x.markNo) === k);
      if (scope && !scope.qty.has(k)) continue;
      const bomQty = scope?.qty.get(k) ?? same.reduce((t, x) => t + Number(x.totalQty ?? 0), 0);
      const bought = isNotFabricated(p.raw) || !!m?.saleItem;
      const offered = bought ? bomQty : Math.min(m?.ready ?? 0, bomQty);
      gates.push({ markNo: `${id}|${k}`, bomQty, ready: m?.ready ?? 0, bought });
      marks.push({ orderId: id, markNo: p.markNo!.trim(), description: p.description ?? '', section: p.section ?? '', lengthMm: p.lengthMm, unitWtKg: m?.unitWtKg ?? (p.unitWtKg === null ? null : Number(p.unitWtKg)), bomQty, offered });
    }
  }
  for (const m of d.materials ?? []) {
    for (const src of new Set((m.callRows ?? []).map((r) => r.sourceOrderId))) {
      const ready = new Map((await calls.getOrderInspection(src)).marks.map((x) => [x.markNo, x.ready]));
      for (const r of m.callRows!.filter((x) => x.sourceOrderId === src)) {
        const n = ready.get(key(r.markNo)) ?? 0;
        gates.push({ markNo: `${m.orderId}|${key(r.markNo)}`, bomQty: r.qty, ready: n, bought: false });
        marks.push({ orderId: m.orderId, markNo: r.markNo, description: `${r.description} (${r.po})`, section: r.section, lengthMm: r.lengthMm, unitWtKg: r.unitWtKg, bomQty: r.qty, offered: Math.min(n, r.qty) });
      }
    }
  }
  const main = orders.find((o) => o.id === det.orderIds[0]);
  // Without a saved material list: one line per order, qty as offered.
  const materials: ReportMaterial[] = d.materials?.length
    ? d.materials
    : orders.map((o) => fromCall.find((x) => x.orderId === o.id) ?? { name: 'Galvanized Pre-Fabricated Steel items', orderId: o.id, unit: 'MT', callQty: 0 });
  // Marks of no material of this report (e.g. the stay sets of the pipe earth order) are not part of it.
  const gate = reportGate(gates.filter((g) => materialOf({ orderId: Number(g.markNo.split('|')[0]), markNo: g.markNo.slice(g.markNo.indexOf('|') + 1) }, materials) >= 0));
  // Nothing ready yet: the whole format stands ready as a draft with every mark, qty blank until the entries come (rule 364).
  const draft = gate.blocked;
  const rows = draft ? marks : marks.filter((m) => m.offered > 0);
  const of = materials.map((m, i) => (draft ? (r: OfferMark[]) => r.map((x) => ({ ...x, offered: 0 })) : (r: OfferMark[]) => rowsOffered(m, r))(rows.filter((r) => materialOf(r, materials) === i)));
  const offered = materials.map((m, i) => offeredOf(m, of[i]));
  const qty = (n: number) => (draft ? '' : fmt(n));
  const acceptedOf = (m: ReportMaterial, i: number) =>
    m.accepted ?? (live.accepted ? offeredOf(m, of[i].map((r) => ({ ...r, offered: live.accepted!.get(`${r.orderId}|${key(r.markNo)}`) ?? 0 }))) : null);
  const labs = (await Promise.all(det.orderIds.map((id) => itcLabFeed(id).catch(() => null)))).flatMap((x) => x?.rows ?? []);
  const drawings = await prisma.drawingFile.findMany({ where: { orderId: { in: det.orderIds }, kind: 'APPROVED', status: 'CURRENT' }, select: { drawingNo: true, revision: true }, distinct: ['drawingNo'] });
  const customer = d.customer || main?.endClient || '';
  const contractor = d.contractor || (main?.client ? `M/s ${main.client.replace(/^M\/s\.?\s*/i, '')}` : '');
  const project = d.project || main?.scheme || main?.project || '';
  const testRef = d.testReference || [drawings.length ? `Approved Drawings: ${drawings.map((x) => x.drawingNo).join(', ')}` : '', 'Approved GTP', 'IS: 2062, IS: 1608, IS: 1599, IS: 4759, IS: 6745, IS: 2633, IS: 2629'].filter(Boolean).join('; ');
  const onDate = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(d.inspectionDate ?? '');
  const instruments = await calibratedInstrumentList(onDate ? `${onDate[3]}-${onDate[2]}-${onDate[1]}` : undefined).catch(() => []);
  const pending = gate.pending.map((p) => `${p.markNo.split('|')[1]} ${p.ready}/${p.bomQty}`).join(', ');
  const missing = reportMissing({ ...d, materials: materials.map((m, i) => ({ ...m, accepted: acceptedOf(m, i) })) });
  const allOk = !draft && missing.length === 0;
  const num = (f: (m: ReportMaterial, i: number) => string) => materials.map((m, i) => <div key={i}>{materials.length > 1 ? `${i + 1}) ` : ''}{f(m, i)}</div>);
  const partyRows: [string, string][] = [
    ['Client:', customer], ['Contractor:', contractor], ['Manufacturer:', MAKER], ['Project:', project],
    ['Inspection Call Ref:', d.inspectionRef ?? ''], ['LOA No:', d.noaNo ?? ''], ['Inspection Date:', d.inspectionDate ?? ''],
  ];
  const letterhead = (
    <div className="border-b border-black pb-1">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/ceebuild-logo.png" alt="Ceebuild" className="mb-1 h-9" />
      <div className="font-bold">CEEBUILD COMPANY PRIVATE LIMITED</div>
      <div className="text-[10px]">CLIPCON COMPLEX, NH-16, DHULAGARH, SANKRAIL, HOWRAH, WEST BENGAL, 711302 · Email: info@ceebuildcompany.com</div>
    </div>
  );
  const party = (
    <table className="mt-1 w-full border-collapse text-[10px]"><tbody>
      {partyRows.map(([l, v]) => <tr key={l}><td className={`${c} w-40 font-bold`}>{l}</td><td className={`${c} font-bold`}>{v}</td></tr>)}
    </tbody></table>
  );
  const signs = (
    <div className="mt-12 grid grid-cols-3 gap-6 text-[10px]"><div>{MAKER}</div><div>{contractor}</div><div>{d.officerOrg || 'Inspecting officer'}</div></div>
  );
  const jir: [string, React.ReactNode][] = [
    ['Customer', customer], ['Contractor', contractor], ['Manufacturer', MAKER], ['Project', project], ['NOA No.', d.noaNo],
    ['Inspection Ref. No.', d.inspectionRef], ['Name of Inspecting Officer', [d.officer, d.officerOrg].filter(Boolean).join(', ')],
    ['Place of Inspection', PLACE], ['Date of Inspection', d.inspectionDate],
    ['Material Description', num((m) => m.name)],
    ['Quantity as per Inspection Call', num((m) => (m.callQty ? `${fmt(m.callQty)} ${m.unit}` : ''))],
    ['Quantity Offered for Inspection', num((m, i) => draft ? '' : `${fmt(offered[i])} ${m.unit} (as per Annexure-I)`)],
    ['Test Reference', testRef], ['Sample Selection', 'Randomly selected 2 Nos. samples of each Lot.'],
  ];
  const jir2: [string, React.ReactNode][] = [
    ['Quantity Accepted', num((m, i) => `${m.name}${acceptedOf(m, i) === null ? ' -' : ` - ${fmt(acceptedOf(m, i)!)} ${m.unit} (as per BOM, Annexure-I)`}`)],
    ['Sealing Detail', d.sealing], ['Deviation any', d.deviation],
    ['Conclusion', allOk ? `The offered material was found satisfactory as per the requirements of the approved drawing. Hence, the offered material is accepted. The firm is advised to contact the competent authority of ${customer} for further instruction.` : ''],
    ['Note', <ol key="n" className="list-decimal pl-4"><li>Any queries regarding inspection should be informed to the inspecting agency within 30 days from the date of inspection report or before the issue of dispatch instruction, whichever is earlier.</li><li>All testing equipment has been provided by respective firm. For any deviation is found later, the firm shall be solely responsible.</li></ol>],
  ];
  const line = (n: number, l: string, v: React.ReactNode) => (
    <tr key={n}><td className={`${c} w-8 text-center`}>{n}</td><td className={`${c} w-48 font-bold`}>{l}</td><td className={`${c} h-7`}>{v}</td></tr>
  );
  const page = 'break-after-page pt-4 print:pt-0';
  const draftLine = draft ? <p className="border border-red-700 p-1 text-center font-bold text-red-700">DRAFT – material not ready; quantities fill in when the production, internal check and galvanising entries are made</p> : null;
  const totalKg = (xs: OfferMark[]) => xs.reduce((t, r) => t + r.offered * (r.unitWtKg ?? 0), 0);

  return (
    <main className="mx-auto max-w-[900px] bg-white p-4 text-[11px] text-black print:p-0">
      <style>{`@page { size: A4; margin: 10mm } @media print { .no-print { display: none } }`}</style>
      <div className="no-print mb-4 space-y-2 border border-slate-300 bg-slate-50 p-3">
        <div className="flex items-center justify-between"><b>Inspection report (F-13)</b><PrintButton /></div>
        <AutoRefresh />
        <p className="text-slate-600">Fills by itself from the production, stage check, galvanising, dimension, lab and inspection call entries. A value typed below replaces the entry.</p>
        {live.failed.length > 0 && <p className="font-semibold text-red-700">Not on the report: {live.failed.join(', ')}</p>}
        {msg && <p className="font-semibold">{msg}</p>}
        {noBom.length > 0 && <p className="font-semibold text-red-700" /* party-ok: client document */>No BOM: {noBom.join(', ')}</p>}
        {pending && <p className="text-amber-700">Not ready / short, not offered (ready / order qty): {pending}</p>}
        {!allOk && <p className="text-slate-600">Blank until entered from the inspection: {missing.join(', ')}</p>}
        <form action={saveInspectionReportAction}>
          <input type="hidden" name="order" value={orderId} />
          <div className="grid grid-cols-2 gap-2">
            {REPORT_FIELDS.map(([k, l]) => (
              <label key={k} className="block">{l}<input name={k} defaultValue={typed[k] ?? ''} placeholder={(live.data as Record<string, string | undefined>)[k] ?? ''} className="w-full rounded border border-slate-300 px-1.5 py-1" /></label>
            ))}
            {(typed.materials ?? []).map((m, i) => (
              <label key={i} className="block">Accepted: {m.name} ({m.unit})<input name={`acc_${i}`} defaultValue={m.accepted ?? ''} className="w-full rounded border border-slate-300 px-1.5 py-1" /></label>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-4">
            {RESULT_KEYS.map((k) => <label key={k}><input type="checkbox" name={`r_${k}`} value="OK" defaultChecked={typed.results?.[k] === 'OK'} /> {RESULT_TEXT[k].test}: found satisfactory</label>)}
            <button className="rounded bg-slate-800 px-3 py-1 font-semibold text-white">Save</button>
          </div>
        </form>
      </div>

      {noBom.length === det.orderIds.length ? (
        <p className="font-semibold text-red-700">No BOM on this order: the report needs the mark list first.</p>
      ) : (
        <>
          <section className={page}>
            {draftLine}
            {letterhead}
            <h2 className="mt-3 text-center font-bold underline">Site Offer</h2>
            <p className="mt-3">Dated: {d.offerDate}</p>
            <p className="mt-3">To<br />{d.officer}<br />{d.officerOrg}</p>
            <p className="mt-3"><b>Sub</b> : Site offer for Inspection of {materials.map((m) => m.name).join(', ')}.</p>
            <p className="mt-2"><b>Ref.</b><br />NOA No. : {d.noaNo}<br />Letter No : {d.inspectionRef}{d.authorizationNo ? <><br />Auth. Letter No : {d.authorizationNo}</> : null}</p>
            <p className="mt-3">With reference to the above, we are pleased to offer the following materials for your necessary inspection and testing.</p>
            <table className="mt-2 w-full border-collapse"><thead><tr><th className={c}>Sl No.</th><th className={c}>Description of the Materials</th><th className={c}>Quantity</th></tr></thead>
              <tbody>{materials.map((m, i) => <tr key={i}><td className={`${c} text-center`}>{i + 1}</td><td className={c}>{m.name}</td><td className={`${c} text-center`}>{qty(offered[i])} {m.unit}</td></tr>)}</tbody></table>
            <p className="mt-6">Thanking You</p><p className="mt-4">Yours faithfully,<br />For Ceebuild Company Pvt. Ltd.</p><p className="mt-12">(Authorised Signatory)</p>
          </section>

          <section className={page}>
            {draftLine}
            <h2 className="text-center text-base font-bold">JOINT INSPECTION REPORT</h2>
            <table className="mt-2 w-full border-collapse"><tbody>{jir.map(([l, v], i) => line(i + 1, l, v))}</tbody></table>
            <h3 className="mt-3 font-bold">15. Acceptance Tests</h3>
            <table className="mt-1 w-full border-collapse"><thead><tr><th className={c}>Ref.</th><th className={`${c} text-left`}>Test</th><th className={`${c} text-left`}>Observation / Result</th></tr></thead>
              <tbody>{RESULT_KEYS.map((k) => <tr key={k}><td className={`${c} w-10 text-center`}>{RESULT_TEXT[k].ref}</td><td className={`${c} w-48`}>{RESULT_TEXT[k].test}</td><td className={`${c} h-10`}>{d.results?.[k] === 'OK' ? RESULT_TEXT[k].ok : ''}</td></tr>)}</tbody></table>
            <table className="mt-3 w-full border-collapse"><tbody>{jir2.map(([l, v], i) => line(i + 16, l, v))}</tbody></table>
            <table className="mt-4 w-full break-inside-avoid border-collapse"><thead><tr><th className={c}>TEST CONDUCTED BY</th><th className={c} colSpan={2}>TEST WITNESSED BY</th></tr></thead>
              <tbody><tr>
                <td className={`${c} w-1/3 pt-20`}>Satya Nayak<br />Operation / Production Manager<br />{MAKER}, Howrah</td>
                <td className={`${c} w-1/3 pt-20`}>{contractor}</td>
                <td className={`${c} w-1/3 pt-20`}>{d.officer}<br />{d.officerOrg}</td>
              </tr></tbody></table>
          </section>

          <section className={page}>
            {letterhead}
            <h2 className="mt-1 text-center font-bold">Bill Of Materials Annexure - 1 Summary</h2>
            {party}
            {materials.map((m, i) => of[i].length > 0 && (
              <table key={i} className="mt-2 w-full border-collapse text-[9px]">
                <thead><tr>{['SL. NO.', 'PO TYPE', 'PROJECT DETAILS', 'Item Description', 'Drg Mark No', 'Section', 'Length mm', 'Unit Wt per Pc', 'OFFER QTY (NOS)', 'OFFER QTY (KG)'].map((h) => <th key={h} className={c}>{h}</th>)}</tr></thead>
                <tbody>
                  {of[i].map((r, n) => <tr key={r.markNo}><td className={`${c} text-center`}>{n + 1}</td><td className={c}>{m.poType ?? ''}</td><td className={c}>{project}</td><td className={c}>{r.description}</td><td className={c}>{r.markNo}</td><td className={c}>{r.section}</td><td className={`${c} text-right`}>{r.lengthMm || ''}</td><td className={`${c} text-right`}>{r.unitWtKg ?? ''}</td><td className={`${c} text-right`}>{draft ? '' : r.offered}</td><td className={`${c} text-right`}>{draft || r.unitWtKg === null ? '' : fmt(r.offered * r.unitWtKg)}</td></tr>)}
                  <tr className="font-bold"><td className={`${c} text-right`} colSpan={9}>TOTAL</td><td className={`${c} text-right`}>{qty(totalKg(of[i]))}</td></tr>
                </tbody>
              </table>
            ))}
            {signs}
          </section>

          <section className={page}>
            {letterhead}
            <h2 className="mt-1 text-center font-bold">WEIGHT AND DIMENSION REPORT</h2>
            {party}
            {materials.map((m, i) => of[i].length > 0 && (
              <table key={i} className="mt-2 w-full border-collapse text-[9px]">
                <thead><tr>{['SL. NO.', 'Item Description', 'Drg Mark No', 'Section', 'Length mm', 'Unit Wt per Pc', 'OFFER QTY (NOS)', 'OFFER QTY (KG)', "SAMPLE QTY (No's)", 'DRG. DIMENSION (MM)', 'WEIGHT', 'REMARKS'].map((h) => <th key={h} className={c}>{h}</th>)}</tr></thead>
                <tbody>
                  {of[i].map((r, n) => <tr key={r.markNo}><td className={`${c} text-center`}>{n + 1}</td><td className={c}>{r.description}</td><td className={c}>{r.markNo}</td><td className={c}>{r.section}</td><td className={`${c} text-right`}>{r.lengthMm || ''}</td><td className={`${c} text-right`}>{r.unitWtKg ?? ''}</td><td className={`${c} text-right`}>{draft ? '' : r.offered}</td><td className={`${c} text-right`}>{draft || r.unitWtKg === null ? '' : fmt(r.offered * r.unitWtKg)}</td><td className={`${c} text-center`}>{draft ? '' : Math.min(2, r.offered)}</td><td className={c}>{d.results?.dimension === 'OK' ? 'FOUND SATISFACTORY' : ''}</td><td className={c}>{d.results?.weight === 'OK' ? 'As per Approved Drawing' : ''}</td><td className={c}>{d.results?.dimension === 'OK' && d.results?.weight === 'OK' ? 'Satisfactory' : ''}</td></tr>)}
                </tbody>
              </table>
            ))}
            {signs}
          </section>

          {materials.map((m, i) => of[i].length > 0 && (
            <section key={i} className={page}>
              <div className="border border-black p-3">
                <h2 className="text-center text-base font-bold">CEEBUILD COMPANY PVT LTD</h2>
                <p className="text-center text-[10px]">FACTORY ADDRESS: Clipcon Complex, Dhulagori, Sankrail, Howrah 711302<br />Regd Office: Adventz Infinity@5, BN Block 19th Floor-North Wing, Saltlake, Sector-V, Kolkata-700091</p>
                <h3 className="mt-2 border-y border-black py-1 text-center font-bold">ROUTINE TEST REPORT</h3>
                <p className="mt-1 text-right font-bold">Date- {d.routineDate}</p>
                <table className="mt-2 w-full"><tbody>
                  {([['CONTRACTOR', contractor], ['MANUFACTURER', MAKER], ['LOA No:', d.noaNo ?? ''], ['PROJECT NAME', project], ['ITEM DESCRIPTION', m.name], ['INSPECTION QUANTITY', draft ? '' : `${fmt(offered[i])} ${m.unit}`]] as const).map(([l, v]) => <tr key={l}><td className="w-52 py-0.5 font-bold">{l}</td><td>: {v}</td></tr>)}
                </tbody></table>
                <p className="mt-3 font-bold">Examined and Tested As Follows:</p>
                <table className="mt-1 w-full"><tbody>
                  <tr><td className="w-52 py-2 align-top font-bold">VISUAL CHECK</td><td className="py-2">: {d.routineDate ? 'All the samples were visually checked for good workmanship, finish, galvanization and found satisfactory' : ''}</td></tr>
                  <tr><td className="py-2 align-top font-bold">DIMENSIONAL CHECK</td><td className="py-2">: {d.routineDate ? 'All the samples were inspected dimensionally as per approved drawing & found within tolerance limit.' : ''}</td></tr>
                  <tr><td className="py-2 align-top font-bold">GALVANIZING TEST</td><td className="space-y-2 py-2">
                    <div>i) Surface Finish : {d.routineDate ? 'Inspected visually & found satisfactory' : ''}</div>
                    <div>ii) Thickness of Zinc Coating By Elcometer : {d.zincMicron ? `${d.zincMicron} micron` : '________ micron'}</div>
                    <div>iii) Uniformity of Zinc Coating (As per IS:2633), (1x 4 Dip) in Copper Sulphate (Spg.-1.186) : {d.zincUniformity || '________'}</div>
                  </td></tr>
                </tbody></table>
                <p className="mt-24">For Ceebuild Company Pvt Ltd</p>
              </div>
            </section>
          ))}

          {labs.length > 0 && (
            <section className={page}>
              {letterhead}
              <h2 className="mt-1 text-center font-bold">MECHANICAL AND CHEMICAL TEST RESULTS</h2>
              {party}
              <table className="mt-2 w-full border-collapse text-[9px]">
                <thead><tr>{['SL. NO.', 'Test', 'Section', 'Heat No.', 'Marks', 'Values', 'Date', 'Source'].map((h) => <th key={h} className={c}>{h}</th>)}</tr></thead>
                <tbody>{labs.map((r, n) => <tr key={n}><td className={`${c} text-center`}>{n + 1}</td><td className={c}>{r.kind === 'CHEM' ? 'Chemical' : 'Mechanical'}</td><td className={c}>{r.section}</td><td className={c}>{r.heat ?? ''}</td><td className={c}>{r.marks}</td><td className={c}>{r.values}</td><td className={c}>{r.date ?? ''}</td><td className={c}>{r.source}</td></tr>)}</tbody>
              </table>
              {signs}
            </section>
          )}

          <section>
            <h2 className="text-center text-base font-bold">Ceebuild Company Pvt Ltd</h2>
            <p className="text-center">FACTORY ADDRESS: Clipcon Complex, Dhulagori, Sankrail, Howrah 711302</p>
            <h3 className="mt-1 text-center font-bold underline">List of Calibrated Equipments.</h3>
            <table className="mt-2 w-full border-collapse text-[9px]">
              <thead><tr>{['SL. NO.', 'Name of Equipments', 'Make', 'Identification Number', 'Capacity / Range, Least Count', 'Calibration Date', 'Calibration Due Date', 'Calibrated By'].map((h) => <th key={h} className={c}>{h}</th>)}</tr></thead>
              <tbody>
                {instruments.map((r, n) => <tr key={r.instrumentNo}><td className={`${c} text-center`}>{n + 1}</td><td className={c}>{r.name}</td><td className={c}>{r.make ?? ''}</td><td className={c}>{r.instrumentNo}</td><td className={c}>{[r.rangeText, r.leastCount].filter(Boolean).join(', LC ')}</td><td className={c}>{r.calibrationDate ?? ''}</td><td className={c}>{r.dueDate ?? ''}</td><td className={c}>{r.agency ?? ''}</td></tr>)}
                {!instruments.length && <tr><td className={c} colSpan={8}>No calibrated instrument on record for this date.</td></tr>}
              </tbody>
            </table>
            <p className="mt-16">For Ceebuild Company Pvt Ltd.</p>
          </section>
        </>
      )}
    </main>
  );
}
