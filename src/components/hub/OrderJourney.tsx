import Link from 'next/link';
import type { ReactNode } from 'react';
import { STAGES, stepsDone } from '@/lib/ui/journey';
import { tr, type Lang } from '@/lib/ui/hub';
import { dayDate, daysTo, inrShort } from '@/lib/ui/format';
import { Card, Chip, RuleTag } from './ui';

/** Where each journey step's record lives on the order page (?tab= section key, OrderPage deep link). */
const STEP_TAB = ['quotation', 'quotation', 'po', 'receipt', 'production', 'galv', 'inspection', 'dispatch', 'billing', 'billing'];
const STEP_HREF = (id: number): string[] => STEP_TAB.map((t) => `/orders/${id}?tab=${t}`);

export interface JourneyFacts {
  id: number;
  status: string;
  due: string | null;
  /** Latest forecast completion over the order's lots (cockpit forecast). */
  expected: string | null;
  quotedMt: number | null;
  /** Executed MT (Tally invoices mapped to the order, Puja 06-12-2026). */
  dispatchedMt: number | null;
  /** Source of the executed figure + material out from the app dispatch entries (optional). */
  executed?: { label: string; invoices: number; value: number | null; outMt: number } | null;
  contractValue: number | null;
  billed: number | null;
  collected: number | null;
  /** Factory steps by kg (measuredSteps); null = by status. */
  measured?: Record<number, number> | null;
}

/** Expected completion date + days spare / late against the due date. Streamed on its own on the order page. */
export function JourneyExpected({ expected, due, lang }: { expected: string | null; due: string | null; lang: Lang }) {
  const spare = expected && due ? daysTo(due, new Date(expected)) : null;
  return (
    <>
      <span>{tr(lang, 'Expected completion', 'पूरा होने की तारीख़')}: <b>{expected ? dayDate(expected) : '–'}</b></span>
      {spare != null && (spare >= 0 ? <Chip s={spare <= 3 ? 'amber' : 'green'}>{spare} days spare</Chip> : <Chip s="red">{-spare} days late (forecast)</Chip>)}
      {!expected && <span className="small muted">Forecast needs the order's lots and output history.</span>}
    </>
  );
}

/** "Where this order is" (App Preview): 10 steps, % per step, expected completion vs due. Every step is a link. */
export function OrderJourney({ f, lang, money, extra, expectedSlot }: { f: JourneyFacts; lang: Lang; money: boolean; extra?: ReactNode; expectedSlot?: ReactNode }) {
  const done = stepsDone(f.status);
  const ratio = (a: number | null, b: number | null) => (a != null && b ? Math.max(0, Math.min(100, Math.round((100 * a) / b))) : null);
  const pct = (i: number): number | null => {
    // Fully dispatched / closed orders stay 100 %; until then the factory steps follow the kg.
    if (f.measured && done < 8 && f.measured[i] !== undefined) return f.measured[i];
    if (i < done) return 100;
    if (i > done) return 0;
    if (i === 7) return ratio(f.dispatchedMt, f.quotedMt);
    if (i === 8 && money) return ratio(f.billed, f.contractValue);
    if (i === 9 && money) return ratio(f.collected, f.billed);
    return null; // current step without a measurable part
  };
  const total = Math.round((STAGES.reduce((t, _, i) => t + (pct(i) ?? 0), 0) / STAGES.length));
  const href = STEP_HREF(f.id);
  return (
    <Card id="order-journey" title="Where this order is" right={<span className="small muted">Tap any step to open its record</span>} style={{ marginBottom: 14 }}>
      <div className="jtot">
        <span className="jbig">{total}%</span>
        <span className="small muted">{tr(lang, 'of this order is done', 'ऑर्डर पूरा हुआ')}</span>
      </div>
      <div className="jexp">
        <span>{tr(lang, 'Due', 'डेडलाइन')}: <b>{f.due ? dayDate(f.due) : '– no contract date'}</b></span>
        {expectedSlot ?? <JourneyExpected expected={f.expected} due={f.due} lang={lang} />}
      </div>
      <div className="journey">
        {STAGES.map((st, i) => {
          const p = pct(i);
          return (
            <Link key={st[0]} className={`jstep ${(f.measured && done < 8 && f.measured[i] !== undefined ? f.measured[i] >= 100 : i < done) ? 'on' : i === done ? 'now' : ''}`} href={href[i]} title={`${st[0]}: ${p ?? '–'}%`}>
              <span className="bar"><i style={{ width: `${p ?? (i === done ? 8 : 0)}%` }} /></span>
              <span className="jl">{tr(lang, st[0], st[1])}</span>
              <span className="jp">{p == null ? 'now' : `${p}%`}</span>
            </Link>
          );
        })}
      </div>
      {money && (
        <div className="grid tiles" id="ord-money" style={{ marginTop: 14, gridTemplateColumns: 'repeat(3,minmax(0,1fr))' }}>
          <div><div className="small muted">Billed</div><b className="num">{inrShort(f.billed)}</b></div>
          <div><div className="small muted">Collected</div><b className="num">{inrShort(f.collected)}</b></div>
          <div><div className="small muted">Outstanding</div><b className="num">{f.billed != null ? inrShort(f.billed - (f.collected ?? 0)) : '–'}</b></div>
        </div>
      )}
      {extra}
      {f.executed && (
        <p className="src-note">
          Executed {(f.dispatchedMt ?? 0).toFixed(1)} MT ({f.executed.label}{f.executed.invoices ? `, ${f.executed.invoices} invoice${f.executed.invoices === 1 ? '' : 's'}` : ''}{money && f.executed.value != null ? `, ${inrShort(f.executed.value)}` : ''}) · material out (app dispatch entries) {f.executed.outMt.toFixed(1)} MT
          {f.executed.outMt - (f.dispatchedMt ?? 0) > 0.5 && <> – <Link className="lnk" href="/dispatch/unbilled">more out than billed, see Unbilled dispatch</Link></>}
        </p>
      )}
      <p className="src-note">Money from the finance module (Tally T01 / T09, same as Money and Management review). <RuleTag n={45} /></p>
    </Card>
  );
}
