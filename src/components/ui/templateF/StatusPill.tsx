import type { ReactNode } from 'react';
import { TONE_BADGE, toneOf, type Tone } from '@/lib/ui/templateF';

/** Status badge in the template colours: ok green, due amber, overdue / blocked red, info blue (tone from the text unless given). */
export function StatusPill({ status, tone, children }: { status: string; tone?: Tone; children?: ReactNode }) {
  return <span className={`inline-flex items-center gap-[5px] whitespace-nowrap rounded-full px-[9px] py-0.5 text-[0.76rem] font-bold before:h-[7px] before:w-[7px] before:rounded-full before:bg-current before:content-[''] ${TONE_BADGE[tone ?? toneOf(status)]}`}>{children ?? status}</span>;
}
