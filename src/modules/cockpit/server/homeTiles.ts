import 'server-only';
import { cache } from 'react';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { HoldRow } from '@/lib/cockpit/homeGroups';
import { weekStart } from '@/lib/ui/asOf';
import { stockCheckView } from '@/modules/satya/server/stockCheck';
import { steelStock } from '@/modules/satya/server/steelStock';
import { verifiedText } from '@/lib/satya/stockCheck';
import { dayReport } from '@/modules/production/server/dailyPlan';
import { gapRegister } from '@/modules/accounts/server/gapRegister';
import { salesMapCounts } from '@/modules/finance/server/salesOrderMap';
import { billMatchView } from '@/modules/accounts/server/billMatch';
import { unbilledTile } from '@/modules/dispatch/server/unbilled';
import { RULE_BREAK_SOURCES, loadApprovalQueue } from '@/modules/controls/server/approvalQueue';
import { tallyFreshness } from '@/modules/finance/server/tallyFreshness';

// Home "What needs you today" tiles (Puja 06-12-2026). Every figure is null when its source failed – the tile then
// shows "–" with the reason, never a false 0. Each comes with the date of its data ("as of").

const sql = Prisma.sql;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const ok = <T,>(p: Promise<T>, what: string, warnings: string[]): Promise<T | null> =>
  p.catch((e) => {
    console.error(`[home] ${what}`, e);
    warnings.push(`${what}: not loaded`);
    return null;
  });

export const CUT_OPS = ['CROPPING', 'SHEARING', 'CUTTING'];
/** Marking / stamping = the last shop stage (pieces made). */
export const MADE_OPS = ['NUMBERING'];

export interface StockTile { mt: number; verifiedPct: number | null; verifiedText: string; noCheck: boolean; stockFrom: string | null; freeMt: number; assignedMt: number; holdMt: number; lastCount: string | null }
export interface ProdFigures { cutKg: number; cutPlanKg: number; madeKg: number; madePlanKg: number }
export interface ProdTile { today: ProdFigures | null; week: ProdFigures; weekFrom: string; to: string }
export interface GapPart { key: string; label: string; open: number | null; escalated: number; href: string; note?: string }
export interface GapsTile { open: number; escalated: number; parts: GapPart[]; complete: boolean }
export interface ApprovalsTile { n: number; escalated: number; bySource: { label: string; n: number }[] }
export interface HealthItem { key: string; label: string; at: string | null; staleDays: number; href: string; note: string }

export async function stockTile(): Promise<StockTile> {
  // Fix list 12 (Puja 06-12-2026: Home 41.7 MT vs Stock page 39.1 MT): the figure, free / assigned / on hold come from
  // steelStock() – the same function and rows as Factory › Stock "All stock" and the drill list. Fix 13: rows on hold
  // (Not to be cut – wrong material / to return, or proposed for an order) are never free.
  const [st, { summary }] = await Promise.all([steelStock(), stockCheckView()]);
  // Verified % stays from the stock check (physical counts from the opening-stock date); none = "No physical check yet".
  const v = verifiedText(summary);
  return { mt: st.totalKg / 1000, verifiedPct: summary.verifiedPct, verifiedText: v.text, noCheck: v.noCheck, stockFrom: summary.stockFrom, freeMt: st.freeKg / 1000, assignedMt: st.assignedKg / 1000, holdMt: st.holdKg / 1000, lastCount: summary.lastCount };
}

const figures = (machines: { operation: string; plannedKg: number | null; madeKg: number | null }[]): ProdFigures => {
  const sum = (ops: string[], f: 'plannedKg' | 'madeKg') => machines.filter((m) => ops.includes(m.operation)).reduce((s, m) => s + (m[f] ?? 0), 0);
  return { cutKg: sum(CUT_OPS, 'madeKg'), cutPlanKg: sum(CUT_OPS, 'plannedKg'), madeKg: sum(MADE_OPS, 'madeKg'), madePlanKg: sum(MADE_OPS, 'plannedKg') };
};

export async function prodTile(today: string): Promise<ProdTile> {
  const from = weekStart(today);
  const [week, day] = await Promise.all([dayReport({ from, to: today }), dayReport({ from: today, to: today })]);
  return { today: figures(day.machines), week: figures(week.machines), weekFrom: from, to: today };
}

/** Pending Fix rows of every list, escalated apart (Tally gaps older than GAP_ESCALATE_DAYS). */
export async function gapsTile(warnings: string[] = []): Promise<GapsTile> {
  const [reg, sm, jw, ub] = await Promise.all([
    ok(gapRegister(), 'Tally gaps', warnings),
    ok(salesMapCounts(), 'Sales map', warnings),
    ok(billMatchView(), 'Job-work bills', warnings),
    ok(unbilledTile(), 'Unbilled dispatch', warnings),
  ]);
  const parts: GapPart[] = [
    { key: 'tally', label: 'Tally gaps (entries, steel, cash, bank, checks)', open: reg ? reg.summary.open : null, escalated: reg?.summary.escalated ?? 0, href: '/accounts/tally', note: reg && reg.notLoaded.length ? `not loaded: ${reg.notLoaded.join(', ')}` : undefined },
    { key: 'smap', label: 'Tally sales not mapped to an order', open: sm ? sm.pending : null, escalated: 0, href: '/accounts/sales-map' },
    { key: 'jwbill', label: 'Job-work bills not matched', open: jw ? jw.counts.open : null, escalated: 0, href: '/accounts/bill-match' },
    // Puja 06-12-2026: material out with no Tally invoice / return after the wait days (red only; amber = awaiting bill)
    { key: 'unbilled', label: 'Unbilled dispatch – check', open: ub?.summary ? ub.summary.red : null, escalated: 0, href: '/dispatch/unbilled?v=RED', note: ub && !ub.summary ? 'Tally sales not loaded' : undefined },
  ];
  return { open: parts.reduce((s, p) => s + (p.open ?? 0), 0), escalated: parts.reduce((s, p) => s + p.escalated, 0), parts, complete: parts.every((p) => p.open !== null) };
}

export async function approvalsTile(): Promise<ApprovalsTile> {
  const q = await loadApprovalQueue();
  const items = q.items.filter((i) => (RULE_BREAK_SOURCES as readonly string[]).includes(i.source));
  const by = new Map<string, number>();
  for (const i of items) by.set(i.sourceLabel, (by.get(i.sourceLabel) ?? 0) + 1);
  return { n: items.length, escalated: items.filter((i) => i.escalated).length, bySource: [...by].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n) };
}

/** Data-health strip: when each outside source last came in. */
export async function dataHealth(staleDays: number, stockLastCount: string | null): Promise<HealthItem[]> {
  const one = async (q: Prisma.Sql) => (await prisma.$queryRaw<{ at: Date | null }[]>(q).catch(() => [{ at: null }]))[0]?.at ?? null;
  const [tally, gate, mailJob, mailThread] = await Promise.all([
    tallyFreshness().catch(() => null),
    one(sql`SELECT max(updated_at) AS at FROM lg_s6_movement`),
    one(sql`SELECT max(last_run_at) AS at FROM scheduled_jobs WHERE job_key LIKE '%mail%' AND coalesce(last_status, '') NOT IN ('FAILED', 'ERROR')`),
    one(sql`SELECT max(updated_at) AS at FROM order_mail_threads`),
  ]);
  const mail = [mailJob, mailThread].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  return [
    { key: 'tally', label: 'Tally last updated', at: tally?.lastAt ? tally.lastAt.toISOString() : null, staleDays: tally?.staleDays ?? staleDays, href: '/accounts/tally', note: tally?.to ? `vouchers up to ${tally.to}` : 'no Tally load yet' },
    { key: 'gate', label: 'Gate sheet last synced', at: gate ? gate.toISOString() : null, staleDays, href: '/admin/maintenance', note: 'AD Report gate in / out (legacy S6)' },
    { key: 'mail', label: 'Mail last read', at: mail ? mail.toISOString() : null, staleDays, href: '/admin/scheduler', note: 'mail jobs (PO / enquiry / order mails, drawings) and order mail threads' },
    { key: 'stock', label: 'Stock last counted', at: stockLastCount, staleDays, href: '/receive?home=stock', note: 'physical count of store / lots / cut pieces' },
  ];
}

// ---------------------------------------------------------------- holds

export const activeAndPastHolds = cache(async (): Promise<HoldRow[]> => {
  const rows = await prisma.cockpitActionHold.findMany({ orderBy: { heldAt: 'asc' } }).catch(() => []);
  return rows.map((r) => ({ actionKey: r.actionKey, reason: r.reason, heldByName: r.heldByName, heldAt: r.heldAt.toISOString(), releasedAt: r.releasedAt ? r.releasedAt.toISOString() : null }));
});

export { ymd as dateOf };
