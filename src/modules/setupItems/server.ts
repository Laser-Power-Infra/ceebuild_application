import 'server-only';
// M-list tracker (Puja 01-12-2026, not_configured_M.json): "Pending setup (M-list)" under Masters & Admin.
// Rows in setup_items (seeded by scripts/setup_items_seed.ts); auto status from DB facts (src/lib/setupItems.ts).
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { SETUP_STATUSES, autoStatus, effectiveStatus, type SetupFacts } from '@/lib/setupItems';
import type { SetupItemView } from './types';

const sql = Prisma.sql;
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

async function one<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}
const n = (v: unknown) => Number(v ?? 0);

/** Counts the auto checks need; any that cannot be read is null (that check is skipped). */
export async function setupFacts(): Promise<SetupFacts> {
  const [src, flags, derived, rules, tally, dl, items, disp, parts, cards, bom] = await Promise.all([
    one(() => prisma.$queryRaw<{ legacy_table: string; rows_loaded: number | null; snapshot_date: string | null }[]>(sql`SELECT legacy_table, rows_loaded, snapshot_date FROM lg_source WHERE status = 'ACTIVE'`)),
    one(() => prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM lg_row_flags WHERE excluded_reason IS NOT NULL`)),
    one(() => prisma.$queryRaw<{ status: string; n: number }[]>(sql`SELECT status, count(*)::int AS n FROM lg_source WHERE source_code = 'DERIVED' GROUP BY status`)),
    one(() => prisma.legacyDiffRule.findMany({ select: { code: true, status: true } })),
    one(() => prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM tl_load_run WHERE dry_run = false`)),
    one(() => prisma.$queryRaw<{ reason: string | null; n: number }[]>(sql`SELECT fail_reason AS reason, count(*)::int AS n FROM legacy_file_downloads WHERE status <> 'OK' GROUP BY fail_reason`)),
    one(() => prisma.itemMaster.count({ where: { status: 'TO_VERIFY' } })),
    one(() => prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM lg_v_dispatch WHERE eff_status = 'PO_TO_BE_UPDATED'`)),
    one(() => prisma.partCode.count()),
    one(() => prisma.productionCard.count()),
    one(() => prisma.bomCheckRun.count()),
  ]);
  const legacyRows: Record<string, number> = {};
  for (const s of src ?? []) legacyRows[s.legacy_table] = n(s.rows_loaded);
  return {
    s4Snapshot: src?.find((s) => s.legacy_table === 'lg_planning_bom')?.snapshot_date ?? null,
    residueExcluded: flags ? n(flags[0]?.n) : null,
    legacyRows,
    derivedActive: derived ? n(derived.find((d) => d.status === 'ACTIVE')?.n) : null,
    derivedExcluded: derived ? n(derived.find((d) => d.status === 'EXCLUDED')?.n) : null,
    diffRuleActive: Object.fromEntries((rules ?? []).map((r) => [r.code, r.status === 'ACTIVE'])),
    tallyRuns: tally ? n(tally[0]?.n) : null,
    downloadsFailed: dl
      ? {
          deleted: n(dl.find((x) => /deleted/i.test(x.reason ?? ''))?.n),
          http500: n(dl.find((x) => x.reason === 'HTTP 500')?.n),
          other: dl.filter((x) => x.reason !== 'HTTP 500' && !/deleted/i.test(x.reason ?? '')).reduce((a, x) => a + n(x.n), 0),
        }
      : null,
    itemsToVerify: items,
    dispatchNoPo: disp ? n(disp[0]?.n) : null,
    partCodes: parts,
    productionCards: cards,
    bomCheckRuns: bom,
  };
}

export async function listSetupItems(): Promise<SetupItemView[]> {
  const [rows, facts] = await Promise.all([prisma.setupItem.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] }), setupFacts()]);
  return rows.map((r) => {
    const auto = r.kind === 'SETUP' ? autoStatus(r.code, facts) : null;
    return {
      id: r.id,
      code: r.code,
      parentCode: r.parentCode,
      kind: r.kind,
      area: r.area,
      title: r.title,
      currentState: r.currentState,
      required: r.required,
      owner: r.owner,
      priority: r.priority,
      storedStatus: r.status,
      statusManual: r.statusManual,
      status: effectiveStatus(r.status, r.statusManual, auto),
      autoStatus: auto?.status ?? null,
      autoNote: auto?.note ?? null,
      targetDate: ymd(r.targetDate),
      requestedOn: ymd(r.requestedOn),
      details: (r.details as Record<string, unknown> | null) ?? null,
      remarks: r.remarks,
      updatedByName: r.updatedByName,
      updatedAt: r.updatedAt.toISOString(),
    };
  });
}

const str = (v: unknown, max: number) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};

/** Edit one item (status set here is "manual" and wins over the auto check; "AUTO" hands it back). */
export async function updateSetupItem(id: number, input: Record<string, unknown>, user: AuthUser) {
  const before = await prisma.setupItem.findUnique({ where: { id } });
  if (!before) throw new UserError('Setup item not found.');
  const data: Prisma.SetupItemUpdateInput = {};
  if ('status' in input) {
    const s = String(input.status ?? '');
    if (s === 'AUTO') {
      data.statusManual = false;
    } else {
      if (!(SETUP_STATUSES as readonly string[]).includes(s)) throw new UserError('Choose a status.');
      data.status = s;
      data.statusManual = true;
    }
  }
  if ('targetDate' in input) {
    const d = str(input.targetDate, 10);
    if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new UserError('Target date must be a date.');
    data.targetDate = d ? new Date(`${d}T00:00:00Z`) : null;
  }
  for (const k of ['owner', 'priority', 'currentState', 'required', 'remarks'] as const) if (k in input) data[k] = str(input[k], k === 'owner' || k === 'priority' ? 120 : 2000);
  data.updatedByName = user.name;
  await prisma.$transaction(async (tx) => {
    await tx.setupItem.update({ where: { id }, data });
    const changed = Object.keys(data).filter((k) => k !== 'updatedByName' && String((before as Record<string, unknown>)[k] ?? '') !== String((data as Record<string, unknown>)[k] ?? ''));
    if (changed.length)
      await tx.editLog.createMany({
        data: changed.map((k) => ({ tableName: 'setup_items', recordId: id, fieldName: k, oldValue: String((before as Record<string, unknown>)[k] ?? ''), newValue: String((data as Record<string, unknown>)[k] ?? ''), ...auditUser(user) })),
      });
  });
}

/** Open data requests (M21 / M22 lines) for the Home cockpit "Follow-ups required" panel. */
export async function openDataRequests() {
  return prisma.setupItem.findMany({
    where: { kind: 'DATA_REQUEST', NOT: { status: { in: ['DONE', 'EXCLUDED'] } } },
    orderBy: [{ sortOrder: 'asc' }],
    select: { id: true, code: true, title: true, owner: true, requestedOn: true, targetDate: true },
  });
}
