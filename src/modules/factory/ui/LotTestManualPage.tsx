'use client';

import { useCallback, useState } from 'react';
import { errOf, okOr, useLoadEffect } from '@/lib/ui/initial';
import { Square, Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { toggleSpeak, useSpeaking } from '@/components/SpeakAsk';
import { can } from '@/lib/auth/permissions';
import { lotTestManualAction, saveLotTestManualAction } from '@/app/actions/factory';

type Step = Extract<Awaited<ReturnType<typeof lotTestManualAction>>, { success: true }>['data'][number];
type Lang = 'en' | 'bn' | 'hi';
const LANGS: [Lang, string, string][] = [
  ['en', 'English', 'en-IN'],
  ['bn', 'বাংলা', 'bn-IN'],
  ['hi', 'हिन्दी', 'hi-IN'],
];
const textOf = (s: Step, l: Lang) => (l === 'bn' ? s.textBn : l === 'hi' ? s.textHi : s.textEn) ?? s.textEn;

function SpeakButton({ id, text, lang, label }: { id: string; text: string; lang: string; label?: string }) {
  const on = useSpeaking(id);
  return (
    <button type="button" onClick={() => toggleSpeak(id, text, lang)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50" aria-label={on ? 'Stop reading' : 'Read aloud'}>
      {on ? <Square className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />} {label ?? (on ? 'Stop' : 'Read aloud')}
    </button>
  );
}

/** Lot test manual (spec 7B) in English / Bengali / Hindi with read-aloud (the app's existing speech reader). */
export function LotTestManualPage({ role, initial }: { role: string; initial?: Awaited<ReturnType<typeof lotTestManualAction>> }) {
  const canEdit = can(role, 'settings.edit');
  const [steps, setSteps] = useState<Step[]>(okOr(initial, []));
  const [lang, setLang] = useState<Lang>('en');
  const [error, setError] = useState(errOf(initial));
  const [edit, setEdit] = useState<{ id?: number; topic: string; textEn: string; textBn: string; textHi: string; active: boolean } | null>(null);

  const load = useCallback(async () => {
    const r = await lotTestManualAction(canEdit);
    if (!r.success) return setError(r.error);
    setSteps(r.data);
  }, [canEdit]);
  useLoadEffect(load, initial);

  const speechLang = LANGS.find((l) => l[0] === lang)![2];
  const all = steps.filter((s) => s.active).map((s) => `${s.slNo}. ${s.topic}. ${textOf(s, lang)}`).join('\n');

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Lot test manual</h1>
          <p className="text-xs text-slate-500">How to test a lot, step by step. Choose the language and press Read aloud. (Bengali / Hindi voices depend on the phone / PC; if none is installed the browser reads with its default voice.)</p>
        </div>
        <div className="flex items-center gap-2">
          {LANGS.map(([k, l]) => (
            <button key={k} type="button" onClick={() => setLang(k)} className={`rounded-lg px-3 py-1.5 text-sm font-bold ${lang === k ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}>{l}</button>
          ))}
          <SpeakButton id="manual-all" text={all} lang={speechLang} label="Read all" />
          {canEdit && <Button type="button" size="sm" variant="outline" onClick={() => setEdit({ topic: '', textEn: '', textBn: '', textHi: '', active: true })}>Add step</Button>}
        </div>
      </div>
      <FormError error={error && !edit ? error : ''} />
      <ol className="space-y-2">
        {steps.map((s) => (
          <li key={s.id} className={`rounded-xl border border-slate-200 bg-white p-3 ${s.active ? '' : 'opacity-50'}`}>
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">{s.slNo}. {s.topic}</h2>
              <div className="flex gap-2">
                <SpeakButton id={`manual-${s.id}-${lang}`} text={`${s.topic}. ${textOf(s, lang)}`} lang={speechLang} />
                {canEdit && <button type="button" className="text-xs text-blue-700 hover:underline" onClick={() => setEdit({ id: s.id, topic: s.topic, textEn: s.textEn, textBn: s.textBn ?? '', textHi: s.textHi ?? '', active: s.active })}>Edit</button>}
              </div>
            </div>
            <p className={`mt-1 text-slate-800 ${lang === 'en' ? 'text-sm' : 'text-base'}`} lang={speechLang}>{textOf(s, lang)}</p>
            {lang !== 'en' && !(lang === 'bn' ? s.textBn : s.textHi) && <p className="text-[11px] text-amber-700">Translation pending – English shown.</p>}
          </li>
        ))}
      </ol>

      {edit && (
        <Modal title={edit.id ? 'Edit step' : 'Add step'} onClose={() => setEdit(null)} wide>
          <div className="space-y-2">
            <label className="block"><span className={labelCls}>Topic</span><input className={fieldCls} value={edit.topic} onChange={(e) => setEdit({ ...edit, topic: e.target.value })} /></label>
            <label className="block"><span className={labelCls}>English</span><textarea rows={3} className={fieldCls} value={edit.textEn} onChange={(e) => setEdit({ ...edit, textEn: e.target.value })} /></label>
            <label className="block"><span className={labelCls}>Bengali (বাংলা)</span><textarea rows={3} className={fieldCls} value={edit.textBn} onChange={(e) => setEdit({ ...edit, textBn: e.target.value })} /></label>
            <label className="block"><span className={labelCls}>Hindi (हिन्दी)</span><textarea rows={3} className={fieldCls} value={edit.textHi} onChange={(e) => setEdit({ ...edit, textHi: e.target.value })} /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Shown</label>
          </div>
          <div className="mt-3"><FormError error={error} /></div>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
            <Button type="button" onClick={async () => { const r = await saveLotTestManualAction(edit); if (!r.success) return setError(r.error); setEdit(null); await load(); }}>Save</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
