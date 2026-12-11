import Link from 'next/link';
import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { TemplateHeader } from '@/components/ui/templateF';
import { FACTORY_SCREENS } from '@/lib/ui/factoryScreens';
import { drillData, drillLots } from '@/modules/stores/server/galvDrill';
import { GalvReceiveDrill } from '@/modules/stores/ui/GalvReceiveDrill';

const S = FACTORY_SCREENS['FAC-01'];

export const metadata = { title: 'Galvanising receive · Ceebuild' };
export const dynamic = 'force-dynamic';

// Guided galvanising receive for the yard (FAC-01 level-by-level receive drill, 03-12-2026 r4):
// 1 lot + IN challan -> 2 type -> size -> length pcs -> 3 weigh (pick-up band / zinc vs norm) -> 4 accept / short / reject.

export default async function Page({ searchParams }: { searchParams: Promise<{ out?: string; in?: string; q?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const edit = can(role, 'galv.edit');
  const outId = Number(sp.out) || 0;
  const inId = Number(sp.in) || 0;
  if (outId && inId) {
    const d = await drillData(outId, inId);
    return (
      <div className="mx-auto max-w-3xl space-y-3 p-3 text-slate-900">
        <Link href="/factory/galvanising/receive" className="text-sm text-blue-700 underline">← pick another lot</Link>
        <GalvReceiveDrill data={d} canEdit={edit} />
      </div>
    );
  }
  const lots = await drillLots(sp.q ?? '');
  return (
    <div className="mx-auto max-w-3xl space-y-3 p-3 text-slate-900">
      <TemplateHeader screen="FAC-01" title="Galvanising receive – step by step" sub="Step 1 of 4: pick the lot and the galvaniser's IN challan" help={S.help} />
      <div className="flex flex-wrap gap-3 text-sm">
        <Link href="/factory/galvanising" className="text-blue-700 underline">← lots &amp; zinc</Link>
        <Link href="/factory/galvanising/challans" className="text-blue-700 underline">challans (full screen)</Link>
      </div>
      <form action="/factory/galvanising/receive" className="flex gap-2">
        <input name="q" defaultValue={sp.q ?? ''} placeholder="Challan / galvaniser / WO no." className="h-11 flex-1 rounded border border-slate-300 px-3 text-base" />
        <button className="h-11 rounded border border-slate-300 bg-white px-4 font-semibold">Search</button>
      </form>
      {!lots.length && <p className="rounded bg-slate-50 p-3 text-sm text-slate-600">No open lot – every piece sent has come back.</p>}
      <ul className="space-y-2">
        {lots.map((l) => (
          <li key={l.outId} className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="rounded bg-blue-50 px-2 py-0.5 text-base font-bold text-blue-900">{l.lotNo ?? 'No lot no.'}</span>
              <span className="font-semibold">{l.challanNo}</span>
              <span className="text-sm text-slate-500">{l.date} · {l.galvaniser ?? '–'} · {l.order}</span>
            </div>
            <div className="mt-1 text-sm">
              <b>{l.balancePcs}</b> of {l.sentPcs} pcs still at the galvaniser
            </div>
            {l.ins.length ? (
              <form action="/factory/galvanising/receive" className="mt-2 flex flex-wrap gap-2">
                <input type="hidden" name="out" value={l.outId} />
                <select name="in" className="h-11 min-w-0 flex-1 rounded border border-slate-300 px-2 text-base" defaultValue={l.ins[0].id}>
                  {l.ins.map((i) => (
                    <option key={i.id} value={i.id}>
                      IN {i.challanNo} · {i.date}
                      {i.galvKg !== null ? ` · ${i.galvKg} kg` : ''}
                      {i.linked ? ' · linked' : ''}
                    </option>
                  ))}
                </select>
                <button className="h-11 rounded bg-blue-600 px-4 font-semibold text-white">Receive →</button>
              </form>
            ) : (
              <p className="mt-2 text-xs text-amber-700">No IN challan from this galvaniser yet – enter the IN challan in the order&apos;s galvanising register first. <a href="/factory/galvanising" className="font-semibold text-blue-700 underline">Galvanising OUT / IN →</a></p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
