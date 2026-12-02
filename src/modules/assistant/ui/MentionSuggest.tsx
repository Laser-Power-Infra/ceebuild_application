'use client';

import { useEffect, useState } from 'react';
import { assistantMentionSuggestAction } from '@/app/actions/assistant';
import { mentionAtCaret, mentionText, type MentionKind } from '@/lib/assistant/mentions';

type Sugg = { kind: MentionKind; term: string; label: string };

/**
 * @record suggestions under the Ask Ceebuild input (BOT-01 "@record"): typing "@" lists the record kinds,
 * "@po 45" lists matching POs, etc. Picking one replaces the typed @word.
 */
export function MentionSuggest({ text, caret, onPick }: { text: string; caret: number; onPick: (text: string, caret: number) => void }) {
  const [list, setList] = useState<Sugg[]>([]);
  const at = mentionAtCaret(text, caret);
  const key = at ? `${at.kind ?? ''}|${at.term}` : '';
  useEffect(() => {
    if (!at) {
      setList([]);
      return;
    }
    const t = setTimeout(async () => {
      const r = await assistantMentionSuggestAction({ kind: at.kind, term: at.term });
      setList(r.success ? r.data : []);
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!at || !list.length) return null;
  const pick = (s: Sugg) => {
    const ins = s.term ? mentionText(s.kind, s.term) : `@${s.kind} `;
    const next = text.slice(0, at.start) + ins + text.slice(caret);
    onPick(next, at.start + ins.length);
    setList([]);
  };
  return (
    <ul role="listbox" aria-label="Mention a record" className="mx-2 mb-1 max-h-40 overflow-auto rounded border border-slate-200 bg-white text-xs shadow">
      {list.map((s) => (
        <li key={`${s.kind}-${s.term}-${s.label}`}>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(s)} className="w-full px-2 py-1 text-left hover:bg-blue-50">
            {s.label}
          </button>
        </li>
      ))}
    </ul>
  );
}
