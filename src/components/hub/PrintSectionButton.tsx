'use client';

// Prints only one section of the page (user 05-12-2026: "Orders in hand" – print all orders). The section's id is
// put on <body data-print-only>; globals.css (@media print) then prints only the .print-section wrapper.
export function PrintSectionButton({ target, label = 'Print' }: { target: string; label?: string }) {
  return (
    <button
      type="button"
      className="rounded border border-slate-400 px-3 py-1 text-xs font-semibold print:hidden"
      onClick={() => {
        document.body.dataset.printOnly = target;
        const done = () => {
          delete document.body.dataset.printOnly;
          window.removeEventListener('afterprint', done);
        };
        window.addEventListener('afterprint', done);
        window.print();
      }}
    >
      {label}
    </button>
  );
}
