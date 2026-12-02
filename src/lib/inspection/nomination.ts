/**
 * Inspection nomination + inspector register (mail 7B §9, GAPS WP9): agency / inspector details read
 * from the nomination letter (uploaded or picked from the order thread) or entered by QC, source
 * marked; inspector register per agency. Pure module.
 */

export const NOMINATION_SOURCES = ['UPLOADED', 'THREAD', 'QC_ENTRY'] as const;
export type NominationSource = (typeof NOMINATION_SOURCES)[number];
export const SOURCE_LABEL: Record<NominationSource, string> = {
  UPLOADED: 'Nomination letter (uploaded)',
  THREAD: 'Nomination letter (order mail thread)',
  QC_ENTRY: 'Entered by QC',
};

export interface NominationIn {
  agency: string;
  inspectorName: string;
  source: string;
  fileKey: string | null;
  threadRef: string | null;
  letterDate: string | null;
  inspectionFrom: string | null;
  inspectionTo: string | null;
  mobile?: string | null;
}

export function nominationProblems(n: NominationIn): string[] {
  const out: string[] = [];
  if (!n.agency.trim()) out.push('Give the inspecting agency');
  if (!n.inspectorName.trim()) out.push('Give the inspector name');
  if (!(NOMINATION_SOURCES as readonly string[]).includes(n.source)) out.push('Mark the source (letter uploaded / order thread / QC entry)');
  if (n.source === 'UPLOADED' && !n.fileKey) out.push('Upload the nomination letter');
  if (n.source === 'THREAD' && !n.threadRef?.trim()) out.push('Pick the mail of the order thread');
  if (n.inspectionFrom && n.inspectionTo && n.inspectionTo < n.inspectionFrom) out.push('Inspection "to" date is before "from"');
  if (n.mobile && !/^\+?[0-9 -]{10,15}$/.test(n.mobile.trim())) out.push('Mobile number not valid');
  return out;
}

export const agencyKey = (a: string) => a.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const personKey = (a: string) => a.toUpperCase().replace(/\b(MR|MRS|MS|SHRI|SRI|DR|ER)\b\.?/g, '').replace(/[^A-Z]/g, '');

/** Same inspector of the same agency already in the register? */
export function findInspector<T extends { id: number; agency: string; name: string }>(list: T[], agency: string, name: string): T | null {
  const a = agencyKey(agency);
  const p = personKey(name);
  return list.find((x) => agencyKey(x.agency) === a && personKey(x.name) === p) ?? null;
}

export interface RegisterRow {
  id: number;
  agency: string;
  name: string;
  designation: string | null;
  mobile: string | null;
  email: string | null;
  idNo?: string | null;
  remarks?: string | null;
  active: boolean;
}

/** Inspector register grouped per agency, with visits (nominations) and the last visit. */
export function registerByAgency(inspectors: RegisterRow[], nominations: { inspectorId: number | null; letterDate: string | null; createdAt: string }[]) {
  const visits = new Map<number, { n: number; last: string | null }>();
  for (const n of nominations) {
    if (!n.inspectorId) continue;
    const d = n.letterDate ?? n.createdAt.slice(0, 10);
    const v = visits.get(n.inspectorId) ?? { n: 0, last: null };
    v.n++;
    if (!v.last || d > v.last) v.last = d;
    visits.set(n.inspectorId, v);
  }
  const by = new Map<string, { agency: string; inspectors: (RegisterRow & { visits: number; lastVisit: string | null })[] }>();
  for (const i of inspectors) {
    const k = agencyKey(i.agency);
    const g = by.get(k) ?? { agency: i.agency, inspectors: [] };
    g.inspectors.push({ ...i, visits: visits.get(i.id)?.n ?? 0, lastVisit: visits.get(i.id)?.last ?? null });
    by.set(k, g);
  }
  return [...by.values()].sort((a, b) => a.agency.localeCompare(b.agency)).map((g) => ({ ...g, inspectors: g.inspectors.sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)) }));
}

/** Fields the AI may fill from a nomination letter (only empty fields are filled). */
export interface NominationRead {
  agency: string | null;
  inspectorName: string | null;
  designation: string | null;
  mobile: string | null;
  email: string | null;
  letterNo: string | null;
  letterDate: string | null;
  inspectionFrom: string | null;
  inspectionTo: string | null;
  place: string | null;
}

export function cleanNominationRead(raw: unknown): NominationRead {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const t = (k: string, n = 160) => (typeof o[k] === 'string' && (o[k] as string).trim() ? (o[k] as string).trim().slice(0, n) : null);
  const d = (k: string) => {
    const v = t(k, 20);
    return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  };
  return { agency: t('agency'), inspectorName: t('inspectorName'), designation: t('designation'), mobile: t('mobile', 20), email: t('email'), letterNo: t('letterNo', 80), letterDate: d('letterDate'), inspectionFrom: d('inspectionFrom'), inspectionTo: d('inspectionTo'), place: t('place', 200) };
}
