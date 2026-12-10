import 'server-only';
import { prisma } from '@/lib/prisma';

/** Names for "Done by" on the inline stage entry: fabrication contractors (party master) and active app users. */
export async function entryPeopleLists(): Promise<{ contractors: { id: number; name: string }[]; employees: string[] }> {
  const [parties, users] = await Promise.all([
    prisma.partyMaster.findMany({ where: { active: true, vendorTypes: { hasSome: ['FAB_CONTRACTOR', 'JOB_WORKER'] } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.user.findMany({ where: { isActive: true }, select: { name: true }, orderBy: { name: 'asc' } }),
  ]);
  return { contractors: parties, employees: [...new Set(users.map((u) => u.name).filter((n): n is string => !!n))] };
}
