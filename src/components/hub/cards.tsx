/** Cards shared by several screens (App Preview). Server components; each takes already-loaded rows. */
import type { LabInstrumentView } from '@/modules/factory/server/lab';
import { tr, type Lang } from '@/lib/ui/hub';
import { shortDate } from '@/lib/ui/format';
import { Card, Chip, Tbl, Lnk, RuleTag, Empty, type Status } from './ui';
import Link from 'next/link';

const CAL: Record<string, [Status, string]> = {
  OK: ['green', 'In calibration'],
  DUE_SOON: ['amber', 'Due soon'],
  OVERDUE: ['red', 'Overdue · blocked'],
  NO_DATE: ['grey', 'No date entered'],
};

/** Instruments and calibration (F-09): overdue = red and blocks the ITR, F-13 and client ITC. */
export function InstrumentsCard({ rows, lang }: { rows: LabInstrumentView[]; lang: Lang }) {
  const act = rows.filter((r) => r.active);
  return (
    <Card id="calib" title={tr(lang, 'Instruments and calibration (F-09)', 'औज़ार और कैलिब्रेशन')} right={<><Chip s={act.some((r) => r.trigger.state === 'OVERDUE') ? 'red' : 'green'}>{act.filter((r) => r.trigger.state === 'OVERDUE').length} overdue</Chip><RuleTag n={22} /></>}>
      {act.length ? (
        <Tbl
          head={['ID', tr(lang, 'Instrument', 'औज़ार'), tr(lang, 'Last calibrated', 'पिछला'), tr(lang, 'Due', 'अगला'), tr(lang, 'Certificate', 'सर्टिफ़िकेट'), tr(lang, 'Status', 'स्थिति')]}
          rows={act.map((r) => {
            const c = CAL[r.trigger.state] ?? CAL.NO_DATE;
            return [
              <span key="i" className="mono">{r.instrumentNo}</span>,
              `${r.name}${r.typeLabel ? ` · ${r.typeLabel}` : ''}`,
              shortDate(r.calibrationDate),
              r.trigger.state === 'OVERDUE' ? <b key="d" style={{ color: 'var(--bad)' }}>{shortDate(r.dueDate)}</b> : shortDate(r.dueDate),
              r.certName ? <Lnk key="c" href="/quality/lab">{r.certName}</Lnk> : <span key="c" className="small muted">not attached</span>,
              <Chip key="s" s={c[0]}>{c[1]}{r.trigger.daysLeft != null && r.trigger.state === 'DUE_SOON' ? ` · ${r.trigger.daysLeft} d` : ''}</Chip>,
            ];
          })}
        />
      ) : (
        <Empty icon="qc" title="No lab instruments yet." text="Until instruments are entered, every test stays TO BE ARRANGED and no ITC, ITR or F-13 is issued." action={<Link className="secondary" href="/quality/lab">Add the first one (Puja approves) →</Link>} />
      )}
      <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'An overdue instrument cannot be picked for any check, and the ITR, F-13 and client ITC stay blocked until it is recalibrated.', 'कैलिब्रेशन ख़त्म हो तो औज़ार किसी जाँच में नहीं चुना जा सकता।')}</p>
    </Card>
  );
}
