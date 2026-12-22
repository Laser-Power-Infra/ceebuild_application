'use client';

import { useActionState, useState } from 'react';
import { addMadeStockForm } from '@/app/actions/madeStock';
import { ds } from '@/components/ui/ds';
import { BENT_SHAPES, MADE_STAGES, parseWorkLine, SHAPES, workText, type MadeFormState } from '@/lib/factory/madeStock';

// Stock-take entry of an old piece with work done (rule 301): one line per kind of piece, phone-friendly, the holes in
// one text line read back while typing.
export function MadeStockForm({ sections, hi }: { sections: { key: string; label: string }[]; hi: boolean }) {
  const [st, action, busy] = useActionState<MadeFormState, FormData>(addMadeStockForm, { n: 0, error: null, msg: null, values: {} });
  return (
    <>
      {st.error ? <p role="alert" style={{ color: 'var(--bad)', fontWeight: 700 }}>{st.error}</p> : null}
      {st.msg ? <p role="status" style={{ fontWeight: 700 }}>{st.msg}</p> : null}
      <Fields key={st.n} sections={sections} hi={hi} v={st.values} action={action} busy={busy} />
    </>
  );
}

function Fields({ sections, hi, v, action, busy }: { sections: { key: string; label: string }[]; hi: boolean; v: Record<string, string>; action: (fd: FormData) => void; busy: boolean }) {
  const t = (en: string, h: string) => (hi ? h : en);
  const [shape, setShape] = useState(v.shape ?? '');
  const [line, setLine] = useState(v.workLine ?? '');
  const [len, setLen] = useState(v.cutLengthMm ?? '');
  const bent = BENT_SHAPES.includes(shape);
  const read = parseWorkLine(line, Number(len) > 0 ? Number(len) : null);
  const box = (name: string, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="flex flex-col">
      <span className="small muted">{label}</span>
      <input name={name} defaultValue={v[name] ?? ''} className={`${ds.field} w-full`} {...extra} />
    </label>
  );
  return (
    <form action={action}>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))', gap: 10 }}>
        <label className="flex flex-col">
          <span className="small muted">{t('Shape', 'आकार')} *</span>
          <select className={`${ds.field} w-full`} name="shape" required value={shape} onChange={(e) => setShape(e.target.value)}>
            <option value="">{t('Choose', 'चुनें')}</option>
            {SHAPES.map((s) => <option key={s.key} value={s.key}>{t(s.en, s.hi)}</option>)}
          </select>
        </label>
        <label className="flex flex-col">
          <span className="small muted">{t('Section', 'सेक्शन')} *</span>
          <select className={`${ds.field} w-full`} name="sectionKey" required defaultValue={v.sectionKey ?? ''}>
            <option value="">{t('Choose', 'चुनें')}</option>
            {sections.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
        <label className="flex flex-col">
          <span className="small muted">{t('Work done up to', 'काम कहाँ तक हुआ')} *</span>
          <select className={`${ds.field} w-full`} name="stage" required defaultValue={v.stage ?? ''}>
            <option value="">{t('Choose', 'चुनें')}</option>
            {MADE_STAGES.map((s) => <option key={s.key} value={s.key}>{t(s.en, s.hi)}</option>)}
          </select>
        </label>
        {box('pcs', `${t('Pieces', 'पीस')} *`, { type: 'number', min: 1, step: 1, required: true, inputMode: 'numeric' })}
        <label className="flex flex-col">
          <span className="small muted">{t('Cut length mm (blank = open)', 'कटी लंबाई mm (पता नहीं = खाली)')}</span>
          <input name="cutLengthMm" type="number" min={1} step={1} inputMode="numeric" value={len} onChange={(e) => setLen(e.target.value)} className={`${ds.field} w-full`} />
        </label>
        {box('finalLengthMm', t('Final length end to end mm', 'बनने के बाद लंबाई mm'), { type: 'number', min: 1, step: 'any', inputMode: 'decimal' })}
        {bent ? box('insideBendMm', t('Inside bend mm', 'अंदर का बेंड mm'), { type: 'number', min: 1, step: 'any', inputMode: 'decimal' }) : null}
        {bent ? box('heightMm', t('Height mm', 'हाइट mm'), { type: 'number', min: 1, step: 'any', inputMode: 'decimal' }) : null}
        {box('typedMark', t('Mark no. on the piece', 'पीस पर मार्क नं.'), { placeholder: t('blank if not readable', 'न दिखे तो खाली') })}
        {box('location', t('Place', 'जगह'))}
      </div>
      <label className="flex flex-col" style={{ marginTop: 10 }}>
        <span className="small muted">{t('Holes / slots / notches – every distance from the same end, to the centre', 'होल / स्लॉट / नॉच – हर दूरी एक ही सिरे से, सेंटर तक')}</span>
        <input name="workLine" value={line} onChange={(e) => setLine(e.target.value)} placeholder="H18 @ 50, S18/36 @ 65, S18/36 @ 2150" autoCapitalize="characters" className={`${ds.field} w-full`} style={{ fontSize: 16 }} />
      </label>
      {line.trim() ? (
        <p className="small" style={{ margin: '4px 0 0', color: read.errors.length ? 'var(--bad)' : undefined }}>
          {read.errors.length ? read.errors.join(' · ') : `${t('Read as', 'पढ़ा गया')}: ${workText(read.items)}`}
        </p>
      ) : null}
      <button type="submit" className="primary" disabled={busy} style={{ marginTop: 10 }}>{busy ? t('Saving…', 'सेव हो रहा है…') : t('Save entry', 'एंट्री सेव करें')}</button>
    </form>
  );
}
