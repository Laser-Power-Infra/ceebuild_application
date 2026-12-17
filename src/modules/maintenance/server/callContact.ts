import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';

// Laser (Arpan, mail 17-12-2026 on call CCPL/0001/2026-27): "the contact person name should be changed to Mr. Soumitra
// Dey - +91 74065 62455" (as on our existing call letters). One-time: the default contact of new inspection calls, and
// the open calls (draft / approved / sent / scheduled) that still name another contact. Logged in edit_logs.
const BY = { id: 0, username: 'system', name: 'Laser mail 17-12-2026 (Arpan) – entered by system for Puja', role: 'Admin' } as AuthUser;
const PERSON = 'Mr. Soumitra Dey';
const MOBILE = '+91 74065 62455';

export async function callContactSoumitra(): Promise<string[]> {
  const out: string[] = [];
  const audit = auditUser(BY);
  const st = await prisma.inspectionSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  if (st.contactPerson !== PERSON || st.contactMobile !== MOBILE) {
    await prisma.inspectionSettings.update({ where: { id: 1 }, data: { contactPerson: PERSON, contactMobile: MOBILE } });
    await prisma.editLog.create({ data: { tableName: 'inspection_settings', recordId: 1, fieldName: 'contact_person / contact_mobile', oldValue: `${st.contactPerson ?? ''} ${st.contactMobile ?? ''}`.trim() || null, newValue: `${PERSON} ${MOBILE}`, ...audit } });
    out.push('default contact = Soumitra Dey');
  }
  const calls = await prisma.inspectionCall.findMany({ where: { status: { in: ['DRAFT', 'APPROVED', 'SENT', 'SCHEDULED'] }, NOT: { contactPerson: PERSON } }, select: { id: true, callNo: true, contactPerson: true, contactMobile: true } });
  for (const c of calls) {
    await prisma.inspectionCall.update({ where: { id: c.id }, data: { contactPerson: PERSON, contactMobile: MOBILE } });
    await prisma.editLog.create({ data: { tableName: 'inspection_calls', recordId: c.id, fieldName: 'contact', oldValue: `${c.contactPerson ?? ''} ${c.contactMobile ?? ''}`.trim() || null, newValue: `${PERSON} ${MOBILE}`, ...audit } });
  }
  out.push(`open calls updated: ${calls.map((c) => c.callNo ?? `#${c.id}`).join(', ') || 'none'}`);
  return out;
}
