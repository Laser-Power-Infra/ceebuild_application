'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  approveMisCommentaryAction,
  approvePosterAction,
  createPosterAction,
  deleteGrowthRecordAction,
  generateMisAction,
  lockMisAction,
  logFollowupAction,
  markPublishedAction,
  movePostAction,
  runPosterAction,
  runPublishQueueAction,
  saveBrandTemplateAction,
  saveGrowthRecordAction,
  saveGrowthSettingsAction,
  saveMisCommentaryAction,
  savePostAction,
  scanCredentialsAction,
} from '@/app/actions/growth';

type Res = { success: boolean; error?: string; data?: unknown };
export const btn = 'rounded border border-slate-300 bg-white px-2 py-0.5 text-[12px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50';
export const btnPrimary = 'rounded bg-blue-700 px-3 py-1 text-[12px] font-semibold text-white hover:bg-blue-800 disabled:opacity-50';
const input = 'h-8 w-full rounded border border-slate-300 bg-white px-2 text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none';

function useRun() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const run = async (fn: () => Promise<Res>, ok?: (d: unknown) => string | void) => {
    setBusy(true);
    setErr('');
    setMsg('');
    const r = await fn();
    setBusy(false);
    if (!r.success) setErr(r.error ?? 'Failed');
    else {
      const m = ok?.(r.data);
      if (m) setMsg(m);
      router.refresh();
    }
    return r.success;
  };
  return { busy, err, msg, run };
}

const Msg = ({ err, msg }: { err: string; msg: string }) => (
  <>
    {err && <span className="text-[12px] text-rose-800">{err}</span>}
    {msg && <span className="text-[12px] text-emerald-800">{msg}</span>}
  </>
);

export interface FieldDef {
  name: string;
  label: string;
  type?: 'text' | 'date' | 'number' | 'select' | 'textarea' | 'checkbox';
  options?: { value: string; label: string }[];
  required?: boolean;
  wide?: boolean;
}

/** Create / edit form for one Growth register row (saveGrowthRecordAction). */
export function RecordForm({ kind, id = null, fields, initial = {}, submitLabel = 'Save', onDone }: { kind: string; id?: number | null; fields: FieldDef[]; initial?: Record<string, string | boolean | null>; submitLabel?: string; onDone?: () => void }) {
  const { busy, err, msg, run } = useRun();
  const [v, setV] = useState<Record<string, string | boolean>>(() => Object.fromEntries(fields.map((f) => [f.name, initial[f.name] ?? (f.type === 'checkbox' ? false : '')])) as Record<string, string | boolean>);
  return (
    <form
      className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(() => saveGrowthRecordAction(kind, id, v), () => 'Saved.');
        if (ok && id === null) setV(Object.fromEntries(fields.map((f) => [f.name, f.type === 'checkbox' ? false : ''])));
        if (ok) onDone?.();
      }}
    >
      {fields.map((f) => (
        <label key={f.name} className={`flex flex-col gap-0.5 text-[11px] font-semibold text-slate-700 ${f.wide || f.type === 'textarea' ? 'sm:col-span-2' : ''}`}>
          {f.label}
          {f.required ? ' *' : ''}
          {f.type === 'select' ? (
            <select className={input} value={String(v[f.name] ?? '')} onChange={(e) => setV({ ...v, [f.name]: e.target.value })}>
              <option value="">–</option>
              {f.options?.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          ) : f.type === 'textarea' ? (
            <textarea className="min-h-16 w-full rounded border border-slate-300 px-2 py-1 text-[13px]" value={String(v[f.name] ?? '')} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />
          ) : f.type === 'checkbox' ? (
            <input type="checkbox" className="h-4 w-4" checked={!!v[f.name]} onChange={(e) => setV({ ...v, [f.name]: e.target.checked })} />
          ) : (
            <input className={input} type={f.type ?? 'text'} step={f.type === 'number' ? 'any' : undefined} value={String(v[f.name] ?? '')} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />
          )}
        </label>
      ))}
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-4">
        <button className={btnPrimary} disabled={busy}>{submitLabel}</button>
        <Msg err={err} msg={msg} />
      </div>
    </form>
  );
}

/** Edit-in-place: a small "Edit" toggle opening the RecordForm. */
export function EditRecord(props: { kind: string; id: number; fields: FieldDef[]; initial: Record<string, string | boolean | null> }) {
  const [open, setOpen] = useState(false);
  const { busy, err, run } = useRun();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-1">
        <button className={btn} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Edit'}</button>
        <button
          className={btn}
          disabled={busy}
          onClick={() => {
            const reason = prompt('Reason for removing (kept in the audit log):');
            if (reason) void run(() => deleteGrowthRecordAction(props.kind, props.id, reason));
          }}
        >
          Remove
        </button>
      </div>
      {err && <span className="text-[11px] text-rose-800">{err}</span>}
      {open && (
        <div className="rounded border border-slate-200 bg-slate-50 p-2">
          <RecordForm {...props} onDone={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

/** One-click status / field change on a register row (e.g. stage → next, certificate requested). */
export function QuickSet({ kind, id, values, label, confirmText }: { kind: string; id: number; values: Record<string, string | boolean>; label: string; confirmText?: string }) {
  const { busy, err, run } = useRun();
  return (
    <span className="inline-flex items-center gap-1">
      <button className={btn} disabled={busy} onClick={() => (!confirmText || confirm(confirmText)) && void run(() => saveGrowthRecordAction(kind, id, values))}>
        {label}
      </button>
      {err && <span className="text-[11px] text-rose-800">{err}</span>}
    </span>
  );
}

export function FollowupButton({ kind, refKey, step, label = 'Log follow-up' }: { kind: 'QUOTE' | 'DORMANT'; refKey: string; step: number; label?: string }) {
  const { busy, err, run } = useRun();
  const [channel, setChannel] = useState('CALL');
  return (
    <span className="inline-flex items-center gap-1">
      <select className="h-7 rounded border border-slate-300 px-1 text-[12px]" value={channel} onChange={(e) => setChannel(e.target.value)}>
        <option value="CALL">Call</option>
        <option value="MAIL">Mail</option>
        <option value="WHATSAPP">WhatsApp</option>
        <option value="VISIT">Visit</option>
      </select>
      <button
        className={btn}
        disabled={busy}
        onClick={() => {
          const note = prompt('What was said / next step:');
          if (note !== null) void run(() => logFollowupAction(kind, refKey, step, channel, note));
        }}
      >
        {label}
      </button>
      {err && <span className="text-[11px] text-rose-800">{err}</span>}
    </span>
  );
}

export function ScanCredentialsButton() {
  const { busy, err, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      <button
        className={btnPrimary}
        disabled={busy}
        onClick={() => void run(() => scanCredentialsAction(), (d) => { const x = d as { references: number; certificateRequests: number; ordersChecked: number }; return `${x.ordersChecked} orders checked: ${x.references} new references, ${x.certificateRequests} certificate requests.`; })}
      >
        Scan closed orders
      </button>
      <Msg err={err} msg={msg} />
    </span>
  );
}

// ---------------------------------------------------------------- settings

export function SettingsForm({ fields, initial, action = 'growth' }: { fields: FieldDef[]; initial: Record<string, string | boolean | null>; action?: 'growth' | 'brand' }) {
  const { busy, err, msg, run } = useRun();
  const [v, setV] = useState<Record<string, string | boolean>>(() => Object.fromEntries(fields.map((f) => [f.name, initial[f.name] ?? (f.type === 'checkbox' ? false : '')])) as Record<string, string | boolean>);
  return (
    <form
      className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => (action === 'brand' ? saveBrandTemplateAction(v) : saveGrowthSettingsAction(v)), (d) => `${(d as { changed: number }).changed} change(s) saved.`);
      }}
    >
      {fields.map((f) => (
        <label key={f.name} className="flex flex-col gap-0.5 text-[11px] font-semibold text-slate-700">
          {f.label}
          {f.type === 'checkbox' ? (
            <input type="checkbox" className="h-4 w-4" checked={!!v[f.name]} onChange={(e) => setV({ ...v, [f.name]: e.target.checked })} />
          ) : f.type === 'select' ? (
            <select className={input} value={String(v[f.name] ?? '')} onChange={(e) => setV({ ...v, [f.name]: e.target.value })}>
              {(f.options ?? []).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          ) : (
            <input className={input} type={f.type === 'number' ? 'number' : 'text'} step="any" value={String(v[f.name] ?? '')} placeholder={f.required ? '' : 'blank = pending input'} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />
          )}
        </label>
      ))}
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
        <button className={btnPrimary} disabled={busy}>Save</button>
        <Msg err={err} msg={msg} />
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- social

export function PostEditor({ platforms, campaigns, initial }: { platforms: { value: string; label: string }[]; campaigns: { value: string; label: string }[]; initial?: { id: number; platform: string; title: string | null; body: string; linkUrl: string | null; campaignId: number | null } }) {
  const { busy, err, msg, run } = useRun();
  const [v, setV] = useState({ platform: initial?.platform ?? 'LINKEDIN', title: initial?.title ?? '', body: initial?.body ?? '', linkUrl: initial?.linkUrl ?? '', campaignId: initial?.campaignId ? String(initial.campaignId) : '' });
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(() => savePostAction(initial?.id ?? null, v), (d) => {
          const x = d as { status: string; issues: { message: string }[] };
          return x.issues.length ? `Check failed: ${x.issues.map((i) => i.message).join(' ')}` : 'Check passed – waiting for Puja’s approval.';
        });
        if (ok && !initial) setV({ ...v, title: '', body: '' });
      }}
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <select className={input} value={v.platform} onChange={(e) => setV({ ...v, platform: e.target.value })}>
          {platforms.map((p) => (
            <option key={p.value} value={p.value}>{p.label}</option>
          ))}
        </select>
        <input className={input} placeholder="Title (internal)" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
        <select className={input} value={v.campaignId} onChange={(e) => setV({ ...v, campaignId: e.target.value })}>
          <option value="">No campaign</option>
          {campaigns.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>
      </div>
      <textarea className="min-h-28 rounded border border-slate-300 px-2 py-1 text-[13px]" placeholder="Post text (Ceebuild only – no Laser, no client name unless reference allowed, no drawing / vehicle nos.)" value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} />
      <input className={input} placeholder="Link (tracked link added when queued; blank = website)" value={v.linkUrl} onChange={(e) => setV({ ...v, linkUrl: e.target.value })} />
      <div className="flex items-center gap-2">
        <button className={btnPrimary} disabled={busy}>{initial ? 'Save + re-check' : 'Save draft + check'}</button>
        <Msg err={err} msg={msg} />
      </div>
    </form>
  );
}

export function PostActions({ id, status, admin }: { id: number; status: string; admin: boolean }) {
  const { busy, err, run } = useRun();
  const move = (to: string, needNote = false) => {
    const note = needNote ? prompt('Reason:') : '';
    if (needNote && !note) return;
    void run(() => movePostAction(id, to, note ?? ''));
  };
  return (
    <div className="flex flex-wrap gap-1">
      {admin && status === 'PENDING_APPROVAL' && (
        <>
          <button className={btn} disabled={busy} onClick={() => move('APPROVED')}>Approve</button>
          <button className={btn} disabled={busy} onClick={() => move('REJECTED', true)}>Reject</button>
        </>
      )}
      {status === 'APPROVED' && <button className={btn} disabled={busy} onClick={() => move('QUEUED')}>Add to publish queue</button>}
      {status === 'QUEUED' && (
        <button
          className={btn}
          disabled={busy}
          onClick={() => {
            const link = prompt('Posted by hand on the platform? Paste the post link:');
            if (link !== null) void run(() => markPublishedAction(id, link));
          }}
        >
          Mark published
        </button>
      )}
      {err && <span className="text-[11px] text-rose-800">{err}</span>}
    </div>
  );
}

export function PublishQueueButton({ enabled }: { enabled: boolean }) {
  const { busy, err, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      <button className={btn} disabled={busy} onClick={() => void run(() => runPublishQueueAction(), (d) => `${(d as { rows: unknown[] }).rows.length} queued post(s): ${enabled ? 'integrations not built – nothing sent' : 'publishing is OFF – logged "would publish"'}.`)}>
        Run publish queue
      </button>
      <Msg err={err} msg={msg} />
    </span>
  );
}

export function PosterForm() {
  const { busy, err, msg, run } = useRun();
  const [v, setV] = useState({ purpose: 'GENERIC', brief: '', options: '2', photoKey: '' });
  return (
    <form
      className="grid grid-cols-1 gap-2 sm:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => createPosterAction(v), (d) => {
          const x = d as { status: string; estCostRs: number; note: string | null };
          return `Request built (est. Rs ${x.estCostRs}) – ${x.status}${x.note ? `: ${x.note}` : ''}`;
        });
      }}
    >
      <select className={input} value={v.purpose} onChange={(e) => setV({ ...v, purpose: e.target.value })}>
        <option value="GENERIC">Generic visual</option>
        <option value="OUR_WORK">Our work (real photo)</option>
      </select>
      <select className={input} value={v.options} onChange={(e) => setV({ ...v, options: e.target.value })}>
        <option value="2">2 options</option>
        <option value="3">3 options</option>
      </select>
      <input className={`${input} sm:col-span-2`} placeholder="Photo file key (S3) for 'Our work'" value={v.photoKey} onChange={(e) => setV({ ...v, photoKey: e.target.value })} />
      <textarea className="min-h-16 rounded border border-slate-300 px-2 py-1 text-[13px] sm:col-span-4" placeholder="Poster brief (message, what to show; brand name, colours, tagline and contact come from the brand template)" value={v.brief} onChange={(e) => setV({ ...v, brief: e.target.value })} />
      <div className="flex items-center gap-2 sm:col-span-4">
        <button className={btnPrimary} disabled={busy}>Build request (no API call)</button>
        <Msg err={err} msg={msg} />
      </div>
    </form>
  );
}

/** Poster options as images; "Download PNG" draws the SVG on a canvas in the browser (no server work). */
export function PosterImages({ id, keys }: { id: number; keys: string[] }) {
  const [err, setErr] = useState<string | null>(null);
  if (!keys.length) return <span>–</span>;
  const png = async (i: number) => {
    setErr(null);
    try {
      const res = await fetch(`/api/growth/posters/${id}/${i}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const url = URL.createObjectURL(new Blob([await res.text()], { type: 'image/svg+xml' }));
      const img = new Image();
      await new Promise<void>((ok, bad) => {
        img.onload = () => ok();
        img.onerror = () => bad(new Error('SVG could not be drawn'));
        img.src = url;
      });
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || 1080;
      c.height = img.naturalHeight || 1080;
      const g = c.getContext('2d');
      if (!g) throw new Error('Canvas not available');
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
      if (!blob) throw new Error('PNG could not be made');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `ceebuild-poster-${id}-option-${i + 1}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="flex flex-wrap gap-2">
      {keys.map((k, i) => (
        <figure key={k} className="flex w-32 flex-col gap-1">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/growth/posters/${id}/${i}`} alt={`Poster option ${i + 1}`} className="w-32 rounded border border-slate-200 bg-white" />
          <figcaption className="flex items-center justify-between text-[11px]">
            <span>Option {i + 1}</span>
            {k.endsWith('.svg') ? (
              <button type="button" className={btn} onClick={() => void png(i)}>Download PNG</button>
            ) : (
              <a className={btn} href={`/api/growth/posters/${id}/${i}`} download>Download</a>
            )}
          </figcaption>
        </figure>
      ))}
      {err && <span className="text-[11px] text-rose-800">{err}</span>}
    </div>
  );
}

export function PosterActions({ id, status, options, admin, provider = 'OPENAI' }: { id: number; status: string; options: number; admin: boolean; provider?: 'CLAUDE' | 'OPENAI' }) {
  const { busy, err, run } = useRun();
  if (!admin) return null;
  const name = provider === 'CLAUDE' ? 'Claude' : 'OpenAI';
  return (
    <div className="flex flex-wrap gap-1">
      {(status === 'BUILT' || status === 'BLOCKED' || status === 'FAILED') && (
        <button className={btn} disabled={busy} onClick={() => confirm(provider === 'CLAUDE' ? 'Send this request to Claude (paid API – the company Claude key)?' : 'Send this request to the OpenAI image API (paid)?') && void run(() => runPosterAction(id))}>
          Send to {name}
        </button>
      )}
      {status === 'DONE' &&
        Array.from({ length: options }, (_, i) => (
          <button key={i} className={btn} disabled={busy} onClick={() => void run(() => approvePosterAction(id, i))}>
            Approve option {i + 1}
          </button>
        ))}
      {err && <span className="text-[11px] text-rose-800">{err}</span>}
    </div>
  );
}

// ---------------------------------------------------------------- MIS

export function MisControls({ month, status, commentaryStatus, commentary, placeholder, exists }: { month: string; status: string | null; commentaryStatus: string | null; commentary: string | null; placeholder: string; exists: boolean }) {
  const { busy, err, msg, run } = useRun();
  const [text, setText] = useState(commentary ?? '');
  const locked = status === 'LOCKED';
  const approved = commentaryStatus === 'APPROVED';
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {!locked && (
          <button className={btnPrimary} disabled={busy} onClick={() => void run(() => generateMisAction(month), () => 'Generated.')}>
            {exists ? 'Regenerate figures' : 'Generate MIS'}
          </button>
        )}
        {exists && !locked && (
          <button className={btn} disabled={busy} onClick={() => confirm(`Lock ${month}? The figures become a fixed snapshot.${approved ? '' : ' The commentary is not approved yet.'}`) && void run(() => lockMisAction(month), () => 'Locked.')}>
            Lock month
          </button>
        )}
        {exists && (
          <a className={btn} href={`/api/management/mis/${month}/pdf`} target="_blank" rel="noreferrer">
            PDF
          </a>
        )}
        <Msg err={err} msg={msg} />
      </div>
      {exists && (
        <div className="flex flex-col gap-1">
          <div className="text-[12px] font-semibold text-slate-800">
            Commentary – {approved ? 'approved' : commentaryStatus === 'DRAFT' ? 'draft (not approved)' : 'placeholder'}
          </div>
          <textarea className="min-h-32 rounded border border-slate-300 px-2 py-1 text-[13px]" disabled={approved} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex gap-2">
            {!approved && (
              <button className={btn} disabled={busy} onClick={() => void run(() => saveMisCommentaryAction(month, text), () => 'Commentary saved.')}>
                Save commentary
              </button>
            )}
            {!approved && commentaryStatus === 'DRAFT' && (
              <button className={btn} disabled={busy} onClick={() => void run(() => approveMisCommentaryAction(month, true), () => 'Approved.')}>
                Approve (Puja)
              </button>
            )}
            {approved && !locked && (
              <button className={btn} disabled={busy} onClick={() => void run(() => approveMisCommentaryAction(month, false))}>
                Reopen
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
