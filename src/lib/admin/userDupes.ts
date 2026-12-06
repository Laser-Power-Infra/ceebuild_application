// Duplicate / demo logins on Admin › Users (Puja 06-12-2026, fix list item 29: "15 user logins for 6 users –
// Asmita ×2, Tanmoy ×2, Minmoy ×2, Satya demo"). Flags only: the Admin deactivates (never deletes; Reactivate
// undoes it). Pure; tests in tests/userDupes.test.ts.

export interface DupUser {
  id: number;
  name: string;
  username: string;
  email: string | null;
  mobile: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
}
export interface DupFlag {
  /** Same person as these other logins. */
  sameAs: number[];
  why: string[];
  demo: boolean;
  /** The login to keep in its group (latest sign-in, else lowest id); others are suggested for "Deactivate". */
  keep: boolean;
}

const DEMO = /\b(demo|test|testing|sample|dummy|trial)\b/i;
/** Person name without demo / role words, punctuation and spaces ("Satya (demo)" = "satya"). */
export const nameKey = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/\b(demo|test|testing|sample|dummy|trial|user|login|admin|production|factory|office|accounts|purchase|qc|mr|mrs|ms|sri|shri)\b/g, ' ')
    .replace(/[^a-z]/g, '');
/** First name only (Asmita Das / Asmita = same person when nothing else differs). */
const firstKey = (s: string) => nameKey(String(s ?? '').trim().split(/\s+/)[0] ?? '');
const emailKey = (e: string | null) => {
  const s = String(e ?? '').trim().toLowerCase();
  if (!s.includes('@')) return '';
  const [local, domain] = s.split('@');
  // gmail ignores dots and +tags
  return `${(domain === 'gmail.com' ? local.replace(/\./g, '') : local).replace(/\+.*$/, '')}@${domain}`;
};
const mobileKey = (m: string | null) => {
  const d = String(m ?? '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
};

export const isDemoUser = (u: Pick<DupUser, 'name' | 'username' | 'email'>) => DEMO.test(u.name) || DEMO.test(u.username.replace(/[._-]/g, ' ')) || DEMO.test(String(u.email ?? '').split('@')[0].replace(/[._-]/g, ' '));

/**
 * Logins of the same person: same full name, same e-mail (gmail dots ignored), same mobile, or a demo login
 * whose name (without "demo") is another login's name / first name. Inactive logins still count as the
 * group's members but are never suggested again.
 */
export function userDuplicateFlags(users: DupUser[]): Map<number, DupFlag> {
  const parent = new Map<number, number>(users.map((u) => [u.id, u.id]));
  const find = (x: number): number => (parent.get(x) === x ? x : find(parent.get(x)!));
  const why = new Map<string, string>();
  const join = (a: number, b: number, w: string) => {
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) parent.set(ra, rb);
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (!why.has(k)) why.set(k, w);
  };
  for (let i = 0; i < users.length; i++) {
    for (let j = i + 1; j < users.length; j++) {
      const a = users[i];
      const b = users[j];
      const na = nameKey(a.name);
      const nb = nameKey(b.name);
      if (na.length >= 3 && na === nb) join(a.id, b.id, 'same name');
      else if (emailKey(a.email) && emailKey(a.email) === emailKey(b.email)) join(a.id, b.id, 'same e-mail');
      else if (mobileKey(a.mobile) && mobileKey(a.mobile) === mobileKey(b.mobile)) join(a.id, b.id, 'same mobile');
      else if ((isDemoUser(a) || isDemoUser(b)) && na.length >= 3 && nb.length >= 3 && (firstKey(a.name) === firstKey(b.name) || na === firstKey(b.name) || nb === firstKey(a.name))) join(a.id, b.id, 'demo login of the same person');
      else if (na.length >= 4 && nb.length >= 4 && firstKey(a.name) === firstKey(b.name) && (na.startsWith(nb) || nb.startsWith(na))) join(a.id, b.id, 'same name (one without surname)');
    }
  }
  const groups = new Map<number, DupUser[]>();
  for (const u of users) groups.set(find(u.id), [...(groups.get(find(u.id)) ?? []), u]);
  const out = new Map<number, DupFlag>();
  for (const g of groups.values()) {
    const demoOnly = g.length === 1 && isDemoUser(g[0]);
    if (g.length < 2 && !demoOnly) continue;
    // Keep: an active non-demo login with the latest sign-in, else the lowest id.
    const rank = [...g].sort((a, b) => Number(b.isActive) - Number(a.isActive) || Number(isDemoUser(a)) - Number(isDemoUser(b)) || String(b.lastLoginAt ?? '').localeCompare(String(a.lastLoginAt ?? '')) || a.id - b.id);
    const keepId = demoOnly ? null : rank[0].id;
    for (const u of g) {
      const others = g.filter((x) => x.id !== u.id);
      const reasons = [...new Set(others.map((o) => why.get(u.id < o.id ? `${u.id}|${o.id}` : `${o.id}|${u.id}`)).filter((x): x is string => !!x))];
      const demo = isDemoUser(u);
      if (demo) reasons.unshift('demo / test login');
      out.set(u.id, { sameAs: others.map((o) => o.id), why: reasons.length ? reasons : ['same person as another login'], demo, keep: u.id === keepId && !demo });
    }
  }
  return out;
}
