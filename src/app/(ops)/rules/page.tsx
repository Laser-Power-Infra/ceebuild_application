import { MERGED_INTO, RULES, type RuleStatus } from '@/lib/ui/rules';
import { Screen, PageHead, Chip, Tbl, type Status } from '@/components/hub/ui';

export const metadata = { title: 'Rule book · Ceebuild' };

const RS: Record<RuleStatus, Status> = { Done: 'green', Built: 'green', Partly: 'amber', 'Not checked': 'grey', 'Not done': 'red' };

/**
 * Rule book (App Preview): every rule the finished app must follow, with its status in the live app and where it is
 * built, or what is still pending (Puja 06-12-2026: "rule book shows a lot of incomplete and pending stuff – update").
 */
export default function Page() {
  const count = (s: RuleStatus) => RULES.filter((r) => r[2] === s).length;
  const shownStatus = (['Done', 'Built', 'Partly', 'Not checked', 'Not done'] as RuleStatus[]).filter((s) => count(s) > 0);
  return (
    <Screen>
      <PageHead eyebrow={`Rule book · ${RULES.length - 1} rules + rule zero`} title="What the finished app must do" />
      <div className="pill-row" style={{ marginBottom: 12 }}>
        {shownStatus.map((s) => <Chip key={s} s={RS[s]}>{count(s)} {s.toLowerCase()}</Chip>)}
      </div>
      <div id="rules-table">
        <Tbl
          head={['#', 'Rule', 'Live app today', 'Where built / what is pending']}
          rows={RULES.slice().sort((a, b) => a[0] - b[0]).map((r) => [
            <span key="n" className="mono" id={`rule-${r[0]}`}>
              R{r[0]}
              {Object.entries(MERGED_INTO).filter(([, k]) => k === r[0]).map(([o]) => (
                <span key={o} id={`rule-${o}`} className="small muted" style={{ display: 'block' }}>+R{o}</span>
              ))}
            </span>,
            r[1],
            <Chip key="s" s={RS[r[2]]}>{r[2]}</Chip>,
            <span key="w" className="small muted">{r[3] ?? '–'}</span>,
          ])}
        />
      </div>
      <p className="src-note">Done = built and wired (page and logic), with where to find it. Partly / Not done = the note says what is still pending. Checked against the code 06-12-2026. Tap an R-tag on any screen to jump here. Rules of the same topic were merged on 21-12-2026: a merged number (+R…) opens the rule that now holds its text, marked [R…].</p>
    </Screen>
  );
}
