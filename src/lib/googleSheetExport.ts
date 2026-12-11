import 'server-only';

/**
 * A Google Sheet (or an .xlsx on Drive) read as an .xlsx file through the Drive API with an access token (the app's
 * service account or the mailbox sign-in – see src/modules/legacy/server/laserPurchaseSync.ts). Rule 245, Puja
 * 11-12-2026. Files over the Drive export limit (10 MB) are taken through the sheet's own xlsx export link.
 * Errors carry Drive's HTTP status + reason so "no access" (403 / 404) is told apart from other failures.
 */

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const GSHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const API = 'https://www.googleapis.com/drive/v3/files';
const TIMEOUT_MS = 180_000;

export class SheetFetchError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason: string | null,
  ) {
    super(message);
  }
}

export interface SheetFile {
  data: Buffer;
  /** File name on Drive (the sheet's title). */
  title: string;
  mimeType: string;
  modifiedTime: string | null;
}

async function driveError(res: Response, what: string): Promise<SheetFetchError> {
  const j = (await res.json().catch(() => null)) as { error?: { message?: string; errors?: { reason?: string }[] } } | null;
  const reason = j?.error?.errors?.[0]?.reason ?? null;
  return new SheetFetchError(`${what}: ${res.status} ${j?.error?.message ?? res.statusText}`.slice(0, 300), res.status, reason);
}

export async function exportSheetXlsx(token: string, fileId: string): Promise<SheetFile> {
  const id = encodeURIComponent(fileId);
  const init = () => ({ headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'follow' as const });
  const meta = await fetch(`${API}/${id}?fields=name,mimeType,modifiedTime,exportLinks&supportsAllDrives=true`, init());
  if (!meta.ok) throw await driveError(meta, 'Sheet details');
  const m = (await meta.json()) as { name?: string; mimeType?: string; modifiedTime?: string; exportLinks?: Record<string, string> };
  let res: Response;
  if (m.mimeType === GSHEET_MIME) {
    res = await fetch(`${API}/${id}/export?mimeType=${encodeURIComponent(XLSX_MIME)}`, init());
    if (!res.ok && res.status === 403) {
      const err = await driveError(res, 'Sheet export');
      const link = m.exportLinks?.[XLSX_MIME];
      if (err.reason !== 'exportSizeLimitExceeded' || !link) throw err;
      res = await fetch(link, init());
    }
  } else if (m.mimeType === XLSX_MIME) {
    res = await fetch(`${API}/${id}?alt=media&supportsAllDrives=true`, init());
  } else {
    throw new SheetFetchError(`“${m.name ?? fileId}” is not a Google Sheet or an Excel file (${m.mimeType ?? 'unknown type'})`, 400, 'notASheet');
  }
  if (!res.ok) throw await driveError(res, 'Sheet export');
  return { data: Buffer.from(await res.arrayBuffer()), title: m.name || fileId, mimeType: m.mimeType, modifiedTime: m.modifiedTime ?? null };
}
