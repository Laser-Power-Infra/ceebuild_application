// Vendor master loader (Puja Agarwal, mail 01-12-2026). Re-runnable; dry-run by default.
//
//  1 Vendors from the party master already built by the legacy load (S1 / S4 / derived party columns:
//    galvanisers, job workers, ANIL), and from the app's free-text supplier fields: RM receipts
//    (supplier), indent lines "Ordered to" (supplier / quote), Costing Master quotes (supplier) and
//    galvanising challans (job worker). Every spelling stays an alias of one party (party_aliases).
//    Customers, Ceebuild itself / OWN and the local purchaser (plan settings, e.g. Avirup) are not vendors.
//  2 Vendor code V-0001… and vendor types for each vendor party (existing codes are kept).
//  3 Old free-text entries are linked to the vendor (vendor_id) by alias; the text stays as it was.
//  4 Seed vendors with details (scripts/vendor/vendors_seed.json – e.g. Bineet Enterprise + rate contract).
//  Later sources (S5 indent PARTY, S7 PO details, Tally) are added to `extraSightings` / the seed and re-run.
//
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/vendor_master.ts [--apply]

import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from './db';
import { mergeParties, partyKey, type PartySighting } from '../src/lib/legacy/masters';

const apply = process.argv.includes('--apply');
const prisma = new PrismaClient();
const USER = 'vendor_master script';

const TYPE_OF_PARTY: Record<string, string | null> = {
  Galvanising: 'GALVANISER',
  'Re-galvanising': 'GALVANISER',
  'Job work': 'JOB_WORKER',
  ANIL: 'JOB_WORKER',
  Supplier: 'RM_SUPPLIER',
  Customer: null,
  Other: null,
};
const KIND_TYPE: Record<string, string> = { RM_RATE: 'RM_SUPPLIER', BOUGHT_OUT: 'BOUGHT_OUT', NB_RATE: 'BOUGHT_OUT', ZINC_RATE: 'BOUGHT_OUT', GALV_RATE: 'GALVANISER' };
/** Not vendors: our own company / own shed. */
const INTERNAL_KEYS = new Set(['CEEBUILD', 'OWN']);

interface Seed {
  fixes: Record<string, string>;
  vendors: {
    name: string;
    types: string[];
    aliases?: string[];
    fields: Record<string, string | number | null>;
    rateContracts?: { item: string; sectionKey?: string | null; rate: number; unit?: string; basis?: string; effectiveFrom: string; validTo?: string | null; remarks?: string }[];
  }[];
}

async function log(tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) {
  if (!apply) return;
  const s = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
  await prisma.editLog.create({ data: { tableName, recordId, fieldName, oldValue: s(oldValue), newValue: s(newValue), userName: USER } });
}

async function main() {
  const seed = JSON.parse(fs.readFileSync(path.join('scripts', 'vendor', 'vendors_seed.json'), 'utf8')) as Seed;
  const partySeed = JSON.parse(fs.readFileSync(path.join('scripts', 'legacy', 'party_seed.json'), 'utf8')) as { fixes: Record<string, string> };
  const fixes = { ...partySeed.fixes, ...seed.fixes };
  const ps = await prisma.planSettings.findUnique({ where: { id: 1 }, select: { rmLocalPurchaser: true } });
  const purchasers = new Set(String(ps?.rmLocalPurchaser ?? '').split(/[,;]/).map((x) => partyKey(x)).filter(Boolean));

  // ---- sightings from the app's free-text supplier fields
  const sightings: PartySighting[] = [];
  const see = (name: string | null, type: string, source: string, rows: number) => {
    const n = String(name ?? '').replace(/\s+/g, ' ').trim();
    const k = partyKey(n, fixes);
    if (!n || !k || purchasers.has(k) || INTERNAL_KEYS.has(k)) return;
    sightings.push({ name: n, type, source, rows });
  };
  for (const r of await prisma.$queryRaw<{ name: string; n: number }[]>`SELECT supplier AS name, count(*)::int AS n FROM rm_receipts WHERE supplier IS NOT NULL GROUP BY 1`) see(r.name, 'RM_SUPPLIER', 'APP rm_receipts', r.n);
  for (const r of await prisma.$queryRaw<{ name: string; n: number }[]>`SELECT ordered_to_name AS name, count(*)::int AS n FROM rm_indent_lines WHERE ordered_to_kind IN ('SUPPLIER','QUOTE_AWAITED') AND ordered_to_name IS NOT NULL GROUP BY 1`) see(r.name, 'RM_SUPPLIER', 'APP rm_indent_lines', r.n);
  for (const r of await prisma.$queryRaw<{ name: string; kind: string; n: number }[]>`SELECT supplier AS name, kind, count(*)::int AS n FROM cost_rates WHERE supplier IS NOT NULL GROUP BY 1, 2`) see(r.name, r.kind.includes('TRANSPORT') ? 'TRANSPORTER' : r.kind.startsWith('GALV') ? 'GALVANISER' : (KIND_TYPE[r.kind] ?? 'RM_SUPPLIER'),`APP cost_rates ${r.kind}`, r.n);
  for (const r of await prisma.$queryRaw<{ name: string; n: number }[]>`SELECT job_worker AS name, count(*)::int AS n FROM galv_challans WHERE job_worker IS NOT NULL GROUP BY 1`) see(r.name, 'GALVANISER', 'APP galv_challans', r.n);

  // ---- existing parties (legacy load) with their aliases
  const parties = await prisma.partyMaster.findMany({ include: { aliases: true } });
  const aliasToParty = new Map<string, number>();
  for (const p of parties) for (const a of p.aliases) aliasToParty.set(a.alias.toUpperCase(), p.id);
  const keyToParty = new Map(parties.map((p) => [p.partyKey, p.id]));
  const typesOf = new Map<number, Set<string>>();
  for (const p of parties) {
    const t = new Set(p.vendorTypes);
    if (!INTERNAL_KEYS.has(p.partyKey)) for (const x of p.partyTypes) if (TYPE_OF_PARTY[x]) t.add(TYPE_OF_PARTY[x]!);
    typesOf.set(p.id, t);
  }
  const findParty = (name: string): number | null => {
    const a = aliasToParty.get(name.toUpperCase());
    if (a) return a;
    const k = partyKey(name, fixes);
    if (keyToParty.has(k)) return keyToParty.get(k)!;
    const hits = [...keyToParty.entries()].filter(([pk]) => k.length >= 4 && pk.length >= 4 && (pk.startsWith(k) || k.startsWith(pk)));
    return hits.length === 1 ? hits[0][1] : null;
  };

  const report: string[] = [];
  // ---- seed vendors
  for (const v of seed.vendors) {
    const key = partyKey(v.name, fixes);
    let id = findParty(v.name);
    report.push(`SEED ${v.name}: ${id ? `existing party ${id}` : 'new'}`);
    if (!apply) {
      if (!id) {
        const fake = -1 - seed.vendors.indexOf(v);
        keyToParty.set(key, fake);
        typesOf.set(fake, new Set(v.types));
        for (const a of [v.name, ...(v.aliases ?? [])]) aliasToParty.set(a.toUpperCase(), fake);
      }
      continue;
    }
    if (!id) {
      const p = await prisma.partyMaster.create({ data: { name: v.name, partyKey: key, partyTypes: [], source: `Vendor master seed (Puja ${new Date().toISOString().slice(0, 10)})` } });
      await log('party_master', p.id, 'ALL_FIELDS', 'NONE (New Record)', { name: v.name, key });
      id = p.id;
      keyToParty.set(key, id);
    }
    for (const a of [v.name, ...(v.aliases ?? [])]) aliasToParty.set(a.toUpperCase(), id);
    typesOf.set(id, new Set([...(typesOf.get(id) ?? []), ...v.types]));
    const before = await prisma.partyMaster.findUniqueOrThrow({ where: { id } });
    const b = before as unknown as Record<string, unknown>;
    const data: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v.fields)) if (b[k] === null || b[k] === undefined || b[k] === '') data[k] = val;
    if (Object.keys(data).length) {
      await prisma.partyMaster.update({ where: { id }, data });
      for (const [k, val] of Object.entries(data)) await log('party_master', id, k, b[k] ?? null, val);
    }
    for (const a of [v.name, ...(v.aliases ?? [])]) {
      if (!(await prisma.partyAlias.findUnique({ where: { alias: a } }))) await prisma.partyAlias.create({ data: { partyId: id, alias: a, sources: ['VENDOR_SEED'] } });
    }
    for (const c of v.rateContracts ?? []) {
      const from = new Date(`${c.effectiveFrom}T00:00:00Z`);
      const ex = await prisma.vendorRateContract.findFirst({ where: { partyId: id, item: c.item, effectiveFrom: from } });
      if (ex) continue;
      const rc = await prisma.vendorRateContract.create({ data: { partyId: id, item: c.item, sectionKey: c.sectionKey ?? null, rate: c.rate, unit: c.unit ?? 'Rs/kg', basis: c.basis ?? null, effectiveFrom: from, validTo: c.validTo ? new Date(`${c.validTo}T00:00:00Z`) : null, remarks: c.remarks ?? null, createdByName: USER } });
      await log('vendor_rate_contracts', rc.id, 'ALL_FIELDS', 'NONE (New Record)', { vendor: v.name, ...c });
    }
  }

  // Sightings of known parties: add the alias + type. Unknown ones: merged into new parties.
  const unknown: PartySighting[] = [];
  const newAliases: { partyId: number; alias: string; source: string; rows: number }[] = [];
  for (const s of sightings) {
    const id = findParty(s.name);
    if (id === null) {
      unknown.push(s);
      continue;
    }
    typesOf.get(id)!.add(s.type);
    if (!aliasToParty.has(s.name.toUpperCase())) {
      newAliases.push({ partyId: id, alias: s.name, source: s.source, rows: s.rows });
      aliasToParty.set(s.name.toUpperCase(), id);
    }
  }
  const groups = mergeParties(unknown, fixes);

  // Seed vendors (Bineet …): matched by name / alias, else new.
  report.push(`Sightings in app fields: ${sightings.length} (${new Set(sightings.map((s) => s.name)).size} spellings); new aliases on existing parties: ${newAliases.length}; new parties: ${groups.length}`);
  for (const g of groups) report.push(`  NEW ${g.name} [${g.types.join(', ')}] aliases: ${g.aliases.map((a) => a.alias).join(' | ')}`);
  for (const a of newAliases) report.push(`  ALIAS ${a.alias} -> ${parties.find((p) => p.id === a.partyId)?.name}`);

  if (apply) {
    for (const a of newAliases) {
      if (await prisma.partyAlias.findUnique({ where: { alias: a.alias } })) continue;
      const r = await prisma.partyAlias.create({ data: { partyId: a.partyId, alias: a.alias, sources: [a.source], legacyRows: 0 } });
      await log('party_aliases', r.id, 'alias (vendor master load)', null, `${a.alias} -> party ${a.partyId}`);
    }
    for (const g of groups) {
      let p = await prisma.partyMaster.findUnique({ where: { partyKey: g.key } });
      if (!p) {
        p = await prisma.partyMaster.create({ data: { name: g.name, partyKey: g.key, partyTypes: [], source: `Vendor master load ${new Date().toISOString().slice(0, 10)} (app supplier fields)` } });
        await log('party_master', p.id, 'ALL_FIELDS', 'NONE (New Record)', { name: g.name, key: g.key });
      }
      typesOf.set(p.id, new Set([...(typesOf.get(p.id) ?? []), ...g.types]));
      for (const a of g.aliases) {
        if (await prisma.partyAlias.findUnique({ where: { alias: a.alias } })) continue;
        await prisma.partyAlias.create({ data: { partyId: p.id, alias: a.alias, sources: a.sources, legacyRows: 0 } });
      }
    }
  }

  // ---- vendor codes + types
  const all = apply ? await prisma.partyMaster.findMany({ orderBy: { id: 'asc' } }) : parties;
  let next = Math.max(0, ...all.map((p) => Number(/^V-(\d+)$/.exec(p.vendorCode ?? '')?.[1] ?? 0))) + 1;
  let coded = 0;
  for (const p of all) {
    const t = [...(typesOf.get(p.id) ?? new Set<string>())].sort();
    if (!t.length || INTERNAL_KEYS.has(p.partyKey)) continue;
    const code = p.vendorCode ?? `V-${String(next++).padStart(4, '0')}`;
    const same = p.vendorCode === code && JSON.stringify([...p.vendorTypes].sort()) === JSON.stringify(t);
    if (same) continue;
    coded++;
    report.push(`  CODE ${code} ${p.name} [${t.join(', ')}]`);
    if (apply) {
      await prisma.partyMaster.update({ where: { id: p.id }, data: { vendorCode: code, vendorTypes: t } });
      await log('party_master', p.id, 'vendor_code / vendor_types', `${p.vendorCode ?? ''} ${p.vendorTypes.join(',')}`, `${code} ${t.join(',')}`);
    }
  }
  report.push(`Vendor codes set / types changed: ${coded}`);

  // ---- link old free-text entries by alias (text kept)
  if (apply) {
    const map = async (name: string | null) => (name ? findPartyFresh(name) : null);
    const aliasRows = await prisma.partyAlias.findMany({ include: { party: { select: { id: true, vendorCode: true } } } });
    const byAlias = new Map(aliasRows.filter((a) => a.party.vendorCode).map((a) => [a.alias.toUpperCase(), a.party.id]));
    const keyRows = await prisma.partyMaster.findMany({ where: { vendorCode: { not: null } }, select: { id: true, partyKey: true } });
    const findPartyFresh = (name: string) => byAlias.get(name.toUpperCase()) ?? keyRows.find((k) => k.partyKey === partyKey(name, fixes))?.id ?? null;
    let linked = 0;
    for (const r of await prisma.rmReceipt.findMany({ where: { vendorId: null, supplier: { not: null } }, select: { id: true, supplier: true } })) {
      const id = await map(r.supplier);
      if (!id) continue;
      await prisma.rmReceipt.update({ where: { id: r.id }, data: { vendorId: id } });
      await log('rm_receipts', r.id, 'vendor_id', null, `${id} (alias "${r.supplier}")`);
      linked++;
    }
    for (const l of await prisma.rmIndentLine.findMany({ where: { vendorId: null, orderedToKind: { in: ['SUPPLIER', 'QUOTE_AWAITED'] }, orderedToName: { not: null } }, select: { id: true, orderedToName: true } })) {
      const id = await map(l.orderedToName);
      if (!id) continue;
      await prisma.rmIndentLine.update({ where: { id: l.id }, data: { vendorId: id } });
      await log('rm_indent_lines', l.id, 'vendor_id', null, `${id} (alias "${l.orderedToName}")`);
      linked++;
    }
    for (const c of await prisma.galvChallan.findMany({ where: { vendorId: null, jobWorker: { not: null } }, select: { id: true, jobWorker: true } })) {
      const id = await map(c.jobWorker);
      if (!id) continue;
      await prisma.galvChallan.update({ where: { id: c.id }, data: { vendorId: id } });
      await log('galv_challans', c.id, 'vendor_id', null, `${id} (alias "${c.jobWorker}")`);
      linked++;
    }
    report.push(`Old entries linked to a vendor: ${linked}`);
    const unlinked = await prisma.$queryRaw<{ t: string; name: string }[]>`
      SELECT 'rm_receipts' t, supplier name FROM rm_receipts WHERE vendor_id IS NULL AND supplier IS NOT NULL
      UNION SELECT 'rm_indent_lines', ordered_to_name FROM rm_indent_lines WHERE vendor_id IS NULL AND ordered_to_kind IN ('SUPPLIER','QUOTE_AWAITED') AND ordered_to_name IS NOT NULL
      UNION SELECT 'galv_challans', job_worker FROM galv_challans WHERE vendor_id IS NULL AND job_worker IS NOT NULL`;
    for (const u of unlinked) report.push(`  NOT LINKED ${u.t}: ${u.name}`);
    const n = await prisma.partyMaster.count({ where: { vendorCode: { not: null } } });
    report.push(`Vendors in the master: ${n}`);
  }
  console.log(`${apply ? 'APPLIED' : 'DRY RUN'}\n${report.join('\n')}`);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
