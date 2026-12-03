import Link from 'next/link';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { galvChallanDetail, galvChallanList, zincNorms } from '@/modules/stores/server/galv';
import { num } from '@/modules/stores/server/common';
import { addInItemsForm, addOutItemsForm, addZincNormForm, saveChallanExtForm, saveSampleForm } from '@/app/actions/stores';
import { Back, btn, btnGrey, Card, field, kg, Msg, Table, td, Tile } from '@/modules/stores/ui/kit';
import { ChallanPrintButton } from '@/modules/stores/ui/ChallanPrintButton';
import { DrawingLink, StatusPill, TemplateHeader, TemplateTable } from '@/components/ui/templateF';
import { FACTORY_SCREENS } from '@/lib/ui/factoryScreens';
import { ensureGalvLotNos, galvFlags, lotNoMap } from '@/modules/tmpl/server/galv';
import { saveSampleMarkerForm } from '@/app/actions/tmpl';
import { QapStageChecks } from '@/modules/qa/ui/QapStageChecks';

const S = FACTORY_SCREENS['FAC-01'];

export const metadata = { title: 'Galvanising challans · Ceebuild' };
export const dynamic = 'force-dynamic';

// Galvanising challan details (Puja 01-12-2026, spec 7B) – extends /factory/galvanising (lots & zinc):
// zinc sent on the same OUT challan (norm by thickness, zinc ledger), outside weighbridge out / in, own 1.5 MT
// vehicle, receipt by section type -> size -> length of only what was sent, search by mark, mixed entry,
// DFT / adhesion / visual on the automatic sample (IS 2500 Pt 1 level II).

const TYPES = ['ANGLE', 'CHANNEL', 'FLAT', 'PLATE', 'ROUND', 'SQUARE', 'PIPE', 'BEAM', 'ASSEMBLY', 'OTHER'];

export default async function Page_({ searchParams }: { searchParams: Promise<{ id?: string; q?: string; mark?: string; msg?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'galv.edit');
  const admin = role === 'Admin';
  const id = Number(sp.id) || 0;
  if (!id) return <List q={sp.q ?? ''} msg={sp.msg} admin={admin} />;
  const d = await galvChallanDetail(id, sp.mark ?? '');
  const back = `/factory/galvanising/challans?id=${id}${sp.mark ? `&mark=${encodeURIComponent(sp.mark)}` : ''}`;
  const c = d.challan;
  const e = d.ext;
  const zincSent = num(e?.zincSentKg);
  // Template partials (FAC-01): lot G-nn, zinc vs norm > tolerance in red, pick-up band, own trips / day, marker dot.
  const f = await galvFlags(c.id, { zincNormKg: d.zinc?.kg ?? null, zincSentKg: zincSent });
  const zincDiffPct = c.direction === 'OUT' ? f.zinc.diffPct : null;
  const shortPcs = c.direction === 'IN' ? (d.tree ?? []).reduce((t, g) => t + g.balancePcs, 0) : 0;
  return (
    <div className="space-y-3 p-3 text-slate-900">
      <TemplateHeader screen="FAC-01" title={`${c.direction === 'OUT' ? `Galvanising out – lot ${f.lotNo ?? '(not numbered)'} · challan` : 'Galvanising in – challan'} ${c.challanNo}`} sub={`${c.date} · ${c.jobWorker ?? ''} · ${c.poNumber}`} help={S.help}>
        {c.direction === 'OUT' && (
          <ChallanPrintButton
            data={{ challanNo: c.challanNo, date: c.date ?? '', galvaniser: c.jobWorker, vehicleNo: e?.vehicleNo ?? null, ownVehicle: e?.ownVehicle ?? false, weighbridgeKg: num(e?.weighbridgeKg), weighbridgeSlip: e?.weighbridgeSlip ?? null, blackKg: c.blackKg, zincKg: zincSent, items: d.items.map((i) => ({ sectionType: i.sectionType, size: i.size, lengthMm: i.lengthMm, markNo: i.markNo, pieces: i.pieces, weightKg: i.weightKg })) }}
          />
        )}
      </TemplateHeader>
      <Link href="/factory/galvanising/challans" className="text-sm text-blue-700 underline">← all challans</Link>
      <Msg msg={sp.msg} />
      <div className="flex flex-wrap gap-2 text-xs">
        <span className="font-semibold text-slate-600">Flags:</span>
        {c.direction === 'IN' && <StatusPill status={shortPcs ? `Piece short – ${shortPcs} pc(s) sent not yet received` : 'No piece short'} tone={shortPcs ? 'blocked' : 'ok'} />}
        <StatusPill status={d.weighbridge.flag ? `Weight outside band (weighbridge vs challan > ${d.weighbridge.tolPct} %)` : 'Weight within band'} tone={d.weighbridge.flag ? 'blocked' : d.weighbridge.diffKg === null ? 'neutral' : 'ok'} />
        {c.direction === 'OUT' && <StatusPill status={zincDiffPct === null ? 'Zinc vs norm – not entered' : `Zinc vs norm ${zincDiffPct > 0 ? '+' : ''}${zincDiffPct} %${f.zinc.red ? ` (above ${f.zinc.tolPct} %)` : ''}`} tone={zincDiffPct === null ? 'neutral' : f.zinc.red ? 'blocked' : 'ok'} />}
        <StatusPill
          status={f.pickup.pickupPct === null ? 'Pick-up – galv weight not linked yet' : `Pick-up ${f.pickup.pickupPct} %${f.pickup.low !== null ? ` (band ${f.pickup.low}–${f.pickup.high} %)` : ' (no norm %)'}${f.pickup.outside ? ' – outside band' : ''}`}
          tone={f.pickup.pickupPct === null ? 'neutral' : f.pickup.outside ? 'blocked' : 'ok'}
        />
        <StatusPill status={`Own vehicle ${f.trips.trips}/${f.trips.max} trip(s) on ${f.trips.date}${f.trips.over ? ' – over the limit' : ''}`} tone={f.trips.over ? 'blocked' : 'neutral'} />
        {c.direction === 'IN' && <StatusPill status={f.marker?.markerDot ? `Marker dot on ${f.marker.markedPcs ?? '–'} sampled pc(s)` : 'Marker dot not recorded'} tone={f.marker?.markerDot ? 'ok' : 'due'} />}
      </div>
      {/* QAP checks at the point of work: OUT challan = fab lot (fabrication lines), IN = galv lot (galvanizing inspection). */}
      <QapStageChecks
        orderId={c.orderId}
        role={role}
        stage={c.direction === 'OUT' ? 'FABRICATION' : 'GALVANIZING'}
        lots={[{ lotType: c.direction === 'OUT' ? 'FAB_LOT' : 'GALV_LOT', id: c.id }]}
        title={c.direction === 'OUT' ? `QAP checks – fabrication, fab lot ${c.challanNo}` : `QAP checks – galvanizing inspection, GI lot ${c.challanNo}`}
      />
      <div className="flex flex-wrap gap-2">
        <Tile label={c.direction === 'OUT' ? 'Black kg (challan)' : 'Galv kg (challan)'} value={kg(c.direction === 'OUT' ? c.blackKg : c.galvKg)} />
        <Tile label="Weighbridge (outside)" value={kg(num(e?.weighbridgeKg))} sub={d.weighbridge.diffKg === null ? '–' : `${d.weighbridge.diffKg > 0 ? '+' : ''}${d.weighbridge.diffKg} kg (${d.weighbridge.diffPct} %)`} tone={d.weighbridge.flag ? 'bg-red-50' : 'bg-white'} />
        {d.zinc && <Tile label="Zinc norm (by thickness)" value={kg(d.zinc.kg)} sub={d.zinc.unknownKg ? `${d.zinc.unknownKg} kg without a band` : undefined} />}
        {c.direction === 'OUT' && <Tile label="Zinc sent on this challan" value={kg(num(e?.zincSentKg))} sub={e?.zincIssueId ? `zinc ledger #${e.zincIssueId}` : 'not booked'} />}
        <Tile label="Own vehicle" value={e?.ownVehicle ? 'Yes' : 'No'} sub={`${d.ownVehicle.trips ?? '–'} trip(s) at ${d.ownVehicle.capacityKg} kg`} />
        {c.direction === 'IN' && <Tile label="Sample" value={d.sample?.result ?? 'not taken'} sub={`${d.sampleNeeded} pc(s) of ${d.recvPcs} · min DFT ${d.minDft ?? '–'} µm`} tone={d.sample?.result === 'FAIL' ? 'bg-red-50' : d.sample?.result === 'PASS' ? 'bg-green-50' : 'bg-white'} />}
      </div>

      <Card title="Weighbridge, vehicle and zinc">
        <form action={saveChallanExtForm} className="flex flex-wrap items-end gap-2 text-sm">
          <Back to={back} />
          <input type="hidden" name="challanId" value={c.id} />
          <input name="weighbridgeName" defaultValue={e?.weighbridgeName ?? ''} placeholder="Outside weighbridge" className={`${field} w-40`} />
          <input name="weighbridgeKg" type="number" step="0.001" defaultValue={num(e?.weighbridgeKg) ?? ''} placeholder="Weighbridge kg" className={`${field} w-32`} />
          <input name="weighbridgeSlip" defaultValue={e?.weighbridgeSlip ?? ''} placeholder="Slip no." className={`${field} w-28`} />
          <input name="vehicleNo" defaultValue={e?.vehicleNo ?? ''} placeholder="Vehicle" className={`${field} w-28`} />
          <label><input type="checkbox" name="ownVehicle" defaultChecked={e?.ownVehicle ?? false} /> own vehicle</label>
          <label><input type="checkbox" name="mixed" defaultChecked={e?.mixed ?? false} /> mixed entry</label>
          {c.direction === 'OUT' && <input name="zincSentKg" type="number" step="0.001" defaultValue={num(e?.zincSentKg) ?? ''} placeholder={`Zinc sent kg (norm ${d.zinc?.kg ?? '–'})`} className={`${field} w-44`} />}
          <input name="remarks" defaultValue={e?.remarks ?? ''} placeholder="Remarks" className={`${field} w-48`} />
          {edit && <button className={btn}>Save</button>}
        </form>
      </Card>

      {c.direction === 'OUT' && (
        <Card title="Items (section type → size → length or mark)">
          <TemplateTable
            exportName={`galv-out-${c.challanNo}`}
            maxHeight="45vh"
            kgKey="kg"
            columns={[
              { key: 'type', label: 'Section type', filter: true },
              { key: 'size', label: 'Size', filter: true },
              { key: 'len', label: 'Length mm', align: 'right' },
              { key: 'mark', label: 'Mark' },
              { key: 'pcs', label: 'Pcs', align: 'right' },
              { key: 'kg', label: 'Kg', align: 'right' },
            ]}
            rows={d.items.map((i) => ({
              id: i.id,
              values: { type: i.sectionType, size: i.size, len: i.lengthMm, mark: i.markNo ?? '', pcs: i.pieces, kg: i.weightKg },
              cells: { mark: i.markNo ? <span className="flex flex-col">{i.markNo}<DrawingLink orderId={c.orderId} mark={i.markNo} /></span> : '–' },
            }))}
          />
          {edit && (
            <form action={addOutItemsForm} className="mt-2 space-y-1">
              <Back to={back} />
              <input type="hidden" name="challanId" value={c.id} />
              <datalist id="galv-types">{TYPES.map((t) => <option key={t} value={t} />)}</datalist>
              <datalist id="galv-marks">{c.marks.map((m) => <option key={m.markNo} value={m.markNo} />)}</datalist>
              {Array.from({ length: 6 }, (_, n) => (
                <div key={n} className="flex flex-wrap gap-1">
                  <input name={`st_${n}`} list="galv-types" placeholder="Type" className={`${field} w-28`} />
                  <input name={`size_${n}`} placeholder="Size (ISA 50x50x6)" className={`${field} w-40`} />
                  <input name={`len_${n}`} type="number" placeholder="Length mm" className={`${field} w-28`} />
                  <input name={`mark_${n}`} list="galv-marks" placeholder="Mark" className={`${field} w-24`} />
                  <input name={`pcs_${n}`} type="number" min={0} placeholder="Pcs" className={`${field} w-20`} />
                  <input name={`kg_${n}`} type="number" step="0.001" placeholder="Kg" className={`${field} w-24`} />
                </div>
              ))}
              <button className={btn}>Add items</button>
            </form>
          )}
        </Card>
      )}

      {c.direction === 'IN' && (
        <>
          <Card title="Still at the galvaniser (only what was sent) – section type → size → length">
            <Table head={['Type', 'Size', 'Length', 'Sent', 'Received', 'Balance', 'Marks']} min={800}>
              {(d.tree ?? []).map((g) => (
                <tr key={`${g.sectionType}|${g.size}|${g.lengthMm}`} className={g.balancePcs ? '' : 'text-slate-400'}>
                  <td className={td}>{g.sectionType}</td><td className={td}>{g.size}</td><td className={td}>{g.lengthMm ?? '–'}</td><td className={td}>{g.sentPcs}</td><td className={td}>{g.receivedPcs}</td><td className={`${td} font-semibold`}>{g.balancePcs}</td><td className={td}>{g.marks.join(', ')}</td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card title="Receive">
            <p className="mb-2 text-sm">
              <Link href="/factory/galvanising/receive" className="font-semibold text-blue-700 underline">Step-by-step receive (lot → type → size → length → weigh → accept / short / reject)</Link>
            </p>
            <form action="/factory/galvanising/challans" className="mb-2 flex gap-2">
              <input type="hidden" name="id" value={c.id} />
              <input name="mark" defaultValue={sp.mark ?? ''} placeholder="Search by mark" className={field} />
              <button className={btnGrey}>Search</button>
            </form>
            <form action={addInItemsForm}>
              <Back to={back} />
              <input type="hidden" name="challanId" value={c.id} />
              <Table head={['OUT challan / order', 'Type', 'Size', 'Length', 'Mark', 'Balance', 'Pcs received', 'Kg']} min={1000}>
                {d.balances.map((b) => (
                  <tr key={b.id}>
                    <td className={td}>{b.challanNo}<div className="text-xs text-slate-500">{b.poNumber}</div></td>
                    <td className={td}>{b.sectionType}</td><td className={td}>{b.size}</td><td className={td}>{b.lengthMm ?? '–'}</td><td className={td}>{b.markNo ?? '–'}</td><td className={td}>{b.balance}</td>
                    <td className={td}><input name={`pcs_${b.id}`} type="number" min={0} max={b.balance} className={`${field} w-20`} /></td>
                    <td className={td}><input name={`kg_${b.id}`} type="number" step="0.001" className={`${field} w-24`} /></td>
                  </tr>
                ))}
              </Table>
              {edit && d.balances.length > 0 && <button className={`${btn} mt-2`}>Save received</button>}
            </form>
            {d.items.length > 0 && <p className="mt-2 text-xs text-slate-600">Received on this challan: {d.items.map((i) => `${i.size} ${i.lengthMm ?? ''} ${i.markNo ?? ''} × ${i.pieces}`).join(' · ')}</p>}
          </Card>
          <Card title={`Sample checks – ${d.sampleNeeded} piece(s) (IS 2500 Pt 1 level II) · DFT min ${d.minDft ?? '–'} µm · adhesion · visual`}>
            <form action={saveSampleForm} className="space-y-1">
              <Back to={back} />
              <input type="hidden" name="challanId" value={c.id} />
              {Array.from({ length: Math.max(d.sampleNeeded, 1) }, (_, n) => {
                const r = d.sample?.readings.find((x) => x.pieceNo === n + 1);
                const yn = (v: boolean | null | undefined) => (v === true ? 'OK' : v === false ? 'FAIL' : '');
                return (
                  <div key={n} className="flex flex-wrap items-center gap-1 text-sm">
                    <span className="w-16">Piece {n + 1}</span>
                    <input name={`dft_${n + 1}`} defaultValue={r?.dftUm.join(' ') ?? ''} placeholder="DFT µm readings (space separated)" className={`${field} w-64`} />
                    <select name={`adh_${n + 1}`} defaultValue={yn(r?.adhesionOk)} className={field}><option value="">Adhesion</option><option value="OK">OK</option><option value="FAIL">Fail</option></select>
                    <select name={`vis_${n + 1}`} defaultValue={yn(r?.visualOk)} className={field}><option value="">Visual</option><option value="OK">OK</option><option value="FAIL">Fail</option></select>
                  </div>
                );
              })}
              <input name="remarks" defaultValue={d.sample?.remarks ?? ''} placeholder="Remarks (NABL stripping / Preece not required generally)" className={`${field} w-96`} />
              {edit && <button className={btn}>Save sample</button>}
            </form>
            <form action={saveSampleMarkerForm} className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-2 text-sm">
              <Back to={back} />
              <input type="hidden" name="challanId" value={c.id} />
              <label className="flex items-center gap-1"><input type="checkbox" name="markerDot" defaultChecked={f.marker?.markerDot ?? false} /> Marker dot put on every sampled piece</label>
              <input name="markedPcs" type="number" min={0} defaultValue={f.marker?.markedPcs ?? d.sampleNeeded} placeholder="Pcs marked" className={`${field} w-24`} />
              <input name="colour" defaultValue={f.marker?.colour ?? ''} placeholder="Marker colour" className={`${field} w-32`} />
              <span className="text-xs text-slate-500">Sample no. only in this record, not on the piece.{f.marker?.markedByName ? ` Last by ${f.marker.markedByName}.` : ''}</span>
              {edit && <button className={btnGrey}>Save marker dot</button>}
            </form>
          </Card>
        </>
      )}
    </div>
  );
}

async function List({ q, msg, admin }: { q: string; msg?: string; admin: boolean }) {
  await ensureGalvLotNos();
  const [rows, norms] = await Promise.all([galvChallanList(q), zincNorms()]);
  const lots = await lotNoMap(rows.map((r) => r.id));
  return (
    <div className="space-y-3 p-3 text-slate-900">
      <TemplateHeader screen="FAC-01" title="Galvanising out / in – challans" sub="Out: lot from items cleared at 4.1, zinc on the same challan, weighbridge, vehicle · In: receipt against the lot, samples" help={S.help} />
      <div className="flex flex-wrap gap-3 text-sm">
        <Link href="/factory/galvanising" className="text-blue-700 underline">← lots &amp; zinc</Link>
        <Link href="/factory/galvanising/receive" className="font-semibold text-blue-700 underline">Step-by-step receive (yard) →</Link>
      </div>
      <Msg msg={msg} />
      <form action="/factory/galvanising/challans" className="flex gap-2">
        <input name="q" defaultValue={q} placeholder="Challan / galvaniser / PO / mark" className={field} />
        <button className={btnGrey}>Search</button>
      </form>
      <TemplateTable
        exportName="galvanising-challans"
        searchPlaceholder="Search challan, galvaniser, order"
        rootLabel="All challans"
        tiles={[
          { key: 'OUT', label: 'Out (lots)', tone: 'info' },
          { key: 'IN', label: 'In (receipts)', tone: 'ok' },
          { key: 'NO_WB', label: 'Weighbridge not entered', tone: 'due' },
          { key: 'OWN', label: 'Own vehicle trips', tone: 'neutral' },
        ]}
        kgKey="kg"
        columns={[
          { key: 'challan', label: 'Lot / challan' },
          { key: 'dir', label: 'Out / in', filter: true },
          { key: 'date', label: 'Date' },
          { key: 'party', label: 'Galvaniser', filter: true },
          { key: 'order', label: 'Order', filter: true },
          { key: 'kg', label: 'Black / galv kg', align: 'right' },
          { key: 'wb', label: 'Weighbridge kg', align: 'right' },
          { key: 'zinc', label: 'Zinc issued kg', align: 'right' },
          { key: 'vehicle', label: 'Vehicle', filter: true },
          { key: 'mixed', label: 'Mixed', filter: true },
        ]}
        rows={rows.map((r) => ({
          id: r.id,
          tags: [r.direction, ...(num(r.ext?.weighbridgeKg) === null ? ['NO_WB'] : []), ...(r.ext?.ownVehicle ? ['OWN'] : [])],
          values: {
            challan: `${lots.get(r.id) ? `${lots.get(r.id)} · ` : ''}${r.challanNo}`,
            dir: r.direction,
            date: r.date,
            party: r.jobWorker ?? '',
            order: r.poNumber,
            kg: r.direction === 'OUT' ? r.blackKg : r.galvKg,
            wb: num(r.ext?.weighbridgeKg),
            zinc: r.direction === 'OUT' ? num(r.ext?.zincSentKg) : null,
            vehicle: r.ext?.ownVehicle ? 'Own (V-01)' : r.ext?.vehicleNo ? 'Hired' : '',
            mixed: r.ext?.mixed ? 'Yes' : '',
          },
          cells: {
            challan: (
              <Link className="font-semibold text-blue-700 underline" href={`/factory/galvanising/challans?id=${r.id}`}>
                {lots.get(r.id) ? <span className="mr-1 rounded bg-blue-50 px-1 text-blue-900">{lots.get(r.id)}</span> : null}
                {r.challanNo}
              </Link>
            ),
          },
          action: (
            <Link className="text-xs font-semibold text-blue-700 underline" href={`/factory/galvanising/challans?id=${r.id}`}>
              {r.direction === 'OUT' ? 'Open / print' : 'Receive / sample'}
            </Link>
          ),
        }))}
      />
      <Card title="Zinc norm by thickness (effective-dated)">
        <Table head={['Thickness', 'Zinc %', 'Min DFT µm', 'From', 'Note']} min={600}>
          {norms.map((n) => (
            <tr key={n.id}><td className={td}>{n.thkFromMm}–{n.thkToMm ?? '∞'} mm</td><td className={td}>{n.zincPct}</td><td className={td}>{n.minDftUm ?? '–'}</td><td className={td}>{n.effectiveFrom}</td><td className={td}>{n.note}</td></tr>
          ))}
        </Table>
        {admin && (
          <form action={addZincNormForm} className="mt-2 flex flex-wrap gap-1">
            <Back to="/factory/galvanising/challans" />
            <input name="thkFromMm" type="number" step="0.01" placeholder="from mm" className={`${field} w-24`} required />
            <input name="thkToMm" type="number" step="0.01" placeholder="to mm (blank = ∞)" className={`${field} w-32`} />
            <input name="zincPct" type="number" step="0.001" placeholder="zinc %" className={`${field} w-24`} required />
            <input name="minDftUm" type="number" placeholder="min DFT µm" className={`${field} w-28`} />
            <input name="effectiveFrom" type="date" className={field} required />
            <input name="note" placeholder="note" className={`${field} w-40`} />
            <button className={btn}>Add norm</button>
          </form>
        )}
      </Card>
    </div>
  );
}
