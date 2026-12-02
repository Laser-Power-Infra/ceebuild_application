// Employee master (design reference §3 / 7B people master, Puja 02-12-2026): fields, list parsing, which
// changes need Puja's approval, and who takes over an exited person's tasks. Pure.

export const EMPLOYMENT_TYPES = ['PERMANENT', 'CONTRACT', 'TRAINEE', 'CONSULTANT', 'GROUP_STAFF'] as const;
export const EMPLOYMENT_LABEL: Record<(typeof EMPLOYMENT_TYPES)[number], string> = {
  PERMANENT: 'Permanent',
  CONTRACT: 'Contract',
  TRAINEE: 'Trainee',
  CONSULTANT: 'Consultant',
  GROUP_STAFF: 'Group company staff',
};

/** Plain text fields of the master (camelCase = Prisma field). */
export const PERSON_TEXT_FIELDS = [
  'empCode', 'name', 'designation', 'department', 'mobile', 'email', 'remarks',
  'location', 'employmentType', 'whatsapp', 'language', 'emergencyContactName', 'emergencyContactPhone', 'shift', 'weeklyOff',
] as const;
export const PERSON_LIST_FIELDS = ['skills', 'machinesTrained', 'checksCanSign'] as const;

/**
 * "Satya maintains, Puja approves new people / role changes": a non-Admin may change contact / shift /
 * skills directly; these fields (role, login, authority) wait for an Admin's approval.
 */
export const APPROVAL_FIELDS = ['designation', 'department', 'userId', 'reportsToId', 'backupPersonId', 'checksCanSign', 'approvalLimitRs', 'employmentType'] as const;

/** "a, b; c\nd" → ['a','b','c','d'] (trimmed, de-duplicated, max 50 items of 80 chars). */
export function parseList(v: unknown): string[] {
  const arr = Array.isArray(v) ? v.map(String) : String(v ?? '').split(/[,;\n]+/);
  return [...new Set(arr.map((s) => s.trim().slice(0, 80)).filter(Boolean))].slice(0, 50);
}

/** Indian mobile / WhatsApp: digits only, 10–13 long (with country code); else null + error. */
export function normalisePhone(v: unknown): { value: string | null } | { error: string } {
  const s = String(v ?? '').replace(/[\s\-()]/g, '');
  if (!s) return { value: null };
  if (!/^\+?\d{10,13}$/.test(s)) return { error: `"${String(v)}" is not a mobile number (10–13 digits).` };
  return { value: s };
}

const norm = (v: unknown) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join(',') : String(v));

/** Split a change into what applies now and what waits for Puja (non-Admin editor). */
export function splitForApproval(before: Record<string, unknown> | null, data: Record<string, unknown>, isAdmin: boolean): { direct: Record<string, unknown>; held: Record<string, unknown> } {
  if (isAdmin) return { direct: data, held: {} };
  const direct: Record<string, unknown> = {};
  const held: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    const changed = !before || norm(before[k]) !== norm(v);
    if ((APPROVAL_FIELDS as readonly string[]).includes(k) && changed) held[k] = v;
    else direct[k] = v;
  }
  return { direct, held };
}

export type PersonLite = { id: number; name: string; status: string; userId: number | null; backupPersonId: number | null; reportsToId: number | null };

/**
 * Who takes over an exited person's open tasks: the backup, else the person reported to, following the
 * chain past anyone who has also exited (no loops). Null = nobody (falls back to the vault owner / Admin).
 */
export function pickReassignee(exiting: PersonLite, people: PersonLite[]): PersonLite | null {
  const byId = new Map(people.map((p) => [p.id, p]));
  const seen = new Set<number>([exiting.id]);
  const queue = [exiting.backupPersonId, exiting.reportsToId];
  while (queue.length) {
    const id = queue.shift();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const p = byId.get(id);
    if (!p) continue;
    if (p.status === 'ACTIVE') return p;
    queue.push(p.backupPersonId, p.reportsToId);
  }
  return null;
}

/** Does a pending-input owner text name this person? ("Satya" / "Satya Nayak" / "Wasim (GMD)") */
export function ownerMatches(owner: string | null, personName: string): boolean {
  if (!owner) return false;
  const a = owner.toLowerCase().replace(/\(.*?\)/g, '').trim();
  const b = personName.toLowerCase().trim();
  if (!a || !b) return false;
  return a === b || (a.split(/\s+/).length === 1 && b.split(/\s+/)[0] === a) || (b.split(/\s+/).length === 1 && a.split(/\s+/)[0] === b);
}
