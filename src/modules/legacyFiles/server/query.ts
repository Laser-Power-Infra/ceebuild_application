import 'server-only';
import * as XLSX from 'xlsx';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { LEGACY_TYPE_LABEL, type LegacyType } from '@/lib/legacyFiles';

// Legacy drawings / job cards copied into S3 by scripts/legacy_download_files.ts (step 14, Puja 30-11).

export interface LegacyFilters {
  type?: string;
  status?: string;
  project?: string;
  mark?: string;
  q?: string;
}

const PAGE = 300;

function where(f: LegacyFilters): Prisma.LegacyFileDownloadWhereInput {
  const w: Prisma.LegacyFileDownloadWhereInput = {};
  if (f.type === 'DRAWING' || f.type === 'JOB_CARD') w.type = f.type;
  if (f.status === 'OK' || f.status === 'FAILED') w.status = f.status;
  if (f.project) w.project = f.project;
  if (f.mark?.trim()) w.mark = { contains: f.mark.trim(), mode: 'insensitive' };
  if (f.q?.trim()) {
    const q = f.q.trim();
    w.OR = [{ saveAs: { contains: q, mode: 'insensitive' } }, { legacyId: { contains: q, mode: 'insensitive' } }, { project: { contains: q, mode: 'insensitive' } }];
  }
  return w;
}

const normProject = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '');

export async function listLegacyFiles(f: LegacyFilters) {
  const w = where(f);
  const [rows, total, summary, projects, orders] = await Promise.all([
    prisma.legacyFileDownload.findMany({ where: w, orderBy: [{ project: 'asc' }, { type: 'asc' }, { mark: 'asc' }, { legacyId: 'asc' }], take: PAGE }),
    prisma.legacyFileDownload.count({ where: w }),
    prisma.legacyFileDownload.groupBy({ by: ['type', 'status'], _count: { _all: true }, _sum: { bytes: true } }),
    prisma.legacyFileDownload.findMany({ distinct: ['project'], select: { project: true }, orderBy: { project: 'asc' } }),
    prisma.order.findMany({ where: { project: { not: null } }, select: { id: true, poNumber: true, project: true } }),
  ]);
  // An app order whose project is the same text as the legacy project (punctuation / case ignored).
  const orderByProject = new Map<string, { id: number; poNumber: string }>();
  for (const o of orders) if (normProject(o.project)) orderByProject.set(normProject(o.project), { id: o.id, poNumber: o.poNumber });
  const failReasons = await prisma.legacyFileDownload.groupBy({ by: ['type', 'failReason'], where: { status: 'FAILED' }, _count: { _all: true } });
  return {
    rows: rows.map((r) => ({ ...r, order: orderByProject.get(normProject(r.project)) ?? null })),
    total,
    pageSize: PAGE,
    summary: summary.map((s) => ({ type: s.type as LegacyType, status: s.status, count: s._count._all, bytes: s._sum.bytes ?? 0 })),
    failReasons: failReasons.map((s) => ({ type: s.type as LegacyType, reason: s.failReason ?? '', count: s._count._all })).sort((a, b) => b.count - a.count),
    projects: projects.map((p) => p.project).filter((p): p is string => !!p),
  };
}

/** Excel of the legacy files (default: the failures), same columns as the download list + result. */
export async function legacyFilesWorkbook(f: LegacyFilters): Promise<Buffer> {
  const rows = await prisma.legacyFileDownload.findMany({ where: where(f), orderBy: [{ type: 'asc' }, { project: 'asc' }, { legacyId: 'asc' }] });
  const ws = XLSX.utils.json_to_sheet(
    rows.map((r) => ({
      Type: LEGACY_TYPE_LABEL[r.type as LegacyType] ?? r.type,
      legacy_id: r.legacyId,
      Project: r.project ?? '',
      Mark: r.mark ?? '',
      Link: r.sourceUrl,
      'Save as': r.saveAs,
      Status: r.status,
      Reason: r.failReason ?? '',
      Attempts: r.attempts,
      'Stored as': r.s3Key ?? '',
      'Content type': r.contentType ?? '',
      Bytes: r.bytes ?? '',
      'Downloaded at': r.downloadedAt ? r.downloadedAt.toISOString().slice(0, 16).replace('T', ' ') : '',
    })),
  );
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Legacy files');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}

export const getLegacyFile = (id: number) => prisma.legacyFileDownload.findUnique({ where: { id } });
