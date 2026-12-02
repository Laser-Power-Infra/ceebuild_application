// Drive folder per enquiry (Puja's enquiries/admin mail 01-12-2026 §1): anyone with the link = editor;
// moved under the order folder when the enquiry is won. Same n8n pattern as the order folders
// (src/lib/orderExec/driveFolders.ts): the app posts to the n8n webhook "enquiry-drive-folder", n8n
// creates / moves the folder in Drive and posts the id + link back to /api/n8n/enquiry-drive-folder.
// Pure: the n8n caller is passed in (tests mock it; nothing is sent from tests).

export const ENQUIRY_DRIVE_WEBHOOK = 'enquiry-drive-folder';
export const ENQUIRY_DRIVE_CALLBACK = '/api/n8n/enquiry-drive-folder';

const clean = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();

/** "CEE-000540 – Enq 12 – Party" (internal folder, party name allowed). */
export function enquiryFolderName(e: { intakeId: number; docketNo: string | null; enquiryNo: string | null; party: string | null }): string {
  return clean([e.docketNo ?? `ENQ-${e.intakeId}`, e.enquiryNo ? `Enq ${e.enquiryNo}` : null, e.party].filter(Boolean).join(' – ')).slice(0, 180);
}

export function createPayload(e: { intakeId: number; docketNo: string | null; enquiryNo: string | null; party: string | null }, root: string) {
  return {
    action: 'create' as const,
    intakeId: e.intakeId,
    rootName: root,
    folderName: enquiryFolderName(e),
    share: { type: 'anyone', role: 'writer' },
    callback: ENQUIRY_DRIVE_CALLBACK,
  };
}

/**
 * Move request once the enquiry is won: the target is the order's Drive folder, found by n8n as the parent
 * of one of the order's created sub-folders (order_drive_folders keeps the sub-folder ids only).
 */
export function movePayload(e: { intakeId: number; folderId: string; orderId: number; orderSubFolderId: string; orderParentName: string }) {
  return {
    action: 'move' as const,
    intakeId: e.intakeId,
    folderId: e.folderId,
    orderId: e.orderId,
    targetParentOf: e.orderSubFolderId,
    targetName: e.orderParentName,
    callback: ENQUIRY_DRIVE_CALLBACK,
  };
}

export type DriveState = 'NONE' | 'REQUESTED' | 'CREATED' | 'MOVE_REQUESTED' | 'MOVED';

export interface DriveDecision {
  send: boolean;
  /** New status when sent (or unchanged). */
  status: DriveState;
  note: string;
}

/** Whether to ask n8n to create the folder now. */
export function decideCreate(s: { enabled: boolean; n8n: boolean; status: string }): DriveDecision {
  if (s.status !== 'NONE' && s.status !== 'REQUESTED') return { send: false, status: s.status as DriveState, note: 'The folder already exists.' };
  if (!s.enabled) return { send: false, status: 'NONE', note: 'Enquiry Drive folders are switched off (enquiry_item_settings.enquiry_drive_enabled).' };
  if (!s.n8n) return { send: false, status: 'NONE', note: 'n8n is not set up on this server.' };
  return { send: true, status: 'REQUESTED', note: 'Requested from n8n – the link appears when Drive has created the folder.' };
}

/** Whether to ask n8n to move the folder under the order folder. */
export function decideMove(s: { enabled: boolean; n8n: boolean; status: string; folderId: string | null; orderSubFolderId: string | null }): DriveDecision {
  if (s.status === 'MOVED') return { send: false, status: 'MOVED', note: 'Already moved under the order folder.' };
  if (!s.folderId) return { send: false, status: s.status as DriveState, note: 'The enquiry has no Drive folder yet.' };
  if (!s.orderSubFolderId) return { send: false, status: s.status as DriveState, note: 'The order Drive folders are not created yet – moved when they are.' };
  if (!s.enabled || !s.n8n) return { send: false, status: s.status as DriveState, note: 'Drive / n8n switched off.' };
  return { send: true, status: 'MOVE_REQUESTED', note: 'Move requested from n8n.' };
}

/** Runs a decision with the given n8n caller (callN8n on the server, a mock in tests). */
export async function runDrive<T>(d: DriveDecision, payload: unknown, call: (path: string, payload: unknown) => Promise<T>): Promise<DriveDecision> {
  if (!d.send) return d;
  await call(ENQUIRY_DRIVE_WEBHOOK, payload);
  return d;
}

/** n8n callback body -> update. { intakeId, action: create|move, id?, url?, error? } */
export function parseCallback(body: Record<string, unknown>): { intakeId: number; status: DriveState; folderId: string | null; url: string | null; error: string | null } {
  const intakeId = Number(body.intakeId);
  if (!Number.isInteger(intakeId) || intakeId <= 0) throw new Error('intakeId missing.');
  const t = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : null);
  const error = t(body.error);
  const url = t(body.url);
  if (url && !/^https:\/\/(drive|docs)\.google\.com\//.test(url)) throw new Error('url must be a Google Drive link.');
  const action = body.action === 'move' ? 'move' : 'create';
  return { intakeId, status: error ? (action === 'move' ? 'CREATED' : 'NONE') : action === 'move' ? 'MOVED' : 'CREATED', folderId: t(body.id), url, error };
}
