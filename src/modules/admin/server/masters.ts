import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { vendorPoAllowed } from '@/lib/admin/assets';
import { d10, isoDate, logEdit, obj, str } from '@/modules/registers/server/parse';
import { getSettings } from './settings';
import { applyDocsGrace } from '@/lib/admin/gstin';
import { gstReasons, vendorCheckMaps } from './vendorChecks';

// Company profile, people (employee) master and vendor approval (spec 7C: "Admin panel is the only place
// for masters: company profile, all masters, employee master, vendor approval master with statutory
// documents (no PO without approval)").

const COMPANY_FIELDS = ['legalName', 'tradeName', 'gstin', 'pan', 'cin', 'udyam', 'iec', 'regAddress', 'factoryAddress', 'phone', 'email', 'website', 'remarks'] as const;

export async function getCompany() {
  const r = await prisma.companyProfile.findUnique({ where: { id: 1 } });
  return Object.fromEntries(COMPANY_FIELDS.map((f) => [f, (r?.[f] as string | null) ?? ''])) as Record<(typeof COMPANY_FIELDS)[number], string>;
}

export async function saveCompany(input: unknown, user: AuthUser) {
  const o = obj(input);
  const before = await prisma.companyProfile.findUnique({ where: { id: 1 } });
  const data: Record<string, string | null> = {};
  for (const f of COMPANY_FIELDS) data[f] = str(o[f], f.includes('ddress') || f === 'remarks' ? 1000 : 200);
  if (data.gstin && !/^[0-9A-Z]{15}$/.test(data.gstin.toUpperCase())) throw new UserError('GSTIN must be 15 characters.');
  if (data.gstin) data.gstin = data.gstin.toUpperCase();
  if (data.pan) data.pan = data.pan.toUpperCase();
  await prisma.$transaction(async (tx) => {
    await tx.companyProfile.upsert({ where: { id: 1 }, create: { id: 1, ...data, updatedByName: user.name }, update: { ...data, updatedByName: user.name } });
    for (const f of COMPANY_FIELDS) {
      const a = (before?.[f] as string | null) ?? null;
      if ((a ?? '') !== (data[f] ?? '')) await logEdit(tx, user, 'company_profile', 1, f, a, data[f]);
    }
  });
}

// ---------- people
export async function listPeople() {
  const [rows, users] = await Promise.all([
    prisma.person.findMany({ where: { deletedAt: null }, orderBy: [{ status: 'asc' }, { name: 'asc' }] }),
    prisma.user.findMany({ select: { id: true, name: true, email: true, isActive: true }, orderBy: { name: 'asc' } }),
  ]);
  const U = new Map(users.map((u) => [u.id, u]));
  const P = new Map(rows.map((p) => [p.id, p.name]));
  return {
    users: users.map((u) => ({ id: u.id, name: u.name, email: u.email, isActive: u.isActive })),
    rows: rows.map((p) => ({
      id: p.id,
      empCode: p.empCode,
      name: p.name,
      designation: p.designation,
      department: p.department,
      mobile: p.mobile,
      email: p.email,
      joinDate: d10(p.joinDate),
      exitDate: d10(p.exitDate),
      status: p.status,
      userId: p.userId,
      userName: p.userId ? U.get(p.userId)?.name ?? null : null,
      userActive: p.userId ? U.get(p.userId)?.isActive ?? null : null,
      reportsToId: p.reportsToId,
      reportsTo: p.reportsToId ? P.get(p.reportsToId) ?? null : null,
      remarks: p.remarks,
    })),
  };
}

const PERSON_FIELDS = ['empCode', 'name', 'designation', 'department', 'mobile', 'email', 'remarks'] as const;

export async function savePerson(input: unknown, user: AuthUser) {
  const o = obj(input);
  const id = Number(o.id) || null;
  const name = str(o.name, 120);
  if (!name) throw new UserError('Give the name.');
  const data: Record<string, unknown> = {};
  for (const f of PERSON_FIELDS) data[f] = f === 'name' ? name : str(o[f], f === 'remarks' ? 1000 : 120);
  if (data.email) data.email = String(data.email).toLowerCase();
  const jd = isoDate(o.joinDate);
  data.joinDate = jd ? new Date(`${jd}T00:00:00Z`) : null;
  data.userId = Number(o.userId) || null;
  data.reportsToId = Number(o.reportsToId) || null;
  if (id && data.reportsToId === id) throw new UserError('A person cannot report to himself.');
  return prisma.$transaction(async (tx) => {
    if (id) {
      const before = await tx.person.findUnique({ where: { id } });
      if (!before || before.deletedAt) throw new UserError('Not found.');
      await tx.person.update({ where: { id }, data });
      for (const f of [...PERSON_FIELDS, 'userId', 'reportsToId'] as const) {
        const a = (before as Record<string, unknown>)[f] ?? null;
        if (String(a ?? '') !== String(data[f] ?? '')) await logEdit(tx, user, 'people', id, f, a, data[f]);
      }
      return id;
    }
    const p = await tx.person.create({ data: data as never });
    await logEdit(tx, user, 'people', p.id, 'ALL_FIELDS', 'NONE (New Record)', data);
    return p.id;
  });
}

export async function deletePerson(id: number, user: AuthUser) {
  await prisma.$transaction(async (tx) => {
    await tx.person.update({ where: { id }, data: { deletedAt: new Date() } });
    await logEdit(tx, user, 'people', id, 'deleted_at', null, 'soft deleted');
  });
}

// ---------- vendor approval
const today = () => new Date().toISOString().slice(0, 10);
const requiredDocs = (s: Record<string, string>) => s.VENDOR_REQUIRED_DOCS.split(/[,\s]+/).filter(Boolean);

export async function listVendorApprovals() {
  const [parties, approvals, docs, s, extra] = await Promise.all([
    prisma.partyMaster.findMany({ where: { OR: [{ vendorCode: { not: null } }, { vendorTypes: { isEmpty: false } }] }, orderBy: { name: 'asc' }, select: { id: true, name: true, vendorCode: true, vendorTypes: true, vendorStatus: true, gstNo: true, panNo: true, state: true } }),
    prisma.vendorApproval.findMany(),
    prisma.vendorComplianceDoc.findMany({ select: { partyId: true, docType: true, validTo: true } }),
    getSettings(),
    vendorCheckMaps(),
  ]);
  const A = new Map(approvals.map((a) => [a.partyId, a]));
  const req = requiredDocs(s);
  const t = today();
  return {
    required: req,
    rows: parties.map((p) => {
      const a = A.get(p.id);
      const pd = docs.filter((d) => d.partyId === p.id).map((d) => ({ docType: d.docType, validTo: d10(d.validTo) }));
      const raw = vendorPoAllowed({ status: a?.status ?? null, validTill: d10(a?.validTill), vendorStatus: p.vendorStatus, gstNo: p.gstNo, panNo: p.panNo, docs: pd }, req, t);
      // r3: GSTIN checksum / portal mismatches block; missing documents wait while the grace runs.
      const gst = extra.gst.get(p.id);
      const graceEndsOn = extra.grace.get(p.id) ?? null;
      const check = applyDocsGrace([...raw.reasons, ...gstReasons(p.gstNo, gst)], graceEndsOn, t);
      return {
        partyId: p.id,
        name: p.name,
        vendorCode: p.vendorCode,
        vendorTypes: p.vendorTypes,
        state: p.state,
        vendorStatus: p.vendorStatus,
        gstNo: p.gstNo,
        status: a?.status ?? 'PENDING',
        validTill: d10(a?.validTill),
        decidedByName: a?.decidedByName ?? null,
        decidedAt: a?.decidedAt?.toISOString() ?? null,
        remarks: a?.remarks ?? null,
        docs: pd,
        poAllowed: check.ok,
        reasons: check.reasons,
        docsPending: check.pending,
        docReasons: raw.reasons.filter((r) => / (missing|expired)$/.test(r)),
        graceEndsOn,
        gst: gst ?? null,
      };
    }),
  };
}

export async function decideVendor(partyId: number, input: unknown, user: AuthUser) {
  const o = obj(input);
  const status = String(o.status ?? '');
  if (!['APPROVED', 'REJECTED', 'SUSPENDED', 'PENDING'].includes(status)) throw new UserError('Choose the decision.');
  const remarks = str(o.remarks, 500);
  if (status !== 'APPROVED' && status !== 'PENDING' && !remarks) throw new UserError('Give the reason.');
  const vt = isoDate(o.validTill);
  if (status === 'APPROVED') {
    const list = await listVendorApprovals();
    const row = list.rows.find((r) => r.partyId === partyId);
    if (!row) throw new UserError('Vendor not found.');
    const docIssues = row.docReasons;
    if (docIssues.length) throw new UserError(`Statutory documents incomplete: ${docIssues.join(', ')}. Upload them on the vendor page first.`);
    const gstIssues = row.reasons.filter((r) => /^GST/.test(r));
    if (gstIssues.length) throw new UserError(`${gstIssues.join('; ')} – correct the vendor master or re-check on the GST portal first.`);
    if (row.gstNo && !row.gst?.portalVerified) throw new UserError('Verify the GSTIN on the GST portal first ("GSTIN check" on this page).');
  }
  const before = await prisma.vendorApproval.findUnique({ where: { partyId } });
  await prisma.$transaction(async (tx) => {
    await tx.vendorApproval.upsert({
      where: { partyId },
      create: { partyId, status, validTill: vt ? new Date(`${vt}T00:00:00Z`) : null, remarks, decidedByName: user.name, decidedAt: new Date() },
      update: { status, validTill: vt ? new Date(`${vt}T00:00:00Z`) : null, remarks, decidedByName: user.name, decidedAt: new Date() },
    });
    await logEdit(tx, user, 'vendor_approvals', partyId, 'status', before?.status ?? null, { status, validTill: vt, remarks });
  });
}

/**
 * "No PO without approval" helper for the purchase module: throws a UserError naming the reasons when a
 * PO / indent order may not be placed on this vendor. Fails open (returns) only when the vendor_approvals
 * table does not exist yet (migration not applied).
 */
export async function assertVendorApprovedForPo(partyId: number): Promise<void> {
  const [p, a, docs, s, extra] = await Promise.all([
    prisma.partyMaster.findUnique({ where: { id: partyId }, select: { name: true, vendorStatus: true, gstNo: true, panNo: true } }),
    prisma.vendorApproval.findUnique({ where: { partyId } }).catch(() => undefined),
    prisma.vendorComplianceDoc.findMany({ where: { partyId }, select: { docType: true, validTo: true } }),
    getSettings(),
    vendorCheckMaps(),
  ]);
  if (a === undefined) return;
  if (!p) throw new UserError('Vendor not found.');
  const raw = vendorPoAllowed({ status: a?.status ?? null, validTill: d10(a?.validTill), vendorStatus: p.vendorStatus, gstNo: p.gstNo, panNo: p.panNo, docs: docs.map((d) => ({ docType: d.docType, validTo: d10(d.validTo) })) }, requiredDocs(s), today());
  const r = applyDocsGrace([...raw.reasons, ...gstReasons(p.gstNo, extra.gst.get(partyId))], extra.grace.get(partyId) ?? null, today());
  if (!r.ok) throw new UserError(`No PO without vendor approval – ${p.name}: ${r.reasons.join('; ')}.`);
}
