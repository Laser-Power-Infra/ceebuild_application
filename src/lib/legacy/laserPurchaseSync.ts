/**
 * Project purchase history (Laser) – direct Google Sheet connection (rule 245; Puja 11-12-2026: "connect the gsheet
 * directly" – no manual download / upload). Pure rules, client-safe; tests: tests/laserPurchaseSync.test.ts.
 *
 * An explicit exception to "Google Sheets are not linked" for this one sheet: the sheet is only the SOURCE – the app
 * still keeps dated snapshots in its own DB (as-is, never deleted), loaded by the same workbook loader as the
 * Maintenance job LASER_PURCHASE_HIST_1112 (src/modules/legacy/server/laserPurchase.ts).
 *
 * - Sheet id = exec_settings LASER_PURCHASE_SHEET_ID (seeded by migration, Admin can change it; a pasted sheet link is
 *   read as its id), else env LASER_PURCHASE_SHEET_ID; never written in the code.
 * - Read from the server as .xlsx: the app's Google service account first (GOOGLE_DRIVE_SA_KEY), then the mailbox's
 *   Drive sign-in (GMAIL_DRIVE=on). The sheet must be shared (Viewer) with one of them.
 * - A new snapshot only when the content differs: the hash is taken over the cells of every tab (a Google export's
 *   file bytes can differ between two exports of the same data), stored as "cells:<sha-256>". Same content as a loaded
 *   snapshot = "No change".
 * - Job laser-purchase-sync (daily 07:00 IST + Run now / Sync now) logs "Snapshot loaded / No change / No access".
 */
import { duplicateSnapshot, type Cell, type SnapshotRef } from './laserPurchase';

export const LASER_PURCHASE_SYNC_JOB = 'laser-purchase-sync';
export const LASER_PURCHASE_SHEET_SETTING = 'LASER_PURCHASE_SHEET_ID';
export const LASER_PURCHASE_SYNC_MIGRATION = '20261220130000_laser_purchase_gsheet';
/** loaded_by of a synced snapshot (never a Maintenance run user, so a Maintenance Undo never removes it). */
export const LASER_SYNC_BY = 'Google Sheet sync (automatic)';
export const GSHEET_HASH_PREFIX = 'cells:';

// ------------------------------------------------------------------ sheet id

/** Sheet id from a setting value: the bare id or a Google Sheets / Drive link (…/d/<id>/…, ?id=<id>); null when not one. */
export function sheetIdFrom(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return null;
  const m = s.match(/\/d\/([A-Za-z0-9_-]{20,})/) ?? s.match(/[?&]id=([A-Za-z0-9_-]{20,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{20,}$/.test(s) ? s : null;
}

export type SheetIdResult = { id: string; basis: 'setting' | 'env'; problem: null } | { id: null; basis: null; problem: string };

/**
 * The sheet to read: the setting row (a bad value is reported, never replaced), else env LASER_PURCHASE_SHEET_ID when the
 * row is missing / blank, else "not set". No default in the code – the default id is only in the migration.
 */
export function resolveSheetId(setting: string | null | undefined, env?: string | null): SheetIdResult {
  const raw = (setting ?? '').trim();
  if (raw) {
    const id = sheetIdFrom(raw);
    return id ? { id, basis: 'setting', problem: null } : { id: null, basis: null, problem: `Sheet id not set – exec setting ${LASER_PURCHASE_SHEET_SETTING} "${raw.slice(0, 80)}" is not a Google Sheet id or link (Admin › Settings).` };
  }
  const e = sheetIdFrom(env);
  if (e) return { id: e, basis: 'env', problem: null };
  return { id: null, basis: null, problem: `Sheet id not set – exec setting ${LASER_PURCHASE_SHEET_SETTING} is missing (apply migration ${LASER_PURCHASE_SYNC_MIGRATION}, or type the sheet id / link in Admin › Settings).` };
}

export const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;

// ------------------------------------------------------------------ content hash / no-change rule

export interface BookTab {
  sheet: string;
  rows: readonly (readonly Cell[])[];
  firstRowNo: number;
}

/**
 * Canonical text of the workbook's cells (sheet name, first row no., rows with trailing blank cells / rows dropped) –
 * hashed for the "no change" rule, so the same data gives the same hash whatever the export's file bytes.
 */
export function workbookCanon(book: readonly BookTab[]): string {
  const blank = (c: Cell | undefined) => c === null || c === undefined || (typeof c === 'string' && !c.trim());
  return JSON.stringify(
    book.map((t) => {
      const rows = t.rows.map((r) => {
        const a = r.map((c) => (blank(c) ? null : c));
        while (a.length && a[a.length - 1] === null) a.pop();
        return a;
      });
      while (rows.length && rows[rows.length - 1].length === 0) rows.pop();
      return [t.sheet, t.firstRowNo, rows];
    }),
  );
}

export type SyncDecision = { kind: 'new' } | { kind: 'no-change'; same: SnapshotRef; latest: boolean };

/** New snapshot only when no loaded snapshot has the same content hash; same as the latest (or an older one) = no change. */
export function syncDecision(hash: string, snapshots: readonly SnapshotRef[]): SyncDecision {
  const same = duplicateSnapshot(hash, snapshots);
  if (!same) return { kind: 'new' };
  const latest = snapshots.reduce<SnapshotRef | null>((a, s) => (!a || s.id > a.id ? s : a), null);
  return { kind: 'no-change', same, latest: latest?.id === same.id };
}

/** IST calendar date (yyyy-mm-dd) – the sheet's last change is the snapshot date when the About tab names none. */
export function istDate(t: string | Date | null | undefined, now = new Date()): string {
  const d = t ? new Date(t) : now;
  const ms = Number.isNaN(d.getTime()) ? now.getTime() : d.getTime();
  return new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10);
}

// ------------------------------------------------------------------ access

/** Accounts that can be given Viewer access on the sheet (e-mail addresses only, never key material). */
export interface SheetAccounts {
  serviceAccount: string | null;
  mailbox: string | null;
}

const EMAIL = /^[^\s@"'{}]+@[^\s@"'{}]+\.[^\s@"'{}]+$/;

/** client_email of a service-account key (raw JSON or base64 of it) – only the address is returned; null when unreadable. */
export function serviceAccountEmailOf(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim().replace(/^["']|["']$/g, '');
  if (!s) return null;
  try {
    const json = s.startsWith('{') ? s : atob(s.replace(/\s+/g, ''));
    const e = (JSON.parse(json) as { client_email?: unknown }).client_email;
    return typeof e === 'string' && EMAIL.test(e.trim()) ? e.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Drive answers 404 for a file the account cannot see and 403 for one it may not read – both = no access; a 403 for an
 * export that is too large or a rate limit is not an access problem.
 */
export function isNoAccess(status: number, reason?: string | null): boolean {
  if (status === 404) return true;
  if (status === 403) return !/exportSizeLimitExceeded|rateLimit|quota|dailyLimit|backendError/i.test(reason ?? '');
  return false;
}

/** The accounts to share the sheet with, as a sentence (addresses only). */
export function shareWith(acc: SheetAccounts): string[] {
  return [acc.serviceAccount ? `${acc.serviceAccount} (the app's Google service account)` : null, acc.mailbox ? `${acc.mailbox} (the mailbox's Google Drive sign-in)` : null].filter((x): x is string => !!x);
}

/** "No access" line of the job / page: which Google account must get Viewer access on the sheet, and how. No secrets. */
export function noAccessText(acc: SheetAccounts): string {
  const who = shareWith(acc);
  if (!who.length) return 'No access – no Google access is set up on the server (GOOGLE_DRIVE_SA_KEY for the service account, or GMAIL_DRIVE=on after "npm run gmail-auth -- --drive" for the mailbox).';
  return `No access – give Viewer access on the Google Sheet to ${who.join(' or ')}: open the sheet › Share › add the address as Viewer › Send, then Sync now.`;
}

// ------------------------------------------------------------------ job lines

export type SyncKind = 'loaded' | 'no-change' | 'no-access' | 'not-set' | 'error';

export const syncText = {
  loaded: (id: number, date: string, rows: number, title: string, via: string) => `Snapshot loaded – #${id} (${date}), ${rows.toLocaleString('en-IN')} rows from “${title}” (read by the ${via})`,
  noChange: (d: Extract<SyncDecision, { kind: 'no-change' }>, title: string) =>
    `No change – “${title}” is the same as ${d.latest ? 'the latest snapshot' : 'snapshot'} #${d.same.id} (${d.same.snapshotDate}); nothing loaded`,
  error: (msg: string) => `Sync failed – ${msg}`,
};

/** Kind of a job result / error line (the page header and the access help read it). */
export function syncKindOf(text: string | null | undefined): SyncKind | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  if (/^Snapshot loaded/i.test(t)) return 'loaded';
  if (/^No change/i.test(t)) return 'no-change';
  if (/^No access/i.test(t)) return 'no-access';
  if (/^Sheet id not set/i.test(t)) return 'not-set';
  return 'error';
}
