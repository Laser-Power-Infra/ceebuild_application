import Link from 'next/link';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { galvChallanDetail, galvChallanList, zincNorms } from '@/modules/stores/server/galv';
import { num } from '@/modules/stores/server/common';
import { addInItemsForm, addOutItemsForm, addZincNormForm, saveChallanExtForm, saveSampleForm } from '@/app/actions/stores';
import { Back, btn, btnGrey, Card, field, kg, Msg, Page, Table, td, Tile } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Galvanising challans · Ceebuild' };
export const dynamic = 'force-dynamic';

// Galvanising challan details (Puja 01-12-2026, spec 7B) – extends /execution/galvanising (lots & zinc):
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
  const back = `/execution/galvanising/challans?id=${id}${sp.mark ? `&mark=${encodeURIComponent(sp.mark)}` : ''}`;
  const c = d.challan;
  const e = d.ext;
  return (
    <Page title={`Galvanising challan ${c.challanNo} (${c.direction})`} sub={`${c.date} · ${c.jobWorker ?? ''} · ${c.poNumber}`}>
      <Link href="/execution/galvanising/challans" className="text-sm text-blue-700 underline">← all challans</Link>
      <Msg msg={sp.msg} />
      <div className="flex flex-wrap gap-2">
        <Tile label={c.direction === 'OUT' ? 'Black kg (challan)' : 'Galv kg (challan)'} value={kg(c.direction === 'OUT' ? c.blackKg : c.galvKg)} />
        <Tile label="Weighbridge" value={kg(num(e?.weighbridgeKg))} sub={d.weighbridge.diffKg === null ? '–' : `${d.weighbridge.diffKg > 0 ? '+' : ''}${d.weighbridge.diffKg} kg (${d.weighbridge.diffPct} %)`} tone={d.weighbridge.flag ? 'bg-red-50' : 'bg-white'} />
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
        <Card title="Items sent (section type → size → length → mark)">
          <Table head={['Type', 'Size', 'Length', 'Mark', 'Pcs', 'Kg']} min={700}>
            {d.items.map((i) => (
              <tr key={i.id}><td className={td}>{i.sectionType}</td><td className={td}>{i.size}</td><td className={td}>{i.lengthMm ?? '–'}</td><td className={td}>{i.markNo ?? '–'}</td><td className={td}>{i.pieces}</td><td className={td}>{i.weightKg ?? '–'}</td></tr>
            ))}
          </Table>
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
            <form action="/execution/galvanising/challans" className="mb-2 flex gap-2">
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
          </Card>
        </>
      )}
    </Page>
  );
}

async function List({ q, msg, admin }: { q: string; msg?: string; admin: boolean }) {
  const [rows, norms] = await Promise.all([galvChallanList(q), zincNorms()]);
  return (
    <Page title="Galvanising challans – zinc, weighbridge, receipt, sample" sub="Extends Galvanising Lots & Zinc">
      <Link href="/execution/galvanising" className="text-sm text-blue-700 underline">← lots &amp; zinc</Link>
      <Msg msg={msg} />
      <form action="/execution/galvanising/challans" className="flex gap-2">
        <input name="q" defaultValue={q} placeholder="Challan / galvaniser / PO / mark" className={field} />
        <button className={btnGrey}>Search</button>
      </form>
      <Table head={['Challan', 'Dir', 'Date', 'Galvaniser', 'Order', 'Black / galv kg', 'Weighbridge', 'Zinc sent', 'Own vehicle', 'Mixed']} min={1000}>
        {rows.map((r) => (
          <tr key={r.id}>
            <td className={td}><Link className="font-semibold text-blue-700 underline" href={`/execution/galvanising/challans?id=${r.id}`}>{r.challanNo}</Link></td>
            <td className={td}>{r.direction}</td>
            <td className={td}>{r.date}</td>
            <td className={td}>{r.jobWorker ?? '–'}</td>
            <td className={td}>{r.poNumber}</td>
            <td className={td}>{r.direction === 'OUT' ? kg(r.blackKg) : kg(r.galvKg)}</td>
            <td className={td}>{kg(num(r.ext?.weighbridgeKg))}</td>
            <td className={td}>{r.direction === 'OUT' ? kg(num(r.ext?.zincSentKg)) : ''}</td>
            <td className={td}>{r.ext?.ownVehicle ? 'Yes' : ''}</td>
            <td className={td}>{r.ext?.mixed ? 'Yes' : ''}</td>
          </tr>
        ))}
      </Table>
      <Card title="Zinc norm by thickness (effective-dated)">
        <Table head={['Thickness', 'Zinc %', 'Min DFT µm', 'From', 'Note']} min={600}>
          {norms.map((n) => (
            <tr key={n.id}><td className={td}>{n.thkFromMm}–{n.thkToMm ?? '∞'} mm</td><td className={td}>{n.zincPct}</td><td className={td}>{n.minDftUm ?? '–'}</td><td className={td}>{n.effectiveFrom}</td><td className={td}>{n.note}</td></tr>
          ))}
        </Table>
        {admin && (
          <form action={addZincNormForm} className="mt-2 flex flex-wrap gap-1">
            <Back to="/execution/galvanising/challans" />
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
    </Page>
  );
}
