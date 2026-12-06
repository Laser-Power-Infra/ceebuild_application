import Link from 'next/link';
import type { AuthUser } from '@/lib/auth/server';
import { drawingsToValidate } from '@/modules/drawingValidation/server/service';

const dmy = (d: string | null) => (d ? d.split('-').reverse().join('-') : '–');

/**
 * "Drawings to validate" at the top of Factory and QC (Puja 06-12-2026): one count with the earliest due date, not an
 * override item per mark. Opens the sheet-wise list. Nothing to validate = nothing shown; a failed read says so.
 */
export async function ToValidateStrip({ user }: { user: AuthUser | null }) {
  if (!user) return null;
  const s = await drawingsToValidate(user).catch((e) => {
    console.error('[to validate strip]', e);
    return null;
  });
  if (s && !s.marks) return null;
  const overdue = !!s?.due && s.due < new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return (
    <Link
      href="/factory/drawing-validation"
      className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm"
      style={{ borderColor: overdue ? '#fca5a5' : '#fcd34d', background: overdue ? '#fef2f2' : '#fffbeb', color: '#1f2937' }}
    >
      <b>Drawings to validate: {s ? s.marks : '–'}</b>
      {s ? (
        <span className="text-xs">
          on {s.sheets} approved sheet(s) of {s.orders} order(s) · {s.ready} ready to validate sheet-wise · due <b style={{ color: overdue ? '#b91c1c' : undefined }}>{dmy(s.due)}</b>
        </span>
      ) : (
        <span className="text-xs">count not loaded – open the list</span>
      )}
      <span className="ml-auto text-xs font-semibold">Open →</span>
    </Link>
  );
}
