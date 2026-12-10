'use client';

import { useEffect, useState } from 'react';
import { FileStack } from 'lucide-react';
import { annexLinkStateAction } from '@/app/actions/assembly';

type State = { ads: number; toValidate: number; href: string; partsHref: string; title: string };

/**
 * "Assembly & part drawing annexure – <PO>" (rule 217, Puja 10-12-2026): ONE PDF with AD-00, every assembly drawing and
 * the per-mark part drawings (latest revisions, built when opened). Shown on PO documents, Drawings & mapping and Part &
 * approved drawings.
 */
export function AnnexLink({ orderId, compact = false }: { orderId: number; compact?: boolean }) {
  const [s, setS] = useState<State | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    void annexLinkStateAction(orderId).then((r) => {
      if (!live) return;
      if (r.success) setS(r.data);
      else setErr(r.error);
    });
    return () => {
      live = false;
    };
  }, [orderId]);
  if (err) return null;
  if (!s) return <span className="text-[11px] text-slate-400">Annexure…</span>;
  if (!s.ads)
    return (
      <span className="text-[11px] text-slate-500" title="Order › Drawings & mapping › Item-wise assembly drawings › Generate (or Admin › Maintenance ASSEMBLY_ANNEX_1012)">
        Assembly drawing annexure: not made yet
      </span>
    );
  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 ${compact ? 'text-[11px]' : 'text-xs'}`}>
      <FileStack className="h-3.5 w-3.5 text-slate-500" />
      <a href={s.partsHref} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 underline" title="AD-00 + every assembly drawing + every per-mark part drawing in mark order (latest revisions)">
        {s.title}
      </a>
      <a href={s.href} target="_blank" rel="noreferrer" className="text-blue-700 underline" title="AD-00 + assembly drawings only">
        (assembly drawings only)
      </a>
      {s.toValidate > 0 && <span className="rounded bg-amber-100 px-1 text-[10px] font-semibold text-amber-800">{s.toValidate} DRAFT – to validate</span>}
    </span>
  );
}
