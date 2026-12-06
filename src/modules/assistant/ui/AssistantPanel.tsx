'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell, Bot, Camera, FileUp, Monitor, Loader2, MessageCircle, Mic, MicOff, Send, Sparkles, UserRoundCheck, X, Bug, Minus, Maximize2 } from 'lucide-react';
import { ASK_EVENT, SpeakButton, speechLang, toggleSpeak, type AskDetail } from '@/components/SpeakAsk';
import { fmtTime, type ChatMessageView, type GuidedAnswer } from '@/lib/assistant/types';
import {
  assistantAskAdminAction,
  assistantAttachAction,
  assistantChatAction,
  assistantDiscardAttachmentAction,
  assistantLoadAction,
  assistantMarkReadAction,
  assistantNotificationsAction,
  assistantOpenDocAction,
  assistantStoreAttachmentAction,
} from '@/app/actions/assistant';
import type { PanelInfo } from '../server/chat';
import { FeedbackForm, MyReports } from './FeedbackForm';
import { REPORT_EVENT } from '@/lib/ui/templateF';
import { useDictation } from './useDictation';
import { MentionSuggest } from './MentionSuggest';

/**
 * "Ask Ceebuild" side panel (spec 7D, 02-12-2026), mounted once in OpsShell = on every ops page.
 * Guided mode for everyone (quick questions, keyword search, Ask admin); AI toggle only for Admin /
 * named users. Voice input = browser speech-to-text (EN / HI / BN) feeding the same search; answers can
 * be read aloud. "Ask about this" from any screen element arrives as ASK_EVENT with selection context.
 */

type Tab = 'chat' | 'report' | 'updates';
type Att = { id: number; fileName: string; status: string; contentType: string };
type Notice = { id: number; kind: string; title: string; body: string | null; link: string | null; read: boolean; createdAt: string };
const LANGS = [
  { v: 'en', l: 'EN' },
  { v: 'hi', l: 'हिं' },
  { v: 'bn', l: 'বাং' },
  { v: 'or', l: 'ଓଡ଼ି' },
];

function AnswerTable({ a }: { a: GuidedAnswer }) {
  const [all, setAll] = useState(false);
  if (!a.rows.length) return null;
  const rows = all ? a.rows : a.rows.slice(0, 8);
  return (
    <div className="mt-1 overflow-x-auto rounded border border-slate-200">
      <table className="min-w-full text-[11px]">
        <thead className="bg-slate-50 text-left text-slate-500">
          <tr>{a.columns.map((c) => <th key={c} className="px-1.5 py-1 font-medium">{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-slate-100">
              {r.map((c, j) => <td key={j} className="whitespace-nowrap px-1.5 py-0.5">{c ?? '–'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {a.rows.length > 8 && (
        <button type="button" className="w-full border-t border-slate-100 py-0.5 text-[11px] text-blue-700 hover:bg-slate-50" onClick={() => setAll(!all)}>
          {all ? 'Show less' : `Show all ${a.rows.length}`}
        </button>
      )}
      {a.more > 0 && <p className="border-t border-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">{a.more} more – open the screen for the full list.</p>}
    </div>
  );
}

function plainForSpeech(m: ChatMessageView) {
  return [m.text, ...m.answers.map((a) => a.summary)].join('. ');
}

export function AssistantPanel({ info }: { info: PanelInfo | null }) {
  const [open, setOpen] = useState(false);
  // Minimised (Puja 06-12-2026): the panel shrinks to a small bar, the conversation and typed text stay.
  const [mini, setMini] = useState(false);
  const show = () => {
    show();
    setMini(false);
  };
  const [tab, setTab] = useState<Tab>('chat');
  const [lang, setLang] = useState('en');
  const [ai, setAi] = useState(false);
  const [convId, setConvId] = useState<number | null>(null);
  const [msgs, setMsgs] = useState<ChatMessageView[]>([]);
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [selection, setSelection] = useState<AskDetail | null>(null);
  const [atts, setAtts] = useState<Att[]>([]);
  const [storeFor, setStoreFor] = useState<{ id: number; po: string; kind: string; confirm: boolean } | null>(null);
  const [unread, setUnread] = useState(info?.unread ?? 0);
  const [notices, setNotices] = useState<Notice[] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const camRef = useRef<HTMLInputElement | null>(null);
  const signedIn = !!info?.signedIn;

  useEffect(() => {
    try {
      const l = localStorage.getItem('ceebuild.assistant.lang');
      if (l) setLang(l);
    } catch {
      /* storage blocked */
    }
  }, []);
  const setLangStored = (l: string) => {
    setLang(l);
    try {
      localStorage.setItem('ceebuild.assistant.lang', l);
    } catch {
      /* storage blocked */
    }
  };

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [msgs, open]);

  // Last conversation on first open.
  useEffect(() => {
    if (!open || loaded || !signedIn) return;
    setLoaded(true);
    void assistantLoadAction(null).then((r) => {
      if (r.success && r.data.conversationId) {
        setConvId(r.data.conversationId);
        setMsgs(r.data.messages);
      }
    });
  }, [open, loaded, signedIn]);

  const send = useCallback(
    async (payload: Record<string, unknown>, echo?: string) => {
      if (!signedIn) return;
      setBusy(true);
      setError('');
      if (echo) setMsgs((m) => [...m, { id: -Date.now(), sender: 'USER', mode: 'GUIDED', text: echo, answers: [], sources: [], dataTime: null, answered: true, createdAt: new Date().toISOString() }]);
      const r = await assistantChatAction({ conversationId: convId, page: window.location.pathname + window.location.search, lang, ai, attachmentIds: atts.filter((a) => a.status === 'ATTACHED').map((a) => a.id), ...payload });
      setBusy(false);
      if (!r.success) return setError(r.error);
      setConvId(r.data.conversationId);
      setMsgs((m) => [...m, ...r.data.messages]);
    },
    [signedIn, convId, lang, ai, atts],
  );

  // "Ask assistant about this" from any screen element.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<AskDetail>).detail;
      if (!d?.text) return;
      show();
      setTab('chat');
      setSelection(d);
      if (signedIn) void send({ selection: d, text: ai ? text : '' }, `About: ${d.text.slice(0, 160)}${d.text.length > 160 ? '…' : ''}`);
    };
    window.addEventListener(ASK_EVENT, on);
    return () => window.removeEventListener(ASK_EVENT, on);
  }, [send, signedIn, ai, text]);
  // "Ask Ceebuild" button in the app header (App Preview, 03-12-2026) and the header language picker (rule 50).
  useEffect(() => {
    const onOpen = () => {
      show();
      setTab('chat');
    };
    const onLang = (e: Event) => {
      const v = (e as CustomEvent<string>).detail;
      if (typeof v === 'string') setLang(v);
    };
    window.addEventListener('ceebuild:assistant-open', onOpen);
    window.addEventListener('ceebuild:lang', onLang);
    return () => {
      window.removeEventListener('ceebuild:assistant-open', onOpen);
      window.removeEventListener('ceebuild:lang', onLang);
    };
  }, []);
  // "Report issue" button on every page (UI templates rev 1): opens the panel on Report / suggest.
  useEffect(() => {
    const on = () => {
      show();
      setTab('report');
    };
    window.addEventListener('ceebuild:report', on);
    return () => window.removeEventListener('ceebuild:report', on);
  }, []);

  // "Report issue" button of the template screens (src/components/ui/template/PageHelp.tsx): open the Report tab.
  useEffect(() => {
    const on = () => {
      show();
      setTab('report');
    };
    window.addEventListener(REPORT_EVENT, on);
    return () => window.removeEventListener(REPORT_EVENT, on);
  }, []);

  const submitText = async () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    await send({ text: t, selection: ai ? selection : null }, t);
  };
  const dict = useDictation(lang, (t) => setText((x) => (x ? `${x} ${t}` : t)));

  const askAdmin = async (question: string) => {
    const q = question.trim();
    if (!q) return setError('Type the question for Admin first.');
    const r = await assistantAskAdminAction({ question: q, page: window.location.pathname, selection });
    if (!r.success) return setError(r.error);
    setNote(`Sent to Admin (#${r.data.id}). You will see the answer under Updates.`);
  };
  const lastUserText = () => [...msgs].reverse().find((m) => m.sender === 'USER')?.text ?? text;

  const attach = async (f: File) => {
    const fd = new FormData();
    fd.set('file', f);
    fd.set('page', window.location.pathname);
    if (convId) fd.set('conversationId', String(convId));
    setBusy(true);
    const r = await assistantAttachAction(fd);
    setBusy(false);
    if (!r.success) return setError(r.error);
    setConvId(r.data.conversationId);
    setAtts((a) => [...a, r.data.attachment]);
  };
  // Screenshot input (BOT-01 inputs): one frame of the screen / tab the user picks, attached as PNG.
  const screenshot = async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const video = document.createElement('video');
      video.srcObject = stream;
      await video.play();
      const c = document.createElement('canvas');
      c.width = video.videoWidth;
      c.height = video.videoHeight;
      c.getContext('2d')?.drawImage(video, 0, 0);
      stream.getTracks().forEach((t) => t.stop());
      const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
      if (blob) await attach(new File([blob], `screenshot-${Date.now()}.png`, { type: 'image/png' }));
    } catch {
      setError('Screenshot not taken (cancelled or not allowed by the browser).');
    }
  };
  const storeAtt = async () => {
    if (!storeFor) return;
    const r = await assistantStoreAttachmentAction({ id: storeFor.id, poNumber: storeFor.po, kind: storeFor.kind, confirm: storeFor.confirm });
    if (!r.success) return setError(r.error);
    setAtts((a) => a.map((x) => (x.id === storeFor.id ? { ...x, status: 'STORED' } : x)));
    setNote(`Stored on order ${r.data.poNumber} (Documents).`);
    setStoreFor(null);
  };

  const loadNotices = async () => {
    const r = await assistantNotificationsAction();
    if (r.success) setNotices(r.data);
    if (unread) {
      await assistantMarkReadAction();
      setUnread(0);
    }
  };
  useEffect(() => {
    if (open && tab === 'updates' && signedIn) void loadNotices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab, signedIn]);

  const pageText = () => {
    const main = document.querySelector('main') as HTMLElement | null;
    return (main?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 3000);
  };

  return (
    <>
      <button
        type="button"
        data-speakask-ui
        onClick={() => (open && mini ? setMini(false) : setOpen(!open))}
        title="Ask Ceebuild"
        aria-label="Ask Ceebuild"
        className="fixed bottom-14 right-3 z-40 flex min-h-[44px] items-center gap-1 rounded-full bg-blue-600 max-[820px]:bottom-[calc(84px+env(safe-area-inset-bottom,0px))] px-3 py-2 text-sm font-semibold text-white shadow-lg hover:bg-blue-700 print:hidden"
      >
        <MessageCircle className="h-4 w-4" />
        <span className="hidden sm:inline">Ask</span>
        {unread > 0 && <span className="ml-1 rounded-full bg-rose-500 px-1.5 text-[10px]">{unread}</span>}
      </button>

      {open && mini && (
        <div data-speakask-ui data-speak-off className="fixed bottom-28 right-3 z-[70] flex w-72 max-w-[calc(100vw-1.5rem)] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-xl max-[820px]:bottom-[calc(140px+env(safe-area-inset-bottom,0px))] print:hidden" aria-label="Ask Ceebuild (minimised)">
          <Bot className="h-4 w-4 shrink-0 text-blue-600" />
          <button type="button" onClick={() => setMini(false)} className="min-w-0 flex-1 truncate text-left font-semibold" title="Open Ask Ceebuild again">
            Ask Ceebuild{busy ? ' – answering…' : ''}
          </button>
          <button type="button" onClick={() => setMini(false)} aria-label="Restore" title="Restore" className="rounded p-1 hover:bg-slate-100"><Maximize2 className="h-4 w-4" /></button>
          <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded p-1 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
      )}
      {open && (
        <aside data-speakask-ui data-speak-off className={`fixed inset-y-0 right-0 z-[70] ${mini ? 'hidden' : 'flex'} w-full max-w-[420px] flex-col border-l border-slate-200 bg-white text-sm shadow-2xl print:hidden`} aria-label="Ask Ceebuild">
          <header className="flex items-center gap-2 border-b border-slate-200 px-3 py-2">
            <Bot className="h-5 w-5 text-blue-600" />
            <div className="flex-1">
              <b>Ask Ceebuild</b>
              {signedIn && <p className="text-[11px] text-slate-500">{info!.deptLabel} · {ai ? 'AI mode' : 'Guided (no AI)'}</p>}
            </div>
            <select aria-label="Language" className="rounded border border-slate-300 px-1 py-0.5 text-xs" value={lang} onChange={(e) => setLangStored(e.target.value)}>
              {LANGS.map((l) => <option key={l.v} value={l.v}>{l.l}</option>)}
            </select>
            {info?.ai && (
              <label className={`flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs ${ai ? 'bg-violet-100 text-violet-800' : 'text-slate-500'}`} title="Use the Claude API for this session (company monthly cap)">
                <input type="checkbox" checked={ai} onChange={(e) => setAi(e.target.checked)} />
                <Sparkles className="h-3.5 w-3.5" /> AI
              </label>
            )}
            <button type="button" onClick={() => setMini(true)} aria-label="Minimise" title="Minimise – keeps the conversation" className="rounded p-1 hover:bg-slate-100"><Minus className="h-4 w-4" /></button>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded p-1 hover:bg-slate-100"><X className="h-4 w-4" /></button>
          </header>

          {!signedIn ? (
            <p className="p-4 text-slate-600">Sign in to use Ask Ceebuild.</p>
          ) : (
            <>
              <nav className="flex border-b border-slate-200 text-xs">
                {([['chat', 'Chat'], ['report', 'Report / suggest'], ['updates', `Updates${unread ? ` (${unread})` : ''}`]] as [Tab, string][]).map(([k, l]) => (
                  <button key={k} type="button" onClick={() => setTab(k)} className={`flex-1 px-2 py-1.5 ${tab === k ? 'border-b-2 border-blue-600 font-semibold text-blue-700' : 'text-slate-600'}`}>{l}</button>
                ))}
              </nav>

              {tab === 'chat' && (
                <>
                  <div className="flex flex-wrap gap-1 border-b border-slate-100 p-2">
                    {info!.questions.map((q) => (
                      <button key={q.key} type="button" title={q.description} disabled={busy} onClick={() => void send({ questionKey: q.key, search: '' }, q.label)} className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs text-blue-800 hover:bg-blue-100 disabled:opacity-50">
                        {q.label}
                      </button>
                    ))}
                    <button type="button" disabled={busy} onClick={() => void send({ selection: { text: pageText(), page: window.location.pathname, title: document.title }, text: ai ? text : '' }, 'About this page')} className="rounded-full border border-slate-200 px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-50">
                      Ask about this page
                    </button>
                    <button type="button" onClick={() => toggleSpeak('page', pageText(), speechLang(lang))} className="rounded-full border border-slate-200 px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-50">
                      Read this page
                    </button>
                  </div>

                  <div className="flex-1 space-y-2 overflow-y-auto p-3">
                    {!msgs.length && <p className="text-xs text-slate-500">Tap a question, or type / speak a few words (e.g. &quot;order status Lanarsy&quot;, &quot;ISA 50 stock&quot;). Hover any panel and press ? to ask about it.</p>}
                    {msgs.map((m) => (
                      <div key={m.id} className={m.sender === 'USER' ? 'ml-8 rounded-lg bg-blue-600 px-2 py-1 text-white' : 'mr-4 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5'}>
                        <div className="flex items-start gap-1">
                          <p className="flex-1 whitespace-pre-wrap text-xs">{m.text}</p>
                          {m.sender === 'ASSISTANT' && <SpeakButton id={`m${m.id}`} text={() => plainForSpeech(m)} lang={speechLang(lang)} />}
                        </div>
                        {m.answers.map((a, i) => <AnswerTable key={i} a={a} />)}
                        {m.choices && m.choices.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {m.choices.map((c, i) => (
                              <button
                                key={i}
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  if (c.kind === 'QUESTION') void send({ questionKey: c.key, search: c.search ?? '' }, c.label);
                                  else
                                    void assistantOpenDocAction({ conversationId: convId, kind: c.kind, id: c.id, page: window.location.pathname, lang }).then((r) => {
                                      if (r.success) {
                                        setConvId(r.data.conversationId);
                                        setMsgs((x) => [...x, ...r.data.messages]);
                                      } else setError(r.error);
                                    });
                                }}
                                className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[11px] hover:bg-slate-100"
                              >
                                {c.kind === 'QUESTION' ? '' : c.kind === 'GUIDE' ? 'Guide: ' : 'FAQ: '}
                                {c.label}
                              </button>
                            ))}
                          </div>
                        )}
                        {m.sender === 'ASSISTANT' && (m.sources.length > 0 || m.dataTime) && (
                          <p className="mt-1 text-[10px] text-slate-500">
                            Source:{' '}
                            {m.sources.map((s, i) => (
                              <span key={i}>
                                {i > 0 && ' · '}
                                {s.link ? <Link href={s.link} className="text-blue-700 underline">{s.label}</Link> : s.label}
                              </span>
                            ))}{' '}
                            · data as of {fmtTime(m.dataTime)}
                          </p>
                        )}
                        {m.sender === 'ASSISTANT' && !m.answered && (
                          <button type="button" onClick={() => void askAdmin(lastUserText())} className="mt-1 inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-800 hover:bg-amber-100">
                            <UserRoundCheck className="h-3 w-3" /> Ask admin
                          </button>
                        )}
                      </div>
                    ))}
                    {busy && <p className="flex items-center gap-1 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> {ai ? 'Thinking…' : 'Looking up…'}</p>}
                    <div ref={endRef} />
                  </div>

                  {(error || note) && <p className={`px-3 text-xs ${error ? 'text-rose-700' : 'text-emerald-700'}`}>{error || note}</p>}
                  {selection && (
                    <p className="mx-3 mt-1 flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                      <span className="flex-1 truncate">Selected: {selection.text}</span>
                      <button type="button" onClick={() => setSelection(null)} aria-label="Clear selection"><X className="h-3 w-3" /></button>
                    </p>
                  )}
                  {atts.length > 0 && (
                    <ul className="mx-3 mt-1 space-y-0.5 text-[11px]">
                      {atts.map((a) => (
                        <li key={a.id} className="flex items-center gap-1">
                          <FileUp className="h-3 w-3" />
                          <span className="flex-1 truncate">{a.fileName}</span>
                          {a.status === 'ATTACHED' ? (
                            <>
                              <button type="button" className="text-blue-700 underline" onClick={() => setStoreFor({ id: a.id, po: '', kind: 'OTHER', confirm: false })}>Store on order…</button>
                              <button type="button" className="text-slate-500 underline" onClick={() => void assistantDiscardAttachmentAction(a.id).then(() => setAtts((x) => x.map((y) => (y.id === a.id ? { ...y, status: 'DISCARDED' } : y))))}>Discard</button>
                            </>
                          ) : (
                            <span className="text-slate-500">{a.status === 'STORED' ? 'Stored' : 'Discarded'}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {storeFor && (
                    <div className="mx-3 mt-1 space-y-1 rounded border border-slate-200 p-2 text-[11px]">
                      <input className="w-full rounded border border-slate-300 px-1 py-0.5" placeholder="PO no. of the order" value={storeFor.po} onChange={(e) => setStoreFor({ ...storeFor, po: e.target.value })} />
                      <select className="w-full rounded border border-slate-300 px-1 py-0.5" value={storeFor.kind} onChange={(e) => setStoreFor({ ...storeFor, kind: e.target.value })}>
                        {['OTHER', 'PO', 'BOM', 'DRAWING'].map((k) => <option key={k}>{k}</option>)}
                      </select>
                      <label className="flex items-center gap-1">
                        <input type="checkbox" checked={storeFor.confirm} onChange={(e) => setStoreFor({ ...storeFor, confirm: e.target.checked })} /> I confirm this file belongs to this order
                      </label>
                      <div className="flex gap-1">
                        <button type="button" disabled={!storeFor.confirm || !storeFor.po.trim()} onClick={() => void storeAtt()} className="rounded bg-blue-600 px-2 py-0.5 font-semibold text-white disabled:opacity-50">Store</button>
                        <button type="button" onClick={() => setStoreFor(null)} className="rounded border border-slate-300 px-2 py-0.5">Cancel</button>
                      </div>
                    </div>
                  )}
                  <MentionSuggest
                    text={text}
                    caret={caret}
                    onPick={(t, c) => {
                      setText(t);
                      setCaret(c);
                      requestAnimationFrame(() => {
                        taRef.current?.focus();
                        taRef.current?.setSelectionRange(c, c);
                      });
                    }}
                  />
                  <form
                    className="flex items-end gap-1 border-t border-slate-200 p-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submitText();
                    }}
                  >
                    <textarea
                      rows={2}
                      className="flex-1 resize-none rounded-md border border-slate-300 px-2 py-1 text-xs"
                      ref={taRef}
                      placeholder={ai ? 'Ask anything about the app data or documents… (@PO, @docket, @mark, @lot, @vendor)' : 'Type or speak a few words… (@PO 4500… shows the record)'}
                      value={text}
                      onChange={(e) => {
                        setText(e.target.value);
                        setCaret(e.target.selectionStart ?? e.target.value.length);
                      }}
                      onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
                      onPaste={(e) => {
                        // Paste input (BOT-01): a pasted image / file is attached; pasted text and links go in the text.
                        const f = Array.from(e.clipboardData.files ?? [])[0];
                        if (f) {
                          e.preventDefault();
                          void attach(f);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void submitText();
                        }
                      }}
                    />
                    <div className="flex flex-col gap-1">
                      {dict.supported && (
                        <button type="button" onClick={dict.toggle} title={dict.on ? 'Stop' : 'Speak'} aria-label="Speak" className={`rounded p-1 ${dict.on ? 'bg-rose-100 text-rose-700' : 'text-slate-500 hover:bg-slate-100'}`}>
                          {dict.on ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                        </button>
                      )}
                      <button type="button" onClick={() => fileRef.current?.click()} title="Attach PDF / image / Excel" aria-label="Attach file" className="rounded p-1 text-slate-500 hover:bg-slate-100">
                        <FileUp className="h-4 w-4" />
                      </button>
                      <button type="button" onClick={() => camRef.current?.click()} title="Camera photo" aria-label="Camera" className="rounded p-1 text-slate-500 hover:bg-slate-100">
                        <Camera className="h-4 w-4" />
                      </button>
                      <input
                        ref={camRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void attach(f);
                          e.target.value = '';
                        }}
                      />
                      <button type="button" onClick={() => void screenshot()} title="Screenshot" aria-label="Screenshot" className="rounded p-1 text-slate-500 hover:bg-slate-100">
                        <Monitor className="h-4 w-4" />
                      </button>
                      <input
                        ref={fileRef}
                        type="file"
                        accept="application/pdf,image/*,.xlsx,.xls,.csv,.docx"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void attach(f);
                          e.target.value = '';
                        }}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <button type="submit" disabled={busy || !text.trim()} aria-label="Send" className="rounded-md bg-blue-600 p-1.5 text-white disabled:opacity-50"><Send className="h-4 w-4" /></button>
                      <button type="button" title="Ask admin" aria-label="Ask admin" onClick={() => void askAdmin(text || lastUserText())} className="rounded-md border border-slate-300 p-1.5 text-slate-600 hover:bg-slate-50"><UserRoundCheck className="h-4 w-4" /></button>
                    </div>
                  </form>
                </>
              )}

              {tab === 'report' && (
                <div className="flex-1 overflow-y-auto p-3">
                  <p className="mb-2 flex items-center gap-1 text-xs text-slate-600"><Bug className="h-3.5 w-3.5" /> Report a bug, ask for a change or a new feature. Admin approves; you are told at every step.</p>
                  <FeedbackForm lang={lang} />
                </div>
              )}

              {tab === 'updates' && (
                <div className="flex-1 space-y-3 overflow-y-auto p-3 text-xs">
                  <section>
                    <h3 className="mb-1 flex items-center gap-1 font-semibold"><Bell className="h-3.5 w-3.5" /> Notifications</h3>
                    {!notices ? <p className="text-slate-500">Loading…</p> : !notices.length ? <p className="text-slate-500">Nothing yet.</p> : (
                      <ul className="space-y-1">
                        {notices.map((n) => (
                          <li key={n.id} className={`rounded border px-2 py-1 ${n.read ? 'border-slate-100' : 'border-blue-200 bg-blue-50'}`}>
                            <b>{n.title}</b>
                            {n.body && <p className="whitespace-pre-wrap text-slate-600">{n.body}</p>}
                            <p className="text-[10px] text-slate-400">{fmtTime(n.createdAt)}{n.link && <> · <Link href={n.link} className="text-blue-700 underline">open</Link></>}</p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                  <section>
                    <h3 className="mb-1 font-semibold">My reports</h3>
                    <MyReports />
                  </section>
                  <Link href="/assistant/whats-new" className="text-blue-700 underline">What&apos;s new (release notes)</Link>
                </div>
              )}
            </>
          )}
        </aside>
      )}
    </>
  );
}
