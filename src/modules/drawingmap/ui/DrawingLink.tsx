'use client';

import type { ReactNode } from 'react';
import { FileText } from 'lucide-react';
import { latestLink, type DrawingLinkKind } from '@/lib/drawingmap/links';

/** Clickable in-app drawing link (opens the latest revision in a new tab; signed-in users only). */
export function DrawingLink({ href, children, title, muted }: { href: string; children: ReactNode; title?: string; muted?: boolean }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={title ?? 'Open the drawing (latest revision)'}
      className={`inline-flex items-center gap-1 hover:underline ${muted ? 'text-slate-500' : 'text-blue-700'}`}
    >
      <FileText className="h-3 w-3 shrink-0" aria-hidden />
      {children}
    </a>
  );
}

/** Link by drawing no. (job cards, indent lines): the route serves the latest uploaded revision, or says none is uploaded. */
export function DrawingNoLink({ kind = 'APPROVED', drawingNo, sheet, orderId, children }: { kind?: DrawingLinkKind; drawingNo: string | null | undefined; sheet?: string | null; orderId?: number | null; children?: ReactNode }) {
  if (!drawingNo) return <span className="text-slate-400">–</span>;
  return <DrawingLink href={latestLink(kind, drawingNo, { sheet, orderId })}>{children ?? drawingNo}</DrawingLink>;
}
