// Pure helpers for the legacy drawing / job card downloads (step 14, Puja 30-11).
// Used by scripts/legacy_download_files.ts and the Legacy Files screen.

export type LegacyType = 'DRAWING' | 'JOB_CARD';

export const LEGACY_TYPE_LABEL: Record<LegacyType, string> = { DRAWING: 'Drawing', JOB_CARD: 'Job card' };

/** Workbook "Type" column ("Drawing", "Job card (Print Button)") → table type. */
export function legacyType(v: string): LegacyType | null {
  const s = v.trim().toLowerCase();
  if (s.startsWith('drawing')) return 'DRAWING';
  if (s.startsWith('job card')) return 'JOB_CARD';
  return null;
}

const clean = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');

/** "Save as" from the list, else <Project>_<legacy id> (JOBCARD_<id> for job cards); safe for an S3 key. */
export function saveAsName(saveAs: string, project: string | null, type: LegacyType, legacyId: string): string {
  const given = clean(saveAs.trim());
  if (given) return given.slice(0, 180);
  const fallback = type === 'JOB_CARD' ? `JOBCARD_${legacyId}` : `${project ?? 'DRAWING'}_${legacyId}`;
  return clean(fallback).slice(0, 180);
}

export const legacyKey = (type: LegacyType, saveAs: string, ext: string) => `legacy/${type === 'DRAWING' ? 'drawings' : 'jobcards'}/${saveAs}.${ext}`;

/** Google Drive file id from a /file/d/<id>/, open?id= or uc?id= link; null for other links. */
export function driveFileId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/(^|\.)drive\.google\.com$|^docs\.google\.com$/.test(u.host)) return null;
  const m = u.pathname.match(/\/d\/([A-Za-z0-9_-]{10,})/);
  return m?.[1] ?? u.searchParams.get('id');
}

const unescapeHtml = (s: string) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');

/** The real download URL from Drive's "can't scan for viruses" page, or null when the page has none. */
export function parseDriveConfirm(html: string, id: string): string | null {
  const form = html.match(/<form[^>]*id="download-form"[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/i);
  if (form) {
    const params = new URLSearchParams();
    for (const m of form[2].matchAll(/<input[^>]*type="hidden"[^>]*name="([^"]+)"[^>]*value="([^"]*)"/gi)) params.set(m[1], unescapeHtml(m[2]));
    if (!params.get('id')) params.set('id', id);
    return `${unescapeHtml(form[1])}?${params.toString()}`;
  }
  const href = html.match(/href="(\/uc\?export=download[^"]*confirm=[^"]+)"/i);
  if (href) return `https://drive.google.com${unescapeHtml(href[1])}`;
  return null;
}

const BY_TYPE: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/tiff': 'tif',
  'image/svg+xml': 'svg',
  'application/zip': 'zip',
  'application/msword': 'doc',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'image/vnd.dwg': 'dwg',
  'application/acad': 'dwg',
  'image/vnd.dxf': 'dxf',
};
export const TYPE_BY_EXT: Record<string, string> = Object.fromEntries(Object.entries(BY_TYPE).map(([t, e]) => [e, t]));

/** Extension + content type from magic bytes, else the server's file name, else its content type. */
export function detectFile(body: Uint8Array, contentType: string, disposition = ''): { ext: string; contentType: string } {
  const b = Buffer.from(body.subarray(0, 16));
  const head = b.toString('latin1');
  const magic = (ext: string) => ({ ext, contentType: TYPE_BY_EXT[ext] ?? 'application/octet-stream' });
  if (head.startsWith('%PDF')) return magic('pdf');
  if (b[0] === 0x89 && head.slice(1, 4) === 'PNG') return magic('png');
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return magic('jpg');
  if (head.startsWith('GIF8')) return magic('gif');
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return magic('webp');
  if (head.startsWith('BM')) return magic('bmp');
  if (head.startsWith('II*\0') || head.startsWith('MM\0*')) return magic('tif');
  if (head.startsWith('AC10')) return magic('dwg');
  const fileExt = (disposition.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)?.[1] ?? '').match(/\.([A-Za-z0-9]{2,5})$/)?.[1]?.toLowerCase();
  if (fileExt) return { ext: fileExt === 'jpeg' ? 'jpg' : fileExt, contentType: TYPE_BY_EXT[fileExt] ?? (contentType.split(';')[0].trim() || 'application/octet-stream') };
  const ct = contentType.split(';')[0].trim().toLowerCase();
  if (BY_TYPE[ct]) return { ext: BY_TYPE[ct], contentType: ct };
  if (head.startsWith('PK')) return magic('zip');
  return { ext: 'bin', contentType: ct || 'application/octet-stream' };
}
