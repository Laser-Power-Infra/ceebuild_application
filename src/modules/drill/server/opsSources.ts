import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { vendorPerformance } from '@/modules/vendor/server/master';
import type { DrillList, DrillRow } from '@/lib/ui/drill';
import type { DrillSource } from './sources';
import { indentRegisterHref } from '@/lib/rm/indentRegisterFilter';
import { qcOverview } from '@/modules/satya/server/qc';
import { enquiryTracker } from '@/modules/enquiry/server/intake';
import { ENQUIRY_TILES, enquiryTileRows, type EnquiryTileKey } from '@/lib/enquiry/tiles';
import { followupLists, lostSummary } from '@/modules/growth/server/home';
import { validityState } from '@/lib/growth/social';
import { getGrowthSettings } from '@/modules/growth/server/settings';
import { listMachines } from '@/modules/production/server/machines';
import { listTickets } from '@/modules/factory/server/maintenance';
import { listLabInstruments } from '@/modules/factory/server/lab';
import { assetTiles } from '@/lib/factory/assetTiles';
import { yardBalance } from '@/lib/stores/scrap';
import { scrapSourceLabel } from '@/lib/production/stageScrap';
import { istToday } from '@/modules/cockpit/server/cockpit';
import { parseWorksOrderNo, worksOrderNo } from '@/lib/orders/worksOrder';

// Drill-down lists of the Factory / Quality / Sales / Assets tiles (Puja 06-12-2026 tile rule). Each list is built by
// the same function the tile uses (qcOverview, enquiryTileRows, followupLists, assetTiles, the scrap yard), so the list
// total is the tile figure. None of these lists shows money to a role without money.view (columns marked `money`).

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const count = (base: Omit<DrillList, 'unit'>): DrillList => ({ ...base, unit: 'count' });

// ------------------------------------------------------------------ Quality (QC) – /quality and /factory/qc

type QcKey = 'due' | 'done' | 'ncr' | 'flags' | 'hold41' | 'ready';

// Rule 241 (Puja 11-12-2026): the QC tiles are Factory / QC tiles – their lists name the order by its works order no.
// (WO-<id>) and open the order's QC view, never the client PO / party.
const qcHref = (orderId: number) => `/factory/qc?order=${orderId}`;

async function qcList(key: QcKey, params: Record<string, string | undefined>): Promise<DrillList> {
  const orderId = parseWorksOrderNo(params.order) ?? (Number(params.order) || null);
  const qc = await qcOverview(orderId);
  const today = istToday();
  const scope = orderId ? `order ${worksOrderNo(orderId)}` : 'live orders';
  const asOf = today;
  if (key === 'due' || key === 'done') {
    const rows = qc.summary.filter((s) => (key === 'due' ? s.checked < s.required : s.checked >= s.required));
    return count({
      tile: key === 'due' ? 'Checks due' : 'Checks done',
      filter: `${key === 'due' ? 'sampling check lines still short of the samples required' : 'sampling check lines with every sample checked'} · ${scope}`,
      noun: ['check line', 'check lines'],
      cols: [
        { key: 'po', label: 'Order' },
        { key: 'item', label: 'Item / lot' },
        { key: 'stage', label: 'Check' },
        { key: 'req', label: 'Required', kind: 'num' },
        { key: 'chk', label: 'Checked', kind: 'num' },
        { key: 'ncr', label: 'NCR', kind: 'num' },
      ],
      rows: rows.map((s) => ({ href: qcHref(s.orderId), cells: { po: worksOrderNo(s.orderId), item: s.item, stage: s.stage, req: s.required, chk: s.checked, ncr: s.ncr }, value: 1, tone: s.ncr ? 'red' : null })),
      asOf,
      whyZero: key === 'due' ? 'every sampling check line of these orders has its samples (or no order has a QAP with sampling lines).' : 'no sampling check line is complete yet (or no order has a QAP with sampling lines).',
      basis: 'QA sampling per check line and lot (QAP orders), same rows as the QC summary table.',
      tileFigure: key === 'due' ? qc.tiles.checksDue : qc.tiles.checksDone,
    });
  }
  if (key === 'ncr')
    return count({
      tile: 'NCRs open',
      filter: `F-10 status open · ${scope}`,
      noun: ['NCR', 'NCRs'],
      cols: [
        { key: 'no', label: 'NCR' },
        { key: 'po', label: 'Order' },
        { key: 'mark', label: 'Mark' },
        { key: 'stage', label: 'Stage' },
        { key: 'd', label: 'Raised', kind: 'date' },
        { key: 'defect', label: 'Defect' },
      ],
      rows: qc.detail.ncrs.map((n) => ({ href: qcHref(n.orderId), cells: { no: n.ncrNo, po: worksOrderNo(n.orderId), mark: n.markNo, stage: n.stage, d: n.raisedDate, defect: n.defect }, value: 1, tone: 'red' })),
      asOf,
      whyZero: 'no NCR is open on a live order (an out-of-limit reading raises one by itself).',
      basis: 'NCR register (F-10), status OPEN, live orders.',
      tileFigure: qc.tiles.ncrsOpen,
    });
  if (key === 'flags')
    return count({
      tile: 'TO BE ARRANGED',
      filter: `open flags · ${scope}`,
      noun: ['flag', 'flags'],
      cols: [
        { key: 'po', label: 'Order' },
        { key: 'lot', label: 'Lot' },
        { key: 'what', label: 'To be arranged' },
        { key: 'detail', label: 'Detail' },
      ],
      rows: qc.detail.flags.map((f) => ({ href: qcHref(f.orderId), cells: { po: worksOrderNo(f.orderId), lot: f.lot, what: f.label, detail: f.detail }, value: 1, tone: 'amber' })),
      asOf,
      whyZero: 'no TC / NABL report / record / calibration / NCR / sampling item is missing on a live order.',
      basis: 'TO BE ARRANGED flags of each live order (missing record, TC, calibration, open NCR, sampling shortfall). They block the inspection call, never production.',
      tileFigure: qc.tiles.flags,
    });
  if (key === 'hold41')
    return count({
      tile: 'Waiting release 4.1',
      filter: `hold point 4.1 not released · ${scope}`,
      noun: ['order', 'orders'],
      cols: [
        { key: 'po', label: 'Order' },
        { key: 'title', label: 'Checkpoint' },
        { key: 'plan', label: 'Planned', kind: 'date' },
        { key: 'call', label: 'Call status' },
      ],
      rows: qc.detail.holds41.map((h) => ({ href: qcHref(h.orderId), cells: { po: worksOrderNo(h.orderId), title: h.title, plan: h.plannedDate, call: h.callStatus }, value: 1 })),
      asOf,
      whyZero: 'every QAP of a live order has hold point 4.1 released (or no live order has a QAP).',
      basis: 'QAP checkpoint 4.1 (galvanising OUT) without a release date, one per order QAP.',
      tileFigure: qc.tiles.awaiting41,
    });
  return {
    tile: 'Ready to offer',
    filter: `latest inspection notice sent / would send · ${scope}`,
    unit: 'mt',
    noun: ['order', 'orders'],
    cols: [
      { key: 'po', label: 'Order' },
      { key: 'on', label: 'Notice', kind: 'date' },
      { key: 'st', label: 'Status' },
      { key: 'mt', label: 'Ready MT', kind: 'mt' },
    ],
    rows: qc.detail.ready.map((n) => ({ href: qcHref(n.orderId), cells: { po: worksOrderNo(n.orderId), on: n.on, st: n.status === 'WOULD_SEND' ? 'Would send (auto-send off)' : 'Sent', mt: n.readyKg / 1000 }, value: n.readyKg / 1000 })),
    asOf,
    whyZero: 'no live order has an inspection-ready notice (sent or would send) as its latest notice.',
    basis: 'Latest inspection notice per live order with status Sent / Would send; MT = the ready weight on that notice.',
    tileFigure: qc.tiles.readyOfferKg / 1000,
  };
}

// ------------------------------------------------------------------ Sales – /enquiry

async function enquiryList(key: EnquiryTileKey, ctx: { money: boolean }): Promise<DrillList> {
  const all = await enquiryTracker();
  const rows = enquiryTileRows(all, key);
  const t = ENQUIRY_TILES[key];
  return count({
    tile: t.tile,
    filter: t.filter,
    noun: ['enquiry', 'enquiries'],
    cols: [
      { key: 'docket', label: 'Docket / enquiry' },
      { key: 'party', label: 'Party' },
      { key: 'subject', label: 'Subject' },
      { key: 'due', label: 'Due', kind: 'date' },
      { key: 'bom', label: 'BOM' },
      { key: 'sent', label: 'Offer sent', kind: 'date' },
      { key: 'stage', label: 'Stage' },
      { key: 'value', label: 'Draft value (₹)', kind: 'inr', money: true },
    ],
    rows: rows.map((r) => ({
      href: r.docketId ? `/costing/docket/${r.docketId}` : `/costing/enquiries/${r.id}`,
      cells: { docket: r.docketNo ?? r.enquiryNo ?? `#${r.id}`, party: r.partyName ?? r.sender, subject: r.subject, due: r.dueDate, bom: r.items ? `${r.bomReady}/${r.items}` : null, sent: r.sentOn, stage: r.stage, value: ctx.money ? r.draftTotal : null },
      value: 1,
      tone: r.daysToDue !== null && r.daysToDue < 0 && key !== 'won' ? 'red' : null,
    })),
    asOf: istToday(),
    whyZero: t.whyZero,
    basis: 'Enquiry tracker (mail → docket → BOM → costed → offer → sent → PO), latest 300 enquiries – same rows as the Enquiry page.',
  });
}

// ------------------------------------------------------------------ Sales – /growth

async function growthFollowups(ctx: { money: boolean }): Promise<DrillList> {
  const fu = await followupLists();
  return count({
    tile: 'Quote follow-ups due',
    filter: 'offer sent, no answer, follow-up step due today or earlier',
    noun: ['follow-up', 'follow-ups'],
    cols: [
      { key: 'docket', label: 'Docket' },
      { key: 'party', label: 'Party' },
      { key: 'sent', label: 'Offer sent', kind: 'date' },
      { key: 'step', label: 'Step (day)', kind: 'num' },
      { key: 'due', label: 'Due', kind: 'date' },
      { key: 'late', label: 'Days late', kind: 'num' },
      { key: 'value', label: 'Value (₹)', kind: 'inr', money: true },
    ],
    rows: fu.quotes.map((q) => ({ href: q.docketId ? `/costing/docket/${q.docketId}` : `/costing/enquiries/${q.intakeId}`, cells: { docket: q.docketNo ?? `#${q.intakeId}`, party: q.party, sent: q.sentOn, step: q.step, due: q.dueOn, late: q.overdueDays, value: ctx.money ? q.value : null }, value: 1, tone: q.overdueDays > 0 ? 'amber' : null })),
    asOf: istToday(),
    whyZero: `no sent offer has a follow-up step (day ${fu.days.join(' / ')}) due today or earlier.`,
    basis: 'Growth follow-ups: sent offers without PO / outcome, next step from Growth settings, done steps from the follow-up log.',
  });
}

async function growthDormant(ctx: { money: boolean }): Promise<DrillList> {
  const fu = await followupLists();
  return count({
    tile: 'Dormant clients',
    filter: `no order for more than ${fu.dormantDays} days`,
    noun: ['client', 'clients'],
    cols: [
      { key: 'client', label: 'Client' },
      { key: 'last', label: 'Last order', kind: 'date' },
      { key: 'days', label: 'Days since', kind: 'num' },
      { key: 'orders', label: 'Orders', kind: 'num' },
      { key: 'fu', label: 'Last follow-up', kind: 'date' },
      { key: 'value', label: 'Past order value (₹)', kind: 'inr', money: true },
    ],
    rows: fu.dormant.map((d) => ({ href: `/growth/followups#dormant`, cells: { client: d.client, last: d.lastOrder, days: d.daysSince, orders: d.orders, fu: d.lastFollowup, value: ctx.money ? d.value : null }, value: 1 })),
    asOf: istToday(),
    whyZero: `every client (Laser clubbed) has an order within the last ${fu.dormantDays} days.`,
    basis: 'App orders (not cancelled, not rework) per client; Laser companies are one client.',
  });
}

async function growthProspects(): Promise<DrillList> {
  const since = new Date(Date.now() - 30 * 86400000);
  const rows = await prisma.growthProspect.findMany({ where: { deletedAt: null, source: { not: 'MANUAL' }, createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, select: { id: true, name: true, kind: true, state: true, source: true, stage: true, createdAt: true } });
  return count({
    tile: 'New prospects (AI)',
    filter: 'AI / tender scan prospects added in the last 30 days',
    noun: ['prospect', 'prospects'],
    cols: [
      { key: 'name', label: 'Prospect' },
      { key: 'kind', label: 'Kind' },
      { key: 'state', label: 'State' },
      { key: 'src', label: 'Source' },
      { key: 'stage', label: 'Stage' },
      { key: 'd', label: 'Added', kind: 'date' },
    ],
    rows: rows.map((p) => ({ href: `/growth/prospects#p${p.id}`, cells: { name: p.name, kind: p.kind, state: p.state, src: p.source, stage: p.stage, d: ymd(p.createdAt) }, value: 1 })),
    asOf: istToday(),
    whyZero: 'the AI / tender scan added no prospect in the last 30 days.',
    basis: 'Growth prospects with a source other than Manual, created in the last 30 days.',
  });
}

async function growthCerts(): Promise<DrillList> {
  const rows = await prisma.growthCredential.findMany({ where: { deletedAt: null, kind: 'PERFORMANCE_CERT', status: 'TO_REQUEST' }, orderBy: { completedOn: 'asc' }, select: { id: true, orderId: true, client: true, project: true, state: true, completedOn: true } });
  return count({
    tile: 'Performance certs',
    filter: 'to request',
    noun: ['certificate', 'certificates'],
    cols: [
      { key: 'client', label: 'Client' },
      { key: 'project', label: 'Project' },
      { key: 'state', label: 'State' },
      { key: 'done', label: 'Completed', kind: 'date' },
    ],
    rows: rows.map((c) => ({ href: `/orders/${c.orderId}`, cells: { client: c.client, project: c.project, state: c.state, done: ymd(c.completedOn) }, value: 1 })),
    asOf: istToday(),
    whyZero: 'no performance certificate is waiting to be requested.',
    basis: 'Growth credentials: performance certificates with status To request.',
  });
}

async function growthCampaigns(): Promise<DrillList> {
  const rows = await prisma.growthCampaign.findMany({ where: { deletedAt: null, status: 'RUNNING' }, orderBy: { startDate: 'desc' }, select: { id: true, name: true, channel: true, startDate: true, endDate: true, leads: true } });
  return count({
    tile: 'Campaigns',
    filter: 'running',
    noun: ['campaign', 'campaigns'],
    cols: [
      { key: 'name', label: 'Campaign' },
      { key: 'ch', label: 'Channel' },
      { key: 'from', label: 'From', kind: 'date' },
      { key: 'to', label: 'To', kind: 'date' },
      { key: 'leads', label: 'Leads', kind: 'num' },
    ],
    rows: rows.map((c) => ({ href: `/growth/social#campaigns`, cells: { name: c.name, ch: c.channel, from: ymd(c.startDate), to: ymd(c.endDate), leads: c.leads }, value: 1 })),
    asOf: istToday(),
    whyZero: 'no campaign has status Running.',
    basis: 'Growth campaigns with status Running.',
  });
}

async function growthPosts(): Promise<DrillList> {
  const rows = await prisma.socialPost.findMany({ where: { deletedAt: null, status: 'PENDING_APPROVAL' }, orderBy: { createdAt: 'asc' }, select: { id: true, platform: true, title: true, body: true, createdAt: true, createdByName: true } });
  return count({
    tile: 'Posts awaiting approval',
    filter: 'all platforms, waiting for Puja',
    noun: ['post', 'posts'],
    cols: [
      { key: 'title', label: 'Post' },
      { key: 'pf', label: 'Platform' },
      { key: 'by', label: 'By' },
      { key: 'd', label: 'Created', kind: 'date' },
    ],
    rows: rows.map((p) => ({ href: `/growth/social#post-${p.id}`, cells: { title: p.title ?? p.body.slice(0, 60), pf: p.platform, by: p.createdByName, d: ymd(p.createdAt) }, value: 1 })),
    asOf: istToday(),
    whyZero: 'no social post is waiting for approval.',
    basis: 'Social posts with status Pending approval.',
  });
}

async function growthLost(): Promise<DrillList> {
  const lost = await lostSummary();
  const month = istToday().slice(0, 7);
  const rows = lost.rows.filter((r) => r.month === month);
  return count({
    tile: 'Lost enquiries by reason',
    filter: `lost this month (${month.split('-').reverse().join('-')})`,
    noun: ['enquiry', 'enquiries'],
    cols: [
      { key: 'party', label: 'Party' },
      { key: 'subject', label: 'Subject' },
      { key: 'reason', label: 'Reason' },
      { key: 'comp', label: 'Competitor' },
    ],
    rows: rows.map((r) => ({ href: `/costing/enquiries/${r.id}`, cells: { party: r.partyName, subject: r.subject, reason: r.reasonCode ?? 'Uncoded', comp: r.competitor }, value: 1 })),
    asOf: istToday(),
    whyZero: 'no enquiry was marked lost this month.',
    basis: 'Enquiries with outcome Lost, month of the lost reason (else of the last update).',
    tileFigure: lost.months.find((m) => m.month === month)?.total ?? 0,
  });
}

async function growthRegistrations(): Promise<DrillList> {
  const [regs, s] = await Promise.all([
    prisma.vendorRegistration.findMany({ where: { deletedAt: null }, orderBy: { clientName: 'asc' }, select: { id: true, clientName: true, portal: true, registrationNo: true, status: true, validTo: true } }),
    getGrowthSettings(),
  ]);
  const today = istToday();
  const approved = regs.filter((r) => r.status === 'APPROVED' || r.status === 'REGISTERED').length;
  return count({
    tile: 'Vendor registrations',
    filter: `${approved} approved / registered of ${regs.length} tracked`,
    noun: ['registration', 'registrations'],
    cols: [
      { key: 'client', label: 'Client' },
      { key: 'portal', label: 'Portal' },
      { key: 'no', label: 'Reg. no' },
      { key: 'st', label: 'Status' },
      { key: 'to', label: 'Valid to', kind: 'date' },
      { key: 'v', label: 'Validity' },
    ],
    rows: regs.map((r) => {
      const v = validityState(ymd(r.validTo), today, s.vendorRegAlertDays).state;
      return { href: `/growth/registrations#r${r.id}`, cells: { client: r.clientName, portal: r.portal, no: r.registrationNo, st: r.status, to: ymd(r.validTo), v }, value: 1, tone: v === 'EXPIRED' ? 'red' : v === 'DUE' ? 'amber' : null };
    }),
    asOf: today,
    whyZero: 'no vendor registration is tracked yet.',
    basis: 'Vendor registrations (not deleted). The tile shows approved / registered over all tracked; red = expired, amber = renewal due.',
  });
}

// ------------------------------------------------------------------ Assets – /assets

type AssetKey = 'machines' | 'down' | 'inst' | 'tickets';

async function assetList(key: AssetKey): Promise<DrillList> {
  const [machines, tickets, instruments] = await Promise.all([listMachines(), listTickets('ALL'), listLabInstruments()]);
  const a = assetTiles(machines, tickets, instruments);
  const today = istToday();
  if (key === 'machines' || key === 'down') {
    const rows = key === 'machines' ? a.active : a.down;
    return count({
      tile: key === 'machines' ? 'Machines' : 'Down',
      filter: key === 'machines' ? `active machines (${a.working.length} working)` : 'active machines on breakdown or “Not working”',
      noun: ['machine', 'machines'],
      cols: [
        { key: 'code', label: 'Code' },
        { key: 'name', label: 'Machine' },
        { key: 'op', label: 'Process' },
        { key: 'st', label: 'Status' },
      ],
      rows: rows.map((m) => ({ href: `/admin/machines#m-${m.code}`, cells: { code: m.code, name: m.name, op: m.operation, st: m.state[1] }, value: 1, tone: m.state[0] === 'red' ? 'red' : m.state[0] === 'amber' ? 'amber' : null })),
      asOf: today,
      whyZero: key === 'machines' ? 'no machine is active in the machine master.' : 'no active machine has an open breakdown ticket or the status “Not working”.',
      basis: 'Machine master (active machines); status from open breakdown tickets, else the master status.',
    });
  }
  if (key === 'inst')
    return count({
      tile: 'Instruments overdue',
      filter: 'active instruments past their calibration due date',
      noun: ['instrument', 'instruments'],
      cols: [
        { key: 'id', label: 'ID' },
        { key: 'name', label: 'Instrument' },
        { key: 'last', label: 'Last calibrated', kind: 'date' },
        { key: 'due', label: 'Due', kind: 'date' },
        { key: 'agency', label: 'Agency' },
      ],
      rows: a.instOverdue.map((i) => ({ href: `/quality/lab?view=DUE#i${i.id}`, cells: { id: i.ceebuildSlNo ?? i.instrumentNo, name: i.name, last: i.calibrationDate, due: i.dueDate, agency: i.agency }, value: 1, tone: 'red' })),
      asOf: today,
      whyZero: 'every active instrument is within its calibration date.',
      basis: 'Instrument register (F-09): active instruments whose calibration is overdue. Overdue blocks the ITR, F-13 and client ITC.',
    });
  return count({
    tile: 'Open breakdown tickets',
    filter: 'not closed',
    noun: ['ticket', 'tickets'],
    cols: [
      { key: 'no', label: 'Ticket' },
      { key: 'm', label: 'Machine' },
      { key: 'from', label: 'From', kind: 'date' },
      { key: 'h', label: 'Down (h)', kind: 'num' },
      { key: 'why', label: 'Cause' },
      { key: 'st', label: 'Status' },
    ],
    rows: a.openTickets.map((t) => ({ href: `/factory/maintenance#t${t.id}`, cells: { no: t.ticketNo, m: t.machine, from: t.fromAt.slice(0, 10), h: t.hours, why: t.reason, st: t.status }, value: 1, tone: 'red' })),
    asOf: today,
    whyZero: 'no breakdown ticket is open.',
    basis: 'Breakdown tickets (latest 200) not closed. While a machine is down its capacity is 0.',
  });
}

// ------------------------------------------------------------------ Scrap – /factory/scrap (kg, no money on factory screens)

type ScrapKey = 'yard' | 'booked' | 'auto' | 'sold';

async function scrapList(key: ScrapKey): Promise<DrillList> {
  const [entries, sales] = await Promise.all([
    prisma.scrapEntry.findMany({ where: { deletedAt: null, ...(key === 'auto' ? { source: { in: ['CUT_AUTO', 'STAGE_AUTO'] } } : {}) }, orderBy: [{ entryDate: 'desc' }, { id: 'desc' }], select: { id: true, entryDate: true, source: true, sectionKey: true, sectionLabel: true, ref: true, kg: true } }),
    key === 'yard' || key === 'sold' ? prisma.scrapSale.findMany({ where: { deletedAt: null }, orderBy: { saleDate: 'desc' }, select: { id: true, saleDate: true, buyer: true, challanNo: true, kg: true } }) : Promise.resolve([]),
  ]);
  const eRows: DrillRow[] = key === 'sold' ? [] : entries.map((e) => ({ href: '/factory/scrap#scrap-entries', cells: { d: ymd(e.entryDate), what: scrapSourceLabel(e.source), sec: e.sectionLabel ?? e.sectionKey, ref: e.ref, kg: Number(e.kg) }, value: Number(e.kg) }));
  const sRows: DrillRow[] = sales.map((s) => ({ href: '/factory/scrap#scrap-sales', cells: { d: ymd(s.saleDate), what: `Sale – ${s.buyer}`, sec: null, ref: s.challanNo, kg: key === 'yard' ? -Number(s.kg) : Number(s.kg) }, value: key === 'yard' ? -Number(s.kg) : Number(s.kg) }));
  const booked = entries.reduce((t, e) => t + Number(e.kg), 0);
  const sold = sales.reduce((t, s) => t + Number(s.kg), 0);
  const meta: Record<ScrapKey, { tile: string; filter: string; whyZero: string; basis: string }> = {
    yard: { tile: 'Scrap ready (yard)', filter: 'booked scrap less sold', whyZero: 'all booked scrap is sold (or nothing is booked).', basis: 'Scrap entries (+ kg) less scrap sales (− kg); never below 0.' },
    booked: { tile: 'Booked', filter: 'all scrap entries', whyZero: 'no scrap is booked yet (it is booked from the stage entries).', basis: 'Scrap entries (auto from stage entries and cuts + Admin corrections).' },
    auto: { tile: 'Auto from entries', filter: 'scrap booked from the stage entries (cutting, holing, notching, rejected pcs) and the cards', whyZero: 'no scrap was booked from the entries yet.', basis: 'Scrap entries with source Auto from stage entry or Auto from cuts (card).' },
    sold: { tile: 'Sold', filter: 'scrap sales', whyZero: 'no scrap sale is entered.', basis: 'Scrap sales (kg).' },
  };
  return {
    ...meta[key],
    unit: 'kg',
    noun: ['entry', 'entries'],
    cols: [
      { key: 'd', label: 'Date', kind: 'date' },
      { key: 'what', label: 'Source' },
      { key: 'sec', label: 'Section' },
      { key: 'ref', label: 'Ref / challan' },
      { key: 'kg', label: 'Kg', kind: 'num' },
    ],
    rows: [...eRows, ...sRows],
    asOf: istToday(),
    tileFigure: key === 'yard' ? yardBalance(booked, sold) : key === 'sold' ? sold : booked,
  };
}

// ------------------------------------------------------------------ Vendor page – /admin/vendors/:id (Back returns to the vendor)

type VendorKey = 'receipts' | 'disc' | 'rejected' | 'debit';

async function vendorList(key: VendorKey, params: Record<string, string | undefined>, ctx: { money: boolean }): Promise<DrillList> {
  const vid = Number(params.vendor);
  const v = Number.isInteger(vid) && vid > 0 ? await prisma.partyMaster.findUnique({ where: { id: vid }, select: { id: true, name: true, vendorCode: true } }) : null;
  const who = v ? `${v.vendorCode ?? ''} ${v.name}`.trim() : 'vendor not found';
  const perf = v ? ((await vendorPerformance([v.id])).get(v.id) ?? null) : null;
  const today = istToday();
  if (key === 'receipts') {
    const rows = v ? await prisma.rmReceipt.findMany({ where: { vendorId: v.id }, orderBy: { receiptDate: 'desc' }, select: { id: true, receiptNo: true, receiptDate: true, invoiceNo: true, vehicleNo: true, indent: { select: { indentNo: true } } } }) : [];
    return count({
      tile: 'Receipts',
      filter: who,
      noun: ['receipt', 'receipts'],
      cols: [
        { key: 'no', label: 'Receipt' },
        { key: 'd', label: 'Date', kind: 'date' },
        { key: 'ind', label: 'Indent' },
        { key: 'inv', label: 'Invoice' },
        { key: 'veh', label: 'Vehicle' },
      ],
      rows: rows.map((r) => ({ href: r.indent ? indentRegisterHref(r.indent.indentNo) : null, cells: { no: r.receiptNo, d: ymd(r.receiptDate), ind: r.indent?.indentNo ?? null, inv: r.invoiceNo, veh: r.vehicleNo }, value: 1 })),
      asOf: today,
      whyZero: 'no RM receipt (GRN) in the app names this vendor.',
      basis: 'RM receipts (app) with this vendor – the vendor performance counts the same receipts.',
      tileFigure: perf?.receipts ?? 0,
    });
  }
  if (key === 'rejected') {
    const rows = v
      ? await prisma.rmReceiptLot.findMany({ where: { decision: 'REJECTED', receipt: { vendorId: v.id } }, orderBy: { id: 'desc' }, select: { id: true, sectionLabel: true, sectionKey: true, nos: true, measuredLengthMm: true, decisionReason: true, receipt: { select: { receiptNo: true, receiptDate: true, indent: { select: { indentNo: true } } } } } })
      : [];
    return count({
      tile: 'Lots rejected',
      filter: who,
      noun: ['lot', 'lots'],
      cols: [
        { key: 'no', label: 'Receipt' },
        { key: 'd', label: 'Date', kind: 'date' },
        { key: 'sec', label: 'Section' },
        { key: 'len', label: 'Length mm', kind: 'num' },
        { key: 'nos', label: 'Nos', kind: 'num' },
        { key: 'why', label: 'Reason' },
      ],
      rows: rows.map((l) => ({ href: l.receipt.indent ? indentRegisterHref(l.receipt.indent.indentNo) : null, cells: { no: l.receipt.receiptNo, d: ymd(l.receipt.receiptDate), sec: l.sectionLabel ?? l.sectionKey, len: l.measuredLengthMm, nos: l.nos, why: l.decisionReason }, value: 1, tone: 'red' })),
      asOf: today,
      whyZero: 'no lot of this vendor was rejected.',
      basis: 'RM receipt lots of this vendor with the decision Rejected (rejection is per size lot).',
      tileFigure: perf?.lotsRejected ?? 0,
    });
  }
  // Discrepancy notices (receipts with at least one discrepancy item) / debit value of the notices.
  const notices = v
    ? await prisma.$queryRaw<{ id: number; notice_no: string; indent_no: string | null; receipt_no: string; d: Date; status: string; decision: string | null; outcome: string | null; debit: number | null; items: number }[]>(Prisma.sql`
        SELECT n.id, n.notice_no, ri.indent_no, r.receipt_no, r.receipt_date AS d, n.status, n.decision, n.outcome, n.debit_amount::float AS debit,
          (SELECT count(*)::int FROM vendor_notice_items i WHERE i.notice_id = n.id) AS items
        FROM vendor_notices n JOIN rm_receipts r ON r.id = n.receipt_id LEFT JOIN rm_indents ri ON ri.id = r.indent_id
        WHERE n.vendor_id = ${v.id} AND r.vendor_id = ${v.id} ORDER BY r.receipt_date DESC, n.id DESC`)
    : [];
  const disc = key === 'disc';
  const list = disc ? notices.filter((n) => n.items > 0) : notices.filter((n) => (n.debit ?? 0) !== 0);
  return {
    tile: disc ? 'With discrepancy' : 'Debit value (₹)',
    filter: who,
    unit: disc ? 'count' : 'inr',
    noun: ['notice', 'notices'],
    cols: [
      { key: 'no', label: 'Notice' },
      { key: 'rec', label: 'Receipt' },
      { key: 'd', label: 'Date', kind: 'date' },
      { key: 'items', label: 'Items', kind: 'num' },
      { key: 'dec', label: 'Decision' },
      { key: 'st', label: 'Status' },
      { key: 'debit', label: 'Debit (₹)', kind: 'inr', money: true },
    ],
    rows: list.map((n) => ({ href: n.indent_no ? indentRegisterHref(n.indent_no) : null, cells: { no: n.notice_no, rec: n.receipt_no, d: ymd(n.d), items: n.items, dec: n.decision, st: n.outcome ?? n.status, debit: ctx.money ? n.debit : null }, value: disc ? 1 : (n.debit ?? 0) })),
    asOf: today,
    whyZero: disc ? 'no receipt of this vendor had a discrepancy notice with an item.' : 'no debit was raised on a notice of this vendor.',
    basis: disc ? 'Vendor notices on this vendor’s receipts that list at least one discrepancy item.' : 'Debit amount of the vendor notices on this vendor’s receipts.',
    tileFigure: disc ? (perf?.receiptsWithDiscrepancy ?? 0) : (perf?.debitValue ?? 0),
  };
}

export const OPS_DRILL_SOURCES: Record<string, DrillSource> = {
  'vendor-receipts': { cap: 'vendors.view', load: (c) => vendorList('receipts', c.params, c) },
  'vendor-disc': { cap: 'vendors.view', load: (c) => vendorList('disc', c.params, c) },
  'vendor-rejected': { cap: 'vendors.view', load: (c) => vendorList('rejected', c.params, c) },
  'vendor-debit': { cap: 'money.view', load: (c) => vendorList('debit', c.params, c) },
  'qc-due': { cap: 'production.view', load: (c) => qcList('due', c.params) },
  'qc-done': { cap: 'production.view', load: (c) => qcList('done', c.params) },
  'qc-ncr': { cap: 'production.view', load: (c) => qcList('ncr', c.params) },
  'qc-flags': { cap: 'production.view', load: (c) => qcList('flags', c.params) },
  'qc-hold41': { cap: 'production.view', load: (c) => qcList('hold41', c.params) },
  'qc-ready': { cap: 'production.view', load: (c) => qcList('ready', c.params) },
  'enq-open': { cap: 'dockets.view', load: (c) => enquiryList('open', c) },
  'enq-bom': { cap: 'dockets.view', load: (c) => enquiryList('bom', c) },
  'enq-tosend': { cap: 'dockets.view', load: (c) => enquiryList('tosend', c) },
  'enq-sent': { cap: 'dockets.view', load: (c) => enquiryList('sent', c) },
  'enq-won': { cap: 'dockets.view', load: (c) => enquiryList('won', c) },
  'growth-followups': { cap: 'growth.view', load: (c) => growthFollowups(c) },
  'growth-dormant': { cap: 'growth.view', load: (c) => growthDormant(c) },
  'growth-prospects': { cap: 'growth.view', load: () => growthProspects() },
  'growth-certs': { cap: 'growth.view', load: () => growthCerts() },
  'growth-campaigns': { cap: 'growth.view', load: () => growthCampaigns() },
  'growth-posts': { cap: 'growth.view', load: () => growthPosts() },
  'growth-lost': { cap: 'growth.view', load: () => growthLost() },
  'growth-regs': { cap: 'growth.view', load: () => growthRegistrations() },
  'assets-machines': { cap: 'machines.view', load: () => assetList('machines') },
  'assets-down': { cap: 'machines.view', load: () => assetList('down') },
  'assets-inst': { cap: 'machines.view', load: () => assetList('inst') },
  'assets-tickets': { cap: 'machines.view', load: () => assetList('tickets') },
  'scrap-yard': { cap: 'stock.view', load: () => scrapList('yard') },
  'scrap-booked': { cap: 'stock.view', load: () => scrapList('booked') },
  'scrap-auto': { cap: 'stock.view', load: () => scrapList('auto') },
  'scrap-sold': { cap: 'stock.view', load: () => scrapList('sold') },
};
