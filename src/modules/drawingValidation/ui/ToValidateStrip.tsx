import Link from 'next/link';
import type { AuthUser } from '@/lib/auth/server';
import { drawingsToValidate } from '@/modules/drawingValidation/server/service';
import { ownSheetText } from '@/lib/drawingValidation/sheet';

const dmy = (d: string | null) => (d ? d.split('-').reverse().join('-') : '–');

/**
 * "Drawings to validate" at the top of Factory, QC and Section release step 2 (Puja 06-12-2026, Fix 24): one count
 * (to validate · not mapped) with the earliest order delivery due, not an override item per mark. Opens the sheet-wise list. Nothing to validate = nothing shown; a failed read says so.
 */
export async function ToValidateStrip({ user }: { user: AuthUser | null }) {
  if (!user) return null;
  const s = await drawingsToValidate(user).catch((e) => {
    console.error('[to validate strip]', e);
    return null;
  });
  if (s && !s.marks && !s.notMapped) return null;
  const overdue = !!s?.due && s.due < new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return (
    <Link
      href="/factory/section-release?step=drawings"
      className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm"
      style={{ borderColor: overdue ? '#fca5a5' : '#fcd34d', background: overdue ? '#fef2f2' : '#fffbeb', color: '#1f2937' }}
    >
      <b>Drawings to validate: {s ? s.marks : '–'}{s ? ` · not mapped: ${s.notMapped ?? 0}` : ''}{s?.ownSheetAwaited ? ` · ${ownSheetText(s)}` : ''}</b>
      {s ? (
        <span className="text-xs">
          due <b style={{ color: overdue ? '#b91c1c' : undefined }}>{dmy(s.due)}</b> (earliest order delivery) · {s.ready} ready to validate sheet-wise on {s.sheets} approved sheet(s) of {s.orders} order(s)
        </span>
      ) : (
        <span className="text-xs">count not loaded – open the list</span>
      )}
      <span className="ml-auto text-xs font-semibold">Open →</span>
    </Link>
  );
}
