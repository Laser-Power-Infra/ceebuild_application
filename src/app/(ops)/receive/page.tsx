import { Fragment } from 'react';
import { markStages } from '@/modules/viewBy/server/markStages';
import { MarkStagesPanel } from '@/modules/viewBy/ui/MarkStagesPanel';
import { ToValidateStrip } from '@/modules/drawingValidation/ui/ToValidateStrip';
import { BomChip } from '@/components/BomChip';
import { isAdminRole } from '@/lib/auth/session';
import { TallyPendingHere } from '@/modules/finance/ui/FlowPending';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { getSessionUser } from '@/lib/auth/server';
import { currentRole } from '@/lib/useCanEdit';
import { can, isFactoryLogin } from '@/lib/auth/permissions';
import { hubContext } from '@/lib/ui/hubServer';
import { tr } from '@/lib/ui/hub';
import { lengthVsTolerance } from '@/lib/stores/inward';
import { openPoSectionCount, recentReceipts, tcPendingReceipts, vendorsWithOpenPo } from '@/modules/stores/server/inward';
import { tallyIncoming } from '@/modules/stores/server/tallyIncoming';
import { getNotifySettings } from '@/modules/vendor/server/master';
import { savePurchaseEntryForm } from '@/app/actions/stores';
import { StagedFileField } from '@/modules/factory/ui/StagedFileField';
import { ManualInwardForm } from '@/modules/stores/ui/ManualInwardForm';
import { TcUploadBox } from '@/modules/stores/ui/TcUploadBox';
import { orderIndentStatus } from '@/modules/drawingmap/server/validation';
import { cutWaiting, entryLines, orderStageProgress, sectionShare, stageCards, unmappedCount, stageSummary } from '@/modules/production/server/dailyPlan';
import { addFactoryPersonForm, addFoundStockForm, importFoundStockForm, physicalCountForm, saveStageEntryForm, setDutiesForm, stockCountForm, stockOutForm } from '@/app/actions/stores';
import { stockCheckView } from '@/modules/satya/server/stockCheck';
import { STOCK_GROUP_LABEL, isPhysical, isStale, type StockGroup } from '@/lib/satya/stockCheck';
import { factoryPeople, missingEntries, whoEnteredWhat } from '@/modules/satya/server/access';
import { getJobCard, machineTiles } from '@/modules/factory/server/maintenance';
import { generateMaintCardForm, machineProblemForm, maintLineForm, maintPhotoForm } from '@/app/actions/stores';
import { ENTRY_RIGHTS } from '@/lib/factory/entryRights';
import { barsUsedByEntries, hoOrderList, OPENING_STOCK_DATE, physicalStockView } from '@/modules/satya/server/physicalStock';
import { barsUsedForm } from '@/app/actions/stores';
import { btn, field, Msg } from '@/modules/stores/ui/kit';
import { AddEntryDialog } from '@/components/hub/AddEntryDialog';
import { EntryLog } from '@/components/hub/EntryLog';
import { entryDeleteStates } from '@/modules/stores/server/entryDelete';
import { EntryDeleteCell } from '@/modules/stores/ui/EntryDelete';
import { ApprovePageNote } from '@/modules/drawingmap/ui/ApprovePageNote';
import { productionEntryLog } from '@/modules/production/server/entryList';
import { deleteTrialReceiptForm, editReceiptLotForm, orderCloseRequestForm, setCardMachineForm, stageFromStockForm } from '@/app/actions/stores';
import { Screen, PageHead, Card, Tbl, Chip, Lnk } from '@/components/hub/ui';
import { fixHref } from '@/lib/ui/fixHref';
import { factoryLogRow, factoryOrderHref, worksOrderNo } from '@/lib/orders/worksOrder';
import { isSquareBar } from '@/lib/outsideJob/rules';
import { PrintSectionButton } from '@/components/hub/PrintSectionButton';
import { FOUND_STAGES } from '@/lib/stores/foundStock';
import { cleanInHandSort, SORT_LABEL, sortInHand } from '@/lib/orders/inHand';
import { ENTRY_STAGES, emptyStageHelp, pickStage, stageHrefOfOp } from '@/lib/factory/stageEntry';
import { StagePicker } from '@/modules/factory/ui/StagePicker';
import { CardEntryTable } from '@/modules/factory/ui/CardEntryTable';
import { BarCutEntry, type BarCutCard } from '@/modules/factory/ui/BarCutEntry';
import { LineItemTable } from '@/modules/factory/ui/LineItemTable';
import { GalvReadyTable } from '@/modules/factory/ui/GalvReadyTable';
import { galvReadyView, stageCheckLines } from '@/modules/factory/server/stageFlow';
import { istDay } from '@/lib/factory/stageFlow';
import { PriorityBadge } from '@/modules/production/ui/MarkPriorityBadge';
import { entryPeopleLists } from '@/modules/production/server/entryPeople';
import { entriesByLine } from '@/modules/production/server/lineEntries';
import { KantaRecordCell, KantaSlipsFormField } from '@/modules/factory/ui/KantaSlips';
import { ApprovedDrawingCell } from '@/modules/drawingmap/ui/ApprovedDrawingCell';
import { NO_CUT_FILTER, cardCutRows, cardMatchesCut, cutFilterOn, cutFilterOptions, cutFilterQs, cutMatch, readCutFilter, resolveCutFilter, shownOf } from '@/lib/factory/cutFilter';
import { CutFilterBar } from '@/modules/factory/ui/CutFilterBar';
import { SectionLinePicker } from '@/modules/factory/ui/SectionLinePicker';
import { comingLines, type ComingRow } from '@/modules/production/server/stageComing';
import { comingPcs, nothingYetNote, pickStageView } from '@/lib/factory/stageComing';
import { CardPhotoBox } from '@/modules/factory/ui/CardPhotoBox';
import { pendingCardPhotoLines } from '@/modules/factory/server/cardPhoto';

export const metadata = { title: 'Factory entry · Ceebuild' };
export const dynamic = 'force-dynamic';

const ROWS = 8;

/** Stage tabs (Puja spec 04-12 FAC-PRD; user 04-12: entry tab per stage). Inspection / galvanising open their screens.
 * Puja 06-12-2026: one "Stage entry" screen – the stages are a picker (src/lib/factory/stageEntry.ts); Rework is in the
 * picker and opens its own screen. */
const STAGES = ENTRY_STAGES.filter((x) => x.key !== 'rework');
type Tab = 'enter' | 'check' | 'tc' | 'history';

/**
 * Factory entry (Puja 04-12-2026, "Factory entry section – simplified redesign", FAC-PUR). Home tabs: Purchase entry |
 * Drawings | Production | Sampling. Purchase entry = party -> section -> rows (length received + pcs) -> TC or
 * "TC not received"; no PO / client order is ever picked. Entries are independent; the app maps them to the open
 * PO / indent lines in the background and shows the result back (length check, balance, TC pending).
 * Layout rule: one table per tab, never stacked.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ sb?: string; home?: string; stage?: string; who?: string; from?: string; to?: string; tab?: string; vendor?: string; section?: string; msg?: string; op?: string; ln?: string; osort?: string; odir?: string; fsec?: string; flen?: string; view?: string; manual?: string }> }) {
  const sp = await searchParams;
  const user = await getSessionUser().catch(() => null);
  const { lang, role: hubRole } = await hubContext(user);
  const mgmt = hubRole !== 'production';
  const isAdmin = isAdminRole(user?.role);
  // User 14-12-2026: Orders in hand shows the order (client PO) no. beside the WO no. – not to a factory / QC login (rule 241).
  const showOrderNo = !isFactoryLogin(user?.role);
  const myRole = await currentRole();
  const approvalsHref = fixHref(myRole, '/approvals');
  const edit = can(myRole, 'receipt.edit');
  // Production entries: shop floor only, never at office level (user 05-12-2026).
  const canEntry = can(myRole, 'productionEntry.edit');
  const tab: Tab = (['enter', 'check', 'tc', 'history'] as const).includes(sp.tab as Tab) ? (sp.tab as Tab) : 'enter';
  // User 04-12-2026: Satya's first tab = indent approval (draft indents, line by line), then purchase entry.
  const home = sp.home === 'audit' ? 'audit' : sp.home === 'maint' ? 'maint' : sp.home === 'people' ? 'people' : sp.home === 'summary' ? 'summary' : sp.home === 'stock' ? 'stock' : sp.home === 'indent' ? 'indent' : sp.home === 'purchase' || sp.tab ? 'purchase' : 'production'; // user 04-12-2026: Production entry is function 1
  const stockTab = sp.stage === 'found' || sp.stage === 'out' || sp.stage === 'used' ? sp.stage : 'count';
  const [phys, hoOrders] = home === 'stock' || home === 'summary' ? await Promise.all([physicalStockView().catch(() => null), hoOrderList().catch(() => [])] as const) : ([null, []] as const);
  // Wrong stock entry: Request delete / Delete (Admin) per free store row (Puja 07-12-2026, entry delete with approval).
  const outDel = home === 'stock' && stockTab === 'out' && phys && user ? await entryDeleteStates('STORE_STOCK', phys.rows.filter((r) => !r.assignedTo).map((r) => r.id), user).catch(() => null) : null;
  // Stock check over everything Management Review counts (Puja 06-12-2026).
  const chk = (home === 'stock' && (sp.stage ?? 'count') === 'count') || home === 'summary' ? await stockCheckView().catch(() => null) : null;
  const stage = pickStage(sp.stage);
  // Speed (23-12-2026, DB on Neon ≈ 85 ms a round trip; Stage entry took ~20 s): every read that does not need another
  // one's result starts here at once and runs side by side; each is awaited where it is used below.
  const isProd = home === 'production';
  const pre = {
    stageLines: isProd ? entryLines({ operations: stage.ops, completedDays: 7 }).catch(() => []) : Promise.resolve([]),
    coming: isProd && stage.ops.length > 0 && stage.key !== 'cut' ? comingLines(stage.ops).catch((e) => (console.error('[stage entry] coming', e), [] as ComingRow[])) : Promise.resolve([] as ComingRow[]),
    galvView: isProd && stage.view === 'galvReady' ? galvReadyView().catch(() => null) : Promise.resolve(null),
    stageTestLines: isProd ? stageCheckLines(stage.ops).catch(() => ({})) : Promise.resolve({}),
    sCards: isProd ? stageCards(stage.ops).catch(() => ({ cards: [], machines: [] })) : Promise.resolve({ cards: [], machines: [] }),
    entryPeople: isProd ? entryPeopleLists().catch(() => ({ contractors: [], employees: [] })) : Promise.resolve({ contractors: [], employees: [] }),
    waitingCut: isProd ? cutWaiting(stage.ops).catch(() => []) : Promise.resolve([]),
    stageLog: isProd && stage.ops.length ? productionEntryLog(stage.ops).catch(() => []) : Promise.resolve([]),
    ppl: user && home === 'people' ? factoryPeople(user).then((v) => ({ v, err: null as string | null }), (e) => ({ v: null, err: e instanceof Error ? e.message : String(e) })) : user ? factoryPeople(user).then((v) => ({ v, err: null as string | null }), () => ({ v: null, err: null as string | null })) : Promise.resolve({ v: null, err: null as string | null }),
    // Purchase-side reads only where they are shown (Material in, Reports); elsewhere the "Material in (n)" tab count
    // comes from a 60-second cache.
    purchase: Promise.all([
      home === 'purchase' || home === 'summary' ? orderIndentStatus().then((r) => r.filter((x) => x.state === 'DRAFT')).catch(() => []) : Promise.resolve([]),
      home === 'purchase' ? vendorsWithOpenPo().catch(() => []) : Promise.resolve(null),
      home === 'purchase' ? recentReceipts(40).catch(() => []) : Promise.resolve([]),
      home === 'purchase' || home === 'summary' ? tcPendingReceipts().catch(() => []) : Promise.resolve([]),
      home === 'purchase' ? getNotifySettings().catch(() => null) : Promise.resolve(null),
      home === 'purchase' ? Promise.resolve(null) : openPoSectionCount().catch(() => null),
    ] as const),
  };
  // Backlog 3.4: lines finished on the last 7 days come too (Completed section of the stage).
  const stageLines = await pre.stageLines;
  // Rule 221 (Puja 10-12-2026: "when no job is available … add one more tab: pending / coming to the stage"): every later
  // stage has a read-only "Coming to <stage>" tab – open card lines whose route has the stage while pieces are still at
  // an earlier stage (batched read). It opens by default when no line item has pieces ready here.
  const hasComing = home === 'production' && stage.ops.length > 0 && stage.key !== 'cut';
  const coming = await pre.coming;
  const readyLines = stageLines.filter((l) => l.balance > 0 && l.ready > 0).length;
  const view = hasComing ? pickStageView(sp.view, { stageKey: stage.key, readyLines }) : 'lines';
  const comingTotal = comingPcs(coming);
  const comingCut = coming.map((r) => ({ section: r.sectionLabel, lengthMm: r.cutLengthMm }));
  const comF = view === 'coming' ? resolveCutFilter(readCutFilter(sp), comingCut) : NO_CUT_FILTER;
  const comOpts = cutFilterOptions(comingCut, comF);
  const comShown = cutFilterOn(comF) ? coming.filter((r) => cutMatch(comF, r.sectionLabel, r.cutLengthMm)) : coming;
  const stageHome = `/receive?home=production&stage=${stage.key}`;
  // Rule 221: a later stage with no card line at all (none has it in its route) says why, with the route editor link.
  const emptyHelp = home === 'production' && stageLines.length === 0 && coming.length === 0 ? emptyStageHelp(stage) : null;
  const todayIst = istDay(new Date());
  // Ready for galvanising (4.1) list and the stage's QA check lines (test grid on + Entry).
  const galvView = await pre.galvView;
  const stageTestLines = await pre.stageTestLines;
  const undoCtx = { user: { id: user?.id ?? 0, isAdmin }, today: todayIst };
  // Rule 241 (Puja 11-12-2026): factory screen – orders by works order no. only.
  const rLog = home === 'purchase' && sp.tab === 'history' ? (await (await import('@/modules/stores/server/inward')).receiptLog().catch(() => [])).map((r) => factoryLogRow(r)) : [];
  const sCards = await pre.sCards;
  // Done-by names for the inline entry: fabrication contractors (party master) and active users.
  const entryPeople = await pre.entryPeople;
  const lineEntries = home === 'production' ? await entriesByLine([...stageLines.map((l) => l.cardLineId), ...sCards.cards.flatMap((c) => c.lineItems.map((l) => l.id))], [...new Set<string>(stage.ops)]).catch(() => ({})) : {};
  const waitingCut = await pre.waitingCut;
  // Cutting: section + cut-length filter (Puja 10-12-2026) – in memory on the cards / lines above, no extra query. The
  // forms' _back keeps fsec / flen so the filter stays on after Save.
  const isCut = home === 'production' && stage.key === 'cut';
  // Bar cards of the cutting stage for the bar-wise entry (section → card → bars cut).
  const barCutCards: BarCutCard[] = isCut
    ? sCards.cards.filter((c) => !c.completed).map((c) => ({
        cardId: c.cardId, cardNo: c.cardNo, section: c.section, barLengthMm: c.barLengthMm, bars: c.bars, operation: c.operation,
        machineId: c.machineId, machineCode: c.machineCode,
        pattern: c.barRows.map((g) => `${g.head}: ${g.cuts.map((x) => `${x.lengthMm} × ${x.qty}`).join(' + ')}`),
        lines: c.lineItems.map((l) => ({ id: l.id, orderId: l.orderId, markNo: l.markNo, cutLengthMm: l.cutLengthMm, planned: l.planned, balance: l.balance })),
      }))
    : [];
  const todayLines = stageLines.filter((l) => l.balance > 0 || (!!l.lastAt && istDay(l.lastAt) === todayIst));
  const cutRows = isCut ? [...todayLines.map((l) => ({ section: l.sectionLabel, lengthMm: l.cutLengthMm })), ...sCards.cards.flatMap(cardCutRows)] : [];
  const cutF = isCut ? resolveCutFilter(readCutFilter(sp), cutRows) : { sec: null, len: null };
  const cutOn = cutFilterOn(cutF);
  const cutOpts = cutFilterOptions(cutRows, cutF);
  const shownLines = cutOn ? todayLines.filter((l) => cutMatch(cutF, l.sectionLabel, l.cutLengthMm)) : todayLines;
  const shownCards = cutOn ? sCards.cards.filter((c) => cardMatchesCut(cutF, c)) : sCards.cards;
  const cutQs = cutFilterQs(cutF);
  const stageBack = `/receive?home=production&stage=${stage.key}${cutQs}`;
  const cutCount = `${shownLines.length} ${tr(lang, 'of', 'में से')} ${todayLines.length} ${tr(lang, 'lines', 'लाइन')} · ${shownCards.filter((c) => !c.completed).length} ${tr(lang, 'of', 'में से')} ${sCards.cards.filter((c) => !c.completed).length} ${tr(lang, 'bar cards', 'बार कार्ड')}`;
  const stageLog = await pre.stageLog;
  const progress = home === 'summary' ? await orderStageProgress().catch(() => []) : [];
  // Orders in hand date sort (user 05-12-2026): due (default) / PO / MC received / indent / production start; blanks last.
  const osort = cleanInHandSort(sp.osort);
  const odesc = sp.odir === 'desc';
  const sortedProgress = sortInHand(progress, osort, odesc);
  const dmy = (d: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('-') : '–');
  const secShare = home === 'summary' ? await sectionShare().catch(() => []) : [];
  const unmapped = home === 'summary' ? await unmappedCount().catch(() => ({ entries: 0, pcs: 0 })) : { entries: 0, pcs: 0 };
  const closed = home === 'summary' ? await prisma.order.findMany({ where: { cancelStatus: { in: ['CLOSED', 'SHORT_CLOSED'] } }, orderBy: { cancelDate: 'desc' }, take: 50, select: { id: true, cancelStatus: true, cancelDate: true } }).catch(() => []) : [];
  const barUse = home === 'stock' && sp.stage === 'used' ? await barsUsedByEntries(false, null).catch(() => []) : [];
  const summary = home === 'summary' ? await stageSummary(STAGES.map((x) => ({ key: x.key, label: tr(lang, x.en, x.hi), ops: x.ops }))).catch(() => []) : [];
  // Work waiting per stage (user 05-12-2026): pieces ready on released cards + cut stock waiting outside cards; 0 = idle.
  const stageWork = home === 'summary'
    ? await Promise.all(
        STAGES.filter((x) => x.ops.length).map(async (x) => {
          const c = summary.find((y) => y.key === x.key);
          const cut = await cutWaiting(x.ops).catch(() => []);
          return {
            key: x.key,
            label: tr(lang, x.en, x.hi),
            ready: c?.ready ?? 0,
            fromStock: cut.reduce((t, w) => t + w.waiting, 0),
            kg: (c?.readyKg ?? 0) + cut.reduce((t, w) => t + (w.waitingKg ?? 0), 0),
            noWt: (c?.noWtPcs ?? 0) + cut.reduce((t, w) => t + (w.waitingKg === null ? w.waiting : 0), 0),
            isCut: x.key === 'cut',
            moved: c?.moved ?? null,
          };
        }),
      )
    : [];
  // User 05-12-2026: "Who entered what" shows each user only their own entries; Admin sees everyone.
  const auditWho = isAdminRole(user?.role) ? (Number(sp.who) || null) : (user?.id ?? -1);
  const audit = home === 'audit' ? await whoEnteredWhat({ userId: auditWho, from: sp.from ?? null, to: sp.to ?? null }).catch(() => null) : null;
  const maint = home === 'maint' ? await getJobCard().catch(() => null) : null;
  const tiles = home === 'maint' ? await machineTiles().catch(() => []) : [];
  const trend = (a: number, b: number) => (a > b ? <span style={{ color: 'var(--ok)' }}>▲ {a}</span> : a < b ? <span style={{ color: 'var(--bad)' }}>▼ {a}</span> : <span className="muted">= {a}</span>);
  // Never a silently empty page (05-12-2026): a failed read shows its reason.
  const { v: ppl, err: pplErr } = await pre.ppl;
  const missing = ppl ? await missingEntries(ppl.people).catch(() => []) : [];
  const me = ppl?.people.find((p) => p.login && p.login === user?.username) ?? null;
  const mine = missing.filter((m) => m.missing > 0 && (!me?.duties || me.duties.includes(m.key)));
  const fmtAt = (s: string) => new Date(s).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const [indents, vendorsRead, recent, tcPending, ns, cachedSecCount] = await pre.purchase;
  const vendors = vendorsRead ?? [];
  const materialInCount = vendorsRead ? vendorsRead.reduce((t, v) => t + v.sections.length, 0) : cachedSecCount;
  // All incoming steel as per Tally with section (indent back-mapping) and TC status (Puja 05-12-2026).
  const incoming = home === 'purchase' ? await tallyIncoming().catch(() => null) : null;
  // Rule 241 (Puja 11-12-2026): the client orders of those Tally lines (PO nos. on the indents) by works order no.; an
  // old order that is not in the app = "old order".
  const woOfPo = incoming ? new Map((await prisma.order.findMany({ select: { id: true, poNumber: true } }).catch(() => [])).map((o) => [String(o.poNumber).toUpperCase(), worksOrderNo(o.id)])) : null; // party-ok: lookup only
  const woOrders = (s: string) => [...new Set(s.split(',').map((p) => p.trim()).filter(Boolean).map((p) => woOfPo?.get(p.toUpperCase()) ?? tr(lang, 'old order', 'पुराना ऑर्डर')))].join(', ');
  const tcGap = incoming?.counts.notInApp ?? 0;
  const tol = ns?.defaultTolPlusMaxMm ?? 30;
  const vendorId = Number(sp.vendor) || 0;
  const vendor = vendors.find((v) => v.id === vendorId) ?? null;
  const section = vendor?.sections.find((s) => s.sectionKey === sp.section) ?? null;
  const checkRows = recent.flatMap((r) => r.lots.map((l) => ({ r, l, st: lengthVsTolerance(l.orderedLengthMm, l.measuredLengthMm, tol) })));
  const badLen = checkRows.filter((x) => x.st !== 'OK').length;
  const back = `/receive?home=purchase&tab=enter${vendorId ? `&vendor=${vendorId}` : ''}`;
  // Manual entry (user 14-12-2026): party, section, length received, pcs and kg typed by hand – no open PO line needed.
  const manual = home === 'purchase' && tab === 'enter' && sp.manual === '1' && edit;

  // User 04-12-2026 "redefine the tabs … simplified": six top tabs, each function once; related screens are sub-tabs.
  const group = home === 'indent' ? 'approve' : home === 'summary' || home === 'people' || home === 'audit' ? 'reports' : home;
  const missingTotal = missing.reduce((t, m) => t + m.missing, 0);
  const homeTabs = (
    <>
      <div className="tabs cb-pagetabs" style={{ marginBottom: 8 }}>
        <Link aria-selected={group === 'production'} href="/receive?home=production">1 · {tr(lang, 'Stage entry', 'स्टेज एंट्री')}</Link>
        {/* Puja 06-12-2026: indent lines are released from HO (Purchase / Office) – not a Factory tab. */}
        {/* No draft count here (Puja 11-12-2026, rule 230): drafts are approved on their order's RM Indent tab. */}
        {mgmt && <Link aria-selected={group === 'approve'} href="/receive?home=indent">2 · {tr(lang, 'Approve', 'अप्रूव')}</Link>}
        <Link aria-selected={group === 'purchase'} href="/receive?home=purchase">3 · {tr(lang, 'Material in', 'माल आया')} {materialInCount !== null && <span className="small">({materialInCount})</span>}</Link>
        <Link aria-selected={group === 'stock'} href="/receive?home=stock">4 · {tr(lang, 'Stock', 'स्टॉक')}</Link>
        <Link aria-selected={group === 'maint'} href="/receive?home=maint">5 · {tr(lang, 'Machines', 'मशीनें')}</Link>
        <Link aria-selected={group === 'reports'} href="/receive?home=summary">6 · {tr(lang, 'Reports', 'रिपोर्ट')}{missingTotal ? <span className="small" style={{ color: 'var(--bad)' }}> ({missingTotal} {tr(lang, 'missing', 'बाकी')})</span> : null}</Link>
      </div>
      {group === 'approve' && (
        <div className="tabs cb-pagetabs" style={{ marginBottom: 12 }}>
          <Link aria-selected href="/receive?home=indent">{tr(lang, 'Indent lines', 'इंडेंट लाइन')}</Link>
          <Link href="/factory/drawing-validation">{tr(lang, 'Production drawings', 'पार्ट ड्रॉइंग')}</Link>
        </div>
      )}
      {group === 'reports' && (
        <div className="tabs cb-pagetabs" style={{ marginBottom: 12 }}>
          <Link aria-selected={home === 'summary'} href="/receive?home=summary">{tr(lang, 'Orders progress', 'ऑर्डर प्रगति')}</Link>
          <Link aria-selected={home === 'people'} href="/receive?home=people">{tr(lang, 'Who does what · missing entries', 'कौन क्या करेगा · बाकी एंट्री')}</Link>
          <Link aria-selected={home === 'audit'} href="/receive?home=audit">{tr(lang, 'Who entered what', 'किसने क्या भरा')}</Link>
        </div>
      )}
    </>
  );
  const TITLE: Record<string, [string, string]> = {
    indent: ['Approve indent lines', 'इंडेंट लाइन अप्रूव'],
    purchase: ['Material in – purchase entry', 'माल आया – एंट्री'],
    production: ['Stage entry', 'स्टेज एंट्री'],
    stock: ['Stock', 'स्टॉक'],
    maint: ['Machines & maintenance', 'मशीन और मेंटेनेंस'],
    summary: ['Orders progress', 'ऑर्डर प्रगति'],
    people: ['Who does what', 'कौन क्या करेगा'],
    audit: ['Who entered what', 'किसने क्या भरा'],
  };

  return (
    <Screen>
      <PageHead eyebrow={tr(lang, 'Factory entry', 'फैक्ट्री एंट्री')} title={tr(lang, TITLE[home][0], TITLE[home][1])} />
      {/* Puja 26-12-2026: card photo instead of forms – rows read from the hand-filled card, supervisor confirms. */}
      {home === 'production' && (
        <div data-no-autotab className="mb-3">
          <CardPhotoBox rows={(await pendingCardPhotoLines()).map((r) => ({ id: r.id, readId: r.read_id, cardNo: r.card_no, markNo: r.mark_no, operation: r.operation, date: r.entry_date ? new Date(r.entry_date).toISOString().slice(0, 10) : null, qty: r.qty, status: r.status, note: r.note, by: r.created_by }))} />
        </div>
      )}
      {home === 'production' && (await markStages().then((rows) => (rows.length ? (
        // Puja 22-12-2026 ("ye blank kyu arha h"): this collapsed panel holds a table, so the auto tabs (rule 279) made it
        // the first tab and the bar cards under the Section / Cut length filter were hidden in another tab – kept out of the tabs.
        <details data-no-autotab className="mb-3 rounded-lg border border-slate-200 bg-white p-3">
          <summary className="cursor-pointer text-sm font-semibold">{tr(lang, 'Where every mark stands – all stages, all orders', 'हर मार्क कहाँ है – सभी स्टेज')} · {rows.length}</summary>
          <div className="mt-2"><MarkStagesPanel rows={rows} /></div>
        </details>
      ) : null)).catch(() => null))}
      <ToValidateStrip user={user} />
      {homeTabs}
      <Msg msg={sp.msg} />
      {mine.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm" style={{ marginBottom: 12 }}>
          <b>{tr(lang, 'Needs your attention', 'आपका ध्यान चाहिए')}:</b>{' '}
          {mine.map((m, i) => (
            <span key={m.key}>{i ? ' · ' : ''}{m.label}: <b>{m.missing}</b> {m.what}</span>
          ))}
        </div>
      )}
      {home === 'maint' && tiles.length > 0 && (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(210px,1fr))', gap: 8, marginBottom: 12 }}>
          {tiles.map((t) => (
            <details key={t.id} className="rounded-lg border p-2" style={t.idle ? { background: '#8a0303', color: '#fff', borderColor: '#5c0000' } : { background: '#fff' }}>
              <summary className="cursor-pointer" style={{ listStyle: 'none' }}>
                <div className="flex items-center justify-between"><b>{t.code}</b><span className="small">{t.idle ? t.idleWhy : `${tr(lang, 'today', 'आज')} ${t.today} pcs`}</span></div>
                <div className="small" style={{ opacity: 0.85 }}>{t.name}</div>
                <div className="small" style={t.idle ? { color: '#fff' } : undefined}>
                  {tr(lang, 'Day', 'दिन')} {trend(t.yesterday, t.dayBefore)} · {tr(lang, 'Week', 'हफ़्ता')} {trend(t.week, t.prevWeek)} · {tr(lang, 'Month', 'महीना')} {trend(t.month, t.prevMonth)}
                </div>
              </summary>
              <form action={machineProblemForm} className="space-y-1" style={{ marginTop: 6, color: '#0f172a' }}>
                <input type="hidden" name="_back" value="/receive?home=maint" />
                <input type="hidden" name="machineId" value={t.id} />
                <textarea name="problem" required minLength={3} rows={2} placeholder={tr(lang, 'What is wrong?', 'क्या खराबी है?')} className={`${field} w-full`} style={{ height: 'auto' }} />
                <input type="file" name="photo" accept="image/*" capture="environment" className="text-xs" style={{ color: t.idle ? '#fff' : undefined }} />
                <label className="text-xs" style={{ color: t.idle ? '#fff' : undefined }}><input type="checkbox" name="askAi" defaultChecked /> {tr(lang, 'Ask AI for possible causes', 'AI से संभावित कारण पूछें')}</label>
                <button className={btn}>{tr(lang, 'Record problem', 'समस्या दर्ज करें')}</button>
              </form>
            </details>
          ))}
        </div>
      )}
      {home === 'maint' && maint && (
        <Card
          title={`${tr(lang, 'Maintenance job card', 'मेंटेनेंस जॉब कार्ड')} · ${maint.date.split('-').reverse().join('-')} · 09:00 – 18:00${maint.card ? ` · ${maint.card.assignee}` : ''}`}
          icon="card"
          right={maint.card ? <a className="lnk small" href={`/maintenance-print?date=${maint.date}`} target="_blank" rel="noreferrer">{tr(lang, 'Print job card', 'जॉब कार्ड प्रिंट')} →</a> : null}
        >
          {!maint.card ? (
            <form action={generateMaintCardForm} className="flex flex-wrap gap-2">
              <input type="hidden" name="_back" value="/receive?home=maint" />
              <input type="hidden" name="date" value={maint.date} />
              <input name="assignee" defaultValue={maint.maintenancePerson ?? ''} placeholder={tr(lang, 'Maintenance person', 'मेंटेनेंस व्यक्ति')} className={field} required />
              {/* R109: machine entry first – the card is made only after this answer. */}
              <label className="text-sm">
                {tr(lang, 'Currently working on which machine?', 'अभी किस मशीन पर काम चल रहा है?')}{' '}
                <select name="currentMachine" required defaultValue="" className={field}>
                  <option value="" disabled>–</option>
                  <option value="NONE">{tr(lang, 'None – free', 'कोई नहीं – खाली')}</option>
                  {(maint.machines ?? []).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select>
              </label>
              <button className={btn}>{tr(lang, "Make today's job card", 'आज का जॉब कार्ड बनाएँ')}</button>
            </form>
          ) : (
            <Tbl
              head={['#', tr(lang, 'Machine', 'मशीन'), tr(lang, 'Job', 'काम'), tr(lang, 'Status', 'स्थिति'), tr(lang, 'Start / End', 'शुरू / खत्म'), tr(lang, 'From printed card (HH:MM)', 'प्रिंट कार्ड से (HH:MM)')]}
              rows={maint.card.lines.map((l, n) => {
                const t = (s: string | null) => (s ? new Date(s).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }) : '–');
                return [
                  n + 1,
                  l.machine,
                  <span key="j">{l.task}{l.kind === 'BREAKDOWN' ? <Chip s="red">{tr(lang, 'Breakdown', 'ब्रेकडाउन')}</Chip> : null}</span>,
                  l.done ? <Chip key="s" s="green">{tr(lang, 'Done', 'पूरा')}</Chip> : l.notDone ? <Chip key="s" s="amber">{tr(lang, 'Not done', 'नहीं हुआ')}</Chip> : l.startedAt ? <Chip key="s" s="amber">{tr(lang, 'Running', 'चालू')}</Chip> : <Chip key="s" s="grey">{tr(lang, 'To do', 'बाकी')}</Chip>,
                  <span key="se" className="flex items-center gap-1">
                    {t(l.startedAt)} – {t(l.finishedAt)}
                    {!l.done && (
                      <form action={maintLineForm}>
                        <input type="hidden" name="_back" value="/receive?home=maint" />
                        <input type="hidden" name="lineId" value={l.id} />
                        <input type="hidden" name="action" value={l.startedAt ? 'finish' : 'start'} />
                        <button className={btn}>{l.startedAt ? tr(lang, 'End', 'खत्म') : tr(lang, 'Start', 'शुरू')}</button>
                      </form>
                    )}
                  </span>,
                  !l.done ? (
                    <form key="m" action={maintLineForm} className="flex gap-1">
                      <input type="hidden" name="_back" value="/receive?home=maint" />
                      <input type="hidden" name="lineId" value={l.id} />
                      <input type="hidden" name="action" value="times" />
                      <input name="start" required pattern="[0-2]?[0-9][:.][0-5][0-9]" placeholder="09:30" className={`${field} w-20`} />
                      <input name="end" required pattern="[0-2]?[0-9][:.][0-5][0-9]" placeholder="10:15" className={`${field} w-20`} />
                      <button className={btn}>{tr(lang, 'Save', 'सेव')}</button>
                    </form>
                  ) : '–',
                ];
              })}
              empty={tr(lang, 'No jobs on the card.', 'कार्ड पर कोई काम नहीं।')}
            />
          )}
          {maint.card && (
            <form action={maintPhotoForm} className="flex flex-wrap items-center gap-2" style={{ marginTop: 10 }}>
              <input type="hidden" name="_back" value="/receive?home=maint" />
              <input type="hidden" name="date" value={maint.date} />
              <label className="text-sm">{tr(lang, 'Or upload a photo of the filled printed card – times filled automatically', 'या भरे हुए प्रिंट कार्ड की फोटो – समय अपने आप भरेगा')} <input type="file" name="photo" accept="image/*,application/pdf" capture="environment" required /></label>
              <button className={btn}>{tr(lang, 'Read photo', 'फोटो पढ़ें')}</button>
            </form>
          )}
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'One card per day for the maintenance person (09:00 – 18:00, 1-hour break 13:00 – 14:00 taken out of the job time): preventive jobs due per machine from the job master + open breakdowns. Start / End on the spot, or the times written on the printed card are entered afterwards by the supervisor. Standard time is never shown on the card.', 'रोज़ एक कार्ड (09:00 – 18:00): मशीन मास्टर से तय काम + ब्रेकडाउन। शुरू / खत्म यहीं, या प्रिंट कार्ड पर लिखा समय बाद में।')}</p>
        </Card>
      )}
      {home === 'audit' && audit && (
        <Card title={`${tr(lang, 'Who entered what', 'किसने क्या भरा')} · ${audit.rows.length}`} icon="review">
          <form className="flex flex-wrap items-end gap-2" action="/receive" style={{ marginBottom: 8 }}>
            <input type="hidden" name="home" value="audit" />
            {isAdminRole(user?.role) ? (
            <select name="who" defaultValue={sp.who ?? ''} className={field}>
              <option value="">{tr(lang, 'Everyone', 'सभी')}</option>
              {audit.people.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            ) : (
              <span className="text-sm font-semibold">{tr(lang, 'Your entries', 'आपकी एंट्री')}: {user?.name}</span>
            )}
            <label className="text-sm">{tr(lang, 'From', 'से')} <input type="date" name="from" defaultValue={sp.from ?? ''} className={field} /></label>
            <label className="text-sm">{tr(lang, 'To', 'तक')} <input type="date" name="to" defaultValue={sp.to ?? ''} className={field} /></label>
            <button className={btn}>{tr(lang, 'Show', 'दिखाएँ')}</button>
          </form>
          <Tbl
            head={[tr(lang, 'When', 'कब'), tr(lang, 'Who', 'किसने'), tr(lang, 'What', 'क्या'), tr(lang, 'Record', 'रिकॉर्ड'), tr(lang, 'Entry / change', 'एंट्री / बदलाव')]}
            rows={audit.rows.map((r) => [fmtAt(r.at), r.who, r.what, r.record, r.change])}
            empty={tr(lang, 'Nothing entered in this period.', 'इस दौरान कोई एंट्री नहीं।')}
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Every entry and change is kept with the name and time – nothing is deleted. Default: the last 7 days.', 'हर एंट्री नाम और समय के साथ रहती है – कुछ डिलीट नहीं होता। पहले 7 दिन दिखते हैं।')}</p>
        </Card>
      )}
      {home === 'people' && !ppl && (
        <Card title={tr(lang, 'Who does what', 'कौन क्या करेगा')} icon="users">
          <p className="small" style={{ color: 'var(--bad)' }}>{tr(lang, 'The people list could not be read', 'लोगों की सूची नहीं पढ़ी जा सकी')}: {pplErr ?? '–'}</p>
        </Card>
      )}
      {home === 'people' && ppl && (
        <>
          <Card title={tr(lang, 'Missing entries and who is responsible', 'बाकी एंट्री और ज़िम्मेदार')} icon="review">
            <Tbl
              head={[tr(lang, 'Entry', 'एंट्री'), tr(lang, 'Missing', 'बाकी'), tr(lang, 'What', 'क्या'), tr(lang, 'Responsible', 'ज़िम्मेदार')]}
              rows={missing.map((m) => [m.label, <b key="n">{m.missing}</b>, m.what, m.responsible.length ? m.responsible.join(', ') : <span key="r" className="text-rose-700">{tr(lang, 'nobody assigned', 'कोई नहीं')}</span>])}
              empty={tr(lang, 'Nothing missing.', 'कुछ बाकी नहीं।')}
            />
          </Card>
          <Card title={tr(lang, 'Who does what – tick the entries each person is responsible for', 'कौन क्या करेगा – हर व्यक्ति की एंट्री चुनें')} icon="users">
            {!ppl.setUp && <p className="small muted">{tr(lang, 'Not set up on the server yet – the list is shown, saving works after the update.', 'सर्वर पर अभी चालू नहीं।')}</p>}
            {!ppl.people.length && <p className="small" style={{ color: 'var(--bad)' }}>{tr(lang, 'Nobody in the people master yet – add each person below (or link them to their login under Masters → People).', 'लोगों की सूची खाली है – नीचे व्यक्ति जोड़ें।')}</p>}
            {ppl.loginsWithoutPerson.length > 0 && (
              <p className="small muted">{tr(lang, 'Logins not in the people master (add them so duties can be ticked)', 'लॉगिन जो लोगों की सूची में नहीं')}: {ppl.loginsWithoutPerson.map((u) => `${u.name || u.username} (${u.role})`).join(', ')}</p>
            )}
            {ppl.people.map((p) => (
              <form key={p.id} action={setDutiesForm} className="rounded-lg border border-slate-200 p-2" style={{ marginBottom: 8 }}>
                <input type="hidden" name="_back" value="/receive?home=people" />
                <input type="hidden" name="personId" value={p.id} />
                <div className="flex flex-wrap items-center gap-2">
                  <b>{p.name}</b>
                  <span className="small muted">{[p.designation, p.mobile, p.email, p.login ? `login ${p.login}` : 'no login', p.pending ? 'awaiting Puja' : null].filter(Boolean).join(' · ')}</span>
                  <label className="small">{tr(lang, 'Reports to', 'किसको रिपोर्ट')}{' '}
                    <select name="reportsToId" defaultValue={p.reportsToId ?? ''} disabled={!ppl.canManage} className={field}>
                      <option value="">–</option>
                      {ppl.people.filter((x) => x.id !== p.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </label>
                  <span className="flex-1" />
                  {ppl.canManage && <button className={btn}>{tr(lang, 'Save', 'सेव')}</button>}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1" style={{ marginTop: 6 }}>
                  {ENTRY_RIGHTS.map((r) => (
                    <label key={r.key} className="text-xs"><input type="checkbox" name="duty" value={r.key} defaultChecked={!!p.duties?.includes(r.key)} disabled={!ppl.canManage} /> {r.label}</label>
                  ))}
                </div>
              </form>
            ))}
            {ppl.canManage && (
              <form action={addFactoryPersonForm} className="flex flex-wrap gap-2" style={{ marginTop: 8 }}>
                <input type="hidden" name="_back" value="/receive?home=people" />
                <input name="name" required placeholder={tr(lang, 'Name', 'नाम')} className={field} />
                <input name="designation" placeholder={tr(lang, 'Designation', 'पद')} className={field} />
                <input name="mobile" placeholder={tr(lang, 'Mobile', 'मोबाइल')} className={field} />
                <button className={btn}>{tr(lang, 'Add person', 'व्यक्ति जोड़ें')}</button>
              </form>
            )}
            <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Nobody is blocked from an entry. This fixes responsibility: each person sees the missing entries they are responsible for when they log in. A new person waits for Puja’s approval.', 'किसी को रोका नहीं जाता; ज़िम्मेदारी तय होती है – लॉगिन पर हर व्यक्ति को अपनी बाकी एंट्री दिखती है।')}</p>
          </Card>
        </>
      )}
      {home === 'indent' && (
        // Same as Indent lines to approve (Puja 11-12-2026, rule 230): issued indents only – a draft's lines are approved
        // on its order's RM Indent tab before the issue, never listed here (was the R97 queue of every draft line).
        <Card title={tr(lang, 'Approve indent lines · issued indents only', 'इंडेंट लाइन अप्रूव · केवल जारी इंडेंट')} icon="purchase">
          <ApprovePageNote lang={lang} />
        </Card>
      )}
      {home === 'production' && (
        <>
          <StagePicker active={stage.key} lang={lang} />
          {stage.ops.length > 0 && canEntry && view === 'lines' && (
            <div style={{ marginBottom: 10 }}>
              <AddEntryDialog title={`${tr(lang, stage.en, stage.hi)} – ${tr(lang, 'add entry', 'एंट्री जोड़ें')}`} label={`+ ${tr(lang, 'Add entry', 'एंट्री जोड़ें')} – ${tr(lang, stage.en, stage.hi)}`}>
                {/* Cutting (Puja 22-12-2026): section → bar card lengths → bars cut → pieces worked out → OK → saved. */}
                {isCut && <BarCutEntry cards={barCutCards} machines={sCards.machines} back={stageBack} field={field} btn={btn} />}
                {isCut && <p className="small muted" style={{ margin: '10px 0 4px' }}>{tr(lang, 'Or enter by order · mark line:', 'या ऑर्डर · मार्क लाइन से:')}</p>}
                {stageLines.some((l) => l.ready > 0) ? (
                  <form action={saveStageEntryForm} className="grid gap-3">
                    <input type="hidden" name="_back" value={stageBack} />
                    <SectionLinePicker
                      fieldClass={field}
                      options={stageLines.filter((l) => l.ready > 0).map((l) => ({
                        value: `${l.cardLineId}|${l.machineId ?? ''}|${l.operation}`,
                        section: l.sectionLabel ?? '–',
                        bar: l.cardNo ? `${l.cardNo} · ${l.sectionLabel ?? ''}` : null,
                        label: `${l.markPriority ? `[P${l.markPriority}] ` : ''}${worksOrderNo(l.orderId)} · ${l.partCode ? `${l.partCode} ` : ''}${l.markNo} · ${l.cutLengthMm} mm · ${tr(lang, 'ready', 'तैयार')} ${l.ready} (${l.cardNo})`,
                      }))}
                      t={{ first: tr(lang, 'Section – or the bar card that was cut', 'सेक्शन – या जो बार कटा उसका कार्ड'), pickFirst: tr(lang, 'Pick the section or bar', 'सेक्शन या बार चुनें'), sections: tr(lang, 'Sections', 'सेक्शन'), bars: tr(lang, 'Bar cards', 'बार कार्ड'), line: tr(lang, 'Order · mark · length (pieces ready)', 'ऑर्डर · मार्क · लंबाई (तैयार पीस)'), pickLine: tr(lang, 'Pick the line', 'लाइन चुनें'), firstFirst: tr(lang, 'Section or bar first', 'पहले सेक्शन या बार') }}
                    />
                    {/* A card operation without a machine cannot be booked: pick the machine that did it. */}
                    <label className="text-sm">{tr(lang, 'Machine (only when the card has none)', 'मशीन (कार्ड में न हो तो)')}
                      <select name="machinePick" defaultValue="" className={`${field} w-full`}>
                        <option value="">{tr(lang, 'Machine on the card', 'कार्ड की मशीन')}</option>
                        {sCards.machines.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}
                      </select>
                    </label>
                    <label className="text-sm">{tr(lang, 'Pieces done', 'पीस हुए')}
                      <input name="qty" type="number" min={1} required className={`${field} w-full`} />
                    </label>
                    <label className="text-sm">{tr(lang, 'Sample length – measured (mm)', 'सैंपल लंबाई – नापी (mm)')}
                      <input name="sampleLengthMm" type="number" min={1} step="1" className={`${field} w-full`} />
                    </label>
                    <label className="text-sm">{tr(lang, 'Other checks (optional: hole dia, pitch, bend …)', 'अन्य जाँच (वैकल्पिक)')}
                      <input name="sampleOther" className={`${field} w-full`} placeholder={tr(lang, 'e.g. hole 18.1 mm, pitch 60', 'जैसे होल 18.1 mm')} />
                    </label>
                    <label className="text-sm">{tr(lang, 'Sample result', 'सैंपल रिज़ल्ट')}
                      <select name="sampleResult" required defaultValue="" className={`${field} w-full`}>
                        <option value="" disabled>{tr(lang, 'Choose', 'चुनें')}</option>
                        <option value="OK">OK</option>
                        <option value="FAIL">{tr(lang, 'Not OK (NCR to Puja)', 'ठीक नहीं (NCR)')}</option>
                      </select>
                    </label>
                    <label className="text-sm">{tr(lang, 'Rejected pcs (optional)', 'रिजेक्ट पीस (वैकल्पिक)')}
                      <input name="rejectedPcs" type="number" min={0} className={`${field} w-full`} />
                    </label>
                    <label className="text-sm">{tr(lang, 'Reason for rejected pcs', 'रिजेक्ट का कारण')}
                      <input name="rejectReason" className={`${field} w-full`} />
                    </label>
                    <button className={btn}>{tr(lang, 'Save entry', 'एंट्री सेव करें')}</button>
                    <p className="small muted" style={{ margin: 0 }}>{tr(lang, 'Not more than the pieces ready at this stage; the app books it to the order and part.', 'तैयार पीस से ज़्यादा नहीं।')}</p>
                  </form>
                ) : (
                  <p className="small muted">{tr(lang, 'No pieces ready for this stage right now – the previous stage has to be entered first.', 'इस स्टेज के लिए अभी कोई पीस तैयार नहीं।')}</p>
                )}
              </AddEntryDialog>
            </div>
          )}
          {isCut && (cutRows.length > 0 || cutOn) && (
            <CutFilterBar
              stage={stage.key}
              sections={cutOpts.sections}
              lengths={cutOpts.lengths}
              sec={cutF.sec}
              len={cutF.len}
              count={cutCount}
              clearHref={`/receive?home=production&stage=${stage.key}`}
              fieldClass={field}
              btnClass={btn}
              t={{ section: tr(lang, 'Section', 'सेक्शन'), length: tr(lang, 'Cut length (mm)', 'कट लंबाई (mm)'), all: tr(lang, 'All', 'सभी'), show: tr(lang, 'Show', 'दिखाएँ'), clear: tr(lang, 'Clear', 'हटाएँ') }}
            />
          )}
          {/* Rule 221 (Puja 10-12-2026 "Welding stage data – why not showing?"): no card line has this stage in its route. */}
          {emptyHelp && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm" style={{ marginBottom: 10 }}>
              <b>{tr(lang, 'Why nothing shows here', 'यहाँ कुछ क्यों नहीं')}:</b> {emptyHelp.text}
              <div className="small" style={{ marginTop: 4 }}>
                {emptyHelp.links
                  .map((l) => (
                    <Link key={l.href} className="lnk" style={{ marginRight: 12 }} href={l.href}>
                      {l.label}
                    </Link>
                  ))}
              </div>
            </div>
          )}
          {/* Rule 221 (Puja 10-12-2026): two tabs on every stage after cutting – line items (entry) and "Coming to <stage>" (read-only). */}
          {hasComing && (
            <nav className="flex flex-wrap gap-2" style={{ marginBottom: 10 }} aria-label={tr(lang, 'Stage view', 'स्टेज व्यू')}>
              {(
                [
                  ['lines', `${tr(lang, 'Line items at', 'लाइन –')} ${tr(lang, stage.en, stage.hi)} · ${stageLines.filter((l) => l.balance > 0).length}`],
                  ['coming', `${tr(lang, 'Coming to', 'आने वाले –')} ${tr(lang, stage.en, stage.hi)} · ${comingTotal} ${tr(lang, 'pcs', 'पीस')}`],
                ] as const
              ).map(([v, label]) => (
                <Link
                  key={v}
                  href={`${stageHome}&view=${v}`}
                  aria-current={view === v ? 'page' : undefined}
                  className={`rounded-lg border px-3 py-1.5 text-sm font-semibold ${view === v ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
                >
                  {label}
                </Link>
              ))}
            </nav>
          )}
          {hasComing && view === 'coming' && (
            <Card title={`${tr(lang, 'Coming to', 'आने वाले –')} ${tr(lang, stage.en, stage.hi)} · ${shownOf(comShown.length, coming.length, tr(lang, 'line items', 'लाइन'))} · ${comingPcs(comShown)} ${tr(lang, 'pcs', 'पीस')}`} icon="plan">
              {readyLines === 0 && comingTotal > 0 && (
                <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm" style={{ margin: '0 0 8px' }}>
                  <b>{tr(lang, nothingYetNote(stage.en, comingTotal), `${stage.hi} पर अभी कुछ नहीं – ${comingTotal} पीस आ रहे हैं (नीचे देखें)`)}</b>
                </p>
              )}
              {coming.length > 0 && (
                <CutFilterBar
                  stage={stage.key}
                  hidden={{ home: 'production', stage: stage.key, view: 'coming' }}
                  sections={comOpts.sections}
                  lengths={comOpts.lengths}
                  sec={comF.sec}
                  len={comF.len}
                  count={shownOf(comShown.length, coming.length, tr(lang, 'lines', 'लाइन'))}
                  clearHref={`${stageHome}&view=coming`}
                  fieldClass={field}
                  btnClass={btn}
                  t={{ section: tr(lang, 'Section', 'सेक्शन'), length: tr(lang, 'Cut length (mm)', 'कट लंबाई (mm)'), all: tr(lang, 'All', 'सभी'), show: tr(lang, 'Show', 'दिखाएँ'), clear: tr(lang, 'Clear', 'हटाएँ') }}
                />
              )}
              <Tbl
                head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Part / mark', 'पार्ट / मार्क'), tr(lang, 'Section × length', 'सेक्शन × लंबाई'), tr(lang, 'Pcs for this stage', 'इस स्टेज के पीस'), tr(lang, 'Passed so far', 'अब तक'), tr(lang, 'Now at', 'अभी कहाँ'), tr(lang, 'Coming', 'आने वाले'), tr(lang, 'Card', 'कार्ड')]}
                rows={comShown.map((r) => [
                  <span key="o">{worksOrderNo(r.orderId)} <BomChip orderId={r.orderId} /></span>,
                  <span key="m">
                    <PriorityBadge p={r.markPriority} /> {r.partCode ? <b>{r.partCode}</b> : null} {r.partNo ?? ''} {r.markNo}
                  </span>,
                  `${r.sectionLabel} × ${r.cutLengthMm}`,
                  <span key="t">
                    {r.total}
                    {r.madeHere > 0 ? <div className="small muted">{tr(lang, `${r.madeHere} done here`, `${r.madeHere} यहाँ हुए`)}</div> : null}
                    {r.ready > 0 ? <div className="small muted">{tr(lang, `${r.ready} ready now (Line items tab)`, `${r.ready} अभी तैयार`)}</div> : null}
                  </span>,
                  r.passedText,
                  r.nowText || '–',
                  <b key="c">{r.coming}</b>,
                  <span key="k">
                    {r.cardNo}
                    <div className="small muted">
                      {r.planNo}
                      {r.planStatus === 'DRAFT' ? ` · ${tr(lang, 'draft plan', 'ड्राफ्ट प्लान')}` : ''}
                    </div>
                  </span>,
                ])}
                empty={
                  cutFilterOn(comF) && coming.length
                    ? tr(lang, 'No line for this section / cut length – Clear the filter.', 'इस सेक्शन / लंबाई की कोई लाइन नहीं।')
                    : tr(lang, `Nothing is coming to ${stage.en.toLowerCase()}: no open card line with this stage in its route has pieces at an earlier stage.`, 'इस स्टेज पर कुछ नहीं आ रहा।')
                }
              />
              <p className="small muted" style={{ margin: '8px 0 0' }}>
                {tr(
                  lang,
                  'Read-only. Open card lines (draft / released plans) whose route has this stage while pieces are still at an earlier stage: "Passed so far" = pieces done at each earlier stage of the line\'s route, "Now at" = where the rest are waiting. They move to the Line items tab as soon as the previous stage is entered. Marks not on a production card yet are not listed (not cut yet – see Production plan).',
                  'सिर्फ़ देखने के लिए। जिन लाइनों के रूट में यह स्टेज है पर पीस अभी पिछली स्टेज पर हैं।',
                )}
              </p>
            </Card>
          )}
          {stage.ops.length > 0 && view === 'lines' && (
            <Card title={stage.key !== 'cut' ? `${tr(lang, 'Line items at this stage (order · mark)', 'इस स्टेज की लाइन (ऑर्डर · मार्क)')} · ${stageLines.filter((l) => l.balance > 0).length}` : `${tr(lang, 'Bar cards for this stage', 'इस स्टेज के बार कार्ड')} · ${shownCards.filter((c) => !c.completed).length}${shownCards.some((c) => !c.machineId && !c.completed) ? ` · ${shownCards.filter((c) => !c.machineId && !c.completed).length} ${tr(lang, 'without a machine', 'बिना मशीन')}` : ''}`} icon="card">
              {/* Puja 09-12-2026: inline "+ Entry" under every card row (one save for all marks of the card). */}
              {/* Puja 09-12-2026: cutting stays bar-wise; after cutting every stage works on order · mark line items. */}
              {stage.key === 'cut' ? (
                <CardEntryTable cards={shownCards} filterQs={cutQs} filtered={cutOn && sCards.cards.length > 0} machines={sCards.machines} stageKey={stage.key} stageLabel={tr(lang, stage.en, stage.hi)} canEntry={canEntry} canEdit={!!edit} contractors={entryPeople.contractors} employees={entryPeople.employees} entries={lineEntries} undo={undoCtx} msg={sp.msg ?? null} openOp={Number(sp.op) || null} />
              ) : (
                <LineItemTable lines={stageLines} machines={sCards.machines} stageKey={stage.key} stageLabel={tr(lang, stage.en, stage.hi)} canEntry={canEntry} contractors={entryPeople.contractors} employees={entryPeople.employees} entries={lineEntries} tests={stageTestLines} undo={undoCtx} msg={sp.msg ?? null} openLine={sp.ln ?? null} />
              )}
              {/* 16-12-2026 (Satya, WO-29 L1 KIT-2 "cutting entry ho nahi pa raha"): a mark without a card had no way in from here. */}
              {stage.key === 'cut' && canEntry && <p style={{ margin: '6px 0 0' }}><Lnk href="/production/daily?manual=1">{tr(lang, '+ Cutting entry without a card (old stock): order, mark, length, pcs', '+ बिना कार्ड कटिंग एंट्री (पुराना स्टॉक): ऑर्डर, मार्क, लंबाई, पीस')}</Lnk></p>}
              <p className="small muted" style={{ margin: '6px 0 0' }}>{tr(lang, 'Work older than 60 days?', '60 दिन से पुराना काम?')} <Lnk href="/production/late-entry">{tr(lang, 'Late entry with proof – Puja approves →', 'लेट एंट्री (प्रूफ के साथ) →')}</Lnk></p>
              {sCards.machines.length > 0 && (
                <p className="small" style={{ margin: '6px 0 0' }}>{tr(lang, 'Job card per machine (print):', 'मशीन जॉब कार्ड (प्रिंट):')} {sCards.machines.map((m) => <Link key={m.id} className="lnk" style={{ marginRight: 10 }} href={`/machine-card?m=${m.id}`} target="_blank">{m.code}</Link>)}</p>
              )}
              {sCards.machines.length === 0 && <p className="small" style={{ color: 'var(--bad)', margin: '6px 0 0' }}>{tr(lang, 'No working machine for this stage in the machine master – add one so cards get a machine.', 'इस स्टेज की कोई मशीन मास्टर में नहीं।')} {fixHref(myRole, '/admin/machines') ? <Lnk href="/admin/machines">{tr(lang, 'Machine master →', 'मशीन मास्टर →')}</Lnk> : tr(lang, '(Admin)', '(Admin)')}</p>}
            </Card>
          )}
          {stage.view === 'galvReady' && (
            <Card title={`${tr(lang, 'Ready for galvanising – hold point 4.1 (order · mark)', 'गैल्वनाइजिंग के लिए तैयार – 4.1')} · ${galvView?.rows.length ?? 0}`} icon="card">
              {galvView ? <GalvReadyTable rows={galvView.rows} atGalvaniser={galvView.atGalvaniser} isAdmin={isAdmin} today={todayIst} back={`/receive?home=production&stage=${stage.key}`} /> : <p className="small" style={{ color: 'var(--bad)' }}>{tr(lang, 'The list could not be read – reload the page.', 'सूची नहीं पढ़ी जा सकी।')}</p>}
            </Card>
          )}
          {waitingCut.length > 0 && view === 'lines' && (
            <Card title={`${tr(lang, 'Cut pieces in stock waiting for this stage (not on a card)', 'स्टॉक में कटे पीस – इस स्टेज के लिए')} · ${waitingCut.reduce((t, r) => t + r.waiting, 0)} pcs`} icon="stock">
              <Tbl
                head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Mark', 'मार्क'), tr(lang, 'Section × length', 'सेक्शन × लंबाई'), tr(lang, 'Cut', 'कटे'), tr(lang, 'Done here', 'यहाँ हुए'), tr(lang, 'Waiting', 'बाकी'), tr(lang, 'Enter pcs + sample check', 'पीस + सैंपल')]}
                rows={waitingCut.map((w) => [
                  <span key="o">{worksOrderNo(w.orderId)} <BomChip orderId={w.orderId} /></span>,
                  <span key="m"><PriorityBadge p={w.markPriority} title={w.priorityWhy} /> {w.markNo}{!w.routeKnown && <div className="small muted">{tr(lang, 'route not defined', 'रूट तय नहीं')}</div>}</span>,
                  `${w.section} × ${w.lengthMm ?? '–'}`,
                  w.cutPcs,
                  w.doneHere,
                  <b key="w">{w.waiting}</b>,
                  canEntry ? (
                    <form key="f" action={stageFromStockForm} className="flex flex-wrap gap-1">
                      <input type="hidden" name="_back" value={stageBack} />
                      <input type="hidden" name="ops" value={stage.ops.join(',')} />
                      <input type="hidden" name="orderId" value={w.orderId} />
                      <input type="hidden" name="markNo" value={w.markNo} />
                      <select name="operation" defaultValue={stage.ops[0]} className={field}>{stage.ops.map((o) => <option key={o} value={o}>{o}</option>)}</select>
                      <select name="machineId" required defaultValue="" className={field}><option value="" disabled>{tr(lang, 'Machine', 'मशीन')}</option>{sCards.machines.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}</select>
                      <input name="pieces" type="number" min={1} max={w.waiting} required placeholder={tr(lang, 'pcs', 'पीस')} className={`${field} w-20`} />
                      <input name="sampleLengthMm" type="number" min={1} required placeholder={tr(lang, `sample mm (${w.lengthMm ?? '–'})`, 'सैंपल mm')} className={`${field} w-32`} />
                      <select name="sampleResult" defaultValue="OK" className={field}><option value="OK">OK</option><option value="FAIL">{tr(lang, 'Not OK', 'ठीक नहीं')}</option></select>
                      <button className={btn}>{tr(lang, 'Save', 'सेव')}</button>
                    </form>
                  ) : '–',
                ])}
              />
              <p className="small muted" style={{ margin: '6px 0 0' }}>{tr(lang, 'Pieces cut outside a production card (old stock / catch-up) and assigned to the order. Each entry is booked to the order + mark (its BOM line) and shows in the log; never more than the pieces cut and waiting.', 'कार्ड के बाहर कटे पीस; ऑर्डर + मार्क पर बुक।')}</p>
            </Card>
          )}
          {stage.ops.length > 0 && view === 'lines' && (
          <Card title={`${tr(lang, stage.en, stage.hi)} · ${tr(lang, 'pcs done today', 'आज के पीस')}`} icon="plan">
            {cutOn && (
              <p className="small" style={{ margin: '0 0 6px' }}>
                {tr(lang, 'Filter', 'फ़िल्टर')}: <b>{[cutF.sec ? (cutOpts.sections.find((s) => s.key === cutF.sec)?.label ?? cutF.sec) : null, cutF.len != null ? `${cutF.len} mm` : null].filter(Boolean).join(' × ')}</b> · {cutCount} ·{' '}
                <Link className="lnk" href={`/receive?home=production&stage=${stage.key}`}>{tr(lang, 'Clear', 'हटाएँ')}</Link>
              </p>
            )}
            <Tbl
              head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Part / mark', 'पार्ट / मार्क'), tr(lang, 'Section × length', 'सेक्शन × लंबाई'), tr(lang, 'Planned', 'प्लान'), tr(lang, 'Done', 'हुआ'), stage.key === 'cut' ? tr(lang, 'Remaining balance', 'बाकी बैलेंस') : tr(lang, 'Ready now', 'अभी तैयार'), tr(lang, 'Pcs today + sample length check', 'आज के पीस + सैंपल लंबाई जाँच')]}
              rows={shownLines.map((l) => [
                <span key="o">{worksOrderNo(l.orderId)} <BomChip orderId={l.orderId} /></span>,
                <span key="m">
                  <PriorityBadge p={l.markPriority} /> {l.partCode ? <b>{l.partCode}</b> : null} {l.partNo ?? ''} {l.markNo}
                  <div className="small muted">{l.cardNo}</div>
                  {/* Puja 07-12-2026: part drawing + approved drawing link on every line at every stage. */}
                  <div className="small">
                    {l.partDrawingFileId ? (
                      <a className="text-blue-700 underline" href={`/api/drawings/open?id=${l.partDrawingFileId}&mark=${encodeURIComponent(l.markNo)}`} target="_blank" rel="noreferrer">
                        {tr(lang, 'Part drawing', 'पार्ट ड्रॉइंग')}
                      </a>
                    ) : null}
                    {l.approved ? <div><ApprovedDrawingCell a={l.approved} compact /></div> : null}
                  </div>
                </span>,
                `${l.sectionLabel} × ${l.cutLengthMm}`,
                l.plannedPcs,
                l.made,
                <b key="r">{stage.key === 'cut' ? l.balance : l.ready}</b>,
                (stage.key === 'cut' ? l.balance : l.ready) > 0 ? (
                  <form key="f" action={saveStageEntryForm} className="flex gap-1">
                    <input type="hidden" name="_back" value={stageBack} />
                    <input type="hidden" name="cardLineId" value={l.cardLineId} />
                    {l.machineId ? (
                      <input type="hidden" name="machineId" value={l.machineId} />
                    ) : (
                      <select name="machineId" required defaultValue="" className={field}>
                        <option value="" disabled>{tr(lang, 'Machine', 'मशीन')}</option>
                        {sCards.machines.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}
                      </select>
                    )}
                    <input type="hidden" name="operation" value={l.operation} />
                    <input name="qty" type="number" min={1} max={stage.key === 'cut' ? l.balance : l.ready} required placeholder={tr(lang, 'pcs', 'पीस')} className={`${field} w-20`} />
                    <input name="sampleLengthMm" type="number" min={1} step="1" required placeholder={tr(lang, `Sample length mm (std ${l.cutLengthMm})`, `सैंपल लंबाई (${l.cutLengthMm})`)} className={`${field} w-40`} />
                    <select name="sampleResult" defaultValue="" className={field}>
                      <option value="">{tr(lang, 'Sample result', 'सैंपल रिज़ल्ट')}</option>
                      <option value="OK">OK</option>
                      <option value="FAIL">{tr(lang, 'Not OK', 'ठीक नहीं')}</option>
                    </select>
                    <button className={btn}>{tr(lang, 'Save', 'सेव')}</button>
                  </form>
                ) : (
                  l.outside && !l.isCut ? (
                    <span key="f" className="small" style={{ color: '#6d28d9' }}>{tr(lang, `At outside job work (${l.outside.label}) · ${l.outside.cleared} back & checked`, `बाहर जॉब वर्क (${l.outside.label})`)} <Lnk href="/production/outside">→</Lnk></span>
                  ) : (
                    <span key="f" className="small muted">{l.prevOp ? <Lnk href={stageHrefOfOp(l.prevOp)}>{tr(lang, `waiting for ${l.prevOp} →`, `${l.prevOp} बाकी →`)}</Lnk> : '–'}</span>
                  )
                ),
              ])}
              empty={cutOn && todayLines.length ? tr(lang, 'No line for this section / cut length – Clear the filter.', 'इस सेक्शन / लंबाई की कोई लाइन नहीं।') : emptyHelp ? tr(lang, `Nothing released for this stage – ${emptyHelp.text}`, 'इस स्टेज के लिए कुछ नहीं – किसी मार्क के रूट में यह स्टेज नहीं।') : tr(lang, 'Nothing released for this stage.', 'इस स्टेज के लिए कुछ नहीं।')}
            />
            <h4 style={{ margin: '16px 0 6px' }}>{tr(lang, 'Entries done and what the app mapped them to', 'की गई एंट्री और ऐप की मैपिंग')}</h4>
            <EntryLog rows={stageLog} admin={isAdminRole(user?.role)} canMap={edit || isAdminRole(user?.role)} deletable />
            <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Enter only the pieces done today with the sample check: measured length of the sampled piece (never copied), checked against the cut length (Costing Master tolerance); the weight is calculated from the actual kg/m weighed at incoming. A stage cannot take more than the previous stage has made; the app books it to the order and part. Sample Not OK = NCR to Puja.', 'सिर्फ़ आज के पीस भरें। पिछली स्टेज से ज़्यादा नहीं; ऑर्डर और पार्ट में ऐप ख़ुद जोड़ेगा।')}</p>
          </Card>
          )}
        </>
      )}
      {home === 'stock' && phys && (
        <>
          <div className="tabs cb-pagetabs" style={{ marginBottom: 12 }}>
            <Link href="/purchase">{tr(lang, 'Stock boxes', 'स्टॉक बॉक्स')}</Link>
            <Link aria-selected={stockTab === 'count'} href="/receive?home=stock">{tr(lang, `Physical check (opening ${OPENING_STOCK_DATE.split('-').reverse().join('-')})`, 'फिज़िकल जाँच')} ({chk?.summary.gapRows ?? phys.gapRows})</Link>
            <Link aria-selected={stockTab === 'found'} href="/receive?home=stock&stage=found">{tr(lang, 'Add found stock', 'मिला हुआ स्टॉक जोड़ें')}</Link>
            <Link aria-selected={stockTab === 'out'} href="/receive?home=stock&stage=out">{tr(lang, 'Scrap / not available', 'स्क्रैप / नहीं मिला')}</Link>
            <Link aria-selected={stockTab === 'used'} href="/receive?home=stock&stage=used">{tr(lang, 'Bars used by entries', 'एंट्री में लगे बार')}</Link>
          </div>
          {stockTab === 'count' && chk && (
            <>
              <Card title={`${tr(lang, 'Stock check – everything we hold', 'स्टॉक जाँच – सारा माल')} · ${(chk.summary.totalKg / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} MT`} icon="stock">
                <p className="small" style={{ margin: 0 }}>
                  {chk.summary.checkedRows ? (
                    <>
                      {tr(lang, 'Physically verified', 'जाँचा हुआ')} <b>{(chk.summary.verifiedKg / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} MT ({chk.summary.verifiedPct ?? 0}%)</b>
                    </>
                  ) : (
                    <b style={{ color: '#b45309' }}>{tr(lang, 'No physical check yet', 'अभी तक कोई फिज़िकल जाँच नहीं')}{chk.summary.stockFrom ? ` (${tr(lang, 'counts from', 'गिनती')} ${chk.summary.stockFrom.split('-').reverse().join('-')})` : ''}</b>
                  )}{' '}
                  {tr(lang, 'of', 'में से')} {(chk.summary.physicalKg / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} MT {tr(lang, 'countable', 'गिनने लायक')} · {tr(lang, 'last count', 'आखिरी गिनती')} {chk.summary.lastCount ? chk.summary.lastCount.split('-').reverse().join('-') : tr(lang, 'none yet', 'अभी नहीं')} · {tr(lang, 'gap', 'अंतर')} {chk.summary.gapRows} {tr(lang, 'rows', 'लाइन')} / {chk.summary.gapPcs} pcs
                  {chk.summary.staleRows > 0 && <span style={{ color: '#b45309' }}> · {chk.summary.staleRows} {tr(lang, 'row(s) not counted for over 30 days', 'लाइन 30 दिन से नहीं गिनी')}</span>}
                </p>
              </Card>
              {(Object.keys(STOCK_GROUP_LABEL) as StockGroup[]).map((g) => {
                const rs = chk.rows.filter((r) => r.group === g);
                const gs = chk.summary.groups[g];
                return (
                  <Card key={g} title={`${STOCK_GROUP_LABEL[g]} · ${gs.pcs} pcs · ${Math.round(gs.kg).toLocaleString('en-IN')} kg${isPhysical(g) ? ` · ${tr(lang, 'verified', 'जाँचा')} ${Math.round(gs.verifiedKg).toLocaleString('en-IN')} kg` : ''}`} icon="stock">
                    <Tbl
                      head={[tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Length', 'लंबाई'), 'Pcs', 'Kg', tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Where', 'कहाँ'), tr(lang, 'Note', 'नोट'), isPhysical(g) ? tr(lang, 'Physical', 'फिज़िकल') : tr(lang, 'How counted', 'कैसे गिना')]}
                      rows={rs.map((r) => [
                        r.section,
                        r.lengthMm ?? '',
                        r.pcs || '',
                        Math.round(r.kg).toLocaleString('en-IN'),
                        r.group === 'STORE' && r.storeId ? (r.factoryOrder ? <span key="a">{r.factoryOrder} <Link className="lnk small" href={`/stock/assign?id=${r.storeId}`}>{tr(lang, 'Reassign', 'दूसरे ऑर्डर पर')}</Link></span> : <Link key="a" className="lnk small" href={`/stock/assign?id=${r.storeId}`}>{tr(lang, 'Assign', 'ऑर्डर पर दें')}</Link>) : (r.factoryOrder ?? ''),
                        r.location ?? '',
                        <span key="n" style={isStale(r, chk.today) ? { color: '#b45309' } : undefined}>{[r.note, isStale(r, chk.today) && tr(lang, 'not counted for over 30 days', '30 दिन से नहीं गिना')].filter(Boolean).join(' · ')}</span>,
                        !isPhysical(g) ? (
                          <span key="x" className="small muted">{g === 'AT_PARTY' ? tr(lang, 'Challan balance – confirm with the party statement', 'चालान बैलेंस') : g === 'SCRAP' ? tr(lang, 'Scrap entries − sales', 'स्क्रैप एंट्री − बिक्री') : tr(lang, 'From production entries', 'प्रोडक्शन एंट्री से')}</span>
                        ) : r.pendingOut ? (
                          <span key="x" className="flex flex-col gap-1"><Chip s="amber">{tr(lang, 'Short – with Head Office', 'कम – HO के पास')}</Chip>{approvalsHref && <Lnk href={approvalsHref}>{tr(lang, 'Approvals →', 'अप्रूवल →')}</Lnk>}</span>
                        ) : r.verified ? (
                          <Chip key="x" s="green">{tr(lang, 'Verified', 'जाँचा')}</Chip>
                        ) : (
                          <form key="x" action={stockCountForm} className="flex gap-1">
                            <input type="hidden" name="_back" value="/receive?home=stock" />
                            <input type="hidden" name="key" value={r.key} />
                            <input name="foundQty" type="number" min={0} max={r.pcs} required placeholder={tr(lang, 'found pcs', 'मिले पीस')} className={`${field} w-24`} />
                            <button className={btn}>OK</button>
                            {/* More than the book is refused here – the extra goes in as found stock. */}
                            <Lnk href="/receive?home=stock&stage=found" title={tr(lang, 'Found more than the book? Add the extra as found stock', 'ज़्यादा मिला? मिला स्टॉक जोड़ें')}>{tr(lang, 'more?', 'ज़्यादा?')}</Lnk>
                          </form>
                        ),
                      ])}
                      empty={tr(lang, 'Nothing in this group.', 'इसमें कुछ नहीं।')}
                    />
                  </Card>
                );
              })}
              <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Tally books only purchases, sales and scrap sales – everything here is still steel stock in Tally until it is sold. Enter the pieces physically found; the gap stays until you do. Fewer found = sent to Head Office as not physically available (also when the row is on an order) – nothing is deleted here. Steel at galvanisers / job workers comes from the challan balance; fabricated pieces and the scrap yard from the entries.', 'Tally में सिर्फ़ खरीद, बिक्री और स्क्रैप बिक्री; बाकी सब स्टॉक है। मिले हुए पीस भरें; कम मिले तो HO के पास जाएगा।')}</p>
            </>
          )}
          {stockTab === 'used' && (
            <Card title={tr(lang, 'Bars / offcuts used by cutting entries since 01-12 (opening stock 27-11)', '01-12 से कटिंग में लगे बार')} icon="stock">
              <Tbl
                head={[tr(lang, 'Card', 'कार्ड'), tr(lang, 'Section × bar', 'सेक्शन × बार'), tr(lang, 'Source', 'स्रोत'), tr(lang, 'Pcs cut', 'कटे पीस'), tr(lang, 'Pcs / bar', 'पीस / बार'), tr(lang, 'Bars used', 'लगे बार'), tr(lang, 'Book before → after', 'बुक पहले → बाद'), tr(lang, 'State', 'स्थिति')]}
                rows={barUse.map((b) => [b.cardNo, `${b.section} × ${b.barLengthMm}`, b.source, b.piecesCut, b.piecesPerBar || '–', <b key="u">{b.barsUsed}</b>, b.bookBefore != null ? `${b.bookBefore} → ${b.bookAfter}` : '–', b.done ? <Chip key="d" s="green">{tr(lang, 'Marked used', 'लगा दिया')}</Chip> : <span key="d" className="small">{b.note ?? tr(lang, 'to mark', 'बाकी')}</span>])}
                empty={tr(lang, 'No cutting entry from old stock / offcuts since 01-12.', 'कोई एंट्री नहीं।')}
              />
              {hubRole !== 'admin' && barUse.some((b) => !b.done && b.stockId && b.barsUsed > 0) && <p className="small" style={{ margin: '8px 0 0', color: '#b45309' }}>{tr(lang, 'Marking these bars used is done by Admin.', 'बार लगा देना Admin करेंगे।')}</p>}
              {hubRole === 'admin' && barUse.some((b) => !b.done && b.stockId && b.barsUsed > 0) && (
                <form action={barsUsedForm} style={{ marginTop: 8 }}>
                  <input type="hidden" name="_back" value="/receive?home=stock&stage=used" />
                  <button className={btn}>{tr(lang, 'Mark these bars as used (Admin)', 'बार लगा दें (Admin)')}</button>
                </form>
              )}
              <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'From now on every cutting entry takes its bars off stock by itself, against its order. This list catches up the entries made before that.', 'अब हर कटिंग एंट्री अपने आप बार घटाएगी।')}</p>
            </Card>
          )}
          {stockTab === 'found' && (
            <Card title={tr(lang, 'Add stock found within the premises', 'परिसर में मिला स्टॉक जोड़ें')} icon="stock">
              <form action={addFoundStockForm} className="space-y-3">
                <input type="hidden" name="_back" value="/receive?home=stock&stage=found" />
                <div className="flex flex-wrap gap-2">
                  <select name="stage" required defaultValue="" className={field}>
                    <option value="" disabled>{tr(lang, 'Production stage', 'प्रोडक्शन स्टेज')}</option>
                    {FOUND_STAGES.map((s) => <option key={s.key} value={s.key}>{tr(lang, s.label, s.hi)}</option>)}
                  </select>
                  <input name="section" required placeholder={tr(lang, 'Section e.g. ISA 50X50X6', 'सेक्शन')} className={field} />
                  <input name="lengthMm" type="number" min={1} max={20000} required placeholder={tr(lang, 'Length mm', 'लंबाई')} className={`${field} w-28`} />
                  <input name="qty" type="number" min={1} required placeholder={tr(lang, 'Pcs', 'पीस')} className={`${field} w-20`} />
                  <input name="location" placeholder={tr(lang, 'Where found', 'कहाँ मिला')} className={field} />
                  <input name="markNo" placeholder={tr(lang, 'Mark (if known)', 'मार्क (अगर पता हो)')} className={`${field} w-28`} />
                  <input name="note" placeholder={tr(lang, 'Remark', 'रिमार्क')} className={field} />
                  <select name="proposeOrderId" defaultValue="" className={field}>
                    <option value="">{tr(lang, 'Free – no order', 'फ्री – कोई ऑर्डर नहीं')}</option>
                    {hoOrders.map((o) => <option key={o.id} value={o.id}>{tr(lang, 'Propose for', 'प्रस्ताव')}: {o.label}</option>)}
                  </select>
                </div>
                <button className={btn}>{tr(lang, 'Add', 'जोड़ें')}</button>
                <p className="small muted">{tr(lang, 'Every addition is logged with your name. Full bar / Cut go to RM store stock; a later stage goes to stores as semi-finished (stage done + stages left) or finished. Assigning to an order is only a proposal – Puja approves. Orders listed are those placed by Head Office.', 'हर एंट्री आपके नाम से। ऑर्डर पर देना सिर्फ़ प्रस्ताव – पूजा जी अप्रूव करेंगी।')}</p>
              </form>
            </Card>
          )}
          {stockTab === 'found' && (
            <Card title={tr(lang, 'Bulk upload (Excel)', 'एक साथ अपलोड (Excel)')} icon="stock">
              <form action="/api/stores/found-import" method="post" encType="multipart/form-data" className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="_back" value="/receive?home=stock&stage=found" />
                <a className="lnk small" href="/api/stores/found-import">{tr(lang, 'Download template', 'टेम्पलेट डाउनलोड')}</a>
                <input type="file" name="file" accept=".xlsx,.xls,.csv" required className={field} />
                <button className="secondary">{tr(lang, 'Check file (report)', 'फ़ाइल जाँचें (रिपोर्ट)')}</button>
                <button formAction={importFoundStockForm} className={btn}>{tr(lang, 'Upload', 'अपलोड')}</button>
              </form>
              <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Template columns: Section, Length mm, Pcs, Stage, Where found, Mark, Remark – Section and Stage are dropdowns. Upload saves every valid row; rows with a mistake are skipped and listed so only those need correcting. "Check file" gives the row-by-row report without saving.', 'सही पंक्तियाँ सेव होंगी, गलत वाली छोड़ी जाएँगी और दिखेंगी।')}</p>
            </Card>
          )}
          {stockTab === 'out' && (
            <Card title={tr(lang, 'Scrap / rusted / wrong stock', 'स्क्रैप / जंग / गलत स्टॉक')} icon="stock">
              <Tbl
                head={[tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Length', 'लंबाई'), tr(lang, 'Book pcs', 'बुक पीस'), tr(lang, 'Send out', 'बाहर करें'), tr(lang, 'Wrong entry', 'गलत एंट्री')]}
                rows={phys.rows.filter((r) => !r.assignedTo).map((r) => [
                  r.section,
                  r.lengthMm,
                  r.bookQty,
                  r.outPending ? (
                    <span key="x" className="flex flex-col gap-1"><Chip s="amber">{tr(lang, 'With HO for approval', 'HO के पास')}</Chip>{approvalsHref && <Lnk href={approvalsHref}>{tr(lang, 'Approvals →', 'अप्रूवल →')}</Lnk>}</span>
                  ) : isSquareBar(r.sectionKey) ? (
                    <span key="x" className="flex flex-col gap-1">
                      <Chip s="amber">{tr(lang, 'Square bar – never scrap', 'स्क्वेयर बार – स्क्रैप नहीं')}</Chip>
                      <Lnk href="/production/outside">{tr(lang, 'Keyway bin → G.M. Dalui challan', 'कीवे बिन → चालान')}</Lnk>
                    </span>
                  ) : (
                    <form key="x" action={stockOutForm} className="flex flex-wrap gap-1">
                      <input type="hidden" name="_back" value="/receive?home=stock&stage=out" />
                      <input type="hidden" name="stockId" value={r.id} />
                      <input name="pcs" type="number" min={1} max={r.bookQty} required placeholder={tr(lang, 'pcs', 'पीस')} className={`${field} w-20`} />
                      <select name="outReason" required defaultValue="" className={field}>
                        <option value="" disabled>{tr(lang, 'Why', 'क्यों')}</option>
                        <option value="SCRAP">{tr(lang, 'Scrap', 'स्क्रैप')}</option>
                        <option value="RUSTED">{tr(lang, 'Rusted', 'जंग लगा')}</option>
                        <option value="NOT_FOUND">{tr(lang, 'Wrong stock – not physically available', 'गलत स्टॉक – नहीं मिला')}</option>
                      </select>
                      <input name="reason" required minLength={5} placeholder={tr(lang, 'Remark', 'रिमार्क')} className={`${field} w-40`} />
                      <button className={btn}>{tr(lang, 'Send to HO', 'HO को भेजें')}</button>
                    </form>
                  ),
                  outDel ? <EntryDeleteCell key="d" kind="STORE_STOCK" id={r.id} st={outDel.rows[r.id]} ready={outDel.ready} label={`${r.section} ${r.lengthMm} mm × ${r.bookQty}`} /> : '–',
                ])}
                empty={tr(lang, 'No free stock.', 'कोई फ्री स्टॉक नहीं।')}
              />
              <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Stock leaves only after Head Office approves. Assigned stock is released by Puja first.', 'HO के अप्रूव करने पर ही स्टॉक हटेगा।')} <Lnk href="/factory/stock?f=as">{tr(lang, 'Assigned stock – Reassign →', 'असाइन स्टॉक →')}</Lnk></p>
            </Card>
          )}
        </>
      )}
      {home === 'summary' && stageWork.length > 0 && (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(132px,1fr))', gap: 8, marginBottom: 12 }}>
          {stageWork.map((w) => {
            const total = w.ready + w.fromStock;
            return (
              <Link key={w.key} href={`/receive?home=production&stage=${w.key}`} className="rounded-xl p-3" style={{ background: total ? '#ecfdf5' : '#fef2f2', border: `1px solid ${total ? '#86efac' : '#fca5a5'}`, textDecoration: 'none' }}>
                <div style={{ fontWeight: 700, fontSize: 13, color: '#0f172a' }}>{w.label}</div>
                <div style={{ fontSize: 22, fontWeight: 800, color: total ? '#166534' : '#b91c1c' }}>{total ? `${total.toLocaleString('en-IN')} pcs` : tr(lang, 'No work', 'काम नहीं')}</div>
                {/* Puja 16-12-2026: tonnage on every stage card; pieces without a known weight are named, never counted as 0. */}
                {total > 0 && (
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#166534' }}>
                    {w.noWt >= total ? tr(lang, 'weight not known', 'वज़न पता नहीं') : `${(w.kg / 1000).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MT`}
                    {w.noWt > 0 && w.noWt < total && <span className="small muted" style={{ fontWeight: 400 }}> · {w.noWt.toLocaleString('en-IN')} {tr(lang, 'pcs without weight', 'पीस बिना वज़न')}</span>}
                  </div>
                )}
                {/* Puja 08-12-2026 (Stage entry redesign): what moved today – bar cards cut at Cutting, order · mark line items at the later stages. Source failed = "–", never 0. */}
                <div className="small" style={{ color: '#0f172a' }}>
                  {tr(lang, 'Today', 'आज')}: {w.moved ? `${(w.isCut ? w.moved.cards : w.moved.lines).toLocaleString('en-IN')} ${w.isCut ? tr(lang, 'bar card(s) cut', 'बार कार्ड कटे') : tr(lang, 'line item(s) moved', 'लाइन आइटम आगे बढ़े')} · ${w.moved.pcs.toLocaleString('en-IN')} ${tr(lang, 'pcs', 'पीस')}` : '–'}
                </div>
                <div className="small muted">{total ? `${w.ready.toLocaleString('en-IN')} ${tr(lang, 'on cards', 'कार्ड पर')}${w.fromStock ? ` + ${w.fromStock.toLocaleString('en-IN')} ${tr(lang, 'cut stock', 'कटा स्टॉक')}` : ''}` : tr(lang, 'idle – plan work for this stage', 'खाली – काम प्लान करें')}</div>
              </Link>
            );
          })}
        </div>
      )}
      {home === 'summary' && progress.length > 0 && (() => {
        // User 05-12-2026: share of each order and of each section in the orders in hand (BOM weight – no money here),
        // and per stage the tonnage done vs pending (horizontal bars, stage on y, tonnage on x).
        const asOn = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('-');
        const total = progress.reduce((t, o) => t + o.bomKg, 0);
        const mtf = (kg: number) => (kg / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 });
        // Puja 16-12-2026: party name (with its state / project) in place of the WO no.; the WO no. is added only when a party
        // has more than one order in hand. A factory / QC login keeps the WO no. (rule 241: no client names on the floor).
        const partyCount = new Map<string, number>();
        for (const o of progress) if (o.client) partyCount.set(o.client, (partyCount.get(o.client) ?? 0) + 1); // party-ok: shown to office logins only
        const orderName = (o: (typeof progress)[number]) =>
          !showOrderNo || !o.client ? worksOrderNo(o.orderId) : (partyCount.get(o.client) ?? 0) > 1 ? `${o.client} · ${worksOrderNo(o.orderId)}` : o.client; // party-ok: factory / QC logins get the WO no.
        const COLORS = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#64748b'];
        const pie = (items: { label: string; kg: number; href?: string | null }[], othersLabel: string) => {
          const sorted = items.filter((x) => x.kg > 0).sort((a, b) => b.kg - a.kg);
          const sum = sorted.reduce((t, x) => t + x.kg, 0);
          const top = sorted.slice(0, 9);
          const rest = sorted.slice(9).reduce((t, x) => t + x.kg, 0);
          const sl = [...top, ...(rest ? [{ label: `${othersLabel} (${sorted.length - 9})`, kg: rest, href: null }] : [])];
          let a0 = -Math.PI / 2;
          const arcs = sl.map((x, n) => {
            const frac = sum ? x.kg / sum : 0;
            const a1 = a0 + frac * 2 * Math.PI;
            const big = a1 - a0 > Math.PI ? 1 : 0;
            const d = frac >= 0.9999 ? 'M 100 10 A 90 90 0 1 1 99.99 10 Z' : `M 100 100 L ${(100 + 90 * Math.cos(a0)).toFixed(2)} ${(100 + 90 * Math.sin(a0)).toFixed(2)} A 90 90 0 ${big} 1 ${(100 + 90 * Math.cos(a1)).toFixed(2)} ${(100 + 90 * Math.sin(a1)).toFixed(2)} Z`;
            a0 = a1;
            return { ...x, d, color: COLORS[n % COLORS.length], pct: Math.round(frac * 1000) / 10 };
          });
          return (
            <div className="flex flex-wrap items-start gap-4">
              <svg width="180" height="180" viewBox="0 0 200 200" role="img" style={{ flex: 'none' }}>
                {arcs.map((x) => <path key={x.label} d={x.d} fill={x.color} stroke="#fff" strokeWidth="1"><title>{`${x.label}: ${x.pct}%`}</title></path>)}
              </svg>
              <div className="grid" style={{ gap: 3, minWidth: 0, flex: '1 1 180px' }}>
                {arcs.map((x) => (
                  <div key={x.label} className="flex items-start gap-2 text-sm">
                    <span style={{ width: 12, height: 12, background: x.color, borderRadius: 2, flex: 'none', marginTop: 4 }} />
                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{mgmt && x.href ? <Link className="lnk" href={x.href}>{x.label}</Link> : x.label}</span>
                    <b style={{ whiteSpace: 'nowrap' }}>{x.pct}%</b>
                    <span className="small muted" style={{ whiteSpace: 'nowrap' }}>{mtf(x.kg)} MT</span>
                  </div>
                ))}
              </div>
            </div>
          );
        };
        // Stage tonnage (user 05-12-2026, rev 2): ONLY the unexecuted balance of the open orders – base = fabricated −
        // dispatched; each stage = undispatched kg that reached at least that stage; no Dispatch row.
        const fabTotal = progress.reduce((t, o) => t + o.unexecKg, 0);
        const orderedTotal = progress.reduce((t, o) => t + o.fabKg, 0);
        const dispTotal = progress.reduce((t, o) => t + o.dispatchedKg, 0);
        const labels = progress[0]?.ux.map((x) => x.label) ?? [];
        const bars = labels.map((label) => {
          let done = 0;
          let base = 0;
          let stockKg = 0;
          let needed = false;
          let pendingLimits = false;
          for (const o of progress) {
            const st = o.ux.find((x) => x.label === label);
            if (!st) continue;
            if (st.pct === -2) pendingLimits = true;
            if (!st.needed) continue;
            needed = true;
            done += st.doneKg;
            base += st.baseKg ?? o.unexecKg;
            stockKg += st.stockKg ?? 0;
          }
          return { label, done, base, stockKg: Math.min(stockKg, Math.max(0, base - done)), needed, pendingLimits };
        });
        const W = (v: number) => (fabTotal ? Math.min(100, (100 * v) / fabTotal) : 0); // % of the bar
        const undefinedKg = progress.reduce((t, o) => t + o.routingUndefinedKg, 0);
        const sb = sp.sb && labels.includes(sp.sb) ? sp.sb : null;
        const breakup = sb
          ? progress
              .map((o) => ({ o, st: o.ux.find((x) => x.label === sb)! }))
              .filter((x) => x.st?.needed)
              .sort((a, b) => (a.o.deliveryDue ?? '9999').localeCompare(b.o.deliveryDue ?? '9999'))
          : [];
        return (
          <>
            {unmapped.entries > 0 && (
              <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800" style={{ marginBottom: 10 }}>
                {unmapped.entries} {tr(lang, 'production entries', 'प्रोडक्शन एंट्री')} ({unmapped.pcs} pcs) {tr(lang, 'not mapped – the charts leave them out', 'मैप नहीं – चार्ट में नहीं')} · <Link className="underline" href="/production/daily/map">{tr(lang, 'map now', 'अभी मैप करें')} →</Link>
              </div>
            )}
            {/* User 05-12-2026: the three charts side by side in one row. */}
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(340px,1fr))', gap: 12, marginBottom: 12 }}>
              <Card title={`${tr(lang, 'Share by order', 'ऑर्डर वार हिस्सा')} · ${mtf(total)} MT ${tr(lang, 'incl. bought-outs', 'बॉट-आउट सहित')} · ${asOn}`} icon="order">
                {pie(progress.map((o) => ({ label: orderName(o), kg: o.bomKg, href: factoryOrderHref(o.orderId) })), tr(lang, 'Others', 'अन्य'))}
              </Card>
              <Card title={tr(lang, 'Share by section', 'सेक्शन वार हिस्सा')} icon="stock">
                {secShare.length ? pie(secShare.map((x) => ({ label: x.section, kg: x.kg })), tr(lang, 'Other sections', 'अन्य सेक्शन')) : <span className="small muted">–</span>}
              </Card>
              <Card title={`${tr(lang, 'Unexecuted as on', 'बाकी काम')} ${asOn}: ${mtf(fabTotal)} MT (${tr(lang, 'ordered', 'ऑर्डर')} ${mtf(orderedTotal)} MT · ${tr(lang, 'dispatched', 'डिस्पैच')} ${mtf(dispTotal)} MT)`} icon="plan">
                {/* Rows, not one drawing: the name and the figures keep their own column and wrap, nothing is drawn over or cut off. */}
                <div role="img" aria-label="Tonnage reached per stage against the unexecuted balance" style={{ display: 'grid', gridTemplateColumns: 'minmax(84px,max-content) minmax(70px,1fr) minmax(96px,38%)', columnGap: 8, rowGap: 6, alignItems: 'center', fontSize: 12 }}>
                  {bars.map((b) => {
                    const href = `/receive?home=summary&sb=${encodeURIComponent(b.label)}#stage-breakup`;
                    return (
                      <Fragment key={b.label}>
                        <a href={href} style={{ textAlign: 'right', color: sb === b.label ? '#0f172a' : '#334155', fontWeight: sb === b.label ? 700 : 400 }}>{b.label}</a>
                        <a href={href} aria-label={b.label} title={b.needed ? `${b.label}: done ${mtf(b.done)} MT, not done ${mtf(Math.max(0, b.base - b.done))} MT` : b.label} style={{ display: 'block', height: 17, background: '#f1f5f9' }}>
                          <span style={{ display: 'block', height: '100%', width: `${W(b.needed ? b.base : 0)}%`, background: '#f59e0b' }}>
                            {b.needed && <span style={{ display: 'block', height: '100%', width: `${b.base ? Math.min(100, (100 * b.done) / b.base) : 0}%`, background: '#16a34a' }} />}
                          </span>
                        </a>
                        <span style={{ color: '#475569', fontVariantNumeric: 'tabular-nums' }}>{b.pendingLimits && !b.needed ? 'Limits pending approval' : b.needed ? `${mtf(b.done)} / ${mtf(b.base)} MT (${b.base ? Math.round((100 * b.done) / b.base) : 0}%)${b.stockKg > 0 ? ` +${mtf(b.stockKg)} stock` : ''}${fabTotal && b.base < fabTotal * 0.995 ? ` · ${Math.round((100 * b.base) / fabTotal)}% of bal.` : ''}` : '–'}</span>
                      </Fragment>
                    );
                  })}
                  {/* Tonnage axis (user 05-12-2026): total unexecuted MT across. */}
                  <span />
                  <span style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #94a3b8', color: '#64748b', fontSize: 11 }}><span>0</span><span>{mtf(fabTotal / 2)}</span><span>{mtf(fabTotal)}</span></span>
                  <span style={{ color: '#64748b', fontSize: 11 }}>MT</span>
                </div>
                {undefinedKg > 0 && <p className="small" style={{ margin: '4px 0', color: '#64748b' }}>{tr(lang, `Routing not defined: ${mtf(undefinedKg)} MT (production drawings not validated / no production card yet) – not counted in the production stage rows`, `रूटिंग तय नहीं: ${mtf(undefinedKg)} MT`)}</p>}
                <div className="flex flex-wrap gap-3 small" style={{ marginTop: 4 }}>
                  <span><span style={{ display: 'inline-block', width: 12, height: 12, background: '#16a34a', borderRadius: 2 }} /> {tr(lang, 'Done', 'हुआ')}</span>
                  <span><span style={{ display: 'inline-block', width: 12, height: 12, background: '#f59e0b', borderRadius: 2 }} /> {tr(lang, 'Not done', 'बाकी')}</span>
                </div>
                <p className="small muted" style={{ margin: '6px 0 0' }}>{tr(lang, 'Only the unexecuted balance: base = fabricated BOM − dispatched (bought-outs out). Each row = undispatched material that has reached at least that stage; label = done / base MT (done %) · share of the balance the stage applies to. Ready to dispatch = packing list prepared. Click a bar for the order-wise break-up.', 'सिर्फ़ बाकी काम: आधार = फैब BOM − डिस्पैच।')}</p>
              </Card>
            </div>
            {sb && (
              <div id="stage-breakup">
              <Card title={`${sb} – ${tr(lang, 'order-wise', 'ऑर्डर वार')}`} icon="order">
                <Tbl
                  head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Unexecuted MT', 'बाकी MT'), tr(lang, 'Done MT', 'हुआ MT'), tr(lang, 'Pending MT', 'बाकी MT'), tr(lang, 'Due', 'देय')]}
                  rows={breakup.map(({ o, st }) => [<Link key="o" className="lnk" href={factoryOrderHref(o.orderId)}>{worksOrderNo(o.orderId)}</Link>, mtf(st.baseKg ?? o.unexecKg), mtf(st.doneKg), mtf(Math.max(0, (st.baseKg ?? o.unexecKg) - st.doneKg)), o.deliveryDue ? o.deliveryDue.split('-').reverse().join('-') : '–'])}
                  empty={tr(lang, 'No order needs this stage.', 'किसी ऑर्डर में यह स्टेज नहीं।')}
                />
                <p className="small muted" style={{ margin: '6px 0 0' }}><Link className="lnk" href="/receive?home=summary">{tr(lang, 'Close', 'बंद')}</Link></p>
              </Card>
              </div>
            )}
          </>
        );
      })()}
      {home === 'summary' && (
        <div className="print-section">
        <Card id="orders-in-hand" title={`${tr(lang, 'Orders in hand', 'हाथ में ऑर्डर')} · ${progress.length}`} icon="order" right={
          <span className="flex gap-2 print:hidden">
            {/* User 05-12-2026: the summary as a coloured PDF (print → Save as PDF, colours kept) or as Excel, in the order shown. */}
            <PrintSectionButton target="orders-in-hand" label={tr(lang, 'PDF (colour) / Print', 'PDF (रंगीन) / प्रिंट')} />
            <a className="rounded border border-slate-400 px-3 py-1 text-xs font-semibold" href={`/api/production/orders-in-hand/export?osort=${osort}&odir=${odesc ? 'desc' : 'asc'}`}>{tr(lang, 'Excel', 'एक्सेल')}</a>
          </span>
        }>
          <p className="small muted hidden print:block" style={{ margin: '0 0 6px' }}>Ceebuild · {tr(lang, 'Orders in hand as on', 'हाथ में ऑर्डर')} {new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 16).replace('T', ' ')} · {tr(lang, 'sorted by', 'क्रम')} {SORT_LABEL[osort]}{odesc ? ' ↓' : ''} · {sortedProgress.length} {tr(lang, 'orders', 'ऑर्डर')}</p>
          {(() => {
            const sorts: [string, string][] = [['due', tr(lang, 'Due date', 'देय तिथि')], ['po', tr(lang, 'PO date', 'PO तिथि')], ['mc', tr(lang, 'MC received', 'MC मिला')], ['indent', tr(lang, 'Indent', 'इंडेंट')], ['prod', tr(lang, 'Production start', 'उत्पादन शुरू')]];
            return (
              <div className="flex flex-wrap items-center gap-2 print:hidden" style={{ marginBottom: 8 }}>
                <span className="small muted">{tr(lang, 'Sort by', 'क्रम')}:</span>
                {sorts.map(([k, l]) => {
                  const on = osort === k;
                  const dir = on && !odesc ? 'desc' : 'asc';
                  return (
                    <Link key={k} href={`/receive?home=summary&osort=${k}&odir=${dir}#orders-in-hand`} className={`small rounded border px-2 py-0.5 ${on ? 'border-slate-700 bg-slate-700 text-white' : 'border-slate-300'}`}>
                      {l}{on ? (odesc ? ' ↓' : ' ↑') : ''}
                    </Link>
                  );
                })}
              </div>
            );
          })()}
          <div className="space-y-2" style={{ overflowX: 'auto' }} data-searchlist="orders (WO no., dates)">
            {sortedProgress.map((o) => (
              <div key={o.orderId} className="rounded-lg border border-slate-200 p-2" style={{ minWidth: 720 }}>
                <div className="flex flex-wrap items-center gap-2" style={{ marginBottom: 4 }}>
                  <Link className="lnk" href={factoryOrderHref(o.orderId)}><b>{worksOrderNo(o.orderId)}</b></Link>
                  {showOrderNo && o.poNumber ? <span className="small">· {tr(lang, 'Order no.', 'ऑर्डर नं.')} <b>{o.poNumber}</b></span> : null /* party-ok: office logins only, never a factory / QC login */}
                  {o.boughtOut.lines > 0 && <span className="small muted">· {tr(lang, `Bought-outs: ${o.boughtOut.ready ?? '–'} of ${o.boughtOut.lines} ready`, `बॉट-आउट: ${o.boughtOut.lines} में ${o.boughtOut.ready ?? '–'} तैयार`)}</span>}
                  <span className="flex-1" />
                  {/* User 05-12-2026: key dates on every order (MC received, indent, production start). */}
                  <span className="small" style={{ whiteSpace: 'nowrap' }}>
                    {([
                      ['po', tr(lang, 'PO dt', 'PO'), o.dates.po, null],
                      ['mc', tr(lang, 'MC recd', 'MC'), o.dates.mc, o.dates.mcFrom],
                      ['indent', o.dates.indentDraft ? tr(lang, 'Indent (draft)', 'इंडेंट (ड्राफ्ट)') : tr(lang, 'Indent', 'इंडेंट'), o.dates.indent, null],
                      ['prod', tr(lang, 'Prod start', 'उत्पादन'), o.dates.prodStart, null],
                      ['due', tr(lang, 'Due', 'देय'), o.deliveryDue, null],
                    ] as [string, string, string | null, string | null][]).map(([k, l, d, from]) => (
                      <span key={k} title={from ?? undefined} className={`ml-1 rounded px-1.5 py-0.5 ${osort === k ? 'bg-slate-700 text-white' : d ? 'bg-slate-100' : 'bg-amber-50 text-amber-800'}`}>
                        {l} {dmy(d)}
                      </span>
                    ))}
                  </span>
                  {/* User 05-12-2026: factory manager closes / short-closes – management approves; Admin (Puja) applies at once. */}
                  <details>
                    <summary className="small" style={{ cursor: 'pointer', color: 'var(--muted)' }}>{tr(lang, 'Close / short-close', 'बंद / शॉर्ट-क्लोज़')}</summary>
                    <form action={orderCloseRequestForm} className="flex flex-wrap gap-1" style={{ marginTop: 4 }}>
                      <input type="hidden" name="_back" value="/receive?home=summary" />
                      <input type="hidden" name="orderId" value={o.orderId} />
                      <select name="action" defaultValue="CLOSE" className={field}><option value="CLOSE">{tr(lang, 'Close (complete)', 'बंद (पूरा)')}</option><option value="SHORT_CLOSE">{tr(lang, 'Short-close', 'शॉर्ट-क्लोज़')}</option></select>
                      <input name="note" required={!isAdmin} minLength={isAdmin ? undefined : 5} placeholder={tr(lang, 'Reason', 'कारण')} className={`${field} w-48`} />
                      <button className={btn}>{isAdmin ? tr(lang, 'Apply now', 'अभी लागू करें') : tr(lang, 'Send for approval', 'मंज़ूरी के लिए भेजें')}</button>
                    </form>
                  </details>
                </div>
                <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(78px,1fr))', gap: 6 }}>
                  {o.stages.map((s) => (
                    <div key={s.label} title={s.text}>
                      <div className="small muted">{tr(lang, s.label, s.label)} {s.pct >= 0 ? `${s.pct}%` : s.pct === -2 ? '' : '–'}</div>
                      <div style={{ height: 8, background: '#e2e8f0', borderRadius: 4 }}>
                        <div style={{ width: `${Math.max(0, s.pct)}%`, height: 8, borderRadius: 4, background: s.pct >= 100 ? 'var(--ok)' : s.pct > 0 ? 'var(--accent)' : 'transparent' }} />
                      </div>
                      {s.text && <div className="text-[10px] leading-tight text-slate-500">{s.text}</div>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Flow: BOM (validated = 100, draft = 50) → Indent (issued ÷ indented kg) → Material inward (received ÷ indented kg) → production stages (pcs done ÷ BOM pcs of the marks through the stage) → Galvanising, Inspection, DI, Dispatch (pcs ÷ BOM pcs) → Testing (weekly lots passed ÷ lots). – = not applicable / no data. Orders by works order no. (WO-<id>); each opens its part list, drawings and production order (Section release).', 'BOM → इंडेंट → माल आया → उत्पादन → गैल्वनाइजिंग → टेस्ट → इंस्पेक्शन → DI → डिस्पैच।')}</p>
        </Card>
        </div>
      )}
      {home === 'summary' && closed.length > 0 && (
        <Card title={`${tr(lang, 'Closed orders – reopen for rework', 'बंद ऑर्डर – रीवर्क के लिए खोलें')} · ${closed.length}`} icon="order">
          <Tbl
            head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Status', 'स्थिति'), tr(lang, 'Closed on', 'कब'), '']}
            rows={closed.map((c) => [
              worksOrderNo(c.id),
              c.cancelStatus === 'SHORT_CLOSED' ? tr(lang, 'Short-closed', 'शॉर्ट-क्लोज़') : tr(lang, 'Closed', 'बंद'),
              c.cancelDate ? c.cancelDate.toISOString().slice(0, 10).split('-').reverse().join('-') : '–',
              <form key="r" action={orderCloseRequestForm} className="flex gap-1">
                <input type="hidden" name="_back" value="/receive?home=summary" />
                <input type="hidden" name="orderId" value={c.id} />
                <input type="hidden" name="action" value="REOPEN" />
                <input name="note" required={!isAdmin} minLength={isAdmin ? undefined : 5} placeholder={tr(lang, 'Rework reason', 'रीवर्क कारण')} className={`${field} w-48`} />
                <button className={btn}>{isAdmin ? tr(lang, 'Reopen now', 'अभी खोलें') : tr(lang, 'Reopen – send for approval', 'खोलें – मंज़ूरी')}</button>
              </form>,
            ])}
          />
        </Card>
      )}
      {home === 'summary' && (
        <Card title={tr(lang, 'Operations in progress', 'चालू काम')} icon="plan">
          <Tbl
            head={[tr(lang, 'Stage', 'स्टेज'), tr(lang, 'Open lines', 'खुली लाइन'), tr(lang, 'Planned pcs', 'प्लान पीस'), tr(lang, 'Done pcs', 'हुए पीस'), tr(lang, 'Ready now', 'अभी तैयार'), tr(lang, 'Done today', 'आज हुए')]}
            rows={summary.map((x) => [x.label, x.openLines, x.planned, x.made, x.ready, <b key="t">{x.today}</b>])}
            empty={tr(lang, 'Nothing released.', 'कुछ जारी नहीं।')}
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, `Also pending: ${indents.length} draft indent(s) to validate on the order's RM Indent tab ·${tcPending.length} TC(s) pending · stock gap ${phys?.gapRows ?? '–'} row(s).`, `बाकी: ${indents.length} इंडेंट · ${tcPending.length} TC · स्टॉक अंतर ${phys?.gapRows ?? '–'}`)}</p>
        </Card>
      )}
      {home === 'purchase' && (<>
      {/* User 05-12-2026: Length check and TC pending are tiles on Material inwards pending (no separate tabs). */}
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(170px,1fr))', gap: 10, marginBottom: 12 }}>
        {([
          ['enter', tr(lang, 'Material inwards pending', 'माल आना बाकी'), vendors.reduce((t, v) => t + v.sections.length, 0), tr(lang, 'section(s) on order', 'सेक्शन ऑर्डर पर'), '#1d4ed8'],
          ['check', tr(lang, 'Length check', 'लंबाई जाँच'), badLen, tr(lang, 'row(s) outside tolerance', 'टॉलरेंस से बाहर'), badLen ? '#b91c1c' : '#475569'],
          ['tc', tr(lang, 'TC pending', 'TC बाकी'), tcPending.length + tcGap, tcGap ? tr(lang, `without TC (${tcGap} in Tally, not in the app)`, `बिना TC (${tcGap} सिर्फ Tally में)`) : tr(lang, 'receipt(s) without TC', 'बिना TC'), tcPending.length + tcGap ? '#b45309' : '#475569'],
          ['history', tr(lang, 'Received (history)', 'आया हुआ माल'), recent.length, tr(lang, 'recent receipts', 'हाल की रसीदें'), '#0f766e'],
        ] as const).map(([t, label, n, sub2, color]) => (
          <Link key={t} href={`/receive?home=purchase&tab=${t}`} className="rounded-xl p-3 text-white" style={{ background: color, outline: tab === t ? '3px solid #0f172a' : 'none', textDecoration: 'none' }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>{label}</div>
            <div style={{ fontSize: 26, fontWeight: 800 }}>{n}</div>
            <div style={{ fontSize: 12, opacity: 0.9 }}>{sub2}</div>
          </Link>
        ))}
      </div>

      {tab === 'enter' && home === 'purchase' && <div className="mb-3 flex flex-col gap-2"><TallyPendingHere flows={['grn']} /></div>}
      {tab === 'enter' && (
        <Card title={tr(lang, 'Enter receipt', 'एंट्री करें')} icon="stock">
          <form className="flex flex-wrap items-end gap-2" action="/receive">
            <input type="hidden" name="tab" value="enter" />
            <label className="text-sm">
              {tr(lang, '1. Party', '1. पार्टी')}{' '}
              <select name="vendor" defaultValue={vendorId || ''} className={field} required>
                <option value="">–</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.sections.length} {tr(lang, 'sections on order', 'सेक्शन ऑर्डर पर')})</option>)}
              </select>
            </label>
            {vendor && (
              <label className="text-sm">
                {tr(lang, '2. Section', '2. सेक्शन')}{' '}
                <select name="section" defaultValue={section?.sectionKey ?? ''} className={field} required>
                  <option value="">–</option>
                  {vendor.sections.map((s) => <option key={s.sectionKey} value={s.sectionKey}>{s.label} · {s.lengths.join(' / ')} mm · {tr(lang, 'balance', 'बाकी')} {s.balance} {tr(lang, 'pcs', 'पीस')}</option>)}
                </select>
              </label>
            )}
            <button className={btn}>{vendor ? tr(lang, 'Next', 'आगे') : tr(lang, 'Show sections', 'सेक्शन दिखाएँ')}</button>
            {edit && <Link href={manual ? '/receive?home=purchase&tab=enter' : '/receive?home=purchase&tab=enter&manual=1'} className={btn} style={{ background: manual ? '#475569' : '#b45309', color: '#fff', textDecoration: 'none' }}>{manual ? tr(lang, 'Close manual entry', 'मैनुअल एंट्री बंद') : tr(lang, '+ Manual entry', '+ मैनुअल एंट्री')}</Link>}
          </form>
          {manual && <ManualInwardForm lang={lang} back="/receive?home=purchase&tab=enter" showOrderNo={showOrderNo} />}
          {vendor && !section && (
            <div style={{ marginTop: 12 }}>
              <Tbl
                head={[tr(lang, 'On order to this party: section / item', 'इस पार्टी को ऑर्डर: सेक्शन'), tr(lang, 'Length mm', 'लंबाई'), tr(lang, 'Indent', 'इंडेंट'), tr(lang, 'Ordered', 'ऑर्डर'), tr(lang, 'Received', 'आया'), tr(lang, 'Balance', 'बाकी'), tr(lang, 'Order placed (basis)', 'ऑर्डर का आधार')]}
                rows={vendor.onOrder.map((o) => [o.sectionLabel, o.lengthMm, o.indentNo, o.ordered, o.received, <b key="b">{o.balance}</b>, <span key="s" className="small">{o.basis}</span>])}
                empty="–"
              />
            </div>
          )}
          {!vendors.length && <p className="small muted">{tr(lang, 'No party has an open PO now.', 'अभी किसी पार्टी का खुला PO नहीं है।')}</p>}

          {vendor && section && edit && !manual && (
            <form id="purchase-entry-form" action={savePurchaseEntryForm} className="space-y-3" style={{ marginTop: 12 }}>
              <input type="hidden" name="_back" value={back} />
              <input type="hidden" name="vendorId" value={vendor.id} />
              <input type="hidden" name="sectionKey" value={section.sectionKey} />
              <p className="small muted">
                {tr(lang, 'Indented lengths', 'इंडेंट लंबाई')}: {section.lengths.map((l) => `${l} mm`).join(', ')} · {tr(lang, 'balance', 'बाकी')} {section.balance} {tr(lang, 'pcs', 'पीस')} · {tr(lang, 'tolerance', 'टॉलरेंस')} +0 / +{tol} mm
              </p>
              <Tbl
                head={[tr(lang, '3. Length received (mm)', '3. आई लंबाई (mm)'), tr(lang, 'No. of pieces', 'पीस'), tr(lang, 'Actual weight of this row (kg – not MT, not the truck total)', 'इस लाइन का वज़न (kg – MT नहीं, पूरी गाड़ी नहीं)')]}
                rows={Array.from({ length: ROWS }, (_, n) => [
                  <input key="l" name={`len_${n}`} type="number" min={1} max={20000} placeholder={String(section.lengths[0] ?? 6000)} className={`${field} w-32`} />,
                  <input key="p" name={`pcs_${n}`} type="number" min={1} className={`${field} w-24`} />,
                  <input key="k" name={`kg_${n}`} type="number" min={0.001} step="0.001" className={`${field} w-28`} />,
                ])}
              />
              <div className="flex flex-wrap items-center gap-3">
                <label className="text-sm">{tr(lang, 'Material received on', 'माल आने की तारीख')} <input type="date" name="recvDate" defaultValue={new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)} max={new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)} className={field} required /></label>
                {/* Puja 10-12-2026 ("TC not added"): TC and invoice upload on their own when picked (camera or phone files,
                    PDF / photo up to 20 MB, error shown here); Save sends only their keys. */}
                <StagedFileField name="tc" label={tr(lang, '4. TC (photo / PDF)', '4. TC (फोटो / PDF)')} />
                <label className="text-sm"><input type="checkbox" name="tcNot" /> {tr(lang, 'TC not received', 'TC नहीं आया')}</label>
                <StagedFileField name="invoice" label={tr(lang, '5. Invoice / e-way bill (photo / PDF)', '5. बिल / ई-वे बिल (फोटो / PDF)')} />
              </div>
              {/* Rule 218 (Puja 10-12-2026): kanta slips of the vehicle with / without load next to the photos – kept with the GRN(s). */}
              <KantaSlipsFormField stage="RM_INWARD" formId="purchase-entry-form" title={tr(lang, '6. Kanta slips (empty / loaded vehicle)', '6. कांटा पर्ची (खाली / भरी गाड़ी)')} />
              <button className={btn}>{tr(lang, 'Save', 'सेव करें')}</button>
              <p className="small muted">{tr(lang, 'GRN no. is made by the app; invoice, e-way bill and vehicle nos are read from the uploaded bill. No PO or order to pick: the app matches each row to the open PO line with the same indented length (oldest first), works out the weight, checks length and pieces, and sends the vendor note. Rows outside the tolerance go to Puja – the factory never rejects.', 'PO / ऑर्डर नहीं चुनना है – ऐप ख़ुद मिलाएगा। टॉलरेंस से बाहर वाली लाइन पूजा जी के पास जाएगी।')}</p>
            </form>
          )}
          <h4 style={{ margin: '16px 0 6px' }}>{tr(lang, 'Entries done and what the app mapped them to', 'की गई एंट्री और ऐप की मैपिंग')}</h4>
          <Tbl
            head={[tr(lang, 'GRN', 'GRN'), tr(lang, 'Party', 'पार्टी'), tr(lang, 'Section × length × pcs', 'सेक्शन × लंबाई × पीस'), tr(lang, 'Mapped to indent', 'इंडेंट पर मैप'), tr(lang, 'Indented length', 'इंडेंट लंबाई'), tr(lang, 'State', 'स्थिति'), tr(lang, 'Last edit', 'आख़िरी बदलाव'), ...(edit ? [''] : [])]}
            rows={recent.slice(0, 20).flatMap((r) => r.lots.map((l, li) => [
              // Rule 218: the GRN's kanta slips (+ attach later) on its first lot row.
              li === 0 ? <span key="g">{r.receiptNo}<br /><KantaRecordCell stage="RM_INWARD" refKind="RM_RECEIPT" refId={r.id} canEdit={edit} title={`Kanta slips – GRN ${r.receiptNo}`} /></span> : r.receiptNo,
              r.supplier ?? '–',
              `${l.sectionLabel ?? l.sectionKey} × ${l.measuredLengthMm} × ${l.nos}${l.wtKg !== null ? ` · ${Number(l.wtKg)} kg` : ''}`,
              r.indentNo ?? '–',
              l.orderedLengthMm,
              l.state.label,
              // Last edit + editor name (user 05-12-2026), from edit_logs.
              l.lastEdit ? (
                <span key="le" className="small" title={`${l.lastEdit.field}: ${l.lastEdit.from ?? '–'} → ${l.lastEdit.to ?? '–'}`}>
                  {new Date(l.lastEdit.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · <b>{l.lastEdit.by ?? '–'}</b>
                  <br />
                  <span className="muted">{l.lastEdit.field}: {l.lastEdit.from ?? '–'} → {l.lastEdit.to ?? '–'}</span>
                </span>
              ) : <span key="le" className="small muted">–</span>,
              ...(edit
                ? [
                    <details key="e">
                      <summary className="small lnk" style={{ cursor: 'pointer' }}>{tr(lang, 'Edit', 'बदलें')}</summary>
                      <form action={editReceiptLotForm} className="flex flex-wrap items-end gap-1" style={{ marginTop: 4 }}>
                        <input type="hidden" name="_back" value={back} />
                        <input type="hidden" name="lotId" value={l.id} />
                        <label className="small">{tr(lang, 'Length mm', 'लंबाई')}<br /><input name="measuredLengthMm" type="number" min={1} max={20000} required defaultValue={l.measuredLengthMm} className={`${field} w-24`} /></label>
                        <label className="small">{tr(lang, 'Pcs', 'पीस')}<br /><input name="nos" type="number" min={1} required defaultValue={l.nos} className={`${field} w-20`} /></label>
                        <label className="small">{tr(lang, 'Kg', 'kg')}<br /><input name="wtKg" type="number" min={0} step="0.001" defaultValue={l.wtKg === null ? '' : Number(l.wtKg)} className={`${field} w-24`} /></label>
                        <label className="small">{tr(lang, 'Heat no', 'हीट नं')}<br /><input name="heatNo" defaultValue={l.heatNo ?? ''} className={`${field} w-24`} /></label>
                        <button className={btn}>{tr(lang, 'Save', 'सेव')}</button>
                      </form>
                    </details>,
                  ]
                : []),
            ]))}
            empty={tr(lang, 'No receipts yet.', 'अभी कोई एंट्री नहीं।')}
          />
        </Card>
      )}

      {tab === 'check' && (
        <Card title={tr(lang, 'Length check', 'लंबाई जाँच')} icon="qc">
          <Tbl
            head={[tr(lang, 'Receipt', 'रसीद'), tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Indented', 'इंडेंट'), tr(lang, 'Received', 'आया'), tr(lang, 'Pcs', 'पीस'), tr(lang, 'Check', 'जाँच')]}
            rows={checkRows.map(({ r, l, st }) => [
              r.receiptNo,
              l.sectionLabel ?? l.sectionKey,
              l.orderedLengthMm,
              l.measuredLengthMm,
              l.nos,
              <Chip key="c" s={st === 'OK' ? 'green' : 'red'}>{st === 'OK' ? 'OK' : st === 'SHORT' ? tr(lang, 'Short – to Puja', 'छोटा – पूजा जी') : tr(lang, 'Over – to Puja', 'लंबा – पूजा जी')}</Chip>,
            ])}
            empty={tr(lang, 'No receipts yet.', 'अभी कोई एंट्री नहीं।')}
          />
        </Card>
      )}

      {tab === 'tc' && (
        <Card title={tr(lang, 'TC pending – NABL test to be arranged', 'TC बाकी – NABL टेस्ट')} icon="tc" right={<Link className="lnk small" href="/quality/tc">{tr(lang, 'Upload TC', 'TC अपलोड')} →</Link>}>
          <Tbl
            head={[tr(lang, 'Receipt', 'रसीद'), tr(lang, 'Date', 'तारीख'), tr(lang, 'Party', 'पार्टी'), tr(lang, 'Section × length × pcs', 'सेक्शन × लंबाई × पीस'), ...(can(myRole, 'receipt.tc') ? [tr(lang, 'Attach TC', 'TC लगाएँ')] : [])]}
            // Puja 10-12-2026 ("TC not added"): attach the TC right here – photo / PDF saved when picked; closes "TC not received".
            rows={tcPending.map((r) => [r.receiptNo, r.date ?? '–', r.supplier ?? '–', r.lots, ...(can(myRole, 'receipt.tc') ? [<TcUploadBox key="tc" receiptId={r.id} receiptNo={r.receiptNo} compact />] : [])])}
            empty={tr(lang, 'No TC pending.', 'कोई TC बाकी नहीं।')}
          />
          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Material may go to production; the flag must be closed before the inspection offer.', 'माल उत्पादन में जा सकता है; इंस्पेक्शन से पहले TC/NABL ज़रूरी।')}</p>
        </Card>
      )}
      {tab === 'tc' && incoming && (
        <Card
          title={tr(lang, `All incoming steel as per Tally (since ${incoming.from}) – TC status`, `Tally के अनुसार सारा आया माल (${incoming.from} से) – TC`)}
          icon="tc"
        >
          <p className="small" style={{ margin: '0 0 8px' }}>
            {tr(
              lang,
              `${incoming.counts.total} line(s): ${incoming.counts.tcReceived} TC received · ${incoming.counts.tcPending} TC pending · ${incoming.counts.notInApp} in Tally but not entered in the app (gap – TC pending) · ${incoming.counts.split} size split by indent · ${incoming.counts.noSection} section not found.`,
              `${incoming.counts.total} लाइन: ${incoming.counts.tcReceived} TC मिला · ${incoming.counts.tcPending} TC बाकी · ${incoming.counts.notInApp} सिर्फ Tally में (ऐप में एंट्री नहीं) · ${incoming.counts.noSection} सेक्शन नहीं मिला`,
            )}
          </p>
          <Tbl
            head={[tr(lang, 'Date', 'तारीख'), tr(lang, 'Tally', 'Tally'), tr(lang, 'Party', 'पार्टी'), tr(lang, 'Item (Tally)', 'आइटम (Tally)'), tr(lang, 'Our PO', 'हमारा PO'), 'kg', tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Section from', 'सेक्शन कहाँ से'), tr(lang, 'Indent(s)', 'इंडेंट'), tr(lang, 'TC status', 'TC'), tr(lang, 'App receipt', 'ऐप रसीद')]}
            rows={incoming.rows.map((r) => [
              r.date,
              `${r.source} ${r.voucherNo ?? ''}`.trim(),
              r.party ?? '–',
              r.item ?? '–',
              r.orderRef ?? '–',
              r.kg === null ? '–' : Math.round(r.kg).toLocaleString('en-IN'),
              r.sections || '–',
              <span key="b" title={r.basisNote}>{r.basis === 'ITEM' ? tr(lang, 'Item name', 'आइटम नाम') : r.basis === 'INDENT' ? tr(lang, 'Indent of the PO', 'PO का इंडेंट') : r.basis === 'INDENT_SPLIT' ? tr(lang, 'Indent – split by kg', 'इंडेंट – kg से बाँटा') : tr(lang, 'Not found', 'नहीं मिला')}</span>,
              woOrders(r.orders) || '–',
              <Chip key="t" s={r.tc === 'TC_RECEIVED' ? 'green' : r.tc === 'TC_PENDING' ? 'amber' : 'red'}>
                {r.tc === 'TC_RECEIVED' ? tr(lang, 'TC received', 'TC मिला') : r.tc === 'TC_PENDING' ? tr(lang, 'TC pending', 'TC बाकी') : tr(lang, 'Not in app – TC pending', 'ऐप में नहीं – TC बाकी')}
              </Chip>,
              <span key="r" title={r.matchHow}>{r.receiptNo ?? '–'}</span>,
            ])}
            empty={tr(lang, 'No steel receipts in the Tally data for this period (load the Tally GRN / purchase export).', 'इस अवधि में Tally में कोई स्टील रसीद नहीं।')}
          />
          {incoming.notes.length > 0 && <p className="small" style={{ margin: '8px 0 0', color: '#b91c1c' }}>{incoming.notes.join(' ')}</p>}
          <p className="small muted" style={{ margin: '8px 0 0' }}>
            {tr(
              lang,
              'Read from Tally (receipt notes; purchase lines where no receipt note covers them). When the Tally item has no size (e.g. "ANGLE"), the section comes from the indent lines of the same PO no. and family; several sizes on that PO are split by indent kg – confirm against the GRN. Red = received as per Tally but not entered in the app: enter the receipt with its TC.',
              'Tally से पढ़ा। आइटम में साइज़ न हो (जैसे "ANGLE") तो उसी PO के इंडेंट से सेक्शन लिया। लाल = Tally में आया, ऐप में एंट्री नहीं – TC के साथ एंट्री करें।',
            )}
          </p>
        </Card>
      )}

      {tab === 'history' && (
        <Card title={tr(lang, 'Received (history)', 'आया हुआ माल')} icon="stock">
          <EntryLog rows={rLog} admin={false} />
          {isAdmin && <details style={{ marginTop: 10 }}><summary className="small" style={{ cursor: 'pointer' }}>{tr(lang, 'Admin: delete a trial receipt', 'एडमिन: ट्रायल रसीद हटाएँ')}</summary>
          <Tbl
            head={[tr(lang, 'Receipt', 'रसीद'), tr(lang, 'Party', 'पार्टी'), tr(lang, 'Section × length × pcs', 'सेक्शन × लंबाई × पीस'), ...(isAdmin ? [''] : [])]}
            rows={recent.map((r) => [
              r.receiptNo,
              r.supplier ?? '–',
              r.lots.map((l) => `${l.sectionLabel ?? l.sectionKey} × ${l.measuredLengthMm} × ${l.nos}`).join('; '),
              ...(isAdmin
                ? [
                    // Admin: delete a trial receipt and reverse what it added (user 04-12-2026); typed receipt no. = confirmation.
                    <details key="d">
                      <summary className="small" style={{ color: 'var(--bad)', cursor: 'pointer' }}>{tr(lang, 'Delete trial receipt', 'ट्रायल रसीद हटाएँ')}</summary>
                      <form action={deleteTrialReceiptForm} className="flex flex-wrap gap-1" style={{ marginTop: 4 }}>
                        <input type="hidden" name="_back" value="/receive?home=purchase&tab=history" />
                        <input type="hidden" name="receiptId" value={r.id} />
                        <input name="confirmNo" required placeholder={`Type ${r.receiptNo} to confirm`} className={`${field} w-48`} />
                        <button className={btn} style={{ background: 'var(--bad)', color: '#fff' }}>{tr(lang, 'Delete + reverse', 'हटाएँ')}</button>
                      </form>
                      <p className="small muted" style={{ margin: '4px 0 0', maxWidth: 360 }}>{tr(lang, 'Removes this receipt only, with its lots (stock + indent mapping), TC documents / heats, TC-pending flag, checks, vendor notice and unsent receipt note; the order’s bar reservation is re-run. Refused if its lots have QA records or NCRs. Cannot be undone – kept in the audit log.', 'सिर्फ़ यही रसीद हटेगी।')}</p>
                    </details>,
                  ]
                : []),
            ])}
            empty={tr(lang, 'No receipts yet.', 'अभी कोई एंट्री नहीं।')}
          />
          </details>}
        </Card>
      )}
      </>)}
    </Screen>
  );
}
