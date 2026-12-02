import type { ReactNode } from 'react';
import { TONE_BADGE, toneOf, type Tone } from '@/lib/ui/templateF';

/** Status badge in the template colours: ok green, due amber, overdue / blocked red, info blue (tone from the text unless given). */
export function StatusPill({ status, tone, children }: { status: string; tone?: Tone; children?: ReactNode }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE_BADGE[tone ?? toneOf(status)]}`}>{children ?? status}</span>;
}
