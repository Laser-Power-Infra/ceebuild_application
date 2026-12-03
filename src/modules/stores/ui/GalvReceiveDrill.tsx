'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { allocateReceipt, decisionProblems, weighCheck, type DrillDecision } from '@/lib/stores/galvDrill';
import type { DrillData } from '@/modules/stores/server/galvDrill';
import { postDrillReceiveAction } from '@/app/actions/galvDrill';

// Guided galvanising receive (FAC-01 level-by-level drill), large touch targets for the yard.

const big = 'h-12 rounded-lg px-4 text-base font-semibold';
const kg = (v: number | null) => (v === null ? '–' : `${v.toLocaleString('en-IN', { maximumFractionDigits: 3 })} kg`);

export function GalvReceiveDrill({ data, canEdit }: { data: DrillData; canEdit: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState<2 | 3 | 4>(2);
  const [type, setType] = useState<string | null>(data.tree.length === 1 ? data.tree[0].sectionType : null);
  const [size, setSize] = useState<string | null>(null);
  const [typed, setTyped] = useState<Record<string, number>>({});
  const [galvKg, setGalvKg] = useState('');
  const [decision, setDecision] = useState<DrillDecision | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const { alloc, errors } = useMemo(() => allocateReceipt(data.tree, typed), [data.tree, typed]);
  const galv = galvKg.trim() === '' ? null : Number(galvKg);
  const w = useMemo(
    () => weighCheck({ alloc, items: data.items, galvKg: galv !== null && Number.isFinite(galv) ? galv : null, contractZincPct: data.lot.contractZincPct, norms: data.norms, date: data.inn.date, fallbackPct: data.settings.fallbackPct, bandPct: data.settings.bandPct, tolPct: data.settings.tolPct }),
    [alloc, data, galv],
  );
  const receivedPcs = alloc.reduce((t, a) => t + a.pieces, 0);
  const lotBalance = data.tree.reduce((t, x) => t + x.balancePcs, 0);
  const problems = decision ? decisionProblems({ decision, receivedPcs, lotBalancePcs: lotBalance, red: w.red, reason, galvKg: w.galvKg }) : [];

  const t = data.tree.find((x) => x.sectionType === type) ?? null;
  const s = t?.sizes.find((x) => x.size === size) ?? null;
  const setPcs = (key: string, v: string) =>
    setTyped((p) => {
      const n = { ...p };
      if (v === '') delete n[key];
      else n[key] = Number(v);
      return n;
    });
  const typedIn = (keys: string[]) => keys.reduce((n, k) => n + (Number(typed[k]) || 0), 0);

  const post = async () => {
    if (!decision) return;
    setBusy(true);
    setMsg(null);
    const r = await postDrillReceiveAction({ outId: data.lot.outId, inId: data.inn.id, typed, galvKg: w.galvKg, decision, reason });
    setBusy(false);
    if (!r.success) return setMsg({ ok: false, text: r.error });
    const d = r.data;
    setMsg({
      ok: true,
      text:
        d.decision === 'REJECT'
          ? 'Rejected – nothing received, the pieces stay at the galvaniser (logged).'
          : `${d.receivedPcs} pcs received${d.shortPcs ? `, ${d.shortPcs} pcs short (stays as balance on the lot)` : ''}.${d.linked ? ' Lot link saved.' : ''}${d.linkNote ? ` ${d.linkNote}` : ''}`,
    });
    setTyped({});
    setGalvKg('');
    setDecision(null);
    setReason('');
    setStep(2);
    router.refresh();
  };

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="rounded bg-blue-50 px-2 py-0.5 text-lg font-bold text-blue-900">{data.lot.lotNo ?? data.lot.challanNo}</span>
          <span className="text-sm text-slate-600">OUT {data.lot.challanNo} · {data.lot.date} · {data.lot.galvaniser ?? '–'} · {data.lot.poNumber}</span>
        </div>
        <div className="text-sm text-slate-600">IN challan <b>{data.inn.challanNo}</b> · {data.inn.date}{data.inn.galvKg !== null ? ` · ${kg(data.inn.galvKg)} on challan` : ''}{data.linked ? ' · already linked to this lot' : ''}</div>
        <div className="mt-2 flex gap-1 text-xs font-semibold">
          {(['Lot', 'Pieces', 'Weigh', 'Decide'] as const).map((l, i) => (
            <span key={l} className={`flex-1 rounded px-2 py-1 text-center ${i + 1 === step ? 'bg-blue-600 text-white' : i + 1 < step ? 'bg-blue-100 text-blue-900' : 'bg-slate-100 text-slate-500'}`}>
              {i + 1}. {l}
            </span>
          ))}
        </div>
      </div>
      {msg && <div className={`rounded p-3 text-sm ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>{msg.text}</div>}

      {step === 2 && (
        <section className="space-y-2">
          <nav className="flex flex-wrap items-center gap-1 text-sm">
            <button className="text-blue-700 underline" onClick={() => { setType(null); setSize(null); }}>All types</button>
            {t && <>›<button className="text-blue-700 underline" onClick={() => setSize(null)}>{t.sectionType}</button></>}
            {s && <>›<span className="font-semibold">{s.size}</span></>}
          </nav>
          {!t &&
            data.tree.map((x) => (
              <Level key={x.sectionType} title={x.sectionType} sent={x.sentPcs} sentKg={x.sentKg} recd={x.receivedPcs} bal={x.balancePcs} now={typedIn(x.sizes.flatMap((z) => z.lengths.map((l) => l.key)))} onClick={() => setType(x.sectionType)} />
            ))}
          {t && !s &&
            t.sizes.map((x) => <Level key={x.size} title={x.size} sent={x.sentPcs} sentKg={x.sentKg} recd={x.receivedPcs} bal={x.balancePcs} now={typedIn(x.lengths.map((l) => l.key))} onClick={() => setSize(x.size)} />)}
          {s &&
            s.lengths.map((l) => (
              <div key={l.key} className={`rounded-lg border p-3 ${l.balancePcs ? 'border-slate-200 bg-white' : 'border-slate-100 bg-slate-50 text-slate-400'}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-base font-bold">{l.lengthMm ? `${l.lengthMm} mm` : 'No length'}</span>
                  <span className="text-sm">sent {l.sentPcs} · {kg(l.sentKg)} · recd {l.receivedPcs} · <b>bal {l.balancePcs}</b></span>
                </div>
                <div className="text-xs text-slate-500">Marks: {l.items.map((i) => `${i.markNo ?? '–'} (${i.balancePcs})`).join(', ')}</div>
                {l.balancePcs > 0 && (
                  <div className="mt-2 flex items-center gap-2">
                    <input inputMode="numeric" type="number" min={0} max={l.balancePcs} value={typed[l.key] ?? ''} onChange={(e) => setPcs(l.key, e.target.value)} placeholder="Pcs received" className="h-12 w-32 rounded-lg border border-slate-300 px-3 text-lg" />
                    <button className={`${big} border border-slate-300 bg-white`} onClick={() => setPcs(l.key, String(l.balancePcs))}>All {l.balancePcs}</button>
                  </div>
                )}
              </div>
            ))}
          {errors.length > 0 && <p className="rounded bg-red-50 p-2 text-sm text-red-800">{errors.join(' ')}</p>}
          <div className="sticky bottom-0 flex items-center justify-between gap-2 border-t border-slate-200 bg-white/95 py-2">
            <span className="text-sm">Entered <b>{receivedPcs}</b> of {lotBalance} pcs</span>
            <button className={`${big} bg-blue-600 text-white disabled:opacity-40`} disabled={!receivedPcs || errors.length > 0} onClick={() => setStep(3)}>Weigh →</button>
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="space-y-2">
          <label className="block text-sm font-semibold">Galvanised kg of the {receivedPcs} pcs received</label>
          <input inputMode="decimal" type="number" step="0.001" min={0} value={galvKg} onChange={(e) => setGalvKg(e.target.value)} className="h-14 w-full rounded-lg border border-slate-300 px-3 text-2xl" placeholder="kg" autoFocus />
          <div className="grid grid-cols-2 gap-2 text-sm">
            <Fig label="Black kg (sent, these pcs)" value={kg(w.blackKg)} />
            <Fig label="Zinc picked up" value={kg(w.zincKg)} />
            <Fig label={`Pick-up % (band ${w.band.low ?? '–'}–${w.band.high ?? '–'} %)`} value={w.pickupPct === null ? '–' : `${w.pickupPct} %`} red={w.band.outside} />
            <Fig label={`Zinc vs norm ${kg(w.normKg)} (red > ${w.zincVsNorm.tolPct} %)`} value={w.zincVsNorm.diffPct === null ? '–' : `${w.zincVsNorm.diffPct > 0 ? '+' : ''}${w.zincVsNorm.diffPct} %`} red={w.zincVsNorm.red} />
          </div>
          <p className="text-xs text-slate-500">Norm {w.normPct ?? '–'} % ({data.lot.contractZincPct !== null ? 'contract zinc % of the lot' : 'zinc norm by thickness'}); band ± {data.settings.bandPct} % and tolerance from Template settings.</p>
          {w.notes.map((n) => <p key={n} className="rounded bg-amber-50 p-2 text-sm text-amber-900">{n}</p>)}
          {w.red && <p className="rounded bg-red-50 p-2 text-sm font-semibold text-red-800">Weight flagged red – a reason is needed to accept.</p>}
          <div className="flex justify-between gap-2">
            <button className={`${big} border border-slate-300 bg-white`} onClick={() => setStep(2)}>← Pieces</button>
            <button className={`${big} bg-blue-600 text-white`} onClick={() => setStep(4)}>Decide →</button>
          </div>
        </section>
      )}

      {step === 4 && (
        <section className="space-y-2">
          <p className="text-sm">{receivedPcs} of {lotBalance} pcs · {kg(w.galvKg)} galvanised{w.red ? ' · red flag' : ''}</p>
          <div className="grid grid-cols-3 gap-2">
            {(['ACCEPT', 'SHORT', 'REJECT'] as const).map((k) => (
              <button key={k} onClick={() => setDecision(k)} className={`${big} border ${decision === k ? (k === 'ACCEPT' ? 'border-green-700 bg-green-600 text-white' : k === 'SHORT' ? 'border-amber-600 bg-amber-500 text-white' : 'border-red-700 bg-red-600 text-white') : 'border-slate-300 bg-white'}`}>
                {k === 'ACCEPT' ? 'Accept' : k === 'SHORT' ? 'Short' : 'Reject'}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-500">Short: the rest stays as balance on the lot (piece short, lot shortage in bill match). Reject: nothing is received; the pieces stay at the galvaniser.</p>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (needed for Short / Reject / red weight)" rows={3} className="w-full rounded-lg border border-slate-300 p-2 text-base" />
          {problems.length > 0 && <p className="rounded bg-red-50 p-2 text-sm text-red-800">{problems.join(' ')}</p>}
          <div className="flex justify-between gap-2">
            <button className={`${big} border border-slate-300 bg-white`} onClick={() => setStep(3)}>← Weigh</button>
            {canEdit ? (
              <button className={`${big} bg-blue-600 text-white disabled:opacity-40`} disabled={busy || !decision || problems.length > 0} onClick={post}>
                {busy ? 'Saving…' : 'Save'}
              </button>
            ) : (
              <span className="text-sm text-slate-500">View only</span>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

function Level({ title, sent, sentKg, recd, bal, now, onClick }: { title: string; sent: number; sentKg: number | null; recd: number; bal: number; now: number; onClick: () => void }) {
  return (
    <button onClick={onClick} className={`flex min-h-12 w-full items-center justify-between gap-2 rounded-lg border p-3 text-left ${bal ? 'border-slate-200 bg-white' : 'border-slate-100 bg-slate-50 text-slate-400'}`}>
      <span className="text-base font-bold">{title}</span>
      <span className="text-right text-sm">
        sent {sent} · {kg(sentKg)} · recd {recd} · <b>bal {bal}</b>
        {now > 0 && <span className="ml-1 rounded bg-blue-100 px-1 text-blue-900">+{now} now</span>}
      </span>
    </button>
  );
}

function Fig({ label, value, red }: { label: string; value: string; red?: boolean }) {
  return (
    <div className={`rounded-lg border p-2 ${red ? 'border-red-300 bg-red-50 text-red-800' : 'border-slate-200 bg-white'}`}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-lg font-bold">{value}</div>
    </div>
  );
}
