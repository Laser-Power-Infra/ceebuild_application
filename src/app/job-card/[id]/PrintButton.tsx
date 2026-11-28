'use client';

export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="rounded border border-slate-400 px-3 py-1 text-xs font-semibold">
      Print
    </button>
  );
}
