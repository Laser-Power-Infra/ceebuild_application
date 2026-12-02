import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { fetchFacet, fetchPage, plain, type TableSpec } from '@/lib/serverTable';
import type { TablePage, TableQuery } from '@/components/data-table/types';
import { RULES, DIFF_STATUSES } from '@/lib/legacy/rules';
import { itemKey, planningMark } from '@/lib/legacy/masters';
import { keyStandard, legacySection, legacyNum } from '@/lib/legacy/sectionWeights';
import { d1Movement, d1Planning, d2, d3, d5, d6, d7, d8, d9, d14, d17, d18, d21, d22, d23, d24, parseLegacyDate, stageSums, type DiffRow, type IndentSheetLine, type MoveRow, type PlanLine, type StdItem } from '@/lib/legacy/diffRules';
import { openingBalanceDecision } from '@/lib/legacy/history';
import type { DiffViewRow, SourceCountRow } from '../types';

const sql = Prisma.sql;

// ------------------------------------------------------------------ rule catalogue

/** Insert the D1–D29 / X1–X3 catalogue rows that are missing (existing thresholds are never reset). */
export async function seedRules() {
  await prisma.legacyDiffRule.createMany({
    data: RULES.map((r, i) => ({
      code: r.code,
      title: r.title,
      oldValue: r.oldValue,
      newLogic: r.newLogic,
      flagWhen: r.flagWhen,
      thresholdPct: r.thresholdPct ?? null,
      thresholdDays: r.thresholdDays ?? null,
      status: r.status,
      needs: r.needs ?? null,
      sortOrder: i + 1,
    })),
    skipDuplicates: true,
  });
}

// ------------------------------------------------------------------ inputs

type ViewRow = Record<string, string | null> & { lg_row_id: bigint | number; source_row: number };
async function view(table: string): Promise<ViewRow[]> {
  // EXCLUDED sources (Puja's derived workbook, 01-12-2026) feed no rule. The view itself also hides them and
  // the excluded rows (lg_row_flags); the explicit check keeps that true if a view is ever rebuilt by hand.
  const [src] = await prisma.$queryRaw<{ status: string }[]>(sql`SELECT status FROM lg_source WHERE legacy_table = ${table}`);
  if (!src || src.status !== 'ACTIVE') return [];
  return prisma.$queryRawUnsafe<ViewRow[]>(`SELECT * FROM "${table}" ORDER BY source_row`);
}
const s = (r: ViewRow, k: string) => String(r[k] ?? '');

/** Compute every ACTIVE rule from the legacy rows and the masters, and save the differences. */
export async function runDifferences(runBy: string) {
  await seedRules();
  const rules = new Map((await prisma.legacyDiffRule.findMany()).map((r) => [r.code, r]));
  const pct = (code: string, dflt: number) => (rules.get(code)?.thresholdPct != null ? Number(rules.get(code)!.thresholdPct) : dflt);
  const days = (code: string, dflt: number) => rules.get(code)?.thresholdDays ?? dflt;

  const [s1, s4, d717, d8a] = await Promise.all([
    view('lg_movement'),
    view('lg_planning_bom'),
    view('lg_derived_7_17_job_worker_balance'),
    view('lg_derived_8a_rm_section_master'),
  ]);
  const itemRows = await prisma.$queryRaw<{ item_key: string; item_code: string; std_unit_wt_kg: Prisma.Decimal | null }[]>(sql`SELECT item_key, item_code, std_unit_wt_kg FROM item_master_std`);
  const items = new Map<string, StdItem>(itemRows.map((i) => [i.item_key, { code: i.item_code, stdUnitWt: i.std_unit_wt_kg === null ? null : Number(i.std_unit_wt_kg) }]));
  const sections = await prisma.sectionMaster.findMany();
  const kgm = new Map(sections.filter((x) => Number(x.kgPerM) > 0).map((x) => [x.sectionKey, Number(x.kgPerM)]));
  const aliases = await prisma.partyAlias.findMany({ include: { party: { select: { name: true } } } });
  const aliasMap = new Map(aliases.map((a) => [a.alias.toUpperCase(), a.party.name]));
  const partyOf = (name: string) => aliasMap.get(name.replace(/\s+/g, ' ').trim().toUpperCase()) ?? name.trim();

  const moves: MoveRow[] = s1.map((r) => {
    const ls = legacySection(s(r, 'RM TYPE'), s(r, 'SECTION'));
    return {
      lgRowId: Number(r.lg_row_id),
      id: s(r, 'ID'),
      itemKey: itemKey(s(r, 'MARK NO'), ls?.key ?? s(r, 'SECTION'), s(r, 'LENGTH')),
      avgWt: legacyNum(s(r, 'AVERAGE Wt Per Unit')),
      avgWtRaw: s(r, 'AVERAGE Wt Per Unit'),
      qty: legacyNum(s(r, 'QTY')) ?? 0,
      kg: legacyNum(s(r, 'OUT WEIGHT')) ?? 0,
      purpose: s(r, 'CEEBUILD MATERIAL OUT ENTRY_material_out_purpose'),
      party: s(r, 'Party Name').trim(),
      date: parseLegacyDate(s(r, 'OUT DATE')),
      planKey: s(r, 'PLANNING_BOM SLNO').trim(),
      partyPo: s(r, 'PARTY PO NO'),
    };
  });
  // Repeated planning lines (lg_row_flags.duplicate_of) are not lines of their own: requirement counted once.
  const dupOf = new Map((await prisma.$queryRaw<{ id: bigint; kept: bigint }[]>(sql`SELECT lg_row_id AS id, duplicate_of AS kept FROM lg_row_flags WHERE duplicate_of IS NOT NULL`)).map((r) => [Number(r.id), Number(r.kept)]));
  const dupRows = new Set(dupOf.keys());
  // Movements booked on a repeated line's key (planning@BOM SL NO) count on the kept line.
  const keyOfRow = new Map(s4.map((r) => [Number(r.lg_row_id), `${s(r, 'PLANING NO').trim()}@${s(r, 'BOM SLNO').trim()}`]));
  const keptKey = new Map([...dupOf].map(([d, k]) => [keyOfRow.get(d) ?? '', keyOfRow.get(k) ?? '']));
  for (const m of moves) if (keptKey.has(m.planKey)) m.planKey = keptKey.get(m.planKey)!;
  const lines: PlanLine[] = s4
    .filter((r) => s(r, 'PLANING NO').trim() && !dupRows.has(Number(r.lg_row_id)))
    .map((r) => {
      const ls = legacySection(s(r, 'RM TYPE'), s(r, 'Section'));
      const cells: Record<string, string> = {};
      for (const [k, v] of Object.entries(r)) if (typeof v === 'string') cells[k] = v;
      return {
        lgRowId: Number(r.lg_row_id),
        row: Number(r.source_row),
        key: `${s(r, 'PLANING NO').trim()}@${s(r, 'BOM SLNO').trim()}`,
        itemKey: itemKey(planningMark(s(r, 'Drg Mark No')), ls?.key ?? s(r, 'Section'), s(r, 'Length mm')),
        sectionKey: ls?.key ?? null,
        partyPo: s(r, 'PARTY PO NO').trim(),
        reqNos: legacyNum(s(r, 'PRODUCTION REQUIREMENT_QTY_NOS')),
        cells,
      };
    });
  const planPo = new Map(lines.map((l) => [l.key, l.partyPo]));
  const sums = stageSums(moves);
  const s1AsOf = moves.reduce<string>((m, x) => (x.date && x.date > m ? x.date : m), '');
  const s4Src = await prisma.lgSource.findUnique({ where: { legacyTable: 'lg_planning_bom' } });
  const s4AsOf = parseLegacyDate(s4Src?.snapshotDate?.slice(0, 10) ?? '') ?? new Date().toISOString().slice(0, 10);
  const zinc = await prisma.costRate.findFirst({ where: { kind: 'ZINC_PCT', subject: 'DEFAULT' }, orderBy: { effectiveFrom: 'desc' } });
  const zincPct = zinc ? Number(zinc.value) : 0;
  const legacyBal = new Map<string, string>();
  for (const r of d717) {
    const proc = s(r, 'Process').toUpperCase();
    const party = s(r, 'Party') === '(party not entered)' ? '(party not entered)' : partyOf(s(r, 'Party'));
    legacyBal.set(`${proc}|${party}`, s(r, 'Balance kg'));
  }

  const out: DiffRow[] = [];
  const active = (c: string) => rules.get(c)?.status === 'ACTIVE';
  if (active('D1')) out.push(...d1Movement(moves, items, pct('D1', 8)), ...d1Planning(lines, items, pct('D1', 8)));
  if (active('D2')) out.push(...d2(lines, kgm));
  if (active('D3')) out.push(...d3(lines, items, pct('D3', 2)));
  if (active('D5')) out.push(...d5(lines, pct('D5', 2)));
  if (active('D6')) {
    out.push(...d6(moves, partyOf, s1AsOf, days('D6', 60), legacyBal));
    // Mark-wise opening balance (derived tab 17, 20-11-2026): negative lines are not loaded as opening balance.
    for (const r of await view('lg_derived_17_balance_mark_wise')) {
      const pcs = legacyNum(s(r, 'Balance pcs'));
      const kg = legacyNum(s(r, 'Balance kg'));
      const dec = openingBalanceDecision(pcs, kg);
      if (dec.load || !/Negative/.test(dec.reason)) continue;
      out.push({ rule: 'D6', lgRowId: Number(r.lg_row_id), sourceCode: 'DERIVED', entity: 'jw_balance_mark', entityKey: `${s(r, 'Process')}|${partyOf(s(r, 'Party'))}|${s(r, 'Planning no')}|${s(r, 'Mark no')}|row ${r.source_row}`, field: 'mark-wise balance 20-11-2026', oldValue: `${pcs} pcs / ${kg === null ? '' : Math.round(kg * 100) / 100} kg`, newValue: 'not loaded as opening balance', diff: 'negative – more received back than sent, check physically', diffPct: null, refRows: 1, details: { po: s(r, 'Party PO no'), section: s(r, 'Section'), length: s(r, 'Length (mm)') } });
    }
  }
  if (active('D7')) out.push(...d7(lines, sums));
  if (active('D8')) {
    // Dispatch status from the step 13 load (lg_dispatch): matched order or "PO to be updated".
    const dl = await prisma.$queryRaw<{ lg_row_id: bigint; status: string; label: string | null }[]>(sql`SELECT d.lg_row_id, d.eff_status AS status, o.label FROM lg_v_dispatch d LEFT JOIN lg_order o ON o.id = d.eff_lg_order_id`).catch(() => []);
    const dmap = new Map(dl.map((x) => [Number(x.lg_row_id), x]));
    out.push(...d8(moves, planPo).map((d) => ({ ...d, details: { ...d.details, dispatchStatus: dmap.get(d.lgRowId ?? 0)?.status ?? null, order: dmap.get(d.lgRowId ?? 0)?.label ?? null } })));
  }
  if (active('D9')) {
    const parties = await prisma.partyMaster.findMany({ include: { aliases: true } });
    out.push(...d9(parties.map((p) => ({ name: p.name, aliases: p.aliases.map((a) => ({ alias: a.alias, rows: a.legacyRows, sources: a.sources })) }))));
  }
  if (active('D12')) {
    const noDrg = await prisma.itemMaster.findMany({ where: { hasDrawing: false }, select: { itemCode: true, markNo: true, lgRowId: true, links: { select: { lgRowId: true } } } });
    for (const i of noDrg)
      out.push({ rule: 'D12', lgRowId: i.lgRowId === null ? null : Number(i.lgRowId), sourceCode: 'S2', entity: 'item', entityKey: `${i.itemCode} ${i.markNo}`, field: 'drawing (S2 register)', oldValue: 'no drawing for this mark in S2', newValue: null, diff: 'no drawing', diffPct: null, refRows: i.links.length });
  }
  if (active('D14')) out.push(...d14(lines, sums));
  if (active('D17') || active('D18')) {
    // M03 (02-12-2026): S5 RM indent sheet – domestic and export tabs, loaded as-is.
    const ind: IndentSheetLine[] = [];
    for (const [table, c] of [
      ['lg_indent_domestic', { type: 'RM TYPE', sec: 'SECTION', len: 'RM ORDER LENGTH_MM', nos: 'RM ORDER QTY(NOS)', kgm: 'RM UNIT WEIGHT/MTR (KG)', kg: 'RM ORDER QTY(KG)' }],
      ['lg_indent_export', { type: 'RM NAME', sec: 'Section', len: 'RM ORDER LENGTH', nos: 'RM ORDER QTY(NOS)', kgm: 'RM UNIT WEIGHT/MTR (KG)', kg: 'RM ORDER QTY(N)KG' }],
    ] as const) {
      for (const r of await view(table)) {
        const ls = legacySection(s(r, c.type), s(r, c.sec));
        if (!ls?.rawMaterial) continue;
        ind.push({ lgRowId: Number(r.lg_row_id), row: Number(r.source_row), sourceTab: table, indentNo: s(r, 'INDENT NO').trim(), sectionKey: ls.key, sectionLabel: ls.label, lengthMm: legacyNum(s(r, c.len)), nos: legacyNum(s(r, c.nos)), kgmRaw: s(r, c.kgm), kgRaw: s(r, c.kg) });
      }
    }
    if (active('D17')) out.push(...d17(ind, kgm, pct('D17', 2)));
    if (active('D18')) out.push(...d18(ind, kgm, pct('D18', 2)));
  }
  if (active('D21')) out.push(...d21(lines));
  if (active('D22')) out.push(...d22(lines, s4AsOf));
  if (active('D23')) out.push(...d23(lines, sums));
  if (active('D24')) out.push(...d24(lines, items, zincPct, pct('D24', 2)));
  if (active('X1')) {
    const machines = await prisma.machine.findMany({ where: { lgRowId: { not: null } } });
    for (const m of machines) {
      const st = m.machineStatus ?? 'To confirm';
      // Machines added from S3 stay inactive until confirmed: not a conflict.
      const conflict = !/Added from S3/.test(m.remarks ?? '') && (st === 'Working') !== m.active;
      if (!conflict) continue;
      out.push({ rule: 'X1', lgRowId: Number(m.lgRowId), sourceCode: 'S3', entity: 'machine', entityKey: m.code, field: 'status', oldValue: `${st}${m.statusReason ? ` (${m.statusReason})` : ''}`, newValue: m.active ? 'Active in app' : 'Inactive in app', diff: 'S3 status differs from the app', diffPct: null, refRows: 1, details: { remarks: m.remarks } });
    }
  }
  if (active('X2')) {
    const derived = new Map<string, number>();
    for (const r of d8a) {
      const ls = legacySection(s(r, 'RM type'), s(r, 'Section'));
      const v = legacyNum(s(r, 'Std kg/m'));
      if (ls?.rawMaterial && v) derived.set(ls.key, ls.formulaKgm ?? v);
    }
    for (const x of sections) {
      if (!x.isRawMaterial) continue;
      const std = keyStandard(x.sectionKey)?.formulaKgm ?? derived.get(x.sectionKey) ?? null;
      const cur = Number(x.kgPerM);
      if (std === null || !cur) continue;
      const p = Math.round(((cur - std) / std) * 10000) / 100;
      if (Math.abs(p) <= pct('X2', 0.1)) continue;
      out.push({ rule: 'X2', lgRowId: x.lgRowId === null ? null : Number(x.lgRowId), sourceCode: 'MASTER', entity: 'section', entityKey: x.sectionKey, field: 'kg/m', oldValue: String(cur), newValue: String(std), diff: `${p > 0 ? '+' : ''}${p}%`, diffPct: p, refRows: 1, details: { basis: x.stdBasis, source: x.source } });
    }
  }
  // X3 compared the item master with the codes proposed in the derived workbook (tab 8b): no rule while
  // that source is EXCLUDED.
  const derivedActive = (await prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM lg_source WHERE source_code = 'DERIVED' AND status = 'ACTIVE'`))[0]?.n > 0;
  if (active('X3') && derivedActive) {
    const merged = await prisma.itemMaster.findMany({ where: { NOT: { altCodes: { isEmpty: true } } }, select: { itemCode: true, altCodes: true, descriptions: true, itemKey: true, lgRowId: true } });
    for (const i of merged)
      out.push({ rule: 'X3', lgRowId: i.lgRowId === null ? null : Number(i.lgRowId), sourceCode: 'DERIVED', entity: 'item', entityKey: i.itemCode, field: 'proposed codes (8b)', oldValue: [i.itemCode, ...i.altCodes].join(', '), newValue: i.itemCode, diff: `${i.altCodes.length + 1} codes for key ${i.itemKey}`, diffPct: null, refRows: i.altCodes.length + 1, details: { descriptions: i.descriptions } });
  }

  // Save: re-found rows are updated (review kept), rows no longer found go inactive, nothing is deleted.
  const ruleCodes = [...rules.values()].filter((r) => r.status === 'ACTIVE').map((r) => r.code);
  const seen = new Set<string>();
  const uniq = out.filter((d) => {
    const k = `${d.rule}\u0000${d.entity}\u0000${d.entityKey}\u0000${d.field}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  await prisma.$transaction(
    async (tx) => {
      await tx.legacyDifference.updateMany({ where: { ruleCode: { in: ruleCodes } }, data: { active: false } });
      for (let i = 0; i < uniq.length; i += 1000) {
        const part = uniq.slice(i, i + 1000).map((d) => ({
          rule_code: d.rule,
          lg_row_id: d.lgRowId,
          source_code: d.sourceCode,
          entity: d.entity,
          entity_key: d.entityKey.slice(0, 500),
          field: d.field.slice(0, 300),
          old_value: d.oldValue,
          new_value: d.newValue,
          diff: d.diff,
          diff_pct: d.diffPct !== null && Number.isFinite(d.diffPct) ? Math.max(-9e9, Math.min(9e9, d.diffPct)) : null,
          ref_rows: d.refRows,
          details: d.details ?? null,
        }));
        await tx.$executeRaw`
          INSERT INTO legacy_differences (rule_code, lg_row_id, source_code, entity, entity_key, field, old_value, new_value, diff, diff_pct, ref_rows, details)
          SELECT x.rule_code, x.lg_row_id, x.source_code, x.entity, x.entity_key, x.field, x.old_value, x.new_value, x.diff, x.diff_pct, x.ref_rows, x.details
          FROM jsonb_to_recordset(${JSON.stringify(part)}::jsonb) AS x(rule_code text, lg_row_id bigint, source_code text, entity text, entity_key text, field text, old_value text, new_value text, diff text, diff_pct numeric, ref_rows int, details jsonb)
          ON CONFLICT (rule_code, entity, entity_key, field) DO UPDATE SET
            lg_row_id = EXCLUDED.lg_row_id, source_code = EXCLUDED.source_code, old_value = EXCLUDED.old_value, new_value = EXCLUDED.new_value,
            diff = EXCLUDED.diff, diff_pct = EXCLUDED.diff_pct, ref_rows = EXCLUDED.ref_rows, details = EXCLUDED.details, active = true, last_seen = now()`;
      }
      const counts = new Map<string, number>();
      for (const d of uniq) counts.set(d.rule, (counts.get(d.rule) ?? 0) + 1);
      for (const code of ruleCodes) await tx.legacyDiffRule.update({ where: { code }, data: { lastRunAt: new Date(), lastCount: counts.get(code) ?? 0 } });
      await tx.editLog.create({ data: { tableName: 'legacy_differences', recordId: 0, fieldName: 'RUN', oldValue: null, newValue: JSON.stringify({ runBy, total: uniq.length, byRule: Object.fromEntries(counts), s1AsOf, s4AsOf, zincPct }), userName: runBy } });
    },
    { timeout: 300_000, maxWait: 20_000 },
  );
  const byRule = Object.fromEntries(ruleCodes.map((c) => [c, uniq.filter((d) => d.rule === c).length]));
  return { total: uniq.length, byRule, s1AsOf, s4AsOf, zincPct };
}

// ------------------------------------------------------------------ screens

const DIFF_SPEC: TableSpec = {
  from: sql`legacy_differences d JOIN legacy_diff_rules r ON r.code = d.rule_code LEFT JOIN lg_row lr ON lr.id = d.lg_row_id LEFT JOIN lg_source ls ON ls.id = lr.source_id`,
  scope: sql`d.active`,
  fallbackOrder: sql`r.sort_order ASC, d.id ASC`,
  fields: {
    id: { text: sql`d.id::text`, raw: sql`d.id`, kind: 'number', searchable: false },
    ruleCode: { text: sql`d.rule_code`, kind: 'text' },
    ruleTitle: { text: sql`r.title`, kind: 'text' },
    entity: { text: sql`d.entity`, kind: 'text' },
    entityKey: { text: sql`d.entity_key`, kind: 'text' },
    field: { text: sql`d.field`, kind: 'text' },
    oldValue: { text: sql`d.old_value`, kind: 'text' },
    newValue: { text: sql`d.new_value`, kind: 'text' },
    diff: { text: sql`d.diff`, kind: 'text' },
    diffPct: { text: sql`d.diff_pct::text`, raw: sql`d.diff_pct`, kind: 'number', searchable: false },
    refRows: { text: sql`d.ref_rows::text`, raw: sql`d.ref_rows`, kind: 'number', searchable: false },
    source: { text: sql`coalesce(ls.legacy_table || ' row ' || lr.source_row, d.source_code)`, kind: 'text' },
    status: { text: sql`d.status`, kind: 'text' },
    remarks: { text: sql`d.remarks`, kind: 'text' },
    reviewedBy: { text: sql`(d.reviewed_by || ' ' || to_char(d.reviewed_at AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI'))`, kind: 'text' },
  },
};

export async function listDifferences(query: TableQuery): Promise<TablePage<DiffViewRow>> {
  const { rows, agg } = await fetchPage<DiffViewRow, { total: number }>(DIFF_SPEC, query, sql`count(*)::int AS total`);
  return { rows: plain(rows), total: agg.total };
}
export const listDifferencesFacet = (key: string, query: TableQuery) => fetchFacet(DIFF_SPEC, key, query);

/** Status / remarks of one difference (Admin). The legacy value itself is never changed. */
export async function updateDifference(id: number, field: string, value: string, user: AuthUser) {
  if (field !== 'status' && field !== 'remarks') throw new UserError('Only status and remarks can be changed.');
  const v = value.trim();
  if (field === 'status' && !(DIFF_STATUSES as readonly string[]).includes(v)) throw new UserError('Status must be open, accepted or corrected.');
  return prisma.$transaction(async (tx) => {
    const row = await tx.legacyDifference.findUnique({ where: { id: BigInt(id) } });
    if (!row) throw new UserError('Difference not found.');
    if (field === 'status' && v !== 'open' && !(row.remarks ?? '').trim()) throw new UserError('Give remarks first (why it is accepted / what was corrected).');
    const data = field === 'status' ? { status: v } : { remarks: v.slice(0, 1000) || null };
    await tx.legacyDifference.update({ where: { id: row.id }, data: { ...data, reviewedBy: user.name, reviewedAt: new Date() } });
    await tx.editLog.create({ data: { tableName: 'legacy_differences', recordId: id, fieldName: field, oldValue: field === 'status' ? row.status : row.remarks, newValue: v, ...auditUser(user) } });
    return { id };
  });
}

/** Per-source count report: rows in file vs loaded, blank rows, exceptions with reason. */
export async function sourceCounts(): Promise<SourceCountRow[]> {
  const rows = await prisma.lgSource.findMany({ orderBy: { id: 'asc' } });
  return rows.map((r) => ({
    id: r.id,
    sourceCode: r.sourceCode,
    sourceFile: r.sourceFile,
    sourceTab: r.sourceTab,
    legacyTable: r.legacyTable,
    snapshotDate: r.snapshotDate,
    rowsInFile: r.rowsInFile,
    rowsLoaded: r.rowsLoaded,
    blankRows: r.blankRows,
    columns: Array.isArray(r.columns) ? r.columns.length : 0,
    exceptions: (r.exceptions as { reason: string; count: number }[]).map((e) => ({ reason: e.reason, count: e.count })),
    lastRunOn: r.lastRunOn.toISOString(),
    status: r.status,
    statusReason: r.statusReason,
  }));
}

export async function ruleSummary() {
  const rules = await prisma.legacyDiffRule.findMany({ orderBy: { sortOrder: 'asc' } });
  const counts = await prisma.$queryRaw<{ rule_code: string; status: string; n: number }[]>(sql`SELECT rule_code, status, count(*)::int AS n FROM legacy_differences WHERE active GROUP BY 1, 2`);
  // Extra sources mapped to a rule (S11 Power BI pages): "pending source S11" until data exists.
  const feeds = await prisma.legacyRuleSource.findMany({ orderBy: { page: 'asc' } });
  const feedNote = (code: string) => {
    const f = feeds.filter((x) => x.ruleCode === code);
    if (!f.length) return '';
    const src = f[0].sourceCode;
    const loaded = f.filter((x) => x.status === 'DATA_LOADED');
    return `${src}: ${f.map((x) => x.page + (x.sourceTable && x.sourceTable !== x.page ? ` (${x.sourceTable})` : '')).join(', ')} – ${loaded.length ? `data loaded for ${loaded.length} of ${f.length}` : `pending source ${src}`}`;
  };
  return rules.map((r) => {
    const by = (st: string) => counts.find((c) => c.rule_code === r.code && c.status === st)?.n ?? 0;
    const feed = feedNote(r.code);
    return {
      code: r.code,
      title: r.title,
      flagWhen: r.flagWhen,
      status: r.status,
      needs: [r.needs, feed].filter(Boolean).join(' · ') || null,
      thresholdPct: r.thresholdPct === null ? null : Number(r.thresholdPct),
      thresholdDays: r.thresholdDays,
      lastRunAt: r.lastRunAt?.toISOString() ?? null,
      open: by('open'),
      accepted: by('accepted'),
      corrected: by('corrected'),
    };
  });
}

/** Masters built from the legacy rows (counts for the screen / report). */
export async function masterCounts() {
  const [items, parties, aliases, machines, sections] = await Promise.all([
    prisma.itemMaster.groupBy({ by: ['status'], _count: true }),
    prisma.partyMaster.count(),
    prisma.partyAlias.count(),
    prisma.machine.groupBy({ by: ['machineStatus'], _count: true }),
    prisma.sectionMaster.groupBy({ by: ['isRawMaterial', 'kgLocked'], _count: true }),
  ]);
  return {
    items: Object.fromEntries(items.map((i) => [i.status, i._count])),
    parties,
    aliases,
    machines: Object.fromEntries(machines.map((m) => [m.machineStatus ?? 'not in S3', m._count])),
    sections: sections.map((x) => ({ rawMaterial: x.isRawMaterial, locked: x.kgLocked, n: x._count })),
  };
}

