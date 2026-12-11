import { ToValidateStrip } from '@/modules/drawingValidation/ui/ToValidateStrip';
import Link from 'next/link';
import { drillHref } from '@/lib/ui/drill';
import { getSessionUser } from '@/lib/auth/server';
import { qcOverview } from '@/modules/satya/server/qc';
import { listNcrs } from '@/modules/qa/server/phase2';
import { listLabInstruments } from '@/modules/factory/server/lab';
import { instrumentCounts } from '@/lib/factory/instruments';
import { hubLang } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { mt, shortDate } from '@/lib/ui/format';
import { InstrumentsCard } from '@/components/hub/cards';
import { Screen, PageHead, Card, Chip, Tbl, Lnk, RuleTag, Mod, type Status } from '@/components/hub/ui';
import { worksOrderNo } from '@/lib/orders/worksOrder';

// Rule 241 (Puja 11-12-2026): QC screens name an order by its works order no. (WO-<id>); its link opens the order's
// QC view (/factory/qc?order=<id> – checks, RM lots, compliance, NCRs), never the client PO / party.
const qcOrderHref = (orderId: number) => `/factory/qc?order=${orderId}`;

export const metadata = { title: 'Quality (QC) · Ceebuild' };
export const dynamic = 'force-dynamic';

const safe = <T,>(p: Promise<T>, fb: T) => p.catch((e) => { console.error('[quality]', e); return fb; });

/** Quality (App Preview): tiles, the quality path, order-wise checks, RM lots by heat / TC route, NCRs, instruments. */
export default async function Page() {
  const user = await getSessionUser().catch(() => null);
  const lang = await hubLang(user);
  const [qc, ncrs, instruments] = await Promise.all([safe(qcOverview(null), null), safe(listNcrs({ status: 'OPEN' }), []), safe<Awaited<ReturnType<typeof listLabInstruments>> | null>(listLabInstruments(), null)]);
  const inst = instruments ? instrumentCounts(instruments.map((r) => ({ active: r.active, approvalStatus: r.approvalStatus, triggerState: r.trigger.state, calibrationPending: !!r.calibrationPending }))) : null;
  const t = qc?.tiles;
  const tile = (label: string, hi: string, v: string | number, s: Status, href: string) => (
    <Link className="tile" href={href}>
      <span className="lab">{tr(lang, label, hi)}</span>
      <span className="big">{v}</span>
      <Chip s={s}>{s === 'green' ? 'OK' : s === 'red' ? tr(lang, 'Act now', 'अभी करें') : tr(lang, 'Due', 'बाकी')}</Chip>
    </Link>
  );
  const gates: [string, string, string, string][] = [
    ['BOM check gate (before indent)', 'BOM जाँच (इंडेंट से पहले)', 'Mark/length clashes, blank qty, wrong kg/m, fractional set counts, items without a mark no.', '/costing/enquiries'],
    ['RM inward vs indent + mill TC (F-01)', 'माल आवक + मिल TC', 'Size, weight against the indent, TC heat no. and grade', '/quality/tc'],
    ['First piece + stage inspection log (F-02/03/04)', 'पहला पीस + स्टेज जाँच', 'Pass or rework, per mark per machine; cutting 2.3, holing 2.4, fit-up, welding/DPT', '/factory/qc'],
    ['Release 4.1 (hold point)', 'रिलीज़ 4.1', 'Nothing goes to the galvaniser without it', '/factory/qc'],
    ['Galvanising loop', 'गैल्वनाइज़ लूप', 'Challan out (black wt, pieces by mark) → back in (count by mark, weight gain) → coating TC → bill on weight received', '/factory/galvanising'],
    ['Post-galv checks (F-07)', 'गैल्व के बाद जाँच', 'Coating thickness and mass (5 readings per mark), Preece, adhesion', '/execution?view=quality'],
    ['Final inspection (F-08) + ITR / F-13', 'फ़ाइनल जाँच', 'Dimensions, coating, marking, packing; prints the ITR', '/execution?view=quality'],
    ['Client inspection call → report → MC', 'क्लाइंट जाँच → रिपोर्ट → MC', 'Blocked by open flags / NCRs or an unapproved QAP', '/execution'],
    ['Dispatch clearance (DCC)', 'डिस्पैच क्लियरेंस', 'Only lots with MC go on a DI; hold point 7.1 blocks dispatch and invoice', '/execution'],
  ];
  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'Quality · QC tab', 'क्वालिटी · QC')} title={tr(lang, 'Every check, from BOM to MC', 'BOM से MC तक हर जाँच')} />
      <ToValidateStrip user={user} />
      <div className="grid tiles" id="qc-tiles">
        {t ? (
          <>
            {tile('Checks due today', 'आज की जाँच', t.checksDue, t.checksDue ? 'amber' : 'green', drillHref('qc-due', '/quality'))}
            {tile('Checks done', 'हुई जाँच', t.checksDone, 'green', drillHref('qc-done', '/quality'))}
            {tile('NCRs open', 'खुले NCR', t.ncrsOpen, t.ncrsOpen ? 'red' : 'green', drillHref('qc-ncr', '/quality'))}
            {tile('TO BE ARRANGED', 'व्यवस्था बाकी', t.flags, t.flags ? 'red' : 'green', drillHref('qc-flags', '/quality'))}
            {tile('Waiting release 4.1', 'रिलीज़ 4.1 बाकी', t.awaiting41, t.awaiting41 ? 'amber' : 'green', drillHref('qc-hold41', '/quality'))}
            {tile('Ready to offer', 'जाँच के लिए तैयार', mt(t.readyOfferKg), t.readyOffer ? 'amber' : 'green', drillHref('qc-ready', '/quality'))}
          </>
        ) : (
          <p className="small muted">– QC figures not loaded.</p>
        )}
      </div>

      {instruments ? (
        <p className="small" id="qc-instruments" style={{ margin: '10px 0 0' }}>
          <b>{tr(lang, 'Instruments', 'औज़ार')}:</b> <Lnk href="/quality/lab?view=ACTIVE">{inst!.active} {tr(lang, 'active', 'चालू')}</Lnk> · <Lnk href="/quality/lab?view=PENDING">{inst!.pending} {tr(lang, 'awaiting approval', 'मंज़ूरी बाकी')}</Lnk> · <Lnk href="/quality/lab?view=DUE">{inst!.due} {tr(lang, 'calibration due', 'कैलिब्रेशन बाकी')}</Lnk>
          {inst!.active === 0 && <span className="muted"> – {tr(lang, 'until an instrument is approved every QA record stays TO BE ARRANGED', 'मंज़ूर औज़ार के बिना हर जाँच व्यवस्था बाकी')}</span>}
        </p>
      ) : (
        <p className="small muted" style={{ margin: '10px 0 0' }}>Instruments: – (register not loaded)</p>
      )}

      <Card title={tr(lang, 'The quality path for every order', 'हर ऑर्डर का क्वालिटी रास्ता')} right={<RuleTag n={22} />} style={{ marginTop: 14 }}>
        <Tbl head={['#', tr(lang, 'Gate', 'जाँच'), tr(lang, 'What is checked', 'क्या देखा जाता है'), '']} rows={gates.map((g, i) => [<span key="n" className="mono">{i + 1}</span>, <b key="g">{tr(lang, g[0], g[1])}</b>, <span key="w" className="small">{g[2]}</span>, <Lnk key="l" href={g[3]}>Open →</Lnk>])} />
      </Card>

      <Card title={tr(lang, 'Order and item-wise checks', 'ऑर्डर और आइटम वार जाँच')} style={{ marginTop: 14 }}>
        <Tbl
          head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Item · mark', 'आइटम'), tr(lang, 'Stage', 'स्टेज'), tr(lang, 'Required', 'ज़रूरी'), tr(lang, 'Checked', 'हुई'), tr(lang, 'Pass', 'पास'), 'NCR', tr(lang, 'Flags', 'फ़्लैग')]}
          rows={(qc?.summary ?? []).slice(0, 40).map((r) => [<Lnk key="o" href={qcOrderHref(r.orderId)}>{worksOrderNo(r.orderId)}</Lnk>, r.item, r.stage, r.required, r.checked, r.pass, r.ncr ? <Chip key="n" s="red">{r.ncr}</Chip> : '0', r.flags ? <Chip key="f" s="red">{r.flags}</Chip> : '0'])}
          empty="No checks recorded yet."
        />
      </Card>

      <div className="grid two" style={{ marginTop: 14 }}>
        <Card title={tr(lang, 'RM lots · heat and TC route', 'RM लॉट · हीट और TC')} right={<RuleTag n={35} />}>
          <Tbl
            head={[tr(lang, 'Lot', 'लॉट'), tr(lang, 'Heat', 'हीट'), 'TC', tr(lang, 'Grade', 'ग्रेड'), tr(lang, 'Chem.', 'केमिकल'), tr(lang, 'Mech.', 'मैकेनिकल')]}
            rows={(qc?.lots ?? []).slice(0, 25).map((l) => [<Lnk key="l" href={qcOrderHref(l.orderId)}>{worksOrderNo(l.orderId)} · {l.lot}</Lnk>, l.heatNo ?? <Chip key="h" s="red">not visible</Chip>, l.tcRoute, <Chip key="g" s={String(l.grade) === 'A' ? 'green' : String(l.grade) === 'C' ? 'red' : 'amber'}>{String(l.grade)}</Chip>, <span key="c" className="small">{l.chemical || '–'}</span>, <span key="m" className="small">{l.mechanical || '–'}</span>])}
            empty="No RM lots with a TC yet."
          />
        </Card>
        <Card id="ncr" title="NCR register (F-10) · open" right={<Lnk href="/production/ncr">All NCRs →</Lnk>}>
          <Tbl
            head={['NCR', 'Order', 'Mark · stage', 'Raised', 'Defect']}
            rows={ncrs.slice(0, 15).map((n) => [<span key="n" className="mono">{n.ncrNo}</span>, <Lnk key="o" href={qcOrderHref(n.orderId)}>{worksOrderNo(n.orderId)}</Lnk>, `${n.markNo ?? '–'} · ${n.stage ?? '–'}`, shortDate(n.raisedDate), <span key="d" className="small">{n.defect}</span>])}
            empty="No NCR open. An out-of-limit reading raises one by itself and blocks the inspection call."
          />
        </Card>
      </div>

      {(qc?.flaggedOrders ?? []).length > 0 && (
        <Card title="Inspection call blocked (TO BE ARRANGED)" style={{ marginTop: 14 }}>
          <div className="pill-row">{qc!.flaggedOrders.map((f) => <Lnk key={f.orderId} href={qcOrderHref(f.orderId)}><Chip s="red">{worksOrderNo(f.orderId)} · {f.flags} flags</Chip></Lnk>)}</div>
        </Card>
      )}

      <div style={{ marginTop: 14 }}><InstrumentsCard rows={instruments ?? []} lang={lang} /></div>

      <Card title={tr(lang, 'Limits, instruments and manuals', 'सीमा, औज़ार और मैनुअल')} style={{ marginTop: 14 }}>
        <div className="modules">
          <Mod href="/production/qa-checks" icon="qc">{tr(lang, 'QA check lines (limits & sampling)', 'सीमा और सैंपलिंग')}</Mod>
          <Mod href="/production/ncr" icon="qc">{tr(lang, 'NCR register (F-10)', 'NCR रजिस्टर')}</Mod>
          <Mod href="/quality/lab" icon="qc">{tr(lang, 'Instruments & calibration (F-09)', 'औज़ार और कैलिब्रेशन')}</Mod>
          <Mod href="/factory/lot-test-manual" icon="qc">{tr(lang, 'Lot test manual + lab basics', 'लॉट टेस्ट मैनुअल')}</Mod>
          <Mod href="/quality/tc" icon="tc">{tr(lang, 'Mill TCs', 'मिल TC')}</Mod>
          <Mod href="/quality/inspectors" icon="users">{tr(lang, 'Inspector register', 'इंस्पेक्टर')}</Mod>
          <Mod href="/factory/dimension-checks" icon="qc">{tr(lang, 'Random dimension checks', 'रैंडम नाप जाँच')}</Mod>
          <Mod href="/planning/approvals" icon="qc">{tr(lang, 'QAPs with client', 'क्लाइंट के पास QAP')}</Mod>
        </div>
      </Card>
    </Screen>
  );
}
