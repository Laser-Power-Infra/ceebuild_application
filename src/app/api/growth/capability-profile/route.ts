import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { capabilityPdf } from '@/lib/growth/capabilityPdf';
import { getBrandTemplate, getGrowthSettings } from '@/modules/growth/server/settings';

export const dynamic = 'force-dynamic';

/** Capability profile PDF (Ceebuild only; client names only where reference allowed). GET, signed in. */
export async function GET() {
  const auth = await requireUser(rolesWith('growth.view'));
  if (auth.error) return auth.error;
  const [brand, s, machines, refs] = await Promise.all([
    getBrandTemplate(),
    getGrowthSettings(),
    prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { name: true, operation: true, units: true, capacity: true } }),
    prisma.growthCredential.findMany({ where: { kind: 'REFERENCE', deletedAt: null }, orderBy: { completedOn: 'desc' } }),
  ]);
  const bytes = await capabilityPdf({
    brand: { companyName: brand.companyName, tagline: brand.tagline, phone: brand.phone, email: brand.email, website: brand.website, primaryColor: brand.primaryColor, textColor: brand.textColor },
    machines,
    references: refs.map((r) => ({ client: r.client, referenceAllowed: r.referenceAllowed, state: r.state, project: r.project, mt: r.mt?.toNumber() ?? null, completedOn: r.completedOn?.toISOString().slice(0, 10) ?? null })),
    capacityMtPerMonth: s.capacityMtPerDay ? s.capacityMtPerDay * s.workDaysPerMonth : null,
    banned: s.bannedWords,
  });
  return new Response(Buffer.from(bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="Ceebuild-capability-profile.pdf"' } });
}
