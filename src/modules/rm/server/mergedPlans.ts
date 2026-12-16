import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import type { BarPattern, IndentPlan } from '@/lib/planning/cutting';
import { applySupplierRule, capSectionsToMaxBar, type SupplierRule } from '@/lib/planning/indentView';
import { isDraftBomIndent } from '@/lib/drawingCapture/autoRead';
import { RULE_ORDERED_BY } from '@/lib/rm/stockToIndents';
import { mergeSection, type IndentPart, type MergedSection } from '@/lib/rm/mergedPlan';
import { getPlanSettings } from '@/modules/settings/server';
import { cutSettingsOf } from './common';

// Merged plan of all indents whose PO has not gone (rule 260, Puja 16-12-2026): weekly by the scheduler, any time by the
// button. A plan only – indents, stock and orders are not changed; a new plan supersedes the last one.

export interface MergedPlanView { id: number; planNo: string; trigger: string; createdAt: string; by: string | null; beforeKg: number; afterKg: number; beforeBars: number; afterBars: number; sections: MergedSection[]; leftOut: { indentNo: string; why: string }[] }

async function openParts(): Promise<{ parts: Map<string, IndentPart[]>; leftOut: MergedPlanView['leftOut']; ids: number[] }> {
  const rows = await prisma.rmIndent.findMany({ where: { status: { in: ['DRAFT', 'ISSUED'] }, order: { cancelStatus: null } }, orderBy: { id: 'asc' }, include: { lines: true } });
  const received = new Set((await prisma.rmReceiptLot.findMany({ where: { indentLineId: { in: rows.flatMap((r) => r.lines.map((l) => l.id)) } }, select: { indentLineId: true } })).map((l) => l.indentLineId));
  const issued = new Set(rows.filter((r) => r.status === 'ISSUED' && r.kind === 'PRIMARY').map((r) => r.orderId));
  const lastDraft = new Map(rows.filter((r) => r.status === 'DRAFT' && r.kind === 'PRIMARY').map((r) => [r.orderId, r.id]));
  const bom = new Map((await prisma.bomUpload.findMany({ where: { orderId: { in: rows.map((r) => r.orderId) } }, orderBy: { id: 'asc' }, select: { id: true, orderId: true, status: true } })).map((b) => [b.orderId, b]));
  const parts = new Map<string, IndentPart[]>();
  const leftOut: MergedPlanView['leftOut'] = [];
  const ids: number[] = [];
  for (const r of rows) {
    const skip = (why: string) => leftOut.push({ indentNo: r.indentNo, why });
    if (r.status === 'DRAFT') {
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

export async function createMergedPlan(trigger: 'WEEKLY' | 'BUTTON', user: AuthUser): Promise<string> {
  const [{ parts, leftOut, ids }, ps] = await Promise.all([openParts(), getPlanSettings()]);
  if (!parts.size) {
    if (trigger === 'BUTTON') throw new UserError('No indent without a purchase order to club.');
    return 'No indent without a purchase order to club.';
  }
  const rule: SupplierRule = { stepMm: ps.supplierStepMm, maxBarMm: ps.supplierMaxBarMm };
  const settings = cutSettingsOf(ps);
  const max = new Map((await prisma.sectionMaster.findMany({ where: { sectionKey: { in: [...parts.keys()] } }, select: { sectionKey: true, maxBarMm: true } })).map((s) => [s.sectionKey, s.maxBarMm]));
  const sections = [...parts.entries()].map(([key, list]) => {
    const info = capSectionsToMaxBar({ [key]: { label: list[0].sectionLabel, kgPerM: list[0].kgPerM, maxBarMm: max.get(key) ?? null } }, settings.maxCustomMm, rule);
    return mergeSection(list, info[key], settings, (p) => applySupplierRule(p, rule, info));
  }).sort((a, b) => b.savedKg - a.savedKg || a.section.localeCompare(b.section));
  const sum = (f: (s: MergedSection) => number) => Math.round(sections.reduce((t, s) => t + f(s), 0) * 10) / 10;
  const day = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const t = { beforeKg: sum((s) => s.beforeKg), afterKg: sum((s) => s.afterKg), beforeBars: sum((s) => s.beforeBars), afterBars: sum((s) => s.afterBars) };
  const planNo = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(26012016)`;
    const n = (await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM rm_merged_plans WHERE plan_no LIKE ${`MP-${day.replace(/-/g, '').slice(2)}-%`}`)[0].n + 1;
    const no = `MP-${day.replace(/-/g, '').slice(2)}-${n}`;
    await tx.$executeRaw`UPDATE rm_merged_plans SET status = 'SUPERSEDED' WHERE status = 'CURRENT'`;
    const [r] = await tx.$queryRaw<{ id: number }[]>(Prisma.sql`INSERT INTO rm_merged_plans (plan_no, trigger_kind, indent_ids, before_kg, after_kg, before_bars, after_bars, plan, created_by_name)
      VALUES (${no}, ${trigger}, ${ids}, ${t.beforeKg}, ${t.afterKg}, ${t.beforeBars}, ${t.afterBars}, ${JSON.stringify({ sections, leftOut })}::jsonb, ${user.name}) RETURNING id`);
    await tx.editLog.create({ data: { tableName: 'rm_merged_plans', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ planNo: no, trigger, indents: ids.length, ...t }), ...auditUser(user) } });
    return no;
  });
  return `${planNo}: ${ids.length} indents clubbed, ${t.beforeBars} → ${t.afterBars} bars, ${Math.round((t.beforeKg - t.afterKg) * 10) / 10} kg less to buy.`;
}

export async function currentMergedPlan(): Promise<MergedPlanView | null> {
  const [r] = await prisma.$queryRaw<{ id: number; plan_no: string; trigger_kind: string; created_at: Date; created_by_name: string | null; before_kg: number; after_kg: number; before_bars: number; after_bars: number; plan: { sections: MergedSection[]; leftOut: MergedPlanView['leftOut'] } }[]>`
    SELECT id, plan_no, trigger_kind, created_at, created_by_name, before_kg::float AS before_kg, after_kg::float AS after_kg, before_bars, after_bars, plan FROM rm_merged_plans WHERE status = 'CURRENT' ORDER BY id DESC LIMIT 1`.catch(() => []);
  return r ? { id: r.id, planNo: r.plan_no, trigger: r.trigger_kind, createdAt: r.created_at.toISOString(), by: r.created_by_name, beforeKg: r.before_kg, afterKg: r.after_kg, beforeBars: r.before_bars, afterBars: r.after_bars, sections: r.plan.sections, leftOut: r.plan.leftOut } : null;
}
