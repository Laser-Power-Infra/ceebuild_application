import 'server-only';
import { cache } from 'react';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { autoLink, LINKED, normGstinStrict, resolverOf, sameAsDecided, type AppParty, type Candidate, type DecidedName, type MapStatus, type TallyParty } from '@/lib/finance/partyMap';
import type { Form } from './common';

// Tally party name -> app party (Puja 06-12-2026, owned by Accounts). Auto run: exact name / same GSTIN link and are
// recorded in edit_logs; unclear names wait (PENDING) for Accounts. Accounts' CONFIRMED / NOT_IN_APP are never
// overwritten. Used by the Tally <-> execution gap checks and the job-work / galvaniser / contractor bill check.

const sql = Prisma.sql;
const MIGRATION = 'Party map table missing – apply migration 20261207210000_tally_party_map on the server (after a DB backup).';
const missing = (e: unknown) => /tally_party_map/.test((e as Error)?.message ?? '') && /does not exist|relation/i.test((e as Error)?.message ?? '');

/** Tally tables with a party (and GSTIN where the report has one). Table names are constants, never user input. */
const SOURCES: { table: string; label: string; gstin?: string }[] = [
  { table: 'tl_sales', label: 'Sales', gstin: 'party_gstin' },
  { table: 'tl_purchase', label: 'Purchase', gstin: 'party_gstin' },
  { table: 'tl_jobwork', label: 'Job-work bills', gstin: 'party_gstin' },
  { table: 'tl_receipts', label: 'Receipts' },
  { table: 'tl_payments', label: 'Payments' },
  { table: 'tl_po_lines', label: 'POs' },
  { table: 'tl_so_lines', label: 'Sales orders' },
  { table: 'tl_grn', label: 'GRN' },
  { table: 'tl_delivery_note', label: 'Delivery notes' },
  { table: 'tl_jobwork_movement', label: 'Job-work challans' },
  { table: 'tl_dr_cr_notes', label: 'Dr / Cr notes' },
  { table: 'tl_receivables', label: 'Receivables' },
  { table: 'tl_payables', label: 'Payables' },
];

async function tallyParties(): Promise<TallyParty[]> {
  const by = new Map<string, TallyParty>();
  await Promise.all(
    SOURCES.map(async (s) => {
      const g = Prisma.raw(s.gstin ?? 'NULL');
      const rows = await prisma.$queryRaw<{ p: string; g: string | null }[]>(sql`SELECT party_name AS p, max(${g}) AS g FROM ${Prisma.raw(s.table)} WHERE coalesce(party_name, '') <> '' GROUP BY party_name`).catch(() => []);
      for (const r of rows) {
        const k = r.p.trim().toUpperCase();
        const cur = by.get(k) ?? { name: r.p.trim(), gstin: null, sources: [] };
        if (!cur.gstin && normGstinStrict(r.g)) cur.gstin = normGstinStrict(r.g);
        if (!cur.sources.includes(s.label)) cur.sources.push(s.label);
        by.set(k, cur);
      }
    }),
  );
  // Ledger master GSTIN for names whose vouchers carry none.
  const led = await prisma.tlLedgerMaster.findMany({ where: { gstin: { not: null } }, select: { ledgerName: true, gstin: true } }).catch(() => []);
  for (const l of led) {
    const t = by.get(l.ledgerName.trim().toUpperCase());
    if (t && !t.gstin) t.gstin = normGstinStrict(l.gstin);
  }
  return [...by.values()];
}

async function appParties(): Promise<AppParty[]> {
  const [masters, orders] = await Promise.all([
    prisma.partyMaster.findMany({ where: { active: true }, select: { id: true, name: true, gstNo: true, aliases: { select: { alias: true } } } }),
    prisma.order.findMany({ select: { client: true }, distinct: ['client'] }),
  ]);
  const out: AppParty[] = [];
  for (const m of masters) {
    out.push({ name: m.name, partyId: m.id, gstin: m.gstNo, source: 'Party master' });
    for (const a of m.aliases) out.push({ name: a.alias, partyId: m.id, gstin: m.gstNo, source: 'Alias' });
  }
  for (const o of orders) if (o.client) out.push({ name: o.client, partyId: null, gstin: null, source: 'Order client' });
  return out;
}

const log = (id: number, field: string, oldV: unknown, newV: unknown, who: { userId?: number | null; userName: string }) =>
  prisma.editLog.create({ data: { tableName: 'tally_party_map', recordId: id, fieldName: field, oldValue: oldV === null || oldV === undefined ? null : JSON.stringify(oldV), newValue: JSON.stringify(newV), userId: who.userId ?? null, userName: who.userName } });

/**
 * Auto-link every Tally party name. New names are inserted; AUTO / PENDING rows are re-evaluated (a master change can
 * make a name certain or unclear); CONFIRMED / NOT_IN_APP rows are left alone. Returns counts.
 */
export async function runPartyAutoLink(who: { userId?: number | null; userName: string }) {
  const [tally, apps, existing] = await Promise.all([
    tallyParties(),
    appParties(),
    prisma.tallyPartyMap.findMany().catch((e) => {
      if (missing(e)) throw new UserError(MIGRATION);
      throw e;
    }),
  ]);
  const byName = new Map(existing.map((r) => [r.tallyName.toUpperCase(), r]));
  const decided: DecidedName[] = existing.filter((r) => r.status === 'CONFIRMED' || r.status === 'NOT_IN_APP').map((r) => ({ tallyName: r.tallyName, tallyGstin: r.tallyGstin, status: r.status as 'CONFIRMED' | 'NOT_IN_APP', partyId: r.partyId, appName: r.appName, by: r.confirmedByName }));
  const counts = { names: tally.length, autoExact: 0, autoGstin: 0, autoSimilar: 0, pending: 0, kept: 0, changed: 0, added: 0 };
  for (const t of tally) {
    const cur = byName.get(t.name.toUpperCase());
    if (cur && (cur.status === 'CONFIRMED' || cur.status === 'NOT_IN_APP')) {
      counts.kept++;
      continue;
    }
    const auto = autoLink(t, apps);
    // A name Accounts decided for the same party (same normalised name / GSTIN) wins over a still-unclear auto result.
    const same = auto.status === 'PENDING' ? sameAsDecided(t, decided) : null;
    const r: { status: MapStatus; app: AppParty | null; why: string; candidates: Candidate[] } = same
      ? { status: same.status === 'NOT_IN_APP' ? 'NOT_IN_APP' : 'AUTO_SIMILAR', app: same.appName ? { name: same.appName, partyId: same.partyId, gstin: null, source: 'Accounts fix' } : null, why: `Auto – same as "${same.tallyName}" fixed by ${same.by ?? 'Accounts'}`, candidates: auto.candidates }
      : auto;
    if (same) counts.autoSimilar++;
    else if (r.status === 'AUTO_EXACT') counts.autoExact++;
    else if (r.status === 'AUTO_GSTIN') counts.autoGstin++;
    else counts.pending++;
    const data = { tallyGstin: t.gstin, sources: t.sources, partyId: r.app?.partyId ?? null, appName: r.app?.name ?? null, status: r.status, why: r.why, candidates: r.candidates as unknown as Prisma.InputJsonValue, updatedAt: new Date() };
    if (!cur) {
      const row = await prisma.tallyPartyMap.create({ data: { tallyName: t.name, ...data } });
      await log(row.id, 'AUTO_LINK', null, { status: r.status, app: r.app?.name ?? null, why: r.why }, who);
      counts.added++;
    } else if (cur.status !== r.status || cur.partyId !== data.partyId || cur.appName !== data.appName) {
      await prisma.tallyPartyMap.update({ where: { id: cur.id }, data });
      await log(cur.id, 'AUTO_LINK', { status: cur.status, app: cur.appName }, { status: r.status, app: r.app?.name ?? null, why: r.why }, who);
      counts.changed++;
    } else await prisma.tallyPartyMap.update({ where: { id: cur.id }, data: { tallyGstin: t.gstin, sources: t.sources, candidates: data.candidates, why: r.why } });
  }
  return counts;
}

export async function runPartyAutoLinkForm(_f: Form, user: AuthUser) {
  const c = await runPartyAutoLink(auditUser(user));
  return c.names;
}

/** Accounts confirms a link (a suggestion or any app party), or marks the name "not an app party". */
export async function decidePartyMap(f: Form, user: AuthUser) {
  const id = f.id('id', 'Row');
  const decision = f.str('decision', 20);
  const row = await prisma.tallyPartyMap.findUnique({ where: { id } }).catch((e) => {
    if (missing(e)) throw new UserError(MIGRATION);
    throw e;
  });
  if (!row) throw new UserError('Row not found.');
  const remarks = f.str('remarks', 300);
  let data: { status: MapStatus; partyId: number | null; appName: string | null };
  if (decision === 'NOT_IN_APP') data = { status: 'NOT_IN_APP', partyId: null, appName: null };
  else if (decision === 'PENDING') data = { status: 'PENDING', partyId: null, appName: null };
  else {
    // "id|name" from the suggestion list, or a typed name (party master name / alias / order client).
    const pick = f.str('pick', 300);
    const typed = f.str('appName', 300);
    let partyId: number | null = null;
    let appName: string | null = null;
    // A typed name wins over the suggestion list (the list defaults to the first suggestion).
    if (!typed && pick && pick.includes('|')) {
      const [pid, ...rest] = pick.split('|');
      partyId = Number(pid) || null;
      appName = rest.join('|') || null;
    } else if (typed) {
      const m = await prisma.partyMaster.findFirst({ where: { OR: [{ name: { equals: typed, mode: 'insensitive' } }, { aliases: { some: { alias: { equals: typed, mode: 'insensitive' } } } }] }, select: { id: true, name: true } });
      const o = m ? null : await prisma.order.findFirst({ where: { client: { equals: typed, mode: 'insensitive' } }, select: { client: true } });
      if (!m && !o) throw new UserError(`"${typed}" is not a party master name, alias or order client. Add it to the master first.`);
      partyId = m?.id ?? null;
      appName = m?.name ?? o!.client;
    }
    if (!appName) throw new UserError('Choose a suggestion or type the app party name.');
    data = { status: 'CONFIRMED', partyId, appName };
  }
  await prisma.tallyPartyMap.update({ where: { id }, data: { ...data, remarks, confirmedByName: user.name, confirmedAt: new Date(), updatedAt: new Date() } });
  await log(id, 'DECISION', { status: row.status, app: row.appName }, { ...data, remarks }, auditUser(user));
  // Similar names (same normalised name / GSTIN) still waiting take the same decision at once (Puja 06-12-2026).
  if (data.status === 'CONFIRMED' || data.status === 'NOT_IN_APP') {
    const waiting = await prisma.tallyPartyMap.findMany({ where: { status: 'PENDING', id: { not: id } } });
    const me: DecidedName = { tallyName: row.tallyName, tallyGstin: row.tallyGstin, status: data.status, partyId: data.partyId, appName: data.appName, by: user.name };
    let n = 0;
    for (const w of waiting) {
      if (!sameAsDecided({ name: w.tallyName, gstin: w.tallyGstin }, [me])) continue;
      const nd = { status: data.status === 'NOT_IN_APP' ? 'NOT_IN_APP' : 'AUTO_SIMILAR', partyId: data.partyId, appName: data.appName, why: `Auto – same as "${row.tallyName}" fixed by ${user.name}`, updatedAt: new Date() };
      await prisma.tallyPartyMap.update({ where: { id: w.id }, data: nd });
      await log(w.id, 'AUTO_SIMILAR', { status: w.status }, nd, auditUser(user));
      n++;
    }
    return n;
  }
  return 0;
}

export async function partyMapView(filter: { status?: string | null; q?: string | null } = {}) {
  const rows = await prisma.tallyPartyMap.findMany({ orderBy: [{ status: 'asc' }, { tallyName: 'asc' }] }).then((r) => ({ ready: true, rows: r })).catch((e) => {
    if (missing(e)) return { ready: false, rows: [] as Awaited<ReturnType<typeof prisma.tallyPartyMap.findMany>> };
    throw e;
  });
  const counts: Record<string, number> = { AUTO_EXACT: 0, AUTO_GSTIN: 0, AUTO_SIMILAR: 0, CONFIRMED: 0, PENDING: 0, NOT_IN_APP: 0 };
  for (const r of rows.rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  const q = (filter.q ?? '').trim().toUpperCase();
  const list = rows.rows.filter((r) => (!filter.status || r.status === filter.status) && (!q || r.tallyName.toUpperCase().includes(q) || (r.appName ?? '').toUpperCase().includes(q)));
  return { ready: rows.ready, counts, total: rows.rows.length, rows: list.map((r) => ({ ...r, candidates: (Array.isArray(r.candidates) ? r.candidates : []) as unknown as Candidate[] })) };
}

/** App party names for the "type the app party" box (master names, aliases, order clients). */
export async function appPartyNames(): Promise<string[]> {
  const apps = await appParties();
  return [...new Set(apps.map((a) => a.name.trim()).filter(Boolean))].sort((x, y) => x.localeCompare(y));
}

/** Tally name -> app name for the gap checks (per request). */
export const partyResolver = cache(async () => {
  const rows = await prisma.tallyPartyMap.findMany({ where: { status: { in: LINKED } }, select: { tallyName: true, appName: true, status: true } }).catch(() => []);
  return resolverOf(rows);
});

/** Tally name (upper case) -> app party id, from linked map rows with a master id (per request). */
export const partyIdMap = cache(async (): Promise<Map<string, number>> => {
  const rows = await prisma.tallyPartyMap.findMany({ where: { status: { in: LINKED }, partyId: { not: null } }, select: { tallyName: true, partyId: true } }).catch(() => []);
  return new Map(rows.map((r) => [r.tallyName.trim().toUpperCase(), r.partyId!]));
});

/** Postgres ILIKE pattern (what Prisma's `equals` + `mode: 'insensitive'` runs) as a JS test: % any, _ one char, \ escape. */
function ilikeTest(pattern: string): (v: string) => boolean {
  let rx = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\' && i + 1 < pattern.length) rx += pattern[++i].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    else if (c === '%') rx += '[\\s\\S]*';
    else if (c === '_') rx += '[\\s\\S]';
    else rx += c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }
  const r = new RegExp(`^${rx}$`, 'iu');
  return (v) => r.test(v);
}

/**
 * Speed 24-12-2026: partyIdForTally for many parties with 2 reads in all (was 1–2 Neon round trips per party, one
 * after another). Same rules: linked map row by name (case-insensitive, first row as the database returns it), else
 * exactly one party master with that GSTIN, else null.
 */
export async function partyIdsForTally(list: { name: string | null | undefined; gstin: string | null | undefined }[]): Promise<(name: string | null | undefined, gstin: string | null | undefined) => number | null> {
  // A name ending in a lone backslash is an invalid ILIKE pattern: its own read failed (-> no map row), so left out here.
  const badPattern = (n: string) => /(^|[^\\])(\\\\)*\\$/.test(n);
  const names = [...new Set(list.map((x) => (x.name ? x.name.trim() : null)).filter((x): x is string => x !== null && !badPattern(x)))];
  const gstins = [...new Set(list.map((x) => normGstinStrict(x.gstin)).filter((x): x is string => !!x))];
  const [maps, parties] = await Promise.all([
    names.length ? prisma.tallyPartyMap.findMany({ where: { OR: names.map((n) => ({ tallyName: { equals: n, mode: 'insensitive' as const } })), status: { in: LINKED }, partyId: { not: null } }, select: { tallyName: true, partyId: true } }).catch(() => []) : [],
    gstins.length ? prisma.partyMaster.findMany({ where: { OR: gstins.map((g) => ({ gstNo: { equals: g, mode: 'insensitive' as const } })) }, select: { id: true, gstNo: true } }).catch(() => []) : [],
  ]);
  const byName = new Map<string, number | null>();
  for (const n of names) {
    const t = ilikeTest(n);
    byName.set(n, maps.find((m) => t(m.tallyName))?.partyId ?? null);
  }
  const byGstin = new Map<string, number | null>();
  for (const g of gstins) {
    const hit = parties.filter((p) => String(p.gstNo ?? '').toUpperCase() === g);
    byGstin.set(g, hit.length === 1 ? hit[0].id : null);
  }
  return (name, gstin) => {
    if (name) {
      const id = byName.get(name.trim());
      if (id) return id;
    }
    const g = normGstinStrict(gstin);
    return g ? (byGstin.get(g) ?? null) : null;
  };
}

/** App party (vendor master id) of a Tally party: linked map row, else same GSTIN on the party master, else null. */
export async function partyIdForTally(name: string | null | undefined, gstin: string | null | undefined): Promise<number | null> {
  if (name) {
    const m = await prisma.tallyPartyMap.findFirst({ where: { tallyName: { equals: name.trim(), mode: 'insensitive' }, status: { in: LINKED }, partyId: { not: null } }, select: { partyId: true } }).catch(() => null);
    if (m?.partyId) return m.partyId;
  }
  const g = normGstinStrict(gstin);
  if (g) {
    const p = await prisma.partyMaster.findMany({ where: { gstNo: { equals: g, mode: 'insensitive' } }, select: { id: true }, take: 2 });
    if (p.length === 1) return p[0].id;
  }
  return null;
}
