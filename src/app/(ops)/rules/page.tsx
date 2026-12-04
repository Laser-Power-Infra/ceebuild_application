import { RULES, type RuleStatus } from '@/lib/ui/rules';
import { Screen, PageHead, Chip, Tbl, type Status } from '@/components/hub/ui';

export const metadata = { title: 'Rule book · Ceebuild' };

const RS: Record<RuleStatus, Status> = { Done: 'green', Built: 'green', Partly: 'amber', 'Not checked': 'grey', 'Not done': 'red' };

/** Rule book (App Preview): every rule the finished app must follow, with its status in the live app. */
export default function Page() {
  const count = (s: RuleStatus) => RULES.filter((r) => r[2] === s).length;
  return (
    <Screen>
      <PageHead eyebrow={`Rule book · ${RULES.length - 1} rules + rule zero`} title="What the finished app must do" />
      <div className="pill-row" style={{ marginBottom: 12 }}>
        {(['Done', 'Built', 'Partly', 'Not checked', 'Not done'] as RuleStatus[]).map((s) => <Chip key={s} s={RS[s]}>{count(s)} {s.toLowerCase()}</Chip>)}
      </div>
      <div id="rules-table">
        <Tbl
          head={['#', 'Rule', 'Live app today']}
          rows={RULES.slice().sort((a, b) => a[0] - b[0]).map((r) => [<span key="n" className="mono" id={`rule-${r[0]}`}>R{r[0]}</span>, r[1], <Chip key="s" s={RS[r[2]]}>{r[2]}</Chip>])}
        />
      </div>
      <p className="src-note">Done = seen working. Built = screen there, not yet tested with real data. Tap an R-tag on any screen to jump here.</p>
    </Screen>
  );
}
