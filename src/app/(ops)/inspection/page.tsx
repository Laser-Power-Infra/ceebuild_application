import { isAdminRole } from '@/lib/auth/session';
import { BomChip } from '@/components/BomChip';
import Link from 'next/link';
import { getSessionUser } from '@/lib/auth/server';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { prisma } from '@/lib/prisma';
import { inspectionReadyOrders, type ReadyOrderRow } from '@/modules/inspection/server/calls';
import { labLots, qapMillTcFlags, type LotView } from '@/modules/qa/server/labLots';
import { readAllTcsForm, saveLabSampleForm, setQapMillTcForm } from '@/app/actions/stores';
import { Msg } from '@/modules/stores/ui/kit';
import { EntryLog } from '@/components/hub/EntryLog';
import { inspectionLog } from '@/modules/registers/server/entryLogs';
import { Screen, PageHead, Card, Tbl, Chip, Lnk } from '@/components/hub/ui';
import { parseWorksOrderNo, worksOrderNo } from '@/lib/orders/worksOrder';

export const metadata = { title: 'Inspection · Ceebuild' };
export const dynamic = 'force-dynamic';

type View = 'offer' | 'tc' | 'qap' | 'report' | 'chem' | 'mech' | 'calibration' | 'log';
const VIEWS: { key: View; en: string; hi: string }[] = [
  { key: 'offer', en: 'Inspection offer', hi: 'इंस्पेक्शन ऑफर' },
  { key: 'tc', en: 'Internal TC', hi: 'इंटरनल TC' },
  { key: 'qap', en: 'QAP', hi: 'QAP' },
  { key: 'report', en: 'Inspection report · signed copy', hi: 'रिपोर्ट · साइन कॉपी' },
  { key: 'chem', en: 'Chemical tests', hi: 'केमिकल टेस्ट' },
  { key: 'mech', en: 'Mechanical tests', hi: 'मैकेनिकल टेस्ट' },
  { key: 'calibration', en: 'Calibration reports', hi: 'कैलिब्रेशन रिपोर्ट' },
  { key: 'log', en: 'Entries log', hi: 'एंट्री लॉग' },
];
const DONE = ['CANCELLED', 'CLOSED', 'ACCEPTED', 'REJECTED'];

/**
 * Inspection (user 04-12-2026, main function 3): tiles on top, the list of the picked view below. Offer = orders with
 * pieces ready and not yet offered; Internal TC is annexed to the offer; QAP approval per order; inspection report /
 * signed copy per call (uploaded on the order's Inspection / MC tab); calibration reports from the F-09 register.
 * Production drawings, chemical / mechanical tests and instruments open their own screens from the left panel.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string; by?: string; t?: string; order?: string; section?: string; week?: string; status?: string; source?: string; msg?: string }> }) {
  const sp = await searchParams;
  const view: View = VIEWS.some((v) => v.key === sp.view) ? (sp.view as View) : 'offer';
  const user = await getSessionUser().catch(() => null);
  const { lang } = await hubContext(user);
  const [rows, instruments, qaps, chem, mech] = await Promise.all([
    inspectionReadyOrders().catch((): ReadyOrderRow[] => []),
    prisma.qaInstrument.findMany({ where: { active: true }, orderBy: [{ dueDate: 'asc' }, { name: 'asc' }], select: { id: true, name: true, instrumentNo: true, calibrationDate: true, dueDate: true, certKey: true } }).catch(() => []),
    prisma.orderQap.findMany({ orderBy: { updatedAt: 'desc' }, select: { id: true, orderId: true, qapNo: true, rev: true, status: true, updatedAt: true, order: { select: { poNumber: true } }, template: { select: { templateId: true, version: true } } } }).catch(() => []),
    labLots('CHEM').catch(() => null),
    labLots('MECH').catch(() => null),
  ]);
  const tests = view === 'chem' ? chem : view === 'mech' ? mech : null;
  const inspLog = view === 'log' ? await inspectionLog().catch(() => []) : [];
  const millTc = view === 'qap' ? await qapMillTcFlags().catch(() => new Map<number, boolean>()) : new Map<number, boolean>();
  const pendingTests = (t: typeof chem) => (t ? t.lots.filter((l) => l.status !== 'PASS').length : 0);
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  const dmy = (s: string | null) => (s ? s.slice(0, 10).split('-').reverse().join('-') : '–');
  const soon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const calDue = instruments.filter((i) => !i.dueDate || ymd(i.dueDate)! <= soon);
  const calls = rows.flatMap((r) => r.calls.map((c) => ({ ...c, orderId: r.orderId, poNumber: r.poNumber, client: r.client }))); // party-ok: inspection-stage views (offer / TC / report) keep the party
  const ready = rows.filter((r) => r.availablePcs > 0);
  const counts: Record<View, number> = {
    offer: ready.length,
    tc: ready.length,
    qap: qaps.length,
    report: calls.filter((c) => !DONE.includes(c.status)).length,
    chem: pendingTests(chem),
    mech: pendingTests(mech),
    calibration: calDue.length,
    log: inspLog.length,
  };
  const pending: Record<View, string> = { offer: 'orders ready', tc: 'to annex', qap: 'on file', report: 'calls open', log: 'call lines', chem: 'lots open / failed', mech: 'lots open / failed', calibration: 'due / expired' };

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
              <span key="o" /* party-ok: inspection stage */><b>{r.poNumber}</b> <BomChip orderId={r.orderId} /></span>,
              r.client ?? '–', // party-ok: inspection stage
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
              <span key="o" /* party-ok: inspection stage */><b>{r.poNumber}</b> <BomChip orderId={r.orderId} /></span>,
              r.client ?? '–', // party-ok: inspection stage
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
            head={[tr(lang, 'QAP no.', 'QAP नं.'), 'Rev', tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Template', 'टेम्पलेट'), tr(lang, 'Status', 'स्थिति'), tr(lang, 'QAP accepts mill TC', 'मिल TC मान्य'), tr(lang, 'Updated', 'अपडेट'), '']}
            rows={qaps.map((q) => [
              <b key="n">{q.qapNo}</b>,
              q.rev,
              <span key="po" /* party-ok: QAP = client document */>{q.order.poNumber} <BomChip orderId={q.orderId} /></span>,
              `${q.template.templateId} v${q.template.version}`,
              <Chip key="s" s={q.status === 'APPROVED' ? 'green' : q.status === 'COMMENTS_RECEIVED' ? 'red' : 'amber'}>{q.status.replace(/_/g, ' ')}</Chip>,
              isAdminRole(user?.role) ? (
                <form key="m" action={setQapMillTcForm} className="flex gap-1">
                  <input type="hidden" name="_back" value="/inspection?view=qap" />
                  <input type="hidden" name="orderId" value={q.orderId} />
                  <select name="accepts" defaultValue={millTc.get(q.orderId) === false ? 'NO' : 'YES'} className="h-8 rounded border px-1 text-sm"><option value="YES">Yes</option><option value="NO">No</option></select>
                  <button className="h-8 rounded bg-slate-800 px-2 text-xs font-semibold text-white">Save</button>
                </form>
              ) : millTc.get(q.orderId) === false ? 'No' : 'Yes',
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
              <span key="o" /* party-ok: inspection stage */><b>{c.poNumber}</b> <BomChip orderId={c.orderId} /></span>,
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

      {tests && (view === 'chem' || view === 'mech') && (() => {
        // User 05-12-2026: weekly production lots per order + section; tabs Open lots | Mark-wise pending | Test results | Failed / NCR.
        const kind = view === 'chem' ? 'CHEM' : 'MECH';
        const t = sp.t === 'marks' || sp.t === 'results' || sp.t === 'failed' || sp.t === 'nabl' ? sp.t : 'open';
        // Rule 241 (Puja 11-12-2026): the lab tests are QC (factory) work – orders by their works order no. (WO-<id>),
        // never the client PO (filter ?order=29 or ?order=WO-29). The inspection-stage views above keep the party.
        const f = { order: String(parseWorksOrderNo(sp.order) ?? sp.order ?? ''), section: sp.section ?? '', week: sp.week ?? '', status: sp.status ?? '', source: sp.source ?? '' };
        const srcOf = (l: LotView) => (l.samples.some((x) => x.source === 'LAB') ? 'LAB' : l.samples.some((x) => x.source === 'MILL') ? 'MILL' : 'NONE');
        const flt = (l: LotView) => (!f.order || String(l.orderId) === f.order) && (!f.section || l.sectionKey === f.section) && (!f.week || `${l.year}-W${String(l.week).padStart(2, '0')}` === f.week) && (!f.status || l.status === f.status) && (!f.source || srcOf(l) === f.source);
        const all = tests.lots.filter(flt);
        const open = all.filter((l) => l.status === 'OPEN');
        const failed = all.filter((l) => l.status === 'FAIL');
        const q = (o: Record<string, string>) => `/inspection?${new URLSearchParams({ view, t, ...f, ...o }).toString()}`;
        const opts = (xs: [string, string][]) => [...new Map(xs).entries()].sort((a, b) => a[1].localeCompare(b[1]));
        const lotHead = (l: LotView) => (
          <span>
            <b>{l.lotNo}</b> · {worksOrderNo(l.orderId)} · {l.sectionLabel} · {l.current ? <Chip s="amber">{tr(lang, `Current lot – as on ${dmy(tests.today)}`, 'चालू लॉट')}</Chip> : `${dmy(l.from)} – ${dmy(l.to)}`} · {l.pcs} pcs{l.kg !== null ? ` · ${l.kg.toLocaleString('en-IN')} kg` : ''}
            <div className="small muted">{l.marks.map((m) => `${m.markNo} – ${m.pcs} pcs`).join(' · ')} = {l.pcs} pcs{l.heats.length ? ` · heat ${l.heats.join(', ')}` : ' · heat not recorded'}</div>
          </span>
        );
        return (
          <Card icon="qc" title={`${tr(lang, kind === 'CHEM' ? 'Chemical tests' : 'Mechanical tests', kind === 'CHEM' ? 'केमिकल टेस्ट' : 'मैकेनिकल टेस्ट')} – ${tr(lang, 'weekly production lots', 'साप्ताहिक लॉट')}`}>
            <Msg msg={sp.msg} />
            <form action={readAllTcsForm} className="flex flex-wrap items-center gap-2" style={{ marginBottom: 8 }}>
              <input type="hidden" name="_back" value={q({})} />
              <button className="h-8 rounded border border-slate-300 bg-white px-3 text-xs font-semibold">{tr(lang, 'Read now (Admin – also runs by itself every hour)', 'अभी पढ़ें (हर घंटे अपने आप)')}</button>
              <Link className="lnk small" href="/quality/tc">{tr(lang, 'Confirm / correct OCR values on Mill TCs', 'मिल TC पर पुष्टि करें')} →</Link>
            </form>
            {!tests.setUp && <p className="small" style={{ color: 'var(--bad)' }}>{tr(lang, 'Lab tests are not set up on the server yet (migration 20261205120000_lab_tests) – lots are shown, saving works after the update.', 'सर्वर पर अभी चालू नहीं।')}</p>}
            <div className="tabs" style={{ marginBottom: 8 }}>
              <Link aria-selected={t === 'open'} href={q({ t: 'open' })}>{tr(lang, 'Open lots', 'खुले लॉट')} ({open.length})</Link>
              <Link aria-selected={t === 'marks'} href={q({ t: 'marks' })}>{tr(lang, 'Mark-wise pending', 'मार्क वार बाकी')} ({all.filter((l) => l.status !== 'PASS').reduce((n, l) => n + l.marks.length, 0)})</Link>
              <Link aria-selected={t === 'results'} href={q({ t: 'results' })}>{tr(lang, 'Test results', 'टेस्ट रिज़ल्ट')} ({all.reduce((n, l) => n + l.samples.filter((x) => x.values.length).length, 0)})</Link>
              <Link aria-selected={t === 'nabl'} href={q({ t: 'nabl' })}>{tr(lang, 'No mill TC / NABL pending', 'मिल TC नहीं / NABL बाकी')} ({all.filter((l) => l.nablPending && l.status !== 'PASS').length})</Link>
              <Link aria-selected={t === 'failed'} href={q({ t: 'failed' })}>{tr(lang, 'Failed / NCR', 'फेल / NCR')} ({failed.length})</Link>
            </div>
            <form action="/inspection" className="flex flex-wrap items-end gap-2" style={{ marginBottom: 10 }}>
              <input type="hidden" name="view" value={view} />
              <input type="hidden" name="t" value={t} />
              <select name="order" defaultValue={f.order} className="h-9 rounded border px-2 text-sm"><option value="">{tr(lang, 'All orders', 'सभी ऑर्डर')}</option>{opts(tests.lots.map((l) => [String(l.orderId), worksOrderNo(l.orderId)])).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              <select name="section" defaultValue={f.section} className="h-9 rounded border px-2 text-sm"><option value="">{tr(lang, 'All sections', 'सभी सेक्शन')}</option>{opts(tests.lots.map((l) => [l.sectionKey, l.sectionLabel])).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              <select name="week" defaultValue={f.week} className="h-9 rounded border px-2 text-sm"><option value="">{tr(lang, 'All weeks', 'सभी सप्ताह')}</option>{opts(tests.lots.map((l) => { const w = `${l.year}-W${String(l.week).padStart(2, '0')}`; return [w, w]; })).map(([v]) => <option key={v} value={v}>{v}</option>)}</select>
              <select name="status" defaultValue={f.status} className="h-9 rounded border px-2 text-sm"><option value="">{tr(lang, 'Any status', 'कोई भी')}</option><option value="OPEN">Open</option><option value="PASS">Pass</option><option value="FAIL">Fail</option></select>
              <select name="source" defaultValue={f.source} className="h-9 rounded border px-2 text-sm"><option value="">{tr(lang, 'Any source', 'कोई भी स्रोत')}</option><option value="LAB">Lab</option><option value="MILL">Mill TC</option><option value="NONE">No result yet</option></select>
              <button className="h-9 rounded bg-slate-800 px-3 text-sm font-semibold text-white">{tr(lang, 'Filter', 'फ़िल्टर')}</button>
            </form>

            {t === 'open' && (
              <div className="grid" style={{ gap: 10 }}>
                {open.map((l) => (
                  <details key={l.lotNo} className="rounded-lg border p-2">
                    <summary style={{ cursor: 'pointer' }}>{lotHead(l)} · <b>{l.samples.filter((x) => x.status === 'PENDING').length}</b> {tr(lang, 'sample(s) to test', 'सैंपल बाकी')}</summary>
                    {l.samples.map((smp) => (
                      <form key={smp.sampleNo} action={saveLabSampleForm} className="rounded border border-slate-200 p-2" style={{ marginTop: 8 }}>
                        <input type="hidden" name="_back" value={q({ t: 'open' })} />
                        <input type="hidden" name="kind" value={kind} />
                        <input type="hidden" name="lotNo" value={l.lotNo} />
                        <input type="hidden" name="sampleNo" value={smp.sampleNo} />
                        <div className="small" style={{ color: 'var(--muted)' }}>{smp.millHeader}</div>
                        <div className="small"><b>{smp.sampleNo}</b> · {tr(lang, 'mark', 'मार्क')} {smp.markNo ?? '–'} · {tr(lang, 'heat', 'हीट')} {smp.heatNo ?? tr(lang, 'not recorded', 'दर्ज नहीं')} · <Chip s={smp.status === 'PASS' ? 'green' : smp.status === 'FAIL' ? 'red' : 'amber'}>{smp.status}</Chip>{smp.source === 'MILL' ? ' · source Mill TC' : ''}</div>
                        <div className="flex flex-wrap gap-3" style={{ marginTop: 6 }}>
                          {l.limits.map((p) => (
                            <label key={p.param} className="text-sm" style={{ width: 170 }}>
                              {p.param}{p.master?.unit ? ` (${p.master.unit})` : ''}
                              <input name={`v_${p.param}`} type="number" step="any" className="h-9 w-full rounded border px-2" />
                              <span className="block text-[11px] leading-tight text-slate-500">{p.remark}</span>
                              <span className="block text-[11px] leading-tight text-slate-500">{smp.millNote[p.param]}</span>
                            </label>
                          ))}
                        </div>
                        <button className="mt-2 h-9 rounded bg-blue-600 px-3 text-sm font-semibold text-white">{tr(lang, 'Save measured values', 'नापी वैल्यू सेव करें')}</button>
                      </form>
                    ))}
                  </details>
                ))}
                {!open.length && <p className="small muted">{tr(lang, 'No open lot.', 'कोई खुला लॉट नहीं।')}</p>}
              </div>
            )}

            {t === 'marks' && (
              <Tbl
                head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Mark', 'मार्क'), tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Lot', 'लॉट'), tr(lang, 'Pcs', 'पीस'), 'kg', tr(lang, 'Lot status', 'स्थिति')]}
                rows={all.filter((l) => l.status !== 'PASS').flatMap((l) => l.marks.map((m) => [worksOrderNo(l.orderId), m.markNo, l.sectionLabel, l.lotNo, m.pcs, m.kg !== null ? m.kg.toLocaleString('en-IN') : '–', <Chip key="s" s={l.status === 'FAIL' ? 'red' : 'amber'}>{l.status === 'FAIL' ? 'Fail' : 'Test pending'}</Chip>]))}
                empty={tr(lang, 'Nothing pending.', 'कुछ बाकी नहीं।')}
              />
            )}

            {t === 'results' && (
              <Tbl
                head={[tr(lang, 'Lot', 'लॉट'), tr(lang, 'Sample', 'सैंपल'), tr(lang, 'Heat', 'हीट'), tr(lang, 'Values', 'वैल्यू'), tr(lang, 'Source', 'स्रोत'), tr(lang, 'Result', 'रिज़ल्ट'), tr(lang, 'By / when', 'किसने / कब')]}
                rows={all.flatMap((l) => l.samples.filter((x) => x.values.length).map((x) => [
                  <span key="l"><b>{l.lotNo}</b><div className="small muted">{worksOrderNo(l.orderId)} · {l.sectionLabel}</div></span>,
                  x.sampleNo,
                  x.heatNo ?? '–',
                  <span key="v">{x.values.map((v) => <div key={v.param}>{v.param} {v.value} – <span style={{ color: v.result === 'FAIL' ? 'var(--bad)' : undefined }}>{v.label}</span></div>)}</span>,
                  x.source === 'MILL' ? x.values[0]?.source ?? 'Mill TC' : 'Lab',
                  <Chip key="r" s={x.status === 'PASS' ? 'green' : x.status === 'FAIL' ? 'red' : 'amber'}>{x.status}</Chip>,
                  `${x.by ?? '–'}${x.at ? ` · ${new Date(x.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}`,
                ]))}
                empty={tr(lang, 'No result yet.', 'अभी कोई रिज़ल्ट नहीं।')}
              />
            )}

            {t === 'nabl' && (
              <Tbl
                head={[tr(lang, 'Lot', 'लॉट'), tr(lang, 'Heat(s)', 'हीट'), tr(lang, 'Why', 'क्यों'), tr(lang, 'Status', 'स्थिति')]}
                rows={all.filter((l) => l.nablPending && l.status !== 'PASS').map((l) => [lotHead(l), l.heats.join(', ') || '–', l.samples[0]?.millHeader ?? '–', <Chip key="s" s={l.status === 'FAIL' ? 'red' : 'amber'}>{l.status === 'FAIL' ? 'Fail' : 'NABL / in-house test to be arranged'}</Chip>])}
                empty={tr(lang, 'Every lot has a confirmed mill TC for its own heat.', 'हर लॉट का मिल TC है।')}
              />
            )}

            {t === 'failed' && (
              <Tbl
                head={[tr(lang, 'Lot', 'लॉट'), tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Failed sample', 'फेल सैंपल'), 'NCR', '']}
                rows={failed.map((l) => [
                  lotHead(l),
                  worksOrderNo(l.orderId),
                  l.samples.filter((x) => x.status === 'FAIL').map((x) => `${x.sampleNo}${x.heatNo ? ` (heat ${x.heatNo})` : ''}: ${x.values.filter((v) => v.result === 'FAIL').map((v) => `${v.param} ${v.value}`).join(', ')}`).join('; '),
                  l.samples.find((x) => x.ncrId)?.ncrId ? `#${l.samples.find((x) => x.ncrId)!.ncrId}` : '–',
                  <Lnk key="n" href="/production/ncr">{tr(lang, 'Open NCR', 'NCR खोलें')}</Lnk>,
                ])}
                empty={tr(lang, 'No failed lot.', 'कोई फेल लॉट नहीं।')}
              />
            )}
            <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Lots close every Monday 00:00 (ISO week) per order + section; the running week is the current lot, open for tests at once. Samples: QAP rule, else chemical 1 per heat per section and mechanical 1 per heat per section per lot. Only measured values are entered – never prefilled. A fail raises an NCR to Admin and blocks the lot from the inspection offer until it is closed. Mill TC values of a heat count as results (source Mill TC).', 'हर सोमवार लॉट बंद; सिर्फ़ नापी वैल्यू; फेल = NCR।')}</p>
          </Card>
        );
      })()}

      {view === 'log' && (
        <Card icon="qc" title={tr(lang, 'Entries done and what the app mapped them to – inspection', 'इंस्पेक्शन एंट्री लॉग')}>
          <EntryLog rows={inspLog} admin={false} />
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
