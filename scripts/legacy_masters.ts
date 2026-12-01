// Legacy load steps 4–7 (Puja 30-11): build the masters from the as-is legacy rows (lg_* views).
//  4 Section master  – extend section_master: locked standard kg/m (IS 808 / IS 1239 / formula), raw material
//                      yes/no, weight per piece for bought-outs; old kg/m kept in legacy_kg_per_m (D2 / D17).
//                      Matched on section_key first: an existing kg/m is never changed here.
//  5 Item master     – item_master, key mark + section + length, codes CB-0001… from derived tab 8b;
//                      MISMATCH / placeholder-1.0 items are "To verify" (blocked from new indents).
//                      Every item is linked to its legacy rows (8b, S1 movement, S4 planning).
//  6 Party master    – party_master + party_aliases: one record per party, every spelling an alias.
//  7 Machine master  – machines: S3 EQPT CODE matched on code (spaces / hyphens ignored); matched machines
//                      get the S3 details only, new ones are added inactive ("To confirm" when blank).
//  + register_lines.lg_row_id: the as-is S4 row of each line of the cleaned 28-11 register import.
// Idempotent: existing records are matched and never deleted. Dry-run (default) prints counts only.
//
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/legacy_masters.ts [--apply] [--out=<json>]

import fs from 'node:fs';
import path from 'node:path';
import { Prisma } from '@prisma/client';
import { PrismaClient } from './db';
import { keyStandard, legacyNum, legacySection, type LegacySection } from '../src/lib/legacy/sectionWeights';
import { itemCode, itemKey, mergeParties, normLength, normMark, planningMark, type PartySighting } from '../src/lib/legacy/masters';
import { OP_UNIT, type Operation } from '../src/lib/planning/machines';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const out = args.find((a) => a.startsWith('--out='))?.slice(6);
const prisma = new PrismaClient();
const TODAY = new Date().toISOString().slice(0, 10);
const LOG_USER = 'legacy_masters script';

type Row = Record<string, string | number | null> & { lg_row_id: number; source_row: number };
async function view(table: string): Promise<Row[]> {
  const rows = await prisma.$queryRawUnsafe<Row[]>(`SELECT * FROM "${table}" ORDER BY source_row`);
  return rows.map((r) => ({ ...r, lg_row_id: Number(r.lg_row_id), source_row: Number(r.source_row) }));
}
/** Cell by header (exact, else starts-with – derived headers contain dashes). */
const col = (r: Row, name: string) => {
  if (name in r) return String(r[name] ?? '');
  const k = Object.keys(r).find((h) => h.toLowerCase().startsWith(name.toLowerCase()));
  return k ? String(r[k] ?? '') : '';
};
const log = (tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) =>
  prisma.editLog.create({
    data: {
      tableName,
      recordId,
      fieldName,
      oldValue: oldValue === null || oldValue === undefined ? null : typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue),
      newValue: newValue === null || newValue === undefined ? null : typeof newValue === 'string' ? newValue : JSON.stringify(newValue),
      userName: LOG_USER,
    },
  });

const summary: Record<string, unknown> = { apply, at: new Date().toISOString() };

// ------------------------------------------------------------------ step 4: sections
async function sections(s1: Row[], s4: Row[], d8a: Row[]) {
  const existing = new Map((await prisma.sectionMaster.findMany()).map((s) => [s.sectionKey, s]));
  type Plan = { ls: LegacySection; std: number | null; basis: string; lgRowId: number | null; spellings: Set<string>; legacyKgm: number | null };
  const plan = new Map<string, Plan>();
  for (const r of d8a) {
    const ls = legacySection(col(r, 'RM type'), col(r, 'Section'));
    if (!ls) continue;
    const given = legacyNum(col(r, 'Std kg/m'));
    const std = ls.formulaKgm ?? (ls.rawMaterial ? given : null);
    const p = plan.get(ls.key) ?? { ls, std, basis: ls.formulaKgm !== null ? ls.basis : col(r, 'Basis') || ls.basis, lgRowId: r.lg_row_id, spellings: new Set<string>(), legacyKgm: null };
    p.spellings.add(`${col(r, 'RM type')} ${col(r, 'Section')}`.trim());
    plan.set(ls.key, p);
  }
  // Old planning kg/m (S4 RM UNIT WEIGHT/MTR) – the most used value per section, kept for D2 only.
  const kgmVotes = new Map<string, Map<number, number>>();
  const extra = new Map<string, { ls: LegacySection; rows: number; lgRowId: number }>();
  for (const [rows, typeCol, secCol, src] of [
    [s4, 'RM TYPE', 'Section', 'S4'],
    [s1, 'RM TYPE', 'SECTION', 'S1'],
  ] as const) {
    for (const r of rows) {
      const ls = legacySection(col(r, typeCol), col(r, secCol));
      if (!ls) continue;
      if (src === 'S4') {
        const k = legacyNum(col(r, 'RM UNIT WEIGHT/MTR (KG)'));
        if (k && k > 0) {
          const m = kgmVotes.get(ls.key) ?? new Map<number, number>();
          m.set(k, (m.get(k) ?? 0) + 1);
          kgmVotes.set(ls.key, m);
        }
      }
      if (!plan.has(ls.key)) {
        const e = extra.get(ls.key) ?? { ls, rows: 0, lgRowId: r.lg_row_id };
        e.rows++;
        extra.set(ls.key, e);
      }
    }
  }
  const exceptions: { key: string; label: string; rows: number; reason: string }[] = [];
  for (const [key, e] of extra) {
    if ((e.ls.rawMaterial && e.ls.formulaKgm !== null) || e.ls.pieceWtKg) {
      plan.set(key, { ls: e.ls, std: e.ls.formulaKgm, basis: e.ls.basis, lgRowId: e.lgRowId, spellings: new Set([e.ls.label]), legacyKgm: null });
    } else if (existing.has(key)) {
      plan.set(key, { ls: e.ls, std: null, basis: e.ls.basis, lgRowId: e.lgRowId, spellings: new Set([e.ls.label]), legacyKgm: null });
    } else {
      exceptions.push({ key, label: e.ls.label, rows: e.rows, reason: e.ls.rawMaterial ? 'IS 808 / IS 1239 section not in the derived section list – no standard kg/m, not added' : 'Bought-out / non-standard spelling in S1 / S4 only – not added (no weight per piece)' });
    }
  }
  for (const [key, votes] of kgmVotes) {
    const p = plan.get(key);
    if (p) p.legacyKgm = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  }

  let created = 0;
  let updated = 0;
  const createdKeys: string[] = [];
  for (const [key, p] of plan) {
    const ex = existing.get(key);
    const kgLocked = p.ls.rawMaterial && (p.std !== null || !!ex);
    const fields = {
      sectionType: p.ls.family,
      stdBasis: p.basis.slice(0, 200),
      kgLocked,
      isRawMaterial: p.ls.rawMaterial,
      wtPerPieceKg: p.ls.pieceWtKg,
      legacyKgPerM: p.legacyKgm,
      lgRowId: p.lgRowId ? BigInt(p.lgRowId) : null,
    };
    if (ex) {
      const changed = Object.entries(fields).filter(([k, v]) => String((ex as Record<string, unknown>)[k] ?? '') !== String(v ?? ''));
      if (!changed.length) continue;
      updated++;
      if (apply) {
        await prisma.sectionMaster.update({ where: { id: ex.id }, data: fields });
        await log('section_master', ex.id, 'LEGACY_STEP4 (type, basis, locked, raw material, legacy kg/m)', Object.fromEntries(changed.map(([k]) => [k, (ex as Record<string, unknown>)[k] ?? null])), Object.fromEntries(changed.map(([k, v]) => [k, typeof v === 'bigint' ? String(v) : v])));
      }
    } else {
      created++;
      createdKeys.push(key);
      if (apply) {
        const row = await prisma.sectionMaster.create({
          data: {
            sectionKey: key,
            label: p.ls.label.slice(0, 100),
            kgPerM: p.std ?? 0,
            approved: p.ls.rawMaterial && p.std !== null,
            source: `Legacy load ${TODAY}: ${[...p.spellings].join(', ')} (${p.basis})`.slice(0, 200),
            ...fields,
          },
        });
        await log('section_master', row.id, 'ALL_FIELDS', 'NONE (New Record)', { sectionKey: key, label: p.ls.label, kgPerM: p.std ?? 0, ...fields, lgRowId: p.lgRowId });
      }
    }
  }
  // Existing sections not seen in the legacy data: type / basis / lock from the key.
  for (const [key, ex] of existing) {
    if (plan.has(key) || ex.sectionType) continue;
    const st = keyStandard(key);
    if (!st) continue;
    updated++;
    if (apply) {
      await prisma.sectionMaster.update({ where: { id: ex.id }, data: { sectionType: st.family, stdBasis: st.basis, kgLocked: true, isRawMaterial: true } });
      await log('section_master', ex.id, 'LEGACY_STEP4 (type, basis, locked)', { sectionType: null, kgLocked: ex.kgLocked }, { sectionType: st.family, stdBasis: st.basis, kgLocked: true });
    }
  }
  const total = apply ? await prisma.sectionMaster.count() : existing.size + created;
  summary.sections = { before: existing.size, created, updated, total, createdKeys, exceptions, rawMaterial: [...plan.values()].filter((p) => p.ls.rawMaterial).length, boughtOut: [...plan.values()].filter((p) => !p.ls.rawMaterial).length };
  console.log(`Step 4 sections: before ${existing.size}, new ${created}, updated ${updated}, total ${total}; exceptions ${exceptions.length}`);
  for (const e of exceptions) console.log(`   exception: ${e.label} (${e.key}, ${e.rows} rows): ${e.reason}`);
}

// ------------------------------------------------------------------ step 5: items
async function items(s1: Row[], s4: Row[], s2: Row[], d8b: Row[]) {
  const secs = new Map((await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, wtPerPieceKg: true } })).map((s) => [s.sectionKey, s]));
  const drawingMarks = new Set(s2.map((r) => normMark(col(r, 'Drg Mark No'))).filter(Boolean));
  type Plan = {
    key: string;
    codes: string[];
    mark: string;
    rmType: string;
    section: string;
    sectionKey: string | null;
    length: number | null;
    lengthRaw: string;
    descriptions: Set<string>;
    checks: Set<string>;
    recorded: number | null;
    lgRowId: number;
    links: Map<number, string>;
    source: string;
  };
  const plan = new Map<string, Plan>();
  const ensure = (mark: string, rmType: string, section: string, length: string, desc: string, r: Row, source: string) => {
    const ls = legacySection(rmType, section);
    const key = itemKey(mark, ls?.key ?? section, length);
    let p = plan.get(key);
    if (!p) {
      p = { key, codes: [], mark: normMark(mark), rmType, section, sectionKey: ls?.key ?? null, length: normLength(length), lengthRaw: length, descriptions: new Set(), checks: new Set(), recorded: null, lgRowId: r.lg_row_id, links: new Map(), source };
      plan.set(key, p);
    }
    if (desc.trim()) p.descriptions.add(desc.replace(/\s+/g, ' ').trim());
    return p;
  };
  for (const r of d8b) {
    const p = ensure(col(r, 'Mark no'), col(r, 'RM type'), col(r, 'Section'), col(r, 'Length (mm)'), col(r, 'Description'), r, 'Derived 8b');
    p.codes.push(col(r, 'Item code (proposed)'));
    p.checks.add(col(r, 'Check'));
    if (p.recorded === null) p.recorded = legacyNum(col(r, 'Recorded unit wt'));
    p.links.set(r.lg_row_id, 'ITEM_8B');
  }
  let s1New = 0;
  for (const r of s1) {
    if (!col(r, 'MARK NO').trim()) continue;
    const before = plan.size;
    const p = ensure(col(r, 'MARK NO'), col(r, 'RM TYPE'), col(r, 'SECTION'), col(r, 'LENGTH'), col(r, 'ITEM DESCRIPTION'), r, 'S1 movement');
    if (plan.size > before) s1New++;
    p.links.set(r.lg_row_id, 'MOVEMENT');
  }
  let s4New = 0;
  for (const r of s4) {
    if (!col(r, 'PLANING NO').trim() || !col(r, 'Drg Mark No').trim()) continue;
    const before = plan.size;
    const p = ensure(planningMark(col(r, 'Drg Mark No')), col(r, 'RM TYPE'), col(r, 'Section'), col(r, 'Length mm'), col(r, 'Member Description'), r, 'S4 planning');
    if (plan.size > before) s4New++;
    p.links.set(r.lg_row_id, 'PLANNING');
  }
  // Codes: the lowest 8b code of the key (others kept as alt codes); new keys continue after the last code.
  const num = (c: string) => Number(c.replace(/\D/g, '')) || 0;
  const existing = new Map((await prisma.itemMaster.findMany({ select: { id: true, itemKey: true, itemCode: true } })).map((i) => [i.itemKey, i]));
  let next = Math.max(0, ...[...plan.values()].flatMap((p) => p.codes.map(num)), ...[...existing.values()].map((i) => num(i.itemCode))) + 1;
  const counts = { items: 0, toVerify: 0, noStd: 0, active: 0, mergedCodes: 0, fromS1Only: s1New, fromS4Only: s4New, links: 0, existing: 0 };
  const rows: Prisma.ItemMasterCreateManyInput[] = [];
  const linkRows: { key: string; lgRowId: number; role: string }[] = [];
  for (const p of [...plan.values()].sort((a, b) => (a.codes.length && b.codes.length ? num(a.codes.sort()[0]) - num(b.codes.sort()[0]) : a.codes.length ? -1 : b.codes.length ? 1 : a.key.localeCompare(b.key)))) {
    const codes = [...new Set(p.codes)].sort((a, b) => num(a) - num(b));
    counts.mergedCodes += Math.max(0, codes.length - 1);
    const sec = p.sectionKey ? secs.get(p.sectionKey) : undefined;
    const kgm = sec ? Number(sec.kgPerM) : 0;
    const stdOk = (kgm > 0 && p.length !== null) || (sec?.wtPerPieceKg && Number(sec.wtPerPieceKg) > 0);
    const checks = [...p.checks].filter(Boolean);
    const mismatch = checks.some((c) => /MISMATCH/i.test(c));
    const placeholder = checks.some((c) => /placeholder/i.test(c));
    const status = mismatch || placeholder ? 'TO_VERIFY' : stdOk ? 'ACTIVE' : 'NO_STD_WEIGHT';
    const reason =
      status === 'TO_VERIFY'
        ? [mismatch && 'Legacy weight differs from standard – check mark / section / length', placeholder && 'Only placeholder weight 1.0 recorded'].filter(Boolean).join('; ')
        : status === 'NO_STD_WEIGHT'
          ? !p.sectionKey || !sec ? 'Section not in section master' : p.length === null ? `Length "${p.lengthRaw}" not a number` : 'No kg/m or weight per piece'
          : null;
    counts.items++;
    if (status === 'TO_VERIFY') counts.toVerify++;
    else if (status === 'NO_STD_WEIGHT') counts.noStd++;
    else counts.active++;
    for (const [lg, role] of p.links) linkRows.push({ key: p.key, lgRowId: lg, role });
    if (existing.has(p.key)) {
      counts.existing++;
      continue;
    }
    const code = codes[0] ?? itemCode(next++);
    const descs = [...p.descriptions];
    rows.push({
      itemCode: code,
      itemKey: p.key,
      markNo: p.mark,
      rmType: p.rmType || null,
      sectionLabel: p.section || null,
      sectionKey: p.sectionKey,
      lengthMm: p.length,
      lengthRaw: p.lengthRaw || null,
      description: descs[0] ?? null,
      descriptions: descs,
      altCodes: codes.slice(1),
      status,
      statusReason: reason,
      legacyCheck: checks.join(' | ') || null,
      legacyUnitWtKg: p.recorded,
      hasDrawing: drawingMarks.has(p.mark),
      lgRowId: BigInt(p.lgRowId),
      source: `${p.source} (legacy load ${TODAY})`,
    });
  }
  counts.links = linkRows.length;
  if (apply) {
    for (let i = 0; i < rows.length; i += 500) await prisma.itemMaster.createMany({ data: rows.slice(i, i + 500), skipDuplicates: true });
    const ids = new Map((await prisma.itemMaster.findMany({ select: { id: true, itemKey: true } })).map((i) => [i.itemKey, i.id]));
    const links = linkRows.map((l) => ({ itemId: ids.get(l.key)!, lgRowId: BigInt(l.lgRowId), role: l.role })).filter((l) => l.itemId);
    for (let i = 0; i < links.length; i += 2000) await prisma.itemLegacyLink.createMany({ data: links.slice(i, i + 2000), skipDuplicates: true });
    if (rows.length) await log('item_master', 0, 'LEGACY_STEP5 (items created)', null, { created: rows.length, ...counts });
  }
  summary.items = { ...counts, created: rows.length, d8bRows: d8b.length };
  console.log(`Step 5 items: ${counts.items} items (8b rows ${d8b.length}, ${counts.mergedCodes} 8b codes merged on key, ${s1New} from S1 only, ${s4New} from S4 only); ACTIVE ${counts.active}, TO_VERIFY ${counts.toVerify}, NO_STD_WEIGHT ${counts.noStd}; new ${rows.length}; links ${counts.links}`);
}

// ------------------------------------------------------------------ step 6: parties
const PURPOSE_TYPE: [RegExp, string][] = [
  [/^RE-?GI/, 'Re-galvanising'],
  [/^GAL/, 'Galvanising'],
  [/^ANIL/, 'ANIL'],
  [/^JOB/, 'Job work'],
  [/^SALE/, 'Customer'],
];
const PROCESS_TYPE: Record<string, string> = { ANIL: 'ANIL', GALVANISING: 'Galvanising', 'RE-GALVANISING': 'Re-galvanising', 'JOB WORK': 'Job work' };

async function parties(s1: Row[], s4: Row[], d717: Row[], d6: Row[], d1516: Row[]) {
  const seed = JSON.parse(fs.readFileSync(path.join('scripts', 'legacy', 'party_seed.json'), 'utf8')) as { fixes: Record<string, string>; names: Record<string, string>; ignore: string[] };
  const ignore = new Set(seed.ignore.map((s) => s.toUpperCase()));
  const counts = new Map<string, PartySighting>();
  const see = (name: string, type: string, source: string) => {
    const n = name.replace(/\s+/g, ' ').trim();
    if (!n || ignore.has(n.toUpperCase())) return;
    const k = `${n}\u0000${type}\u0000${source}`;
    const e = counts.get(k) ?? { name: n, type, source, rows: 0 };
    e.rows++;
    counts.set(k, e);
  };
  for (const r of s1) {
    const purpose = col(r, 'CEEBUILD MATERIAL OUT ENTRY_material_out_purpose').toUpperCase().trim();
    const t = PURPOSE_TYPE.find(([re]) => re.test(purpose));
    see(col(r, 'Party Name'), t ? t[1] : 'Other', 'S1');
  }
  for (const r of s4) {
    if (!col(r, 'PLANING NO').trim()) continue;
    see(col(r, 'PARTY NAME'), 'Customer', 'S4');
    see(col(r, 'ANIL_OUT PARTY'), 'ANIL', 'S4');
    see(col(r, 'GI_OUT_PARTY'), 'Galvanising', 'S4');
    see(col(r, 'JOB ALLOCATED TO'), 'Job work', 'S4');
  }
  for (const r of d717) see(col(r, 'Party'), PROCESS_TYPE[col(r, 'Process').toUpperCase()] ?? 'Other', 'DERIVED');
  for (const r of d6) see(col(r, 'Customer'), 'Customer', 'DERIVED');
  for (const r of d1516) {
    const t = PURPOSE_TYPE.find(([re]) => re.test(col(r, 'Movement').toUpperCase()));
    see(col(r, 'Party'), t ? t[1] : 'Other', 'DERIVED');
  }
  const groups = mergeParties([...counts.values()], seed.fixes, seed.names);
  let createdParties = 0;
  let createdAliases = 0;
  if (apply) {
    for (const g of groups) {
      let p = await prisma.partyMaster.findUnique({ where: { partyKey: g.key } });
      if (!p) {
        p = await prisma.partyMaster.create({ data: { name: g.name, partyKey: g.key, partyTypes: g.types, source: `Legacy load ${TODAY} (S1 / S4 / derived)` } });
        createdParties++;
        await log('party_master', p.id, 'ALL_FIELDS', 'NONE (New Record)', { name: g.name, partyKey: g.key, partyTypes: g.types });
      } else {
        const types = [...new Set([...p.partyTypes, ...g.types])].sort();
        if (types.length !== p.partyTypes.length) {
          await prisma.partyMaster.update({ where: { id: p.id }, data: { partyTypes: types } });
          await log('party_master', p.id, 'party_types', p.partyTypes.join(', '), types.join(', '));
        }
      }
      for (const a of g.aliases) {
        const ex = await prisma.partyAlias.findUnique({ where: { alias: a.alias } });
        if (ex) continue;
        await prisma.partyAlias.create({ data: { partyId: p.id, alias: a.alias, sources: a.sources, legacyRows: a.rows } });
        createdAliases++;
      }
    }
    if (createdAliases) await log('party_aliases', 0, 'LEGACY_STEP6 (aliases created)', null, { parties: createdParties, aliases: createdAliases });
  }
  summary.parties = {
    parties: groups.length,
    aliases: groups.reduce((n, g) => n + g.aliases.length, 0),
    multiSpelling: groups.filter((g) => g.aliases.length > 1).map((g) => ({ name: g.name, aliases: g.aliases.map((a) => a.alias) })),
    byType: groups.reduce<Record<string, number>>((m, g) => {
      for (const t of g.types) m[t] = (m[t] ?? 0) + 1;
      return m;
    }, {}),
    createdParties,
    createdAliases,
  };
  console.log(`Step 6 parties: ${groups.length} parties, ${groups.reduce((n, g) => n + g.aliases.length, 0)} spellings (aliases); ${groups.filter((g) => g.aliases.length > 1).length} parties with more than one spelling`);
  for (const g of groups.filter((x) => x.aliases.length > 1)) console.log(`   ${g.name} [${g.types.join(', ')}]: ${g.aliases.map((a) => a.alias).join(' ; ')}`);
}

// ------------------------------------------------------------------ step 7: machines
const codeKey = (c: string) => c.toUpperCase().replace(/[\s\-_.]/g, '');
function opOf(opType: string, name: string): Operation | 'OTHER' {
  const t = `${opType} ${name}`.toUpperCase();
  const map: [RegExp, Operation][] = [
    [/CROP/, 'CROPPING'],
    [/SHEAR/, 'SHEARING'],
    [/NOTCH/, 'NOTCHING'],
    [/PUNCH/, 'PUNCHING'],
    [/BEND/, 'BENDING'],
    [/NUMBER/, 'NUMBERING'],
    [/THREAD/, 'THREADING'],
    [/WELD/, 'WELDING'],
    [/DRILL/, 'DRILLING'],
    [/ANNEAL|ANNAL|ANEL|ANNIL/, 'ANNEALING'],
  ];
  return map.find(([re]) => re.test(t))?.[1] ?? 'OTHER';
}
export function s3Status(v: string) {
  const s = v.trim().toUpperCase();
  if (!s) return 'To confirm';
  if (/^(YES|Y|WORKING)$/.test(s)) return 'Working';
  if (/NOT|^NO$/.test(s)) return 'Not working';
  return v.trim();
}

async function machines(s3: Row[]) {
  const existing = await prisma.machine.findMany();
  const byKey = new Map(existing.map((m) => [codeKey(m.code), m]));
  let matched = 0;
  let added = 0;
  const addedCodes: string[] = [];
  const matchedCodes: string[] = [];
  const maxSort = Math.max(0, ...existing.map((m) => m.sortOrder));
  let sort = maxSort + 10;
  for (const r of s3) {
    const code = col(r, 'EQPT CODE').replace(/\s+/g, ' ').trim();
    if (!code) continue;
    const name = col(r, 'EQPT NAME').replace(/\s+/g, ' ').trim();
    const details = {
      eqptName: name || null,
      eqptCode: code,
      capacity: col(r, 'CAPACITY').replace(/\s+/g, ' ').trim() || null,
      eqptType: col(r, 'TYPE').trim() || null,
      operationType: col(r, 'OPERATION TYPE').trim() || null,
      companyMake: col(r, 'COMPANY MAKE').trim() || null,
      machineStatus: s3Status(col(r, 'MACHINE STATUS')),
      statusReason: col(r, 'REASON OF NOT WORKING').trim() || null,
      statusDate: col(r, 'STATUS DATE').trim() || null,
      lgRowId: BigInt(r.lg_row_id),
    };
    const ex = byKey.get(codeKey(code));
    if (ex) {
      matched++;
      matchedCodes.push(`${code}=${ex.code}`);
      if (apply && ex.lgRowId === null) {
        await prisma.machine.update({ where: { id: ex.id }, data: details });
        await log('machines', ex.id, 'LEGACY_STEP7 (S3 details)', null, { ...details, lgRowId: r.lg_row_id });
      }
      continue;
    }
    added++;
    addedCodes.push(code);
    if (apply) {
      const op = opOf(details.operationType ?? '', name);
      const units = Math.max(1, Math.round(legacyNum(col(r, 'MACHINE QUANTITY')) ?? 1));
      const m = await prisma.machine.create({
        data: {
          code,
          name: (name || code).slice(0, 120),
          operation: op,
          units,
          ratePerHour: 0,
          rateUnit: OP_UNIT[op],
          rateConfirmed: false,
          active: false,
          sortOrder: sort++,
          remarks: `Added from S3 equipment master (legacy load ${TODAY}) – inactive until confirmed (status ${details.machineStatus})`,
          ...details,
        },
      });
      byKey.set(codeKey(code), m);
      await log('machines', m.id, 'ALL_FIELDS', 'NONE (New Record)', { code, name, operation: op, units, active: false, ...details, lgRowId: r.lg_row_id });
    }
  }
  const blank = s3.filter((r) => !col(r, 'MACHINE STATUS').trim()).length;
  summary.machines = { s3Rows: s3.length, before: existing.length, matched, added, total: existing.length + added, toConfirm: blank, matchedCodes, addedCodes };
  console.log(`Step 7 machines: S3 ${s3.length}, matched on code ${matched}, added ${added} (inactive), app total ${existing.length + added}; status blank -> To confirm ${blank}`);
}

// ------------------------------------------------------------------ register link
async function registerLink() {
  const sql = `UPDATE register_lines rl SET lg_row_id = r.id
    FROM lg_row r JOIN lg_source s ON s.id = r.source_id AND s.legacy_table = 'lg_planning_bom',
         register_planning_lots l
    WHERE rl.source = 'REGISTER_2811' AND rl.lg_row_id IS NULL AND l.id = rl.lot_id
      AND r.source_row = rl.sheet_row AND r.vals->>16 = l.planning_no AND coalesce(r.vals->>19, '') = coalesce(rl.bom_sl_no, '')`;
  const candidates = await prisma.$queryRawUnsafe<{ n: number; linked: number }[]>(
    `SELECT count(*)::int AS n, count(rl.lg_row_id)::int AS linked FROM register_lines rl WHERE rl.source = 'REGISTER_2811'`,
  );
  const linked = apply ? await prisma.$executeRawUnsafe(sql) : 0;
  if (apply && linked) await log('register_lines', 0, 'lg_row_id (LEGACY link)', null, { linked });
  const after = await prisma.$queryRawUnsafe<{ n: number; linked: number }[]>(
    `SELECT count(*)::int AS n, count(rl.lg_row_id)::int AS linked FROM register_lines rl WHERE rl.source = 'REGISTER_2811'`,
  );
  summary.registerLink = { lines: candidates[0].n, linkedNow: linked, linkedTotal: after[0].linked, notLinked: after[0].n - after[0].linked };
  console.log(`Register link: ${after[0].n} REGISTER_2811 lines, ${linked} linked now, ${after[0].linked} linked in total`);
}

(async () => {
  const [s1, s2, s3, s4, d8a, d8b, d717, d6, d1516] = await Promise.all([
    view('lg_movement'),
    view('lg_drawing'),
    view('lg_equipment'),
    view('lg_planning_bom'),
    view('lg_derived_8a_rm_section_master'),
    view('lg_derived_8b_item_mark_master'),
    view('lg_derived_7_17_job_worker_balance'),
    view('lg_derived_6_dispatch_register'),
    view('lg_derived_15_16_job_work_register'),
  ]);
  console.log(apply ? 'APPLY – masters from legacy rows' : 'DRY RUN – masters from legacy rows (add --apply)');
  await sections(s1, s4, d8a);
  await items(s1, s4, s2, d8b);
  await parties(s1, s4, d717, d6, d1516);
  await machines(s3);
  await registerLink();
  if (out) fs.writeFileSync(out, JSON.stringify(summary, (k, v) => (typeof v === 'bigint' ? String(v) : v), 2));
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
