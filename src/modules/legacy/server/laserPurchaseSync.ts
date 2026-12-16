import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { exportSheetXlsx, SheetFetchError, type SheetFile } from '@/lib/googleSheetExport';
import { serviceAccountConfigured, serviceAccountEmail, serviceAccountReadToken } from '@/lib/driveStore';
import { mailboxDriveEnabled, mailboxDriveToken, mailboxName } from '@/lib/mailbox';
import { LASER_PURCHASE_MIGRATION } from '@/lib/legacy/laserPurchase';
import {
  LASER_PURCHASE_SHEET_SETTING,
  LASER_PURCHASE_SYNC_JOB,
  LASER_PURCHASE_SYNC_MIGRATION,
  LASER_SYNC_BY,
  isNoAccess,
  istDate,
  noAccessText,
  resolveSheetId,
  sheetUrl,
  syncDecision,
  syncKindOf,
  syncText,
  type SheetAccounts,
  type SheetIdResult,
  type SyncKind,
} from '@/lib/legacy/laserPurchaseSync';
import { applyLaserLoad, lpTablesReady, planLaserLoad, snapshotRefs } from './laserPurchase';

// Project purchase history (Laser) – the Google Sheet read directly (rule 245, Puja 11-12-2026: "connect the gsheet
// directly"). Job laser-purchase-sync (daily 07:00 IST, Admin › Scheduler Run now, page "Sync now"): the sheet is
// exported as .xlsx from the server and goes through the SAME loader as the Maintenance job LASER_PURCHASE_HIST_1112
// (planLaserLoad -> applyLaserLoad); a new snapshot (source GSHEET) only when the cells differ from a loaded snapshot.
// Rules: src/lib/legacy/laserPurchaseSync.ts. Setting + job row: migration 20261220130000_laser_purchase_gsheet.

/** The sheet id: exec_settings LASER_PURCHASE_SHEET_ID, else env LASER_PURCHASE_SHEET_ID (no id in the code). */
export async function laserSheetId(): Promise<SheetIdResult> {
  const row = await prisma.execSetting.findUnique({ where: { key: LASER_PURCHASE_SHEET_SETTING } }).catch(() => null);
  return resolveSheetId(row?.value ?? null, process.env.LASER_PURCHASE_SHEET_ID);
}

/** The Google accounts the server can read with (addresses only – shown so the sheet can be shared with them). */
export function sheetAccounts(): SheetAccounts {
  return { serviceAccount: serviceAccountEmail(), mailbox: mailboxDriveEnabled() ? mailboxName() : null };
}

class NoAccessError extends Error {}

/** The sheet as .xlsx: the app's service account first, then the mailbox's Drive sign-in. */
export async function fetchLaserSheet(sheetId: string): Promise<SheetFile & { via: string }> {
  const paths: { via: string; token: () => Promise<string> }[] = [];
  if (serviceAccountConfigured()) paths.push({ via: 'app service account', token: serviceAccountReadToken });
  if (mailboxDriveEnabled()) paths.push({ via: `mailbox ${mailboxName()}`, token: mailboxDriveToken });
  let denied = 0;
  let other: string | null = null;
  for (const p of paths) {
    try {
      return { ...(await exportSheetXlsx(await p.token(), sheetId)), via: p.via };
    } catch (e) {
      if (e instanceof SheetFetchError && isNoAccess(e.status, e.reason)) denied++;
      else other = `${p.via}: ${(e as Error).message ?? String(e)}`.slice(0, 300);
    }
  }
  if (!paths.length || denied) throw new NoAccessError(`${noAccessText(sheetAccounts())}${other ? ` (also – ${other})` : ''}`);
  throw new Error(syncText.error(other ?? 'no Google access path'));
}

/**
 * One sync: sheet -> .xlsx -> planLaserLoad (cells hash, snapshot date from the About tab else the sheet's last change)
 * -> no change, or applyLaserLoad as source GSHEET. Returns the result line; no access / not set / failure = throws with
 * the line (the scheduler records it as the run's error).
 */
export async function syncLaserPurchaseSheet(opts: { by?: string } = {}): Promise<string> {
  const sid = await laserSheetId();
  if (!sid.id) throw new Error(sid.problem ?? 'Sheet id not set');
  if (!(await lpTablesReady())) throw new Error(syncText.error(`migration ${LASER_PURCHASE_MIGRATION} not applied (set up by the app on its next start)`));
  let file: Awaited<ReturnType<typeof fetchLaserSheet>>;
  try {
    file = await fetchLaserSheet(sid.id);
  } catch (e) {
    if (e instanceof NoAccessError) throw new Error(e.message);
    throw e;
  }
  const changed = file.modifiedTime ? `${file.modifiedTime.slice(0, 16).replace('T', ' ')} UTC` : 'unknown';
  const plan = await planLaserLoad(file.data, `${file.title}.xlsx`, {
    hashOf: 'cells',
    fallbackDate: { date: istDate(file.modifiedTime), basis: `the Google Sheet's last change (${changed}) – the About tab names no date` },
  });
  const d = syncDecision(plan.hash, await snapshotRefs());
  if (d.kind === 'no-change') return syncText.noChange(d, file.title);
  try {
    const res = await applyLaserLoad(plan, opts.by ?? LASER_SYNC_BY, null, { source: 'GSHEET', sourceTitle: file.title });
    if (!res.snapshotId) return syncText.noChange({ kind: 'no-change', same: plan.dup!, latest: false }, file.title);
    return syncText.loaded(res.snapshotId, plan.snapshotDate!, res.rows, file.title, file.via);
  } catch (e) {
    // Two syncs at the same moment: the second meets the unique content hash – the first one loaded it.
    if (/laser_purchase_snapshots_hash|23505|unique/i.test((e as Error).message ?? '')) return `No change – “${file.title}” was just loaded by another sync; nothing loaded`;
    throw e;
  }
}

/** Scheduler entry (job laser-purchase-sync). */
export const laserPurchaseSyncJob = () => syncLaserPurchaseSheet({ by: LASER_SYNC_BY });

// ------------------------------------------------------------------ page

export interface LaserSyncStatus {
  /** Job row there = migration applied. */
  ready: boolean;
  sheetId: string | null;
  sheetHref: string | null;
  sheetProblem: string | null;
  /** Title of the sheet as last loaded (latest GSHEET snapshot). */
  title: string | null;
  schedule: string | null;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastText: string | null;
  kind: SyncKind | null;
  accounts: SheetAccounts;
}

export async function laserSyncStatus(): Promise<LaserSyncStatus> {
  const [job, sid, title] = await Promise.all([
    prisma.scheduledJob.findUnique({ where: { jobKey: LASER_PURCHASE_SYNC_JOB } }).catch(() => null),
    laserSheetId(),
    (async () => {
      if (!(await lpTablesReady())) return null;
      const r = await prisma.$queryRaw<{ t: string }[]>`SELECT source_title AS t FROM laser_purchase_snapshots WHERE source = 'GSHEET' ORDER BY id DESC LIMIT 1`.catch(() => []);
      return r[0]?.t ?? null;
    })(),
  ]);
  const lastText = job?.lastStatus === 'ERROR' ? job.lastError : job?.lastResult ?? null;
  return {
    ready: !!job,
    sheetId: sid.id,
    sheetHref: sid.id ? sheetUrl(sid.id) : null,
    sheetProblem: sid.problem,
    title,
    schedule: job?.schedule ?? null,
    enabled: !!job?.enabled,
    lastRunAt: job?.lastRunAt?.toISOString() ?? null,
    lastStatus: job?.lastStatus ?? null,
    lastText,
    kind: syncKindOf(lastText),
    accounts: sheetAccounts(),
  };
}

/** "Sync now" on the page (Admin): the job's Run now – logged on Admin › Scheduler and in edit_logs. */
export async function syncLaserPurchaseNow(user: AuthUser): Promise<{ status: string; text: string }> {
  const job = await prisma.scheduledJob.findUnique({ where: { jobKey: LASER_PURCHASE_SYNC_JOB } }).catch(() => null);
  if (!job) throw new UserError(`Google Sheet sync not set up yet – apply migration ${LASER_PURCHASE_SYNC_MIGRATION} (set up by the app on its next start).`);
  const { runJobNow } = await import('@/modules/scheduler/server/admin');
  const out = await runJobNow(LASER_PURCHASE_SYNC_JOB, user);
  return { status: out.status, text: out.result ?? out.error ?? out.reason ?? '' };
}
