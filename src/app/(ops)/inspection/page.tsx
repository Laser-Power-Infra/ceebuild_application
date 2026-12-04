import Link from 'next/link';
import { getSessionUser } from '@/lib/auth/server';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { prisma } from '@/lib/prisma';
import { inspectionReadyOrders, type ReadyOrderRow } from '@/modules/inspection/server/calls';
import { labTestView, TEST_PARAMS, type TestStatus } from '@/modules/qa/server/labTests';
import { Screen, PageHead, Card, Tbl, Chip, Lnk } from '@/components/hub/ui';

export const metadata = { title: 'Inspection · Ceebuild' };
export const dynamic = 'force-dynamic';

type View = 'offer' | 'tc' | 'qap' | 'report' | 'chem' | 'mech' | 'calibration';
const VIEWS: { key: View; en: string; hi: string }[] = [
  { key: 'offer', en: 'Inspection offer', hi: 'इंस्पेक्शन ऑफर' },
  { key: 'tc', en: 'Internal TC', hi: 'इंटरनल TC' },
  { key: 'qap', en: 'QAP', hi: 'QAP' },
  { key: 'report', en: 'Inspection report · signed copy', hi: 'रिपोर्ट · साइन कॉपी' },
  { key: 'chem', en: 'Chemical tests', hi: 'केमिकल टेस्ट' },
  { key: 'mech', en: 'Mechanical tests', hi: 'मैकेनिकल टेस्ट' },
  { key: 'calibration', en: 'Calibration reports', hi: 'कैलिब्रेशन रिपोर्ट' },
];
const DONE = ['CANCELLED', 'CLOSED', 'ACCEPTED', 'REJECTED'];

/**
 * Inspection (user 04-12-2026, main function 3): tiles on top, the list of the picked view below. Offer = orders with
 * pieces ready and not yet offered; Internal TC is annexed to the offer; QAP approval per order; inspection report /
 * signed copy per call (uploaded on the order's Inspection / MC tab); calibration reports from the F-09 register.
 * Part drawings, chemical / mechanical tests and instruments open their own screens from the left panel.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string; by?: string }> }) {
  const sp = await searchParams;
  const view: View = VIEWS.some((v) => v.key === sp.view) ? (sp.view as View) : 'offer';
  const user = await getSessionUser().catch(() => null);
  const { lang } = await hubContext(user);
  const by = sp.by === 'mark' ? 'mark' : sp.by === 'results' ? 'results' : 'section';
  const [rows, instruments, qaps, chem, mech] = await Promise.all([
    inspectionReadyOrders().catch((): ReadyOrderRow[] => []),
    prisma.qaInstrument.findMany({ where: { active: true }, orderBy: [{ dueDate: 'asc' }, { name: 'asc' }], select: { id: true, name: true, instrumentNo: true, calibrationDate: true, dueDate: true, certKey: true } }).catch(() => []),
    prisma.orderQap.findMany({ orderBy: { updatedAt: 'desc' }, select: { id: true, orderId: true, qapNo: true, rev: true, status: true, updatedAt: true, order: { select: { poNumber: true } }, template: { select: { templateId: true, version: true } } } }).catch(() => []),
    labTestView('chem').catch(() => null),
    labTestView('mech').catch(() => null),
  ]);
  const tests = view === 'chem' ? chem : view === 'mech' ? mech : null;
  const pendingTests = (t: typeof chem) => (t ? t.results.filter((r) => r.status !== 'PASS').length + t.sections.filter((s) => s.noHeat).length : 0);
  const ST: Record<TestStatus, ['green' | 'amber' | 'red' | 'grey', string]> = { PASS: ['green', 'Pass'], FAIL: ['red', 'Fail'], PENDING: ['amber', 'Pending'], NO_HEAT: ['grey', 'Heat not recorded'] };
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  const dmy = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');
  const soon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const calDue = instruments.filter((i) => !i.dueDate || ymd(i.dueDate)! <= soon);
  const calls = rows.flatMap((r) => r.calls.map((c) => ({ ...c, orderId: r.orderId, poNumber: r.poNumber, client: r.client })));
  const ready = rows.filter((r) => r.availablePcs > 0);
  const counts: Record<View, number> = {
    offer: ready.length,
    tc: ready.length,
    qap: qaps.length,
    report: calls.filter((c) => !DONE.includes(c.status)).length,
    chem: pendingTests(chem),
    mech: pendingTests(mech),
    calibration: calDue.length,
  };
  const pending: Record<View, string> = { offer: 'orders ready', tc: 'to annex', qap: 'on file', report: 'calls open', chem: 'pending / failed', mech: 'pending / failed', calibration: 'due / expired' };

  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'Inspection', 'इंस्पेक्शन')} title={tr(lang, VIEWS.find((v) => v.key === view)!.en, VIEWS.find((v) => v.key === view)!.hi)} />
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(170px,1fr))', gap: 10, marginBottom: 14 }}>
        {VIEWS.map((v) => (
          <Link key={v.key} href={`/inspection?view=${v.key}`} className="rounded-xl border p-3" style={{ background: view === v.key ? '#0f172a' : '#fff', color: view === v.key ? '#fff' : undefined, textDecoration: 'none' }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>{tr(lang, v.en, v.hi)}</div>
            <div style={{ fontSize: 26, fontWeight: 800, color: view === v.key ? '#fff' : counts[v.key] ? (v.key === 'offer' || v.key === 'tc' ? 'var(--ok)' : 'var(--bad)') : 'var(--muted)' }}>{counts[v.key]}</div>
            <div className="small" style={{ opacity: 0.8 }}>{pending[v.key]}</div>
          </Link>
        ))}
      </div>

      {view === 'offer' && (
        <Card icon="qc" title={`${tr(lang, 'Orders ready for an inspection offer', 'ऑफर के लिए तैयार ऑर्डर')} · ${ready.length}`}>
          <Tbl
            head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Client', 'क्लाइंट'), tr(lang, 'Pcs ready', 'तैयार पीस'), 'kg', tr(lang, 'Marks', 'मार्क'), tr(lang, 'Blocks the offer', 'रुकावट'), tr(lang, 'Open calls', 'खुली कॉल'), '']}
            rows={rows.map((r) => [
              <b key="o">{r.poNumber}</b>,
              r.client ?? '–',
              <b key="p">{r.availablePcs}</b>,
              r.availableKg ? r.availableKg.toLocaleString('en-IN') : '–',
              r.marks,
              r.blockers.length ? <span key="b" style={{ color: 'var(--bad)' }}>{r.blockers.join(' · ')}</span> : <Chip key="b" s="green">{tr(lang, 'Clear', 'ठीक')}</Chip>,
              r.openCalls,
              r.availablePcs > 0 ? (
                <span key="a" className="flex flex-wrap gap-3">
                  <Lnk href={`/orders/${r.orderId}?tab=inspection`}>{tr(lang, 'Create inspection offer', 'ऑफर बनाएँ')}</Lnk>
                  <Link className="lnk small" href={`/qc-print?kind=itc&order=${r.orderId}`} target="_blank">{tr(lang, 'Internal TC (annexure)', 'इंटरनल TC')}</Link>
                </span>
              ) : (
                <span key="a" className="small muted">{tr(lang, 'Nothing ready yet', 'अभी कुछ तैयार नहीं')}</span>
              ),
            ])}
            empty={tr(lang, 'No open order with a BOM.', 'BOM वाला कोई ऑर्डर नहीं।')}
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'The offer is the call letter to the client with Annexure A and the Internal TC annexed. It cannot be raised while the QAP is not approved or a TO BE ARRANGED item is open on the lots called.', 'QAP मंज़ूरी या TO BE ARRANGED खुला हो तो ऑफर नहीं बनेगा।')}</p>
        </Card>
      )}

      {view === 'tc' && (
        <Card icon="qc" title={tr(lang, 'Internal TC and internal test report per order', 'ऑर्डर वार इंटरनल TC')}>
          <Tbl
            head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Client', 'क्लाइंट'), tr(lang, 'Pcs ready', 'तैयार पीस'), tr(lang, 'Open items', 'बाकी'), '']}
            rows={rows.map((r) => [
              <b key="o">{r.poNumber}</b>,
              r.client ?? '–',
              r.availablePcs,
              r.blockers.length ? <span key="b" style={{ color: 'var(--bad)' }}>{r.blockers.join(' · ')}</span> : '–',
              <span key="a" className="flex flex-wrap gap-3">
                <Link className="lnk small" href={`/qc-print?kind=itc&order=${r.orderId}`} target="_blank">{tr(lang, 'Internal TC', 'इंटरनल TC')}</Link>
                <Link className="lnk small" href={`/qc-print?kind=itr&order=${r.orderId}`} target="_blank">{tr(lang, 'Internal test report', 'इंटरनल टेस्ट रिपोर्ट')}</Link>
              </span>,
            ])}
            empty={tr(lang, 'No open order with a BOM.', 'कोई ऑर्डर नहीं।')}
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'The Internal TC prints only when every heat of the order conforms to IS; the internal test report shows the open flags.', 'हर हीट IS के अनुसार हो तभी इंटरनल TC छपेगा।')}</p>
        </Card>
      )}

      {view === 'qap' && (
        // User 05-12-2026: the QAP sub-function only lists the QAPs available.
        <Card icon="qc" title={`${tr(lang, 'QAPs', 'QAP')} · ${qaps.length}`}>
          <Tbl
            head={[tr(lang, 'QAP no.', 'QAP नं.'), 'Rev', tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Template', 'टेम्पलेट'), tr(lang, 'Status', 'स्थिति'), tr(lang, 'Updated', 'अपडेट'), '']}
            rows={qaps.map((q) => [
              <b key="n">{q.qapNo}</b>,
              q.rev,
              q.order.poNumber,
              `${q.template.templateId} v${q.template.version}`,
              <Chip key="s" s={q.status === 'APPROVED' ? 'green' : q.status === 'COMMENTS_RECEIVED' ? 'red' : 'amber'}>{q.status.replace(/_/g, ' ')}</Chip>,
              dmy(ymd(q.updatedAt)),
              <Link key="o" className="lnk small" href={`/api/orders/${q.orderId}/qap/pdf`} target="_blank">{tr(lang, 'Open QAP', 'QAP खोलें')}</Link>,
            ])}
            empty={tr(lang, 'No QAP yet.', 'अभी कोई QAP नहीं।')}
          />
        </Card>
      )}

      {view === 'report' && (
        <Card icon="qc" title={`${tr(lang, 'Inspection calls – report and signed copy', 'कॉल – रिपोर्ट और साइन कॉपी')} · ${calls.length}`}>
          <Tbl
            head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Call', 'कॉल'), tr(lang, 'Call date', 'तारीख'), tr(lang, 'Status', 'स्थिति'), tr(lang, 'Inspector', 'इंस्पेक्टर'), tr(lang, 'Inspected', 'जाँच हुई'), 'MICC', '']}
            rows={calls.map((c) => [
              <b key="o">{c.poNumber}</b>,
              c.callNo ?? `#${c.id}`,
              dmy(c.callDate),
              <Chip key="s" s={DONE.includes(c.status) ? 'green' : 'amber'}>{c.status}</Chip>,
              c.inspector ?? '–',
              dmy(c.inspectedDate),
              c.miccNo ?? '–',
              <span key="a" className="flex flex-wrap gap-3">
                <Link className="lnk small" href={`/qc-print?kind=f13&order=${c.orderId}`} target="_blank">{tr(lang, 'Prepare report (F-13)', 'रिपोर्ट बनाएँ')}</Link>
                <Lnk href={`/orders/${c.orderId}?tab=inspection`}>{tr(lang, 'Upload signed copy', 'साइन कॉपी अपलोड')}</Lnk>
              </span>,
            ])}
            empty={tr(lang, 'No inspection call yet.', 'अभी कोई कॉल नहीं।')}
          />
        </Card>
      )}

      {tests && (view === 'chem' || view === 'mech') && (
        <Card icon="qc" title={`${tr(lang, view === 'chem' ? 'Chemical tests' : 'Mechanical tests', view === 'chem' ? 'केमिकल टेस्ट' : 'मैकेनिकल टेस्ट')} · ${TEST_PARAMS[view].join(', ')} · ${tr(lang, 'as on', 'तारीख')} ${dmy(today)}`}>
          <div className="tabs" style={{ marginBottom: 10 }}>
            <Link aria-selected={by === 'section'} href={`/inspection?view=${view}&by=section`}>{tr(lang, 'Section-wise pending', 'सेक्शन वार बाकी')} ({tests.sections.filter((s) => s.pending || s.noHeat).length})</Link>
            <Link aria-selected={by === 'mark'} href={`/inspection?view=${view}&by=mark`}>{tr(lang, 'Mark-wise pending', 'मार्क वार बाकी')} ({tests.marks.filter((m) => m.status !== 'PASS').length})</Link>
            <Link aria-selected={by === 'results'} href={`/inspection?view=${view}&by=results`}>{tr(lang, 'Test results', 'टेस्ट रिज़ल्ट')} ({tests.results.length})</Link>
          </div>
          {by === 'section' && (
            <Tbl
              head={[tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Orders in plan', 'प्लान में ऑर्डर'), tr(lang, 'Marks', 'मार्क'), 'kg', tr(lang, 'Heats', 'हीट'), tr(lang, 'Tested', 'टेस्ट हुआ'), tr(lang, 'Failed', 'फेल'), tr(lang, 'Pending', 'बाकी')]}
              rows={tests.sections.map((s) => [
                <b key="s">{s.section}</b>,
                s.orders.join(', '),
                s.marks,
                s.kg.toLocaleString('en-IN'),
                s.noHeat && !s.heats ? <Chip key="h" s="grey">{tr(lang, 'Heat not recorded', 'हीट दर्ज नहीं')}</Chip> : s.heats,
                s.tested,
                s.failed ? <b key="f" style={{ color: 'var(--bad)' }}>{s.failed}</b> : 0,
                s.pending ? <b key="p" style={{ color: 'var(--warn)' }}>{s.pending}</b> : s.noHeat ? <Chip key="p" s="grey">?</Chip> : <Chip key="p" s="green">0</Chip>,
              ])}
              empty={tr(lang, 'No open production card – nothing to test.', 'कोई खुला कार्ड नहीं।')}
            />
          )}
          {by === 'mark' && (
            <Tbl
              head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Mark', 'मार्क'), tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Card', 'कार्ड'), tr(lang, 'Pcs', 'पीस'), 'kg', tr(lang, 'Heats', 'हीट'), tr(lang, 'Status', 'स्थिति')]}
              rows={tests.marks.filter((m) => m.status !== 'PASS').concat(tests.marks.filter((m) => m.status === 'PASS')).map((m) => [
                m.poNumber,
                <span key="m">{m.partCode ? <b>{m.partCode} </b> : null}{m.markNo}</span>,
                m.section,
                `${m.cardNo} · ${dmy(m.cardDate)}`,
                m.plannedPcs,
                m.kg.toLocaleString('en-IN'),
                m.heats.join(', ') || '–',
                <Chip key="s" s={ST[m.status][0]}>{ST[m.status][1]}</Chip>,
              ])}
              empty={tr(lang, 'No open production card – nothing to test.', 'कोई खुला कार्ड नहीं।')}
            />
          )}
          {by === 'results' && (
            <Tbl
              head={[tr(lang, 'Heat', 'हीट'), tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Grade', 'ग्रेड'), tr(lang, 'Received for', 'किसके लिए'), tr(lang, 'Source', 'स्रोत'), tr(lang, 'Result', 'रिज़ल्ट'), tr(lang, 'Status', 'स्थिति')]}
              rows={tests.results.map((r) => [
                <b key="h">{r.heatNo}</b>,
                r.section,
                r.grade ?? '–',
                r.poNumber ?? '–',
                r.tcNo || r.mill ? `Mill TC ${r.tcNo ?? ''}${r.mill ? ` · ${r.mill}` : ''}${r.tcDate ? ` · ${dmy(r.tcDate)}` : ''}` : '–',
                r.values ? <span key="v">{r.values}{r.flags.length ? <div className="small" style={{ color: 'var(--bad)' }}>{r.flags.join(' · ')}</div> : null}</span> : '–',
                <Chip key="s" s={ST[r.status][0]}>{ST[r.status][1]}</Chip>,
              ])}
              empty={tr(lang, 'No heat recorded for the sections in the plan yet.', 'प्लान के सेक्शन की कोई हीट दर्ज नहीं।')}
            />
          )}
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Provisional until the in-house lab register is set up: what must be tested comes from the open production cards as on date (order + section → heats received); one result per heat is needed. Results shown are the heat results on record (mill TC). Pending = heat without a result; "Heat not recorded" = the receipt lot has no heat number – enter it on the receipt.', 'अस्थायी: खुले कार्ड से – हर हीट का एक रिज़ल्ट चाहिए।')}</p>
        </Card>
      )}

      {view === 'calibration' && (
        <Card icon="qc" title={`${tr(lang, 'Calibration reports (F-09)', 'कैलिब्रेशन रिपोर्ट')} · ${instruments.length}`} right={<Link className="lnk small" href="/quality/lab">{tr(lang, 'Instruments', 'इंस्ट्रूमेंट')} →</Link>}>
          <Tbl
            head={[tr(lang, 'Instrument', 'इंस्ट्रूमेंट'), tr(lang, 'No.', 'नं.'), tr(lang, 'Calibrated', 'कैलिब्रेट'), tr(lang, 'Due', 'देय'), tr(lang, 'Report', 'रिपोर्ट')]}
            rows={instruments.map((i) => {
              const due = ymd(i.dueDate);
              return [
                i.name,
                i.instrumentNo,
                dmy(ymd(i.calibrationDate)),
                <span key="d" style={!due || due < today ? { color: 'var(--bad)', fontWeight: 700 } : due <= soon ? { color: 'var(--warn)', fontWeight: 700 } : undefined}>{due ? dmy(due) : tr(lang, 'not set', 'नहीं')}{due && due < today ? ` – ${tr(lang, 'expired', 'समाप्त')}` : ''}</span>,
                i.certKey ? <Chip key="c" s="green">{tr(lang, 'On file', 'फ़ाइल में')}</Chip> : <Chip key="c" s="red">{tr(lang, 'Upload', 'अपलोड करें')}</Chip>,
              ];
            })}
            empty={tr(lang, 'No instrument in the register.', 'कोई इंस्ट्रूमेंट नहीं।')}
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'An expired instrument cannot be picked in any test. Upload the new certificate on the Instruments screen.', 'समाप्त इंस्ट्रूमेंट किसी टेस्ट में नहीं चुना जा सकता।')}</p>
        </Card>
      )}
    </Screen>
  );
}
