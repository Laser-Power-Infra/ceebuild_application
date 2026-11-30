/**
 * In-app links to drawing files (Puja's mail 9). Served by /api/drawings/open for signed-in users
 * only, never a public / storage URL. A drawing link always opens the latest revision; a file /
 * set link opens that exact (e.g. superseded) revision.
 */
export type DrawingLinkKind = 'APPROVED' | 'PRODUCTION' | 'GTP' | 'FAB';

export function latestLink(kind: DrawingLinkKind, drawingNo: string, opts: { sheet?: string | null; orderId?: number | null } = {}) {
  const q = new URLSearchParams({ kind, no: drawingNo });
  if (opts.sheet) q.set('sheet', opts.sheet);
  if (opts.orderId) q.set('order', String(opts.orderId));
  return `/api/drawings/open?${q.toString()}`;
}
export const fileLink = (id: number) => `/api/drawings/open?id=${id}`;
export const setLink = (id: number) => `/api/drawings/open?set=${id}`;
