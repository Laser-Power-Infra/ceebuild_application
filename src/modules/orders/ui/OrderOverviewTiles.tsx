'use client';

import { useEffect, useState } from 'react';
import { can } from '@/lib/auth/permissions';
import { orderExecutionPlanAction, orderLdAction } from '@/app/actions/orderExec';
import { orderRegisterAction } from '@/app/actions/approvals';
import { TemplateTiles } from '@/components/ui/template/TemplateTiles';
import { dueTone, type TileDef } from '@/lib/ui/template';
import { orderProgress } from '@/lib/ui/officeTemplates';
import { CompletionDateHistory } from '@/modules/cockpit/ui/CompletionDateHistory';

const dmy = (d: string | null | undefined) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : '–');

/**
 * ORD-01 Overview (UI templates rev 1): progress % with MT, expected completion date, LD exposure and
 * the approval register (documents pending client approval). Clicking a tile opens its sub-section.
 */
export function OrderOverviewTiles({
  orderId,
  role,
  quotedMt,
  bomMt,
  dispatchedMt,
  onOpen,
}: {
  orderId: number;
  role: string;
  quotedMt: number | null;
  bomMt: number | null;
  dispatchedMt: number | null;
  onOpen: (section: string) => void;
}) {
  const money = can(role, 'money.view');
  const [plan, setPlan] = useState<{ forecast: { forecast: string; due: string | null; slipDays: number | null } | null; producedKg: number | null } | null>(null);
  const [ld, setLd] = useState<{ amount: number | null; status: string; note: string } | null>(null);
  const [reg, setReg] = useState<{ pending: number; overdue: number } | null>(null);

  useEffect(() => {
    void orderExecutionPlanAction(orderId).then((r) => r.success && setPlan({ forecast: r.data.forecast, producedKg: r.data.kg.cut }));
    void orderRegisterAction(orderId).then((r) => r.success && setReg({ pending: r.data.rows.filter((x) => x.status === 'Sent').length, overdue: r.data.overdue }));
    if (money) void orderLdAction(orderId).then((r) => r.success && setLd({ amount: r.data.exposure.amount, status: r.data.exposure.status, note: r.data.exposure.note }));
  }, [orderId, money]);

  const prog = orderProgress({ quotedMt, bomMt, dispatchedMt, producedMt: plan?.producedKg ? plan.producedKg / 1000 : null });
  const fc = plan?.forecast ?? null;
  const tiles: TileDef[] = [
    {
      key: 'execplan',
      label: 'Progress',
      value: prog.pct === null ? null : `${prog.pct} %`,
      sub: `${prog.doneMt.toFixed(1)} of ${prog.totalMt === null ? '–' : prog.totalMt.toFixed(1)} MT ${prog.basis}`,
      tone: prog.pct === null ? 'grey' : prog.pct >= 100 ? 'green' : 'blue',
    },
    {
      key: 'inspplan',
      label: 'Expected completion',
      value: fc ? dmy(fc.forecast) : null,
      sub: fc ? `due ${dmy(fc.due)}${fc.slipDays && fc.slipDays > 0 ? ` · ${fc.slipDays} d late` : ''}` : 'not forecast yet',
      tone: fc?.due ? (fc.forecast > fc.due ? 'red' : dueTone(fc.due, fc.forecast, 3) === 'amber' ? 'amber' : 'green') : 'grey',
    },
    ...(money
      ? [
          {
            key: 'ldcredit',
            label: 'LD exposure',
            rs: ld?.amount ?? null,
            value: ld && ld.amount === null && ld.status === 'ON_TIME' ? 'On time' : null,
            sub: ld ? ld.note : 'loading…',
            tone: (ld?.status === 'DELAYED' ? 'red' : ld?.status === 'AT_RISK' ? 'amber' : ld?.status === 'ON_TIME' ? 'green' : 'grey') as TileDef['tone'],
          } satisfies TileDef,
        ]
      : []),
    {
      key: 'approvals',
      label: 'Approval register',
      count: reg?.pending ?? null,
      sub: reg ? `docs pending client approval${reg.overdue ? ` · ${reg.overdue} over 3 working days` : ''}` : 'loading…',
      tone: reg ? (reg.overdue ? 'red' : reg.pending ? 'amber' : 'green') : 'grey',
    },
  ];
  return (
    <>
      <TemplateTiles tiles={tiles} money={money} onSelect={(k) => k && onOpen(k)} />
      {/* Expected completion date history + revised date told to the client (GAPS_m14 WP1). */}
      <CompletionDateHistory orderId={orderId} role={role} />
    </>
  );
}
