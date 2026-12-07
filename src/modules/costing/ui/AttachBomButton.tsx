'use client';
import { useState } from 'react';
import { Paperclip } from 'lucide-react';
import { bomFromAttachmentsAction } from '@/app/actions/costing';
import type { AttachBomResult } from '../server/attachBom';

/**
 * "Create BOM from attachments": AI reads every docket attachment once (cached) and makes a draft BOM + draft price
 * for each line without a BOM (or only `itemId`). The BOM check then runs once; prices are applied as usual.
 */
export function AttachBomButton({ docketId, itemId, hasBom = false, onDone }: { docketId: number; itemId?: number; hasBom?: boolean; onDone?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<AttachBomResult | null>(null);
  const [err, setErr] = useState('');
  const run = async (redo: boolean) => {
    setBusy(true);
    setErr('');
    setRes(null);
    const r = await bomFromAttachmentsAction(docketId, { redo, itemId });
    setBusy(false);
    if (!r.success) return setErr(r.error);
    setRes(r.data);
    onDone?.();
  };
  const btn = 'inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50';
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(hasBom)}
          title={hasBom ? 'Make a new BOM version from the docket attachments (AI, one read per set of files)' : 'AI reads the docket attachments (mail PDF, drawings, BOQ) once and makes a draft BOM + draft price for every line without a BOM'}
          className={`${btn} border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700`}
        >
          <Paperclip className="h-4 w-4" /> {busy ? 'Reading attachments…' : itemId ? (hasBom ? 'Redo BOM from attachments' : 'Create BOM from attachments') : 'Create BOMs from attachments'}
        </button>
        {!itemId && (
          <button type="button" disabled={busy} onClick={() => void run(true)} title="New BOM version for EVERY line from the attachments" className={`${btn} border-slate-300 bg-white text-slate-800 hover:bg-slate-50`}>
            Redo all
          </button>
        )}
      </div>
      {err && <p className="text-xs text-rose-700">{err}</p>}
      {res && (
        <div className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs text-emerald-900">
          {res.made} draft BOM(s) from {res.files.length} file(s) ({res.files.join(', ')}){res.cached ? ' – AI answer reused (no new AI call)' : ` – AI: ${res.model}`}
          {res.check ? ` · BOM check run #${res.check.runId ?? '–'}: ${res.check.status}` : ''}
          <ul className="mt-1 list-disc pl-4">
            {res.lines.map((l) => (
              <li key={l.itemId}>
                #{l.itemId} {(l.name ?? '').slice(0, 50)}: {l.bomId ? `BOM #${l.bomId} (${l.kind})` : 'no BOM'} {l.note && <span className="text-slate-600">– {l.note}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
