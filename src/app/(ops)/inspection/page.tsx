import Link from 'next/link';
import { getSessionUser } from '@/lib/auth/server';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { prisma } from '@/lib/prisma';
import { inspectionReadyOrders, type ReadyOrderRow } from '@/modules/inspection/server/calls';
import { Screen, PageHead, Card, Tbl, Chip, Lnk } from '@/components/hub/ui';

export const metadata = { title: 'Inspection · Ceebuild' };
export const dynamic = 'force-dynamic';

type View = 'offer' | 'tc' | 'qap' | 'report' | 'calibration';
const VIEWS: { key: View; en: string; hi: string }[] = [
  { key: 'offer', en: 'Inspection offer', hi: 'इंस्पेक्शन ऑफर' },
  { key: 'tc', en: 'Internal TC', hi: 'इंटरनल TC' },
  { key: 'qap', en: 'QAP', hi: 'QAP' },
  { key: 'report', en: 'Inspection report · signed copy', hi: 'रिपोर्ट · साइन कॉपी' },
  { key: 'calibration', en: 'Calibration reports', hi: 'कैलिब्रेशन रिपोर्ट' },
];
const DONE = ['CANCELLED', 'CLOSED', 'ACCEPTED', 'REJECTED'];

/**
 * Inspection (user 04-12-2026, main function 3): tiles on top, the list of the picked view below. Offer = orders with
 * pieces ready and not yet offered; Internal TC is annexed to the offer; QAP approval per order; inspection report /
 * signed copy per call (uploaded on the order's Inspection / MC tab); calibration reports from the F-09 register.
 * Part drawings, chemical / mechanical tests and instruments open their own screens from the left panel.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const sp = await searchParams;
  const view: View = VIEWS.some((v) => v.key === sp.view) ? (sp.view as View) : 'offer';
  const user = await getSessionUser().catch(() => null);
  const { lang } = await hubContext(user);
  const [rows, instruments] = await Promise.all([
    inspectionReadyOrders().catch((): ReadyOrderRow[] => []),
    prisma.qaInstrument.findMany({ where: { active: true }, orderBy: [{ dueDate: 'asc' }, { name: 'asc' }], select: { id: true, name: true, instrumentNo: true, calibrationDate: true, dueDate: true, certKey: true } }).catch(() => []),
  ]);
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
    qap: rows.filter((r) => r.qap && !r.qap.approved).length,
    report: calls.filter((c) => !DONE.includes(c.status)).length,
    calibration: calDue.length,
  };
  const pending: Record<View, string> = { offer: 'orders ready', tc: 'to annex', qap: 'not approved', report: 'calls open', calibration: 'due / expired' };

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
        <Card icon="qc" title={tr(lang, 'QAP approval per order', 'ऑर्डर वार QAP')}>
          <Tbl
            head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Client', 'क्लाइंट'), 'QAP', tr(lang, 'Detail', 'विवरण'), '']}
            rows={rows.map((r) => [
              <b key="o">{r.poNumber}</b>,
              r.client ?? '–',
              !r.qap ? <Chip key="q" s="grey">{tr(lang, 'Not needed / not set', 'लागू नहीं')}</Chip> : r.qap.approved ? <Chip key="q" s="green">{tr(lang, 'Approved', 'मंज़ूर')}</Chip> : <Chip key="q" s="red">{tr(lang, 'Not approved', 'मंज़ूर नहीं')}</Chip>,
              r.qap?.detail ?? '–',
              <Lnk key="a" href={`/orders/${r.orderId}?tab=inspplan`}>{tr(lang, 'Open QAP', 'QAP खोलें')}</Lnk>,
            ])}
            empty={tr(lang, 'No open order with a BOM.', 'कोई ऑर्डर नहीं।')}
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
