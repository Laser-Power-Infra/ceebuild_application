import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import type { QapTemplateBody } from '@/lib/qap/fill';
import GI_TEMPLATE from '@/lib/qap/templates/stages_gi_structures.json';

type Db = Prisma.TransactionClient | typeof prisma;

export const DEFAULT_TEMPLATE_ID = 'QAP-GI-STRUCTURES';
const SEED = GI_TEMPLATE as unknown as QapTemplateBody;

/**
 * Latest version of a template. The bundled QAP-GI-STRUCTURES v1.0 is inserted on first use (not in
 * the migration: its text has semicolons, which the migration runner splits on).
 */
export async function latestTemplate(db: Db, templateId = DEFAULT_TEMPLATE_ID) {
  const rows = await db.qapTemplate.findMany({ where: { templateId }, select: { id: true, version: true, body: true } });
  rows.sort((a, b) => compareVersions(b.version, a.version));
  // The bundled library is inserted when the DB has no version yet or only older ones (e.g. v1.1,
  // Puja 01-12-2026: steel make "standard makes as per IS 2062"). Existing QAPs keep their version.
  if (templateId === DEFAULT_TEMPLATE_ID && (rows.length === 0 || compareVersions(SEED.template_version, rows[0].version) > 0)) {
    await db.qapTemplate.createMany({
      data: [{ templateId, version: SEED.template_version, body: SEED as unknown as Prisma.InputJsonValue, note: rows.length ? 'Bundled library update' : 'Seed (Puja, M28)' }],
      skipDuplicates: true,
    });
    const again = await db.qapTemplate.findMany({ where: { templateId }, select: { id: true, version: true, body: true } });
    again.sort((a, b) => compareVersions(b.version, a.version));
    return { id: again[0].id, version: again[0].version, body: again[0].body as unknown as QapTemplateBody };
  }
  if (rows.length === 0) throw new UserError(`QAP template ${templateId} not found.`);
  return { id: rows[0].id, version: rows[0].version, body: rows[0].body as unknown as QapTemplateBody };
}

export function compareVersions(a: string, b: string) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

function checkBody(body: unknown): QapTemplateBody {
  const b = (body && typeof body === 'object' ? body : null) as QapTemplateBody | null;
  if (!b || !Array.isArray(b.sections) || !Array.isArray(b.standards) || !Array.isArray(b.general_provisions)) {
    throw new UserError('The template needs standards, sections and general_provisions.');
  }
  for (const s of b.sections) {
    if (!Array.isArray(s.rows)) throw new UserError(`Section ${s.no} has no rows.`);
    for (const r of s.rows) if (!r.sl || typeof r.c !== 'string') throw new UserError(`A row of section ${s.no} has no sl / c code.`);
  }
  return b;
}

/** Admin: save edited wording as a new version (minor + 1). Existing QAPs keep their version. */
export async function saveTemplateVersion(templateId: string, body: unknown, note: string, user: AuthUser) {
  const b = checkBody(body);
  return prisma.$transaction(async (tx) => {
    const cur = await latestTemplate(tx, templateId);
    const [major, minor] = cur.version.split('.').map(Number);
    const version = `${major || 1}.${(minor || 0) + 1}`;
    const row = await tx.qapTemplate.create({
      data: {
        templateId,
        version,
        body: { ...b, template_id: templateId, template_version: version } as unknown as Prisma.InputJsonValue,
        note: note.trim().slice(0, 500) || null,
        createdByName: user.name ?? null,
      },
    });
    await tx.editLog.create({
      data: { tableName: 'qap_templates', recordId: row.id, fieldName: 'version', oldValue: cur.version, newValue: version, ...auditUser(user) },
    });
    return { id: row.id, version };
  });
}
