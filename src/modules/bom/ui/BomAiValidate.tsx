'use client';

import { useCallback, useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { aiValidateBomAction, lastAiValidationAction } from '@/app/actions/bom';
import { AI_STATUS_LABEL, type AiValidateStatus } from '@/lib/bom/aiValidate';

// BOM validated through AI (Puja 18-12-2026): last AI result on the BOM tab + "Validate with AI" on a draft BOM.
type Last = { status: AiValidateStatus; note: string | null; diffs: string[]; source: string | null; at: string } | null;

export function BomAiValidate({ uploadId, draft, canValidate, onDone, onError }: { uploadId: number; draft: boolean; canValidate: boolean; onDone: () => void; onError: (m: string) => void }) {
  const [last, setLast] = useState<Last>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const load = useCallback(async () => {
    const r = await lastAiValidationAction(uploadId);
    if (r.success) setLast((r.data as Last) ?? null);
  }, [uploadId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!last && !draft) return null;
  const tone = last?.status === 'VALIDATED' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-sky-200 bg-sky-50 text-sky-900';
  return (
    <div className={`flex flex-wrap items-center gap-3 rounded-xl border px-4 py-2 text-xs ${tone}`}>
      <Sparkles className="h-4 w-4" />
      {last ? (
        <span>
          <b>{AI_STATUS_LABEL[last.status]}</b> – {last.note} <span className="text-slate-500">({last.at.slice(0, 16).replace('T', ' ')})</span>
          {last.diffs.length > 0 && (
            <button className="ml-2 font-semibold underline" onClick={() => setOpen((x) => !x)}>
              {open ? 'hide' : `${last.diffs.length} difference(s)`}
            </button>
          )}
        </span>
      ) : (
        <span>Not validated by AI yet – the app checks draft BOMs every 2 hours.</span>
      )}
      <div className="flex-1" />
      {draft && canValidate && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const r = await aiValidateBomAction(uploadId);
            setBusy(false);
            if (!r.success) onError(r.error);
            await load();
            onDone();
          }}
        >
          <Sparkles /> {busy ? 'Checking…' : 'Validate with AI'}
        </Button>
      )}
      {open && last && (
        <ul className="w-full list-disc pl-6">
          {last.diffs.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
