'use client';

import { useEffect, useState } from 'react';
import { orderRepositoryAction } from '@/app/actions/orders';
import type { RepoDoc, RepoFolder, RepoNode } from '@/lib/orders/docRepository';

type View = Extract<Awaited<ReturnType<typeof orderRepositoryAction>>, { success: true }>['data'];

const dmy = (s: string | null) => (s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : '');

/**
 * Order → Documents → All documents (Puja 05-12-2026): one tile per folder (same 11 folders as the order's Drive
 * folder) with its count; a tile opens its nested sub-folders (drawing no. › revision, call › MICC …). Superseded
 * revisions are grey and can be hidden. Files open from where the app keeps them – nothing is copied.
 */
export function RepositoryTab({ orderId }: { orderId: number }) {
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [hideOld, setHideOld] = useState(false);

  useEffect(() => {
    void orderRepositoryAction(orderId).then((r) => (r.success ? setV(r.data) : setErr(r.error)));
  }, [orderId]);

  if (err) return <p className="py-4 text-sm text-rose-700">{err}</p>;
  if (!v) return <p className="py-4 text-sm text-slate-500">Loading documents…</p>;
  const folder = v.folders.find((f) => f.key === open) ?? null;

  return (
    <div className="flex flex-col gap-3 py-3">
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
        <span>
          <b>{v.total}</b> document(s) in {v.folders.filter((f) => f.count).length} of {v.folders.length} folders
        </span>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={hideOld} onChange={(e) => setHideOld(e.target.checked)} /> Hide superseded revisions
        </label>
        {v.missing.length > 0 && <span className="text-amber-700">Not read: {v.missing.join(', ')}</span>}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {v.folders.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setOpen(open === f.key ? null : f.key)}
            aria-expanded={open === f.key}
            className={`rounded-xl border px-3 py-2 text-left shadow-sm transition ${open === f.key ? 'border-blue-500 bg-blue-50' : f.count ? 'border-slate-200 bg-white hover:border-blue-300' : 'border-dashed border-slate-200 bg-slate-50 text-slate-400'}`}
          >
            <div className="text-lg" aria-hidden>
              {open === f.key ? '📂' : '📁'}
            </div>
            <div className="text-xs font-semibold leading-tight">{f.name}</div>
            <div className="mt-1 text-[11px] text-slate-500">
              {f.count} file(s){f.latest ? ` · latest ${dmy(f.latest)}` : ''}
            </div>
          </button>
        ))}
      </div>
      {folder && <FolderView folder={folder} hideOld={hideOld} />}
    </div>
  );
}

function FolderView({ folder, hideOld }: { folder: RepoFolder; hideOld: boolean }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-3">
      <h3 className="mb-2 text-sm font-semibold">📂 {folder.name}</h3>
      {folder.count === 0 ? <p className="text-xs text-slate-500">Nothing in this folder yet.</p> : <NodeView node={folder.root} hideOld={hideOld} depth={0} />}
    </section>
  );
}

function NodeView({ node, hideOld, depth }: { node: RepoNode; hideOld: boolean; depth: number }) {
  const docs = hideOld ? node.docs.filter((d) => d.status !== 'SUPERSEDED') : node.docs;
  return (
    <div className={depth ? 'ml-4 border-l border-slate-200 pl-3' : ''}>
      {docs.length > 0 && (
        <ul className="mb-1">
          {docs.map((d) => (
            <DocRow key={`${d.src}-${d.id}-${d.title}`} d={d} />
          ))}
        </ul>
      )}
      {node.children.map((c) => (
        <details key={c.name} open={depth < 1} className="mb-1">
          <summary className="cursor-pointer select-none text-xs font-semibold text-slate-700">
            📁 {c.name} <span className="font-normal text-slate-400">({c.count})</span>
          </summary>
          <NodeView node={c} hideOld={hideOld} depth={depth + 1} />
        </details>
      ))}
    </div>
  );
}

function DocRow({ d }: { d: RepoDoc }) {
  const old = d.status === 'SUPERSEDED';
  return (
    <li className={`flex flex-wrap items-baseline gap-2 py-0.5 text-xs ${old ? 'text-slate-400' : ''}`}>
      <span aria-hidden>{d.external ? '✉️' : '📄'}</span>
      <a href={d.href} target="_blank" rel="noreferrer" className={`underline ${old ? 'text-slate-400 line-through' : 'text-blue-700'}`}>
        {d.title}
      </a>
      {d.date && <span className="text-slate-400">{dmy(d.date)}</span>}
      {old && <span className="rounded bg-slate-100 px-1 text-[10px] text-slate-500">Superseded</span>}
      {d.status && !old && !['CURRENT', 'APPROVED'].includes(d.status) && <span className="rounded bg-slate-100 px-1 text-[10px] text-slate-600">{d.status}</span>}
    </li>
  );
}
