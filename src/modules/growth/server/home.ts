import 'server-only';
import { prisma } from '@/lib/prisma';
import { dormantClients, freeCapacity, fyElapsed, isLaserParty, lostByReason, pipelineFunnel, quoteFollowupDue, targetProgress, type CapacityWindow, type DormantClient } from '@/lib/growth/pipeline';
import { validityState } from '@/lib/growth/social';
import { pendingOrders } from '@/modules/cockpit/server/pending';
import { avgDailyOutputKg } from '@/modules/cockpit/server/factory';
import { getCockpitSettings } from '@/modules/cockpit/server/settings';
import { istToday } from '@/modules/cockpit/server/cockpit';
import { pipelineRows } from './pipeline';
import { getGrowthSettings } from './settings';

// Growth home (Puja 01-12-2026, 7D): horizontal tiles, each opening its list.

export interface QuoteFollowup {
  intakeId: number;
  refKey: string;
  party: string | null;
  subject: string | null;
  docketId: number | null;
  docketNo: string | null;
  sentOn: string;
  step: number;
  dueOn: string;
  overdueDays: number;
  value: number | null;
}

/** `pipeline`: an already started pipelineRows() (growth home shares its own – Speed 24-12-2026: was read twice). */
export async function followupLists(today = istToday(), pipeline?: ReturnType<typeof pipelineRows>) {
  const [{ rows, laserPatterns }, s, logs, orders] = await Promise.all([
    pipeline ?? pipelineRows(),
    getGrowthSettings(),
    prisma.growthFollowup.findMany({ select: { kind: true, refKey: true, step: true, doneAt: true, note: true, byName: true }, orderBy: { doneAt: 'desc' } }),
    prisma.order.findMany({ where: { cancelStatus: null, orderType: { not: 'REWORK' } }, select: { client: true, poDate: true, contractValue: true, docket: { select: { partyName: true } } } }),
  ]);
  const quotes: QuoteFollowup[] = [];
  for (const r of rows) {
    if (!r.row.sentOn || r.ordered || r.outcome) continue;
    const refKey = `enquiry:${r.id}`;
    const done = logs.filter((l) => l.kind === 'QUOTE' && l.refKey === refKey).map((l) => l.step);
    const due = quoteFollowupDue(r.row.sentOn, s.quoteFollowupDays, done, today);
    if (due) quotes.push({ intakeId: r.id, refKey, party: r.party, subject: r.row.subject, docketId: r.row.docketId, docketNo: r.row.docketNo, sentOn: r.row.sentOn, ...due, value: r.value });
  }
  quotes.sort((a, b) => b.overdueDays - a.overdueDays);
  const dormant: (DormantClient & { lastFollowup: string | null })[] = dormantClients(
    orders.map((o) => ({ client: o.client || o.docket.partyName, poDate: o.poDate.toISOString().slice(0, 10), value: o.contractValue?.toNumber() ?? null })),
    s.dormantClientDays,
    today,
    laserPatterns,
  ).map((d) => ({ ...d, lastFollowup: logs.find((l) => l.kind === 'DORMANT' && l.refKey === `client:${d.client}`)?.doneAt.toISOString().slice(0, 10) ?? null }));
  return { quotes, dormant, days: s.quoteFollowupDays, dormantDays: s.dormantClientDays, recent: logs.slice(0, 50) };
}

export async function lostSummary() {
  const lost = await prisma.enquiryIntake.findMany({ where: { outcome: 'LOST' }, select: { id: true, updatedAt: true, partyName: true, subject: true, outcomeNote: true } });
  const details = lost.length ? await prisma.enquiryOutcomeDetail.findMany({ where: { intakeId: { in: lost.map((l) => l.id) } } }) : [];
  const codes = await prisma.lostReasonCode.findMany({ orderBy: { sortOrder: 'asc' } }).catch(() => []);
  const rows = lost.map((l) => {
    const d = details.find((x) => x.intakeId === l.id);
    return { ...l, month: (d?.updatedAt ?? l.updatedAt).toISOString().slice(0, 7), reasonCode: d?.reasonCode ?? null, competitor: d?.competitor ?? null, l1RatePerKg: d?.l1RatePerKg?.toNumber() ?? null };
  });
  return { months: lostByReason(rows), rows: rows.sort((a, b) => b.month.localeCompare(a.month)), codes: codes.map((c) => ({ code: c.code, label: c.label })) };
}

export interface GrowthHome {
  today: string;
  capacity: { windows: CapacityWindow[] | null; mtPerDay: number | null; basis: string };
  funnel: ReturnType<typeof pipelineFunnel>;
  target: { mt: { target: number | null; actual: number; pct: number | null; onTrack: boolean | null }; value: { target: number | null; actual: number; pct: number | null; onTrack: boolean | null }; outsideShare: { target: number | null; actual: number | null } };
  states: { orders: string[]; enquiries: string[] };
  registrations: { total: number; approved: number; due: number; expired: number };
  aiProspects: { last30: number; total: number };
  quoteFollowups: { due: number; overdue: number };
  dormant: { count: number; value: number };
  certificates: { toRequest: number; requested: number; received: number; references: number };
  campaigns: { running: number; planned: number };
  posts: { awaitingApproval: number; linkedin: number; queued: number };
  lost: { thisMonth: number; top: { code: string; count: number }[]; months: ReturnType<typeof lostByReason> };
}

export async function growthHome(): Promise<GrowthHome> {
  const today = istToday();
  const s = await getGrowthSettings();
  const cs = await getCockpitSettings();
  const pipeline = pipelineRows();
  const [book, avgKg, { rows, laserPatterns }, fu, regs, prospects, creds, camps, posts, lost, fyOrders] = await Promise.all([
    pendingOrders(today).catch(() => []),
    avgDailyOutputKg(cs.outputWindowDays).catch(() => null),
    pipeline,
    followupLists(today, pipeline),
    prisma.vendorRegistration.findMany({ where: { deletedAt: null }, select: { status: true, validTo: true } }),
    prisma.growthProspect.findMany({ where: { deletedAt: null }, select: { source: true, createdAt: true } }),
    prisma.growthCredential.findMany({ where: { deletedAt: null }, select: { kind: true, status: true } }),
    prisma.growthCampaign.findMany({ where: { deletedAt: null }, select: { status: true } }),
    prisma.socialPost.findMany({ where: { deletedAt: null, status: { in: ['PENDING_APPROVAL', 'QUEUED'] } }, select: { status: true, platform: true } }),
    lostSummary(),
    prisma.order.findMany({ where: { cancelStatus: null, orderType: { not: 'REWORK' }, poDate: { gte: new Date(`${fyStart(today)}T00:00:00Z`) } }, select: { id: true, client: true, state: true, contractValue: true, docket: { select: { partyName: true } } } }),
  ]);
  // Capacity: Growth setting (MT/day) > actual average cutting output > cockpit default output.
  const mtPerDay = s.capacityMtPerDay ?? (avgKg ? avgKg / 1000 : cs.defaultDailyKg ? cs.defaultDailyKg / 1000 : null);
  const basis = s.capacityMtPerDay !== null ? 'Growth settings (MT / day)' : avgKg ? `actual average output, last ${cs.outputWindowDays} days (set capacity in Growth settings – pending input)` : 'cockpit default daily output (pending input)';
  const windows = mtPerDay ? freeCapacity(book.map((b) => ({ balanceMt: b.balanceMt, due: b.deliveryDate })), mtPerDay, s.workDaysPerMonth, today) : null;

  const prospectsCount = prospects.length;
  const funnel = pipelineFunnel(rows, laserPatterns, prospectsCount);

  // FY actual: PO MT (from the pending-order rows, same dedupe) and PO value.
  const fyIds = new Set(fyOrders.map((o) => o.id));
  const fyMt = book.filter((b) => b.orderId && fyIds.has(b.orderId)).reduce((a, b) => a + b.plannedMt, 0);
  const fyValue = fyOrders.reduce((a, o) => a + (o.contractValue?.toNumber() ?? 0), 0);
  const outsideValue = fyOrders.filter((o) => !isLaserParty(o.client || o.docket.partyName, laserPatterns)).reduce((a, o) => a + (o.contractValue?.toNumber() ?? 0), 0);
  const el = fyElapsed(today);

  const openIds = new Set(book.filter((b) => b.balanceMt > 0 && b.orderId).map((b) => b.orderId!));
  const openOrders = openIds.size ? await prisma.order.findMany({ where: { id: { in: [...openIds] } }, select: { state: true } }) : [];
  const since = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
  const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x).map((x) => x.trim()))].sort();

  const regState = regs.map((r) => validityState(r.validTo ? r.validTo.toISOString().slice(0, 10) : null, today, s.vendorRegAlertDays).state);
  const month = today.slice(0, 7);
  const lostThis = lost.months.find((m) => m.month === month);
  return {
    today,
    capacity: { windows, mtPerDay: mtPerDay ? Math.round(mtPerDay * 100) / 100 : null, basis },
    funnel,
    target: {
      mt: { target: s.annualTargetMt, actual: Math.round(fyMt * 10) / 10, ...targetProgress(s.annualTargetMt, fyMt, el) },
      value: { target: s.annualTargetValueRs, actual: Math.round(fyValue), ...targetProgress(s.annualTargetValueRs, fyValue, el) },
      outsideShare: { target: s.outsideLaserSharePct, actual: fyValue > 0 ? Math.round((outsideValue / fyValue) * 1000) / 10 : null },
    },
    states: { orders: uniq(openOrders.map((o) => o.state)), enquiries: uniq(rows.filter((r) => (r.mailDate ?? '') >= since).map((r) => r.state)) },
    registrations: { total: regs.length, approved: regs.filter((r) => r.status === 'APPROVED' || r.status === 'REGISTERED').length, due: regState.filter((x) => x === 'DUE').length, expired: regState.filter((x) => x === 'EXPIRED').length },
    aiProspects: { last30: prospects.filter((p) => p.source !== 'MANUAL' && Date.now() - p.createdAt.getTime() < 30 * 86400000).length, total: prospects.filter((p) => p.source !== 'MANUAL').length },
    quoteFollowups: { due: fu.quotes.length, overdue: fu.quotes.filter((q) => q.overdueDays > 0).length },
    dormant: { count: fu.dormant.length, value: Math.round(fu.dormant.reduce((a, d) => a + d.value, 0)) },
    certificates: {
      toRequest: creds.filter((c) => c.kind === 'PERFORMANCE_CERT' && c.status === 'TO_REQUEST').length,
      requested: creds.filter((c) => c.kind === 'PERFORMANCE_CERT' && c.status === 'REQUESTED').length,
      received: creds.filter((c) => c.kind === 'PERFORMANCE_CERT' && c.status === 'RECEIVED').length,
      references: creds.filter((c) => c.kind === 'REFERENCE').length,
    },
    campaigns: { running: camps.filter((c) => c.status === 'RUNNING').length, planned: camps.filter((c) => c.status === 'PLANNED').length },
    posts: { awaitingApproval: posts.filter((p) => p.status === 'PENDING_APPROVAL').length, linkedin: posts.filter((p) => p.status === 'PENDING_APPROVAL' && p.platform === 'LINKEDIN').length, queued: posts.filter((p) => p.status === 'QUEUED').length },
    lost: {
      thisMonth: lostThis?.total ?? 0,
      top: Object.entries(lost.months.slice(0, 3).reduce<Record<string, number>>((a, m) => { for (const [k, v] of Object.entries(m.counts)) a[k] = (a[k] ?? 0) + v; return a; }, {}))
        .map(([code, count]) => ({ code, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 3),
      months: lost.months,
    },
  };
}

function fyStart(today: string) {
  const y = Number(today.slice(0, 4));
  return Number(today.slice(5, 7)) >= 4 ? `${y}-04-01` : `${y - 1}-04-01`;
}
