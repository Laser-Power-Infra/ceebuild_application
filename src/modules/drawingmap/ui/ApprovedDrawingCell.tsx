'use client';

import { DrawingLink } from './DrawingLink';

export interface ApprovedCellData {
  drawingNo: string | null;
  revision: string | null;
  ref: string | null;
  href: string | null;
  state: 'AVAILABLE' | 'AWAITING_FILE' | 'MISSING';
}

/**
 * "Approved drawing" link next to a production drawing (Puja 01-12-2026, message 7): drawing no., revision and
 * approval reference; red "Approved drawing not available" when the Drawing No. has no approved sheet.
 */
export function ApprovedDrawingCell({ a, compact }: { a: ApprovedCellData | null; compact?: boolean }) {
  if (!a || a.state !== 'AVAILABLE' || !a.href)
    return (
      <span className="font-semibold text-rose-700" title={a?.state === 'AWAITING_FILE' ? `In the approved drawing master (rev ${a.revision ?? '-'}${a.ref ? `, ${a.ref}` : ''}); the approved sheet is not uploaded yet.` : 'No approved drawing for this Drawing No.'}>
        Approved drawing not available{a?.drawingNo ? ` (${a.drawingNo})` : ''}
      </span>
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <DrawingLink href={a.href} title="Approved drawing (latest approved revision)">
        Approved drawing {a.drawingNo} r{a.revision ?? '0'}
      </DrawingLink>
      {!compact && a.ref && <span className="text-slate-500">({a.ref})</span>}
    </span>
  );
}
