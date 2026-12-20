import Link from 'next/link';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import { BomChip, BomChips } from '@/components/BomChip';
import { currentRole } from '@/lib/useCanEdit';
import { getSessionUser } from '@/lib/auth/server';
import { listMachines } from '@/modules/production/server/machines';
import { machineStages } from '@/modules/factory/server/machineStages';
import { groupByStage, stageHeader } from '@/lib/factory/machineStages';
import { productionData } from '@/modules/satya/server/stages';
import { listTickets } from '@/modules/factory/server/maintenance';
import { qcOverview } from '@/modules/satya/server/qc';
import { orderIndentStatus } from '@/modules/drawingmap/server/validation';
import type { StageCardView } from '@/modules/satya/types';
import { hubContext } from '@/lib/ui/hubServer';
import { tr, type Lang } from '@/lib/ui/hub';
import { dayDate, mt } from '@/lib/ui/format';
import { SectionIcon } from '@/components/hub/Icon';
import { cutFilterOn, cutFilterOptions, cutMatch, readCutFilter, resolveCutFilter, shownOf, withCutFilter } from '@/lib/factory/cutFilter';
import { CutFilterBar } from '@/modules/factory/ui/CutFilterBar';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { btn, field } from '@/modules/stores/ui/kit';
import { Screen, PageHead, Primary, Card, Chip, Tbl, Lnk, PBar, ProgressRing, Empty, RuleTag, TodoRow, Mod } from '@/components/hub/ui';

export const metadata = { title: 'Daily plan & production · Ceebuild' };
export const dynamic = 'force-dynamic';

const safe = <T,>(p: Promise<T>, fb: T) => p.catch((e) => { console.error('[plan]', e); return fb; });

function CardBlock({ c, lang }: { c: StageCardView; lang: Lang }) {
  const planned = c.lines.reduce((t, l) => t + l.planned, 0);
  const done = c.lines.reduce((t, l) => t + l.done, 0);
  const l0 = c.lines[0];
  const pct = planned ? Math.round((100 * done) / planned) : 0;
  return (
    <div className="card" id="pc-card">
      <div className="card-head">
        <h3><Lnk href={`/factory/production?card=${c.id}`}>{c.cardNo}</Lnk> · {c.lines.map((l) => `${worksOrderNo(l.orderId)} ${l.markNo}`).slice(0, 3).join(', ')}{c.lines.length > 3 ? ' …' : ''} <BomChips orders={c.lines.map((l) => ({ orderId: l.orderId }))} /></h3>
        <Chip s={pct >= 100 ? 'green' : c.status === 'OPEN' ? 'amber' : 'green'}>{pct >= 100 ? tr(lang, 'Done', 'पूरा') : tr(lang, 'In progress', 'चालू')}</Chip>
      </div>
      {l0 && (
        <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0 }}>
            <div className="small muted"><SectionIcon section={l0.section} />{l0.section ?? '–'} · {tr(lang, 'Cut length', 'कटिंग लंबाई')}</div>
            <div className="big-len">{l0.lengthMm != null ? `${l0.lengthMm.toLocaleString('en-IN')} mm` : '–'}</div>
            <div className="small">{tr(lang, 'Mark', 'मार्क')} {l0.partCode ? `${l0.partCode} · ` : ''}{l0.markNo} · {c.operatorName}</div>
          </div>
          <div style={{ marginLeft: 'auto', textAlign: 'center' }}>
            <ProgressRing pct={pct} text={String(done)} label={`${done} of ${planned} pieces`} />
            <div className="small muted">{tr(lang, `of ${planned} pieces`, `${planned} में से`)}</div>
          </div>
        </div>
      )}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
        <Link className="primary floor-btn" id="save-entry" href={`/production/daily`}>{tr(lang, 'Enter production', 'उत्पादन दर्ज करें')}</Link>
        <Link className="secondary floor-btn" href={`/factory/production?card=${c.id}`}>{tr(lang, 'Open card', 'कार्ड खोलें')}</Link>
      </div>
    </div>
  );
}

/** Daily plan & production (App Preview): machine tiles, the card on the picked machine, checks due, production drawings to validate. */
export default async function Page({ searchParams }: { searchParams: Promise<{ m?: string; fsec?: string; flen?: string }> }) {
  const sp = await searchParams;
  const role = await currentRole();
  const user = await getSessionUser().catch(() => null);
  const { lang, role: hubRole } = await hubContext(user);
  const prod = hubRole === 'production';
  const [machines, pd, tickets, qc, vq, mst] = await Promise.all([
    safe(listMachines(), []),
    safe(productionData(role, null), null),
    safe(listTickets('OPEN'), []),
    safe(qcOverview(null), null),
    safe(orderIndentStatus(), []),
    safe(machineStages(), null),
  ]);
  const down = new Set(tickets.map((t) => t.machine));
  const today = new Map((pd?.machines ?? []).map((m) => [m.code, m]));
  const openCards = (pd?.cards ?? []).filter((c) => c.status !== 'CLOSED' && c.status !== 'DONE');
  const busy = new Set(openCards.map((c) => c.machineCode).filter(Boolean) as string[]);
  const active = machines.filter((m) => m.active);
  const wanted = sp.m ?? null;
  const sel = wanted ?? active.find((m) => busy.has(m.code))?.code ?? active[0]?.code ?? null;
  // Section / cut-length filter (Puja 10-12-2026, same fsec / flen as every cutting list): in memory on the released
  // cards; machine tiles keep it. Machine state (running / idle) is from all cards.
  const cutRows = openCards.flatMap((c) => c.lines.map((l) => ({ section: l.section, lengthMm: l.lengthMm })));
  const cutF = resolveCutFilter(readCutFilter(sp), cutRows);
  const cutOn = cutFilterOn(cutF);
  const cutOpts = cutFilterOptions(cutRows, cutF);
  const shownCards = cutOn ? openCards.filter((c) => c.lines.some((l) => cutMatch(cutF, l.section, l.lengthMm))) : openCards;
  const selCards = shownCards.filter((c) => c.machineCode === sel);
  const cutBar =
    cutRows.length > 0 || cutOn ? (
      <CutFilterBar
        action="/plan"
        hidden={{ m: wanted }}
        sections={cutOpts.sections}
        lengths={cutOpts.lengths}
        sec={cutF.sec}
        len={cutF.len}
        count={shownOf(shownCards.length, openCards.length, tr(lang, 'released cards', 'जारी कार्ड'))}
        clearHref={wanted ? `/plan?m=${encodeURIComponent(wanted)}` : '/plan'}
        fieldClass={field}
        btnClass={btn}
        t={{ section: tr(lang, 'Section', 'सेक्शन'), length: tr(lang, 'Cut length (mm)', 'कट लंबाई (mm)'), all: tr(lang, 'All', 'सभी'), show: tr(lang, 'Show', 'दिखाएँ'), clear: tr(lang, 'Clear', 'हटाएँ') }}
      />
    ) : null;
  const state = (code: string, status: string | null) =>
    down.has(code) || status === 'Not working' ? 'down' : busy.has(code) || (today.get(code)?.madeKg ?? 0) > 0 ? 'run' : 'idle';

  // Machines grouped by function in plant workflow order (Puja 05-12-2026): stages from the machine_stages master
  // (Masters -> Machine stages, Satya / Admin reorder), left to right with arrows; stacked with down arrows on a phone.
  const stageGroups = groupByStage(
    active.map((m) => ({ ...m, stageId: mst?.stageOf.get(m.id) ?? null })),
    mst?.stages ?? null,
    (m) => state(m.code, m.machineStatus) as 'run' | 'idle' | 'down',
  );
  const L = (en: string, hi: string) => tr(lang, en, hi);
  const tiles = (
    <div className="mflow" id="machines">
      {stageGroups.map((g, gi) => (
        <div key={g.key} className="mflow-step">
          {gi > 0 && <span className="mflow-arrow" aria-hidden="true" />}
          <section className="mstage" aria-label={g.name}>
            <h3 className="mstage-h">
              <span className="mstage-n">{gi + 1}</span> {stageHeader(g, L, g.hiName)}
            </h3>
            <div className="machines">
              {g.machines.map((m) => {
                const st = state(m.code, m.machineStatus);
                const t = today.get(m.code);
                return (
                  <Link key={m.id} className={`mtile ${st === 'run' ? 'run' : st === 'down' ? 'down' : ''} ${sel === m.code ? 'sel' : ''}`} href={withCutFilter(`/plan?m=${encodeURIComponent(m.code)}`, cutF)}>
                    <span className="mn">{m.code}</span>
                    <span className="small muted">{m.operation}</span>
                    <span className="st" style={{ color: st === 'run' ? 'var(--ok)' : st === 'down' ? 'var(--bad)' : 'var(--idle)' }}>
                      ● {st === 'run' ? tr(lang, 'Running', 'चालू') : st === 'down' ? tr(lang, 'Down', 'ख़राब') : tr(lang, 'Idle', 'बंद')}
                    </span>
                    {t && t.plannedKg > 0 && <span className="small muted">{mt(t.madeKg)} / {mt(t.plannedKg)}</span>}
                  </Link>
                );
              })}
            </div>
          </section>
        </div>
      ))}
    </div>
  );

  const cardArea = selCards.length ? (
    <div className="grid" style={{ gap: 12 }}>{selCards.slice(0, 3).map((c) => <CardBlock key={c.id} c={c} lang={lang} />)}</div>
  ) : (
    <Empty
      icon="card"
      title={cutOn ? tr(lang, 'No released card of this section / cut length on this machine.', 'इस मशीन पर इस सेक्शन का कोई कार्ड नहीं।') : tr(lang, 'No card released for this machine.', 'इस मशीन के लिए कोई कार्ड नहीं।')}
      text="Release cards from the Daily Plan."
      action={<Link className="secondary" href="/production/plan">Daily Plan →</Link>}
    />
  );

  const t = qc?.tiles;
  const checks = (
    <div className="todo">
      {t ? (
        <>
          {t.checksDue > 0 && <TodoRow s="amber" avatar="QC" avatarBg="var(--warn)" title={tr(lang, `${t.checksDue} checks due (first piece / stage)`, `${t.checksDue} जाँच बाकी`)} href="/factory/qc" button={tr(lang, 'Open', 'खोलें')} />}
          {t.flags > 0 && <TodoRow s="red" avatar="QC" avatarBg="var(--bad)" title={tr(lang, `${t.flags} TO BE ARRANGED flags (inspection call blocked)`, `${t.flags} व्यवस्था बाकी`)} href="/factory/qc" button={tr(lang, 'Open', 'खोलें')} />}
          {t.awaiting41 > 0 && <TodoRow s="amber" avatar="4.1" avatarBg="var(--warn)" title={`${t.awaiting41} lot(s) waiting release 4.1`} href="/factory/qc" button={tr(lang, 'Open', 'खोलें')} />}
          {t.readyOffer > 0 && <TodoRow s="amber" avatar="MT" avatarBg="var(--warn)" title={`${mt(t.readyOfferKg)} ready, not offered → inspection notice`} href="/factory/qc" button={tr(lang, 'Open', 'खोलें')} />}
          <TodoRow s={t.ncrsOpen ? 'red' : 'green'} avatar="NCR" avatarBg={t.ncrsOpen ? 'var(--bad)' : 'var(--ok)'} title={`${tr(lang, 'NCRs open', 'खुले NCR')}: ${t.ncrsOpen || tr(lang, 'none', 'कोई नहीं')}`} href="/production/ncr" button={tr(lang, 'Open', 'खोलें')} />
        </>
      ) : (
        <Empty icon="qc" title="QC figures not loaded." />
      )}
    </div>
  );

  const validate = (
    <Card id="validate" title={`${tr(lang, 'Orders and their indents', 'ऑर्डर और इंडेंट')} · ${vq.length}`} right={<RuleTag n={36} />}>
      <Tbl
        head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Indent', 'इंडेंट'), tr(lang, 'Validated', 'जाँचा गया'), '']}
        rows={vq.map((v) => [
          // user 04-12-2026: factory screens do not open the order (office) page – only its BOM (Puja 10-12-2026, chip).
          // Rule 241 (Puja 11-12-2026): works order no. only on the factory screen.
          <span key="o">{worksOrderNo(v.orderId)} <BomChip orderId={v.orderId} /></span>,
          v.state === 'NONE' ? <Chip key="i" s="grey">{tr(lang, 'Not made yet', 'अभी नहीं बना')}</Chip> : <span key="i">{v.indentNo} <Chip s={v.state === 'ISSUED' ? 'green' : 'amber'}>{v.state === 'ISSUED' ? tr(lang, 'Issued', 'जारी') : tr(lang, 'Draft', 'ड्राफ्ट')}</Chip></span>,
          v.state === 'DRAFT' && v.lines ? <span key="p" style={{ minWidth: 120, display: 'block' }}><PBar pct={(100 * v.done) / v.lines} /><span className="small muted num">{v.done} / {v.lines}</span></span> : v.state === 'ISSUED' ? '✓' : '–',
          // Puja 11-12-2026 (rule 230): a draft's lines are approved on its order's RM Indent tab, not on Indent lines to approve.
          v.state === 'DRAFT' ? <Lnk key="g" href={`/orders/${v.orderId}?tab=indent#validate-lines`}>{tr(lang, 'Approve', 'अप्रूव')} →</Lnk> : '',
        ])}
        empty="No live orders."
      />
      <p className="small muted" style={{ margin: '8px 0 0' }}>A card is released only after its production drawing is validated side by side with the approved drawing.</p>
    </Card>
  );

  const more = (
    <Card title={tr(lang, 'Also on the floor', 'फ़्लोर पर और')}>
      <div className="modules">
        <Mod href="/factory/entry" icon="plan">{tr(lang, 'Hourly entry', 'घंटे की एंट्री')}</Mod>
        <Mod href="/factory/rework" icon="plan">{tr(lang, 'Rework', 'रीवर्क')}</Mod>
        <Mod href="/production/approval-requests" icon="plan">{tr(lang, 'Reassign / approvals', 'बदली')}</Mod>
        <Mod href="/factory/scrap" icon="stock">{tr(lang, 'Scrap & offcuts', 'स्क्रैप')}</Mod>
        <Mod href="/factory/maintenance" icon="card">{tr(lang, 'Maintenance', 'मेंटेनेंस')}</Mod>
        <Mod href="/factory/galvanising" icon="galv">{tr(lang, 'Galvanising', 'गैल्वनाइज़')}</Mod>
        <Mod href="/factory/lot-test-manual" icon="qc">{tr(lang, 'Lot test manual', 'टेस्ट मैनुअल')}</Mod>
        <Mod href="/quality/lab" icon="qc">{tr(lang, 'Lab', 'लैब')}</Mod>
      </div>
    </Card>
  );

  const attend = (
    <Card id="attend" title={tr(lang, 'Attendance · check in / check out', 'हाज़िरी · आना / जाना')} right={<RuleTag n={49} />}>
      <Empty icon="users" title="Attendance is not built yet." text="Rule 49: one tap at the gate; no check-in, no machine or job card. Needs the staff list (Open items)." action={<Link className="secondary" href="/open">Data pending →</Link>} />
    </Card>
  );

  if (prod) {
    return (
      <Screen>
        <PageHead eyebrow={`${dayDate(new Date())}`} title={tr(lang, `${user?.name ?? FACTORY_OWNER_NAME} · pick your machine`, `${user?.name ?? 'सत्या'} · अपनी मशीन चुनें`)} />
        {tiles}
        {cutBar && <div style={{ marginTop: 16 }}>{cutBar}</div>}
        <div style={{ marginTop: 16 }}>{cardArea}</div>
        {/* User 04-12-2026: Production sees each function once – indents, maintenance, stock live in Factory entry;
            sample checks are in each stage entry; inspection offers on the Inspection tab. */}
        <Card id="checks-due" title={tr(lang, 'Checks due today', 'आज की जाँच')} style={{ marginTop: 16 }}>
          <div className="todo">
            {t && t.checksDue > 0 && <TodoRow s="amber" avatar="QC" avatarBg="var(--warn)" title={tr(lang, `${t.checksDue} sample checks due (first piece / stage)`, `${t.checksDue} जाँच बाकी`)} href="/receive?home=production" button={tr(lang, 'Enter', 'एंट्री')} />}
            {t && t.readyOffer > 0 && <TodoRow s="amber" avatar="MT" avatarBg="var(--warn)" title={`${mt(t.readyOfferKg)} ${tr(lang, 'ready, not offered', 'तैयार, ऑफर नहीं')}`} href="/inspection" button={tr(lang, 'Inspection', 'इंस्पेक्शन')} />}
            {t && t.ncrsOpen > 0 && <TodoRow s="red" avatar="NCR" avatarBg="var(--bad)" title={`${tr(lang, 'NCRs open', 'खुले NCR')}: ${t.ncrsOpen}`} href="/production/ncr" button={tr(lang, 'Open', 'खोलें')} />}
            {(!t || (!t.checksDue && !t.readyOffer && !t.ncrsOpen)) && <Empty icon="qc" title={tr(lang, 'Nothing due.', 'कुछ बाकी नहीं।')} />}
          </div>
        </Card>
        <Card title={tr(lang, 'Also on the floor', 'फ़्लोर पर और')} style={{ marginTop: 14 }}>
          <div className="modules">
            <Mod href="/factory/rework" icon="plan">{tr(lang, 'Rework', 'रीवर्क')}</Mod>
            <Mod href="/production/approval-requests" icon="plan">{tr(lang, 'My requests', 'मेरी रिक्वेस्ट')}</Mod>
            <Mod href="/factory/scrap" icon="stock">{tr(lang, 'Scrap & offcuts', 'स्क्रैप')}</Mod>
            <Mod href="/quality/lab" icon="qc">{tr(lang, 'Lab', 'लैब')}</Mod>
          </div>
        </Card>
      </Screen>
    );
  }
  return (
    <Screen>
      <PageHead eyebrow="Daily plan & production" title="Today on the floor" action={<Primary href="/production/plan" icon="card">Release cards</Primary>} />
      <div className="grid two">
        <Card id="cards" title="Released cards">
          {cutBar}
          <Tbl
            head={['Machine', 'Card', 'Section', 'Done']}
            rows={shownCards.slice(0, 15).map((c) => {
              const pl = c.lines.reduce((a, l) => a + l.planned, 0);
              const dn = c.lines.reduce((a, l) => a + l.done, 0);
              return [<span key="m" className="mono">{c.machineCode ?? c.operatorName}</span>, <Lnk key="c" href={`/factory/production?card=${c.id}`}>{c.cardNo} {c.lines[0] ? `· ${worksOrderNo(c.lines[0].orderId)} ${c.lines[0].markNo}` : ''}</Lnk>, c.lines[0]?.section ?? '–', <span key="p" style={{ minWidth: 120, display: 'block' }}><PBar pct={pl ? (100 * dn) / pl : 0} /><span className="small muted num">{dn} / {pl}</span></span>];
            })}
            empty={cutOn ? 'No released card of this section / cut length.' : 'No cards released. Release cards from the Daily Plan.'}
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>A card is released only after its production drawing is validated <RuleTag n={36} /></p>
        </Card>
        <Card title={tr(lang, 'Machines', 'मशीनें')}>{tiles}</Card>
      </div>
      <div style={{ marginTop: 14 }}>{cardArea}</div>
      <div className="grid two" style={{ marginTop: 14 }}>
        <Card id="checks-due" title="Quality checks due today" right={<><RuleTag n={21} /><RuleTag n={22} /></>}>{checks}</Card>
        <div className="grid" style={{ alignContent: 'start' }}>{validate}</div>
      </div>
      <div style={{ marginTop: 14 }}>{attend}</div>
      <div style={{ marginTop: 14 }}>{more}</div>
      {(pd?.attention ?? []).length > 0 && (
        <Card title="Needs attention" style={{ marginTop: 14 }}>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            {pd!.attention.slice(0, 10).map((a, i) => <li key={i}>{a.href ? <Lnk href={a.href}>{a.text}</Lnk> : a.text}</li>)}
          </ul>
        </Card>
      )}
    </Screen>
  );
}
