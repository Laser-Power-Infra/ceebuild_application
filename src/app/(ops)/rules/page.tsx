import Link from 'next/link';
import { MERGED_INTO, RULES, RULE_IN_CODE, RULE_PAGES, type RuleStatus } from '@/lib/ui/rules';
import { RAIL_SECTIONS } from '@/lib/ui/hubNav';
import { Screen, PageHead, Chip, Tbl, Lnk, type Status } from '@/components/hub/ui';

export const metadata = { title: 'Rule book · Ceebuild' };

const RS: Record<RuleStatus, Status> = { Done: 'green', Built: 'green', Partly: 'amber', 'Not checked': 'grey', 'Not done': 'red' };

/** Heads of the left panel, plus the rules that hold on every page. */
const HEADS: [key: string, en: string][] = [['all', 'Every page'], ...RAIL_SECTIONS.map((s): [string, string] => [s.key, s.en])];
const headEn = (k: string) => HEADS.find((h) => h[0] === k)?.[1] ?? k;
/** Rule no. -> its page (order = menu order, so the list reads page by page). */
const PAGE_OF = new Map(RULE_PAGES.flatMap(([head, page, href, rules], order) => rules.map((n): [number, { head: string; page: string; href: string | null; order: number }] => [n, { head, page, href, order }])));
/** Main rules: everything not marked "in code" (built screens, one-time jobs, case detail of a main rule). */
const MAIN = RULES.filter((r) => !(r[0] in RULE_IN_CODE));
const IN_CODE = RULES.filter((r) => r[0] in RULE_IN_CODE);

/** One rule line: its main line, the rest (case detail, same-topic merged rules) under "Details". */
function RuleLine({ own, extra }: { own: string; extra: string }) {
  // A long rule: its title ends where the bracket with the date / the quote starts, else at the colon.
  const at = own.length <= 300 ? [] : [own.indexOf(' (Puja', 8), own.indexOf(' (', 25), own.indexOf(':', 40)].filter((i) => i >= 0);
  const head = at.length ? own.slice(0, Math.min(...at)) : own;
  const rest = (own.slice(head.length) + extra).replace(/^ · /, '').trim();
  if (!rest) return <>{head}</>;
  return (
    <>
      {head}
      <details><summary className="small muted">Details</summary><span className="small">{rest}</span></details>
    </>
  );
}

const MERGED_SEG = / · MERGED \(rule book clean-up [^)]*?, same (topic|page|channel)\): \[R(\d+)\] /;
/**
 * A rule with the rules merged into it. Same-topic merges stay under "Details"; rules merged because they sit on the
 * same page / use the same channel each keep their own line (R<n> · main line), so no main logic leaves the list.
 */
function RuleText({ text }: { text: string }) {
  const a = text.split(MERGED_SEG); // own, then (kind, no., text) per merged rule, in the order they were merged
  const parts: { n: string | null; own: string; extra: string }[] = [{ n: null, own: a[0], extra: '' }];
  for (let i = 1; i < a.length; i += 3) {
    if (a[i] === 'topic') parts[parts.length - 1].extra += ` · [R${a[i + 1]}] ${a[i + 2]}`;
    else parts.push({ n: a[i + 1], own: a[i + 2], extra: '' });
  }
  return (
    <>
      {parts.map((x, i) => (
        <div key={i} style={i ? { marginTop: 6 } : undefined}>
          {x.n && <span className="mono muted">R{x.n} · </span>}
          <RuleLine own={x.own} extra={x.extra} />
        </div>
      ))}
    </>
  );
}

/**
 * Rule book (App Preview): every rule the finished app must follow, with its status in the live app and where it is
 * built, or what is still pending (Puja 06-12-2026: "rule book shows a lot of incomplete and pending stuff – update").
 * 21-12-2026: only the main rules are listed, page by page; ?tab=<head> shows one menu head, ?tab=code the rules that
 * are built and not kept as main rules. Without a tab every main rule is listed, so an R-tag link (/rules#rule-N)
 * always finds its row (tests/rulePages.test.ts).
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const sp = await searchParams;
  const code = sp.tab === 'code';
  const tab = code ? null : HEADS.find((h) => h[0] === sp.tab)?.[0] ?? null;
  const count = (s: RuleStatus) => MAIN.filter((r) => r[2] === s).length;
  const shownStatus = (['Done', 'Built', 'Partly', 'Not checked', 'Not done'] as RuleStatus[]).filter((s) => count(s) > 0);
  const inHead = (k: string) => MAIN.filter((r) => PAGE_OF.get(r[0])?.head === k);
  const order = (n: number) => PAGE_OF.get(n)?.order ?? RULE_PAGES.length;
  const shown = (code ? IN_CODE : tab ? inHead(tab) : MAIN).slice().sort((a, b) => order(a[0]) - order(b[0]) || a[0] - b[0]);
  const why = (n: number) => {
    const w = RULE_IN_CODE[n];
    return w === 'screen' ? 'Screen built' : w === 'job' ? 'One-time job / one-order correction' : <Link className="lnk" href={`/rules#rule-${w}`}>Detail of R{w}</Link>;
  };
  return (
    <Screen>
      <PageHead eyebrow={`Rule book · ${MAIN.length - 1} main rules + rule zero · ${IN_CODE.length} in code`} title="What the finished app must do" />
      <div className="pill-row" style={{ marginBottom: 12 }}>
        {shownStatus.map((s) => <Chip key={s} s={RS[s]}>{count(s)} {s.toLowerCase()}</Chip>)}
      </div>
      <div className="pill-row" role="tablist" style={{ marginBottom: 12 }}>
        <Link className={`chip s-${tab || code ? 'grey' : 'green'}`} role="tab" aria-selected={!tab && !code} href="/rules">Main rules · {MAIN.length}</Link>
        {HEADS.map(([k, en]) => (
          <Link key={k} className={`chip s-${tab === k ? 'green' : 'grey'}`} role="tab" aria-selected={tab === k} href={`/rules?tab=${k}`}>{en} · {inHead(k).length}</Link>
        ))}
        <Link className={`chip s-${code ? 'green' : 'grey'}`} role="tab" aria-selected={code} href="/rules?tab=code">In code – not kept as rules · {IN_CODE.length}</Link>
      </div>
      <div id="rules-table">
        <Tbl
          head={['Page', '#', 'Rule', code ? 'Why not a main rule' : 'Live app today', 'Where built / what is pending']}
          rows={shown.map((r) => {
            const p = PAGE_OF.get(r[0]);
            return [
              p ? <span key="p" className="small">{tab ? null : <span className="muted">{headEn(p.head)} › </span>}<Lnk href={p.href}>{p.page}</Lnk></span> : '–',
              <span key="n" className="mono" id={`rule-${r[0]}`}>
                R{r[0]}
                {Object.entries(MERGED_INTO).filter(([, k]) => k === r[0]).map(([o]) => (
                  <span key={o} id={`rule-${o}`} className="small muted" style={{ display: 'block' }}>+R{o}</span>
                ))}
              </span>,
              <RuleText key="t" text={r[1]} />,
              code ? <span key="s" className="small">{why(r[0])}</span> : <Chip key="s" s={RS[r[2]]}>{r[2]}</Chip>,
              <span key="w" className="small muted">{r[3] ?? '–'}</span>,
            ];
          })}
        />
      </div>
      <p className="src-note">Only the main rules are listed, page by page in the order of the left panel; the built rules of a page are one row and its pending rules another, each merged rule on its own line (R… ·); "Details" under a line opens its case detail and same-topic rules. Rules that are built and are only a screen, a one-time job or the case detail of a main rule are under "In code" – nothing is deleted. A rule that is Partly / Not done is always a main rule: it is still work to do. Done = built and wired (page and logic), with where to find it; status checked against the code 06-12-2026. Tap an R-tag on any screen to jump here. A merged number (+R…) opens the rule that now holds its text, marked [R…].</p>
    </Screen>
  );
}
