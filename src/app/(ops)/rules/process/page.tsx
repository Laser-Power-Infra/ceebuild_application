import Link from 'next/link';
import { RULES, RULE_IN_CODE, type RuleStatus } from '@/lib/ui/rules';
import { PROCESSES, PROCESS_OF, RULE_LINKS, receives, rulesOfProcess } from '@/lib/ui/ruleProcess';
import { Screen, PageHead, Card, Chip, Lnk, Tbl, type Status } from '@/components/hub/ui';

export const metadata = { title: 'Rule book by process · Ceebuild' };

const RS: Record<RuleStatus, Status> = { Done: 'green', Built: 'green', Partly: 'amber', 'Not checked': 'grey', 'Not done': 'red' };
const BY_NO = new Map(RULES.map((r) => [r[0], r]));
const TITLE = new Map(PROCESSES.map((p) => [p.id, p.title]));

/** Main line of a rule: up to its first bracket / merged text; the full text stays in the Rule book. */
function mainLine(text: string): string {
  const own = text.split(' · MERGED (')[0];
  if (own.length <= 220) return own;
  const at = [own.indexOf(' (Puja', 8), own.indexOf(': ', 40), own.indexOf('. ', 40)].filter((i) => i > 0);
  const cut = at.length ? Math.min(...at) : 220;
  return own.slice(0, Math.min(cut, 220));
}

const procHref = (id: string, rule?: number) => `/rules/process?p=${id}${rule === undefined ? '' : `#r-${rule}`}`;

/**
 * Rule book by process (Puja 23-12-2026): one process at a time – what comes in, its rules page by page, what goes out –
 * each linked to the process before / after it and each rule to the rules it depends on. Text and status come from the
 * Rule book (src/lib/ui/rules.ts); nothing is typed twice.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const sp = await searchParams;
  const at = Math.max(0, PROCESSES.findIndex((p) => p.id === sp.p));
  const proc = PROCESSES[at];
  const isMain = (n: number) => !(n in RULE_IN_CODE);
  const groups = rulesOfProcess(proc);
  const count = (id: string) => rulesOfProcess(PROCESSES.find((p) => p.id === id)!).reduce((t, g) => t + g.rules.filter(isMain).length, 0);
  const rows = groups.flatMap((g) => g.rules.filter(isMain).map((n) => ({ ...g, n })));
  const inCode = groups.flatMap((g) => g.rules.filter((n) => !isMain(n)));
  const prev = PROCESSES[at - 1];
  const next = PROCESSES[at + 1];
  return (
    <Screen>
      <PageHead eyebrow={`Rule book by process · ${PROCESSES.length} processes`} title={`${at + 1}. ${proc.title}`} />
      <div className="pill-row" role="tablist" style={{ marginBottom: 12 }}>
        {PROCESSES.map((p, i) => (
          <Link key={p.id} className={`chip s-${p.id === proc.id ? 'green' : 'grey'}`} role="tab" aria-selected={p.id === proc.id} href={procHref(p.id)}>{i + 1}. {p.title} · {count(p.id)}</Link>
        ))}
      </div>
      <Card icon="rules" title={proc.title}>
        <p className="small">{proc.what}</p>
        <p className="small" style={{ marginTop: 8 }}>
          <b>Comes in from:</b>{' '}
          {receives(proc.id).map((r, i) => <span key={r.from + r.what}>{i > 0 && ' · '}<Link className="lnk" href={procHref(r.from)}>{TITLE.get(r.from)}</Link> – {r.what}</span>)}
          {!receives(proc.id).length && 'Client mail'}
        </p>
        <p className="small" style={{ marginTop: 4 }}>
          <b>Goes to:</b>{' '}
          {proc.gives.map((g, i) => <span key={g.to + g.what}>{i > 0 && ' · '}<Link className="lnk" href={procHref(g.to)}>{TITLE.get(g.to)}</Link> – {g.what}</span>)}
        </p>
      </Card>
      <Tbl
        head={['Page', '#', 'Rule', 'Live app today', 'Linked rules']}
        rows={rows.map(({ page, href, n }) => {
          const r = BY_NO.get(n)!;
          const links = RULE_LINKS.get(n) ?? [];
          return [
            <span key="p" className="small"><Lnk href={href}>{page}</Lnk></span>,
            <span key="n" className="mono" id={`r-${n}`}><Link className="lnk" href={`/rules#rule-${n}`}>R{n}</Link></span>,
            <span key="t">{mainLine(r[1])}</span>,
            <Chip key="s" s={RS[r[2]]}>{r[2]}</Chip>,
            <span key="l" className="small">
              {links.length
                ? links.map((k, i) => (
                    <span key={k}>
                      {i > 0 && ', '}
                      <Link className="lnk" href={isMain(k) ? procHref(PROCESS_OF.get(k) ?? 'control', k) : `/rules?tab=code#rule-${k}`} title={mainLine(BY_NO.get(k)?.[1] ?? '')}>R{k}</Link>
                      {PROCESS_OF.get(k) && PROCESS_OF.get(k) !== proc.id && <span className="muted"> ({TITLE.get(PROCESS_OF.get(k)!)})</span>}
                    </span>
                  ))
                : '–'}
            </span>,
          ];
        })}
      />
      <p className="src-note">
        {inCode.length > 0 && <>{inCode.length} more rule(s) of this process are built and kept <Link className="lnk" href="/rules?tab=code">in code</Link>. </>}
        Tap R… for the full rule. {prev && <Link className="lnk" href={procHref(prev.id)}>← {prev.title}</Link>}{prev && next && ' · '}{next && <Link className="lnk" href={procHref(next.id)}>{next.title} →</Link>}
      </p>
    </Screen>
  );
}
