'use client';

import { isAdminRole } from '@/lib/auth/session';
import { useState } from 'react';
import { FileDown, Lock, Unlock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { addFabReleaseAction, voidFabReleaseAction } from '@/app/actions/qa';
import type { OrderComplianceView } from '../server/service';

/** Sampling counters: required vs done per check line and lot (shortfall = TO BE ARRANGED). */
export function SamplingTable({ view }: { view: OrderComplianceView }) {
  if (!view.hasQap) return null;
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <p className="text-sm font-bold text-slate-700">Sampling counters (per lot)</p>
      <p className="text-xs text-slate-500">
        Rule per check line on <a className="text-blue-700 hover:underline" href="/production/qa-checks">QA check lines</a>. Rows of the records on the lot count (a &quot;Pcs checked&quot; column counts as that many pieces).
      </p>
      {view.sampling.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">No lot with a sampling rule yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="mt-2 min-w-full text-xs">
            <thead className="text-left text-slate-500">
              <tr>{['Check', 'Lot', 'Required', 'Done', ''].map((h) => <th key={h} className="px-3 py-1">{h}</th>)}</tr>
            </thead>
            <tbody>
              {view.sampling.map((s) => (
                <tr key={`${s.code}-${s.lotType}-${s.lotId}`} className="border-t border-slate-100">
                  <td className="px-3 py-1">{s.label}</td>
                  <td className="px-3 py-1">{s.lotLabel}</td>
                  <td className="px-3 py-1">{s.required}</td>
                  <td className="px-3 py-1">{s.done}</td>
                  <td className={`px-3 py-1 font-bold ${s.done < s.required ? 'text-rose-700' : 'text-emerald-700'}`}>{s.done < s.required ? `${s.required - s.done} TO BE ARRANGED` : 'OK'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Hold point 4.1 per fab lot: releases (marks + pieces) and released vs sent per mark. */
export function FabReleasesPanel({ orderId, view, role, onChanged }: { orderId: number; view: OrderComplianceView; role: string; onChanged: () => void }) {
  const fr = view.fabReleases;
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  if (!fr || !fr.hasCheckpoint) return null;
  const isAdmin = isAdminRole(role);
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-slate-700">4.1 Release for galvanizing – per fab lot</p>
          <p className="text-xs text-slate-500">
            {fr.orderReleased
              ? `Released for the whole order on ${fr.orderReleased} (QAP tab) – every galvanising OUT challan is allowed.`
              : 'Each galvanising OUT challan needs its marks / pieces released here (released pieces per mark must cover everything sent out).'}
          </p>
        </div>
        {isAdmin && !fr.orderReleased && (
          <Button type="button" size="sm" onClick={() => setAdding(true)}>
            Record 4.1 release for a fab lot
          </Button>
        )}
      </div>
      <FormError error={error && !adding ? error : ''} />
      {fr.releases.length > 0 && (
        <table className="mt-2 min-w-full text-xs">
          <thead className="text-left text-slate-500">
            <tr>{['Release', 'Date', 'Marks (pcs)', 'Records / note', 'By', ''].map((h) => <th key={h} className="px-3 py-1">{h}</th>)}</tr>
          </thead>
          <tbody>
            {fr.releases.map((r) => (
              <tr key={r.id} className={`border-t border-slate-100 ${r.voided ? 'text-slate-400 line-through' : ''}`}>
                <td className="px-3 py-1 font-semibold">{r.releaseNo}</td>
                <td className="px-3 py-1">{r.releasedDate}</td>
                <td className="px-3 py-1">{r.lines.map((l) => `${l.markNo} × ${l.pieces}`).join(', ')}</td>
                <td className="px-3 py-1">{r.recordsNote ?? '–'}{r.voidReason ? ` (void: ${r.voidReason})` : ''}</td>
                <td className="px-3 py-1">{r.releasedByName ?? '–'}</td>
                <td className="px-3 py-1">
                  {isAdmin && !r.voided && (
                    <button
                      type="button"
                      className="text-rose-700 hover:underline"
                      onClick={async () => {
                        const why = window.prompt('Void this release? Give the reason.');
                        if (!why) return;
                        const res = await voidFabReleaseAction(r.id, why);
                        if (!res.success) return setError(res.error);
                        onChanged();
                      }}
                    >
                      Void
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {fr.byMark.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {fr.byMark.map((m) => (
            <span key={m.markNo} className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 ${m.released >= m.sent ? 'border-emerald-200 text-emerald-800' : 'border-rose-200 text-rose-700'}`}>
              {m.released > m.sent ? <Unlock className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
              {m.markNo}: released {m.released} · sent {m.sent}
            </span>
          ))}
        </div>
      )}
      {adding && <AddReleaseModal orderId={orderId} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); onChanged(); }} />}
    </div>
  );
}

function AddReleaseModal({ orderId, onClose, onSaved }: { orderId: number; onClose: () => void; onSaved: () => void }) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="4.1 release for a fab lot" onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          // One line per mark: "A1 20" or "A1, 20" or "A1 x 20".
          const lines = text
            .split(/\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .map((l) => {
              const m = l.match(/^(.+?)[\s,;x×:]+(\d+)$/i);
              return m ? { markNo: m[1].trim(), pieces: Number(m[2]) } : { markNo: l, pieces: 0 };
            });
          setBusy(true);
          const r = await addFabReleaseAction(orderId, { releasedDate: date, lines, recordsNote: note });
          setBusy(false);
          if (!r.success) return setError(r.error);
          onSaved();
        }}
      >
        <div>
          <label className={labelCls} htmlFor="fr-date">Released date</label>
          <input id="fr-date" type="date" required className={fieldCls} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="fr-lines">Marks and pieces of the fab lot (one per line: mark pieces)</label>
          <textarea id="fr-lines" required rows={6} className={fieldCls} value={text} onChange={(e) => setText(e.target.value)} placeholder={'4P-5 40\n4P-6 40'} />
        </div>
        <div>
          <label className={labelCls} htmlFor="fr-note">Records reviewed / client release ref.</label>
          <input id="fr-note" className={fieldCls} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Record release'}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** QA dossier PDF per consignment. */
export function DossierLinks({ view }: { view: OrderComplianceView }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <p className="flex items-center gap-2 text-sm font-bold text-slate-700"><FileDown className="h-4 w-4" /> QA dossier per consignment</p>
      <p className="text-xs text-slate-500">One PDF: QAP (latest rev), TC / NABL reports, inspection records, closed NCRs, galvanizing tests, final inspection, DCC – with the attached files.</p>
      {view.consignments.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">No dispatch yet.</p>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {view.consignments.map((c) => (
            <a key={c.id} className="rounded border border-slate-200 px-2 py-1 font-semibold text-blue-700 hover:bg-slate-50" href={`/api/qa/dossier?dispatch=${c.id}`}>
              {c.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
