/**
 * Contract document repository (Puja 05-12-2026: "every contract shall have a repository of all the documents grouped
 * and nested in folders or tiles"). One tile per folder (the same 11 folders as the order's Drive folder), each with
 * nested sub-folders (e.g. Approved drawings › 1234-A › Rev 2). Documents are collected from where the app already keeps
 * them – nothing is copied; a newer revision marks the older one "Superseded". Pure module.
 */
import { ORDER_DRIVE_FOLDERS, type DriveFolderKey } from '@/lib/orderExec/driveFolders';

export type RepoFolderKey = DriveFolderKey;

/** Who may open a folder: PO terms / contract need po.view, billing needs money.view, the rest orders.view. */
export const FOLDER_CAP: Record<RepoFolderKey, 'po.view' | 'money.view' | 'orders.view'> = {
  '01_PO': 'po.view',
  '02_CONTRACT': 'po.view',
  '03_APPROVED_DRG': 'orders.view',
  '04_PROD_DRG': 'orders.view',
  '05_QAP': 'orders.view',
  '06_INDENT_PO': 'orders.view',
  '07_RM_TC': 'orders.view',
  '08_INSPECTION': 'orders.view',
  '09_DISPATCH': 'orders.view',
  '10_BILLING': 'money.view',
  '11_CORRESPONDENCE': 'orders.view',
};

export interface RepoDoc {
  /** Source table key + row id; the file is opened through /api/orders/<id>/docs?src=&id= (never a raw S3 key). */
  src: string;
  id: number;
  folder: RepoFolderKey;
  /** Nested sub-folders under the folder, outermost first (e.g. ["1234-A", "Rev 2"]). */
  path: string[];
  title: string;
  fileName: string | null;
  date: string | null;
  rev: string | null;
  /** CURRENT | SUPERSEDED | DRAFT | … as the source keeps it. */
  status: string | null;
  /** Link to open it (app route), or an outside link (Gmail thread). */
  href: string;
  external?: boolean;
}

export interface RepoNode {
  name: string;
  docs: RepoDoc[];
  children: RepoNode[];
  /** Documents in this node and below. */
  count: number;
}

export interface RepoFolder {
  key: RepoFolderKey;
  name: string;
  count: number;
  /** Latest document date in the folder. */
  latest: string | null;
  root: RepoNode;
}

/** Order document kinds (order_documents.kind) → folder. */
export function folderForOrderDocKind(kind: string): RepoFolderKey {
  const k = kind.toUpperCase();
  if (k === 'PO' || k === 'AMENDMENT' || k === 'OFFER' || k === 'LOI') return '01_PO';
  if (k === 'DRAWING' || k === 'GTP' || k === 'BOM') return '03_APPROVED_DRG';
  if (k === 'QAP' || k === 'TC') return '05_QAP';
  if (k === 'MC' || k === 'MDCC' || k === 'IR' || k === 'INSPECTION') return '08_INSPECTION';
  if (k === 'DI' || k === 'LR' || k === 'EWAY' || k === 'PACKING') return '09_DISPATCH';
  if (k === 'INVOICE' || k === 'PBG' || k === 'LC' || k === 'PAYMENT') return '10_BILLING';
  return '11_CORRESPONDENCE';
}

const byNewest = (a: RepoDoc, b: RepoDoc) =>
  (a.status === 'SUPERSEDED' ? 1 : 0) - (b.status === 'SUPERSEDED' ? 1 : 0) || String(b.date ?? '').localeCompare(String(a.date ?? '')) || b.id - a.id;

function insert(node: RepoNode, path: string[], d: RepoDoc) {
  node.count++;
  if (!path.length) {
    node.docs.push(d);
    return;
  }
  const [head, ...rest] = path;
  let child = node.children.find((c) => c.name === head);
  if (!child) {
    child = { name: head, docs: [], children: [], count: 0 };
    node.children.push(child);
  }
  insert(child, rest, d);
}

function sortNode(n: RepoNode) {
  n.docs.sort(byNewest);
  // Revisions newest first ("Rev 10" after "Rev 9" numerically), other names alphabetically.
  n.children.sort((a, b) => {
    const ra = a.name.match(/^Rev\s*(\d+)/i);
    const rb = b.name.match(/^Rev\s*(\d+)/i);
    if (ra && rb) return Number(rb[1]) - Number(ra[1]);
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });
  n.children.forEach(sortNode);
}

/**
 * Groups documents into the 11 folders (always all 11 tiles, empty ones show 0) with nested sub-folders.
 * `allowed` hides folders the role may not open (they are left out entirely, not shown empty).
 */
export function buildRepository(docs: RepoDoc[], allowed: (key: RepoFolderKey) => boolean = () => true): RepoFolder[] {
  return ORDER_DRIVE_FOLDERS.filter((f) => allowed(f.key)).map((f) => {
    const root: RepoNode = { name: f.name, docs: [], children: [], count: 0 };
    const mine = docs.filter((d) => d.folder === f.key);
    for (const d of mine) insert(root, d.path.filter(Boolean), d);
    sortNode(root);
    const latest = mine.reduce<string | null>((m, d) => (d.date && (!m || d.date > m) ? d.date : m), null);
    return { key: f.key, name: f.name, count: mine.length, latest, root };
  });
}

/** Marks every revision but the newest of the same drawing / document no. as SUPERSEDED (when the source does not). */
export function markSuperseded(docs: RepoDoc[], keyOf: (d: RepoDoc) => string | null): RepoDoc[] {
  const best = new Map<string, RepoDoc>();
  const revNum = (d: RepoDoc) => Number(String(d.rev ?? '').replace(/[^0-9.]/g, '')) || 0;
  for (const d of docs) {
    const k = keyOf(d);
    if (!k) continue;
    const b = best.get(k);
    if (!b || revNum(d) > revNum(b) || (revNum(d) === revNum(b) && String(d.date ?? '') > String(b.date ?? ''))) best.set(k, d);
  }
  return docs.map((d) => {
    const k = keyOf(d);
    return k && best.get(k) !== d && d.status !== 'SUPERSEDED' ? { ...d, status: 'SUPERSEDED' } : d;
  });
}
