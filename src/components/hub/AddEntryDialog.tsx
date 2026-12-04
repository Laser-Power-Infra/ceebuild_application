'use client';

import { useRef, type ReactNode } from 'react';

/**
 * "+ Add entry" pop-up (user 04-12-2026): every Production entry sub-screen opens its entry form in a pop-up.
 * Native <dialog>: Esc or ✕ closes it; a form submit inside navigates (server action) and the page reloads.
 */
export function AddEntryDialog({ title, label = '+ Add entry', children, className }: { title: string; label?: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className={className ?? 'rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow'} onClick={() => ref.current?.showModal()}>
        {label}
      </button>
      <dialog ref={ref} className="w-[min(720px,95vw)] rounded-xl p-0 shadow-2xl backdrop:bg-black/40" onClick={(e) => e.target === ref.current && ref.current?.close()}>
        <div className="flex items-center gap-2 border-b bg-slate-50 px-4 py-3">
          <b className="mr-auto text-base">{title}</b>
          <button type="button" className="rounded px-2 text-lg leading-none text-slate-600 hover:bg-slate-200" aria-label="Close" onClick={() => ref.current?.close()}>✕</button>
        </div>
        <div className="max-h-[75vh] overflow-auto p-4">{children}</div>
      </dialog>
    </>
  );
}
