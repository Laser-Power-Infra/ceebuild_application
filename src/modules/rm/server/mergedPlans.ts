import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import type { BarPattern, IndentPlan } from '@/lib/planning/cutting';
import { applySupplierRule, capSectionsToMaxBar, type SupplierRule } from '@/lib/planning/indentView';
import { isDraftBomIndent } from '@/lib/drawingCapture/autoRead';
import { RULE_ORDERED_BY } from '@/lib/rm/stockToIndents';
import { clubShares, mergeSection, onSupplierLengths, type ClubShare, type IndentPart, type MergedSection } from '@/lib/rm/mergedPlan';
import { getPlanSettings } from '@/modules/settings/server';
import { cutSettingsOf } from './common';

// Merged plan of all indents whose PO has not gone (rule 260, Puja 16-12-2026): weekly by the scheduler, any time by the
// button. Right after the plan, its clubbed indent is made on the issued indents without approval (rule 285, Puja 21-12-2026).

export interface MergedPlanView { id: number; planNo: string; trigger: string; createdAt: string; by: string | null; beforeKg: number; afterKg: number; beforeBars: number; afterBars: number; sections: MergedSection[]; leftOut: { indentNo: string; why: string }[]; club: MergedSection[] }
type Db = typeof prisma | Prisma.TransactionClient;
type Clubbed = { no: string; sectionKey: string; fromOthers: ClubShare['fromOthers'] }[];

/** `issuedOnly` = what a clubbed indent may take: a draft can still change (stock, drawing), so it is not bought from. */
async function openParts(db: Db, issuedOnly = false): Promise<{ parts: Map<string, IndentPart[]>; leftOut: MergedPlanView['leftOut']; ids: number[] }> {
  const rows = await db.rmIndent.findMany({ where: { status: { in: ['DRAFT', 'ISSUED'] }, order: { cancelStatus: null } }, orderBy: { id: 'asc' }, include: { lines: true } });
  const received = new Set((await db.rmReceiptLot.findMany({ where: { indentLineId: { in: rows.flatMap((r) => r.lines.map((l) => l.id)) } }, select: { indentLineId: true } })).map((l) => l.indentLineId));
  const issued = new Set(rows.filter((r) => r.status === 'ISSUED' && r.kind === 'PRIMARY').map((r) => r.orderId));
  const lastDraft = new Map(rows.filter((r) => r.status === 'DRAFT' && r.kind === 'PRIMARY').map((r) => [r.orderId, r.id]));
  const bom = new Map((await db.bomUpload.findMany({ where: { orderId: { in: rows.map((r) => r.orderId) } }, orderBy: { id: 'asc' }, select: { id: true, orderId: true, status: true } })).map((b) => [b.orderId, b]));
  const parts = new Map<string, IndentPart[]>();
  const leftOut: MergedPlanView['leftOut'] = [];
  const ids: number[] = [];
  for (const r of rows) {
    const skip = (why: string) => leftOut.push({ indentNo: r.indentNo, why });
    if (r.status === 'DRAFT') {
      if (issuedOnly) continue;
      // Only the latest draft of an order without an issued indent, made from its ✓ Correct BOM.
      if (r.kind === 'PRIMARY' && (issued.has(r.orderId) || lastDraft.get(r.orderId) !== r.id)) continue;
      const b = bom.get(r.orderId);
      if (b?.status !== 'CORRECT' || b.id !== r.bomUploadId || isDraftBomIndent(r.settings)) {
        skip('BOM not validated, or changed after the draft');
        continue;
      }
    }
    const patterns = ((r.plan as Partial<IndentPlan> | null)?.patterns ?? []) as BarPattern[];
    if (!patterns.length) {
      skip('no bar-wise plan on the indent');
      continue;
    }
    let used = false;
    for (const key of new Set(r.lines.map((l) => l.sectionKey))) {
      const ls = r.lines.filter((l) => l.sectionKey === key);
      const placed = ls.some((l) => l.orderRef || l.orderDate || received.has(l.id) || (l.orderedToKind !== 'NOT_ORDERED' && !!l.orderedByName && !RULE_ORDERED_BY.includes(l.orderedByName.trim())));
      if (placed) {
        skip(`${ls[0].sectionLabel ?? key}: already ordered or received`);
        continue;
      }
      const label = ls[0].sectionLabel ?? key;
      const club = ((r.plan as { clubbed?: Clubbed } | null)?.clubbed ?? []).find((c) => c.sectionKey === key);
      if (club) {
        skip(`${label}: already in clubbed indent ${club.no}`);
        continue;
      }
      if (onSupplierLengths((r.plan as Partial<IndentPlan> | null)?.warnings, label)) {
        skip(`${label}: kept on the bar lengths the supplier has in stock`);
        continue;
      }
      const ps = patterns.filter((p) => p.sectionKey === key && p.lineType !== 'STOCK');
      const kgPerM = ls.find((l) => l.kgPerM)?.kgPerM?.toNumber() ?? null;
      if (!ps.length || !kgPerM) continue;
      parts.set(key, [...(parts.get(key) ?? []), { indentNo: r.indentNo, sectionKey: key, sectionLabel: ls[0].sectionLabel ?? key, kgPerM, patterns: ps }]);
      used = true;
    }
    if (used) ids.push(r.id);
  }
  return { parts, leftOut, ids };
}

async function mergeParts(db: Db, parts: Map<string, IndentPart[]>): Promise<MergedSection[]> {
  const ps = await getPlanSettings();
  const rule: SupplierRule = { stepMm: ps.supplierStepMm, maxBarMm: ps.supplierMaxBarMm };
  const settings = cutSettingsOf(ps);
  const max = new Map((await db.sectionMaster.findMany({ where: { sectionKey: { in: [...parts.keys()] } }, select: { sectionKey: true, maxBarMm: true } })).map((s) => [s.sectionKey, s.maxBarMm]));
  return [...parts.entries()].map(([key, list]) => {
    const info = capSectionsToMaxBar({ [key]: { label: list[0].sectionLabel, kgPerM: list[0].kgPerM, maxBarMm: max.get(key) ?? null } }, settings.maxCustomMm, rule);
    return mergeSection(list, info[key], settings, (p) => applySupplierRule(p, rule, info));
  }).sort((a, b) => b.savedKg - a.savedKg || a.section.localeCompare(b.section));
}

/** Sections a clubbed indent changes: two or more issued indents and steel saved. */
async function clubSections(db: Db): Promise<MergedSection[]> {
  const { parts } = await openParts(db, true);
  const shared = new Map([...parts].filter(([, l]) => l.length > 1));
  return shared.size ? (await mergeParts(db, shared)).filter((s) => s.merged) : [];
}

export async function createMergedPlan(trigger: 'WEEKLY' | 'BUTTON', user: AuthUser): Promise<string> {
  const { parts, leftOut, ids } = await openParts(prisma);
  if (!parts.size) {
    if (trigger === 'BUTTON') throw new UserError('No indent without a purchase order to club.');
    return 'No indent without a purchase order to club.';
  }
  const [sections, club] = await Promise.all([mergeParts(prisma, parts), clubSections(prisma)]);
  const sum = (f: (s: MergedSection) => number) => Math.round(sections.reduce((t, s) => t + f(s), 0) * 10) / 10;
  const day = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const t = { beforeKg: sum((s) => s.beforeKg), afterKg: sum((s) => s.afterKg), beforeBars: sum((s) => s.beforeBars), afterBars: sum((s) => s.afterBars) };
  const planNo = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(26012016)`;
    const n = (await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM rm_merged_plans WHERE plan_no LIKE ${`MP-${day.replace(/-/g, '').slice(2)}-%`}`)[0].n + 1;
    const no = `MP-${day.replace(/-/g, '').slice(2)}-${n}`;
    await tx.$executeRaw`UPDATE rm_merged_plans SET status = 'SUPERSEDED' WHERE status = 'CURRENT'`;
    const [r] = await tx.$queryRaw<{ id: number }[]>(Prisma.sql`INSERT INTO rm_merged_plans (plan_no, trigger_kind, indent_ids, before_kg, after_kg, before_bars, after_bars, plan, created_by_name)
      VALUES (${no}, ${trigger}, ${ids}, ${t.beforeKg}, ${t.afterKg}, ${t.beforeBars}, ${t.afterBars}, ${JSON.stringify({ sections, leftOut, club })}::jsonb, ${user.name}) RETURNING id`);
    await tx.editLog.create({ data: { tableName: 'rm_merged_plans', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ planNo: no, trigger, indents: ids.length, ...t }), ...auditUser(user) } });
    return { no, id: r.id };
  });
  const msg = `${planNo.no}: ${ids.length} indents in the plan, ${t.beforeBars} → ${t.afterBars} bars, ${Math.round((t.beforeKg - t.afterKg) * 10) / 10} kg less to buy.`;
  // Clubbed indent made at once, no Admin approval (Puja 21-12-2026 "approval jrurat ni h", rule 285). Undo stays on the page.
  if (!club.length) return msg;
  try {
    return `${msg} ${await approveClubbedIndent(planNo.id, { ...user, name: `${user.name} (auto)` })}`;
  } catch (e) {
    return `${msg} Clubbed indent not made: ${e instanceof Error ? e.message : String(e)}`;
  }
}

export async function currentMergedPlan(): Promise<MergedPlanView | null> {
  const [r] = await prisma.$queryRaw<{ id: number; plan_no: string; trigger_kind: string; created_at: Date; created_by_name: string | null; before_kg: number; after_kg: number; before_bars: number; after_bars: number; plan: { sections: MergedSection[]; leftOut: MergedPlanView['leftOut']; club?: MergedSection[] } }[]>`
    SELECT id, plan_no, trigger_kind, created_at, created_by_name, before_kg::float AS before_kg, after_kg::float AS after_kg, before_bars, after_bars, plan FROM rm_merged_plans WHERE status = 'CURRENT' ORDER BY id DESC LIMIT 1`.catch(() => []);
  return r ? { id: r.id, planNo: r.plan_no, trigger: r.trigger_kind, createdAt: r.created_at.toISOString(), by: r.created_by_name, beforeKg: r.before_kg, afterKg: r.after_kg, beforeBars: r.before_bars, afterBars: r.after_bars, sections: r.plan.sections, leftOut: r.plan.leftOut, club: r.plan.club ?? [] } : null;
}

export interface ClubbedView { id: number; clubNo: string; at: string; by: string | null; sections: MergedSection[]; planId: number | null }

export async function clubbedIndents(): Promise<ClubbedView[]> {
  const rows = await prisma.$queryRaw<{ id: number; club_no: string; approved_at: Date; approved_by_name: string | null; sections: MergedSection[]; merged_plan_id: number | null }[]>`
    SELECT id, club_no, approved_at, approved_by_name, sections, merged_plan_id FROM rm_clubbed_indents WHERE status = 'APPROVED' ORDER BY id DESC`.catch(() => []);
  return rows.map((r) => ({ id: r.id, clubNo: r.club_no, at: r.approved_at.toISOString(), by: r.approved_by_name, sections: r.sections, planId: r.merged_plan_id }));
}

type LineCopy = Record<string, unknown> & { indentId: number; sectionKey: string };
interface Before { indentId: number; indentNo: string; sectionKey: string; lines: LineCopy[]; patterns: BarPattern[] }
type PlanJson = { patterns?: BarPattern[]; clubbed?: Clubbed };

/** Header totals follow the lines. */
async function totals(tx: Prisma.TransactionClient, indentId: number) {
  const ls = await tx.rmIndentLine.findMany({ where: { indentId, lineType: { not: 'STOCK' } }, select: { bars: true, bufferBars: true, wtKg: true } });
  return { totalBars: ls.reduce((t, l) => t + l.bars + l.bufferBars, 0), totalWtKg: Math.round(ls.reduce((t, l) => t + Number(l.wtKg ?? 0), 0) * 1000) / 1000 };
}

/**
 * Make the clubbed indent (automatic after every merged plan, rule 285; the button stays for Admin): the sections of the plan replace the lines of the issued indents they came from. Each bar is bought on
 * one indent, so PO, receipt and stock keep working per indent; a shared bar names the other indent's pieces.
 */
export async function approveClubbedIndent(planId: number, user: AuthUser): Promise<string> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(26012016)`;
    const [mp] = await tx.$queryRaw<{ status: string; plan: { club?: MergedSection[] } }[]>`SELECT status, plan FROM rm_merged_plans WHERE id = ${planId}`;
    if (!mp || mp.status !== 'CURRENT') throw new UserError('A newer merged plan is there: open it and approve that one.');
    const want = mp.plan.club ?? [];
    if (!want.length) throw new UserError('Nothing to club: no section of two or more issued indents saves steel.');
    const nos = [...new Set(want.flatMap((s) => s.indents))].sort();
    await tx.$queryRaw`SELECT id FROM rm_indents WHERE indent_no IN (${Prisma.join(nos)}) ORDER BY id FOR UPDATE`;
    const sig = (l: MergedSection[]) => JSON.stringify([...l].sort((a, b) => a.sectionKey.localeCompare(b.sectionKey)).map((s) => [s.sectionKey, s.beforeBars, s.afterBars, s.bars.map((b) => [b.home, b.barLengthMm, b.count, b.cuts.map((c) => [c.indentNo, c.markNo, c.lengthMm])])]));
    if (sig(await clubSections(tx)) !== sig(want)) throw new UserError('The indents changed after this plan (order, receipt or a new indent). Press "Create a merged plan now", then approve.');
    const day = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(2, 10).replace(/-/g, '');
    const n = (await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM rm_clubbed_indents WHERE club_no LIKE ${`CL-${day}-%`}`)[0].n + 1;
    const clubNo = `CL-${day}-${n}`;
    const before: Before[] = [];
    const touched = new Set<number>();
    for (const s of want)
      for (const share of clubShares(s)) {
        const ind = await tx.rmIndent.findUniqueOrThrow({ where: { indentNo: share.indentNo }, include: { lines: { where: { sectionKey: s.sectionKey, lineType: { not: 'STOCK' } }, orderBy: { id: 'asc' } } } });
        const plan = (ind.plan ?? {}) as PlanJson;
        const isOld = (p: BarPattern) => p.sectionKey === s.sectionKey && p.lineType !== 'STOCK';
        before.push({ indentId: ind.id, indentNo: ind.indentNo, sectionKey: s.sectionKey, lines: ind.lines as unknown as LineCopy[], patterns: (plan.patterns ?? []).filter(isOld) });
        const t = ind.lines[0];
        const kgm = Number(t.kgPerM);
        const buffer = ind.lines.reduce((a, l) => a + l.bufferBars, 0);
        const shared = [...new Set([...share.patterns.flatMap((p) => p.forOthers.map((c) => c.indentNo)), ...share.fromOthers.map((f) => f.homeIndent)])];
        const note = `Clubbed ${clubNo}${shared.length ? `, bars shared with ${shared.join(', ')}` : ''}${t.orderNote ? `; ${t.orderNote}` : ''}`.slice(0, 500);
        await tx.rmIndentLine.deleteMany({ where: { id: { in: ind.lines.map((l) => l.id) } } });
        await tx.rmIndentLine.createMany({
          data: share.lines.map((l, i) => {
            const bufferBars = i === 0 ? buffer : 0;
            return {
              indentId: ind.id, sectionKey: s.sectionKey, sectionLabel: t.sectionLabel, barLengthMm: l.barLengthMm, lineType: 'STANDARD', forMark: null, piecesPerBar: null,
              bars: l.bars, bufferBars, kgPerM: t.kgPerM, wtKg: Math.round(((l.bars + bufferBars) * l.barLengthMm * kgm)) / 1000,
              orderedToKind: t.orderedToKind, orderedToName: t.orderedToName, orderRate: t.orderRate, orderNote: note, orderedByName: t.orderedByName, orderedAt: t.orderedAt, vendorId: t.vendorId, deliveryDate: t.deliveryDate,
            };
          }),
        });
        const patterns = [...(plan.patterns ?? []).filter((p) => !isOld(p)), ...share.patterns.map((p) => ({ sectionKey: s.sectionKey, sectionLabel: s.section, lineType: 'STANDARD', ...p }))];
        const clubbed = [...(plan.clubbed ?? []), { no: clubNo, sectionKey: s.sectionKey, fromOthers: share.fromOthers }];
        await tx.rmIndent.update({ where: { id: ind.id }, data: { plan: { ...plan, patterns, clubbed } as unknown as Prisma.InputJsonValue, ...(await totals(tx, ind.id)) } });
        touched.add(ind.id);
        await tx.editLog.create({ data: { tableName: 'rm_indents', recordId: ind.id, fieldName: `clubbed ${s.sectionKey}`.slice(0, 100), oldValue: JSON.stringify(ind.lines.map((l) => [l.barLengthMm, l.bars + l.bufferBars])), newValue: JSON.stringify({ clubNo, lines: share.lines.map((l) => [l.barLengthMm, l.bars]), fromOthers: share.fromOthers }), ...auditUser(user) } });
      }
    const [c] = await tx.$queryRaw<{ id: number }[]>`INSERT INTO rm_clubbed_indents (club_no, merged_plan_id, sections, before, approved_by_name) VALUES (${clubNo}, ${planId}, ${JSON.stringify(want)}::jsonb, ${JSON.stringify(before)}::jsonb, ${user.name}) RETURNING id`;
    await tx.editLog.create({ data: { tableName: 'rm_clubbed_indents', recordId: c.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ clubNo, indents: nos, sections: want.map((s) => [s.section, s.beforeBars, s.afterBars, s.savedKg]) }), ...auditUser(user) } });
    return `${clubNo} made: ${want.length} section(s) of ${nos.join(', ')}. Place the PO on the lines of these indents as usual.`;
  }, { timeout: 120_000, maxWait: 10_000 });
}

/** Undo (Admin): the lines come back as they were; refused once a PO is placed or material received on one of them. */
export async function undoClubbedIndent(id: number, user: AuthUser): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const [c] = await tx.$queryRaw<{ club_no: string; status: string; before: Before[] }[]>`SELECT club_no, status, before FROM rm_clubbed_indents WHERE id = ${id} FOR UPDATE`;
    if (!c || c.status !== 'APPROVED') throw new UserError('This clubbed indent is not active.');
    for (const b of c.before) {
      const ind = await tx.rmIndent.findUniqueOrThrow({ where: { id: b.indentId }, include: { lines: { where: { sectionKey: b.sectionKey, lineType: { not: 'STOCK' } } } } });
      const got = await tx.rmReceiptLot.count({ where: { indentLineId: { in: ind.lines.map((l) => l.id) } } });
      const was = b.lines[0] as { orderedByName?: string | null } | undefined;
      if (got || ind.lines.some((l) => l.orderRef || l.orderDate || l.orderedByName !== (was?.orderedByName ?? null))) throw new UserError(`${b.indentNo}: already ordered or received – ${c.club_no} cannot be undone.`);
      await tx.rmIndentLine.deleteMany({ where: { id: { in: ind.lines.map((l) => l.id) } } });
      await tx.rmIndentLine.createMany({ data: b.lines as unknown as Prisma.RmIndentLineCreateManyInput[] });
      const plan = (ind.plan ?? {}) as PlanJson;
      const patterns = [...(plan.patterns ?? []).filter((p) => p.sectionKey !== b.sectionKey || p.lineType === 'STOCK'), ...b.patterns];
      const clubbed = (plan.clubbed ?? []).filter((x) => x.no !== c.club_no || x.sectionKey !== b.sectionKey);
      await tx.rmIndent.update({ where: { id: ind.id }, data: { plan: { ...plan, patterns, clubbed } as unknown as Prisma.InputJsonValue, ...(await totals(tx, ind.id)) } });
    }
    await tx.$executeRaw`UPDATE rm_clubbed_indents SET status = 'UNDONE', undone_by_name = ${user.name}, undone_at = now() WHERE id = ${id}`;
    await tx.editLog.create({ data: { tableName: 'rm_clubbed_indents', recordId: id, fieldName: 'status', oldValue: 'APPROVED', newValue: 'UNDONE', ...auditUser(user) } });
    return `${c.club_no} undone: the indents are as before.`;
  }, { timeout: 120_000, maxWait: 10_000 });
}
