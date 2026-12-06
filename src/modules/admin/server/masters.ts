import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { vendorPoAllowed } from '@/lib/admin/assets';
import { Prisma } from '@prisma/client';
import { archiveFile } from '@/lib/s3';
import { d10, isoDate, logEdit, numOf, obj, str } from '@/modules/registers/server/parse';
import { EMPLOYMENT_TYPES, PERSON_LIST_FIELDS, PERSON_TEXT_FIELDS, normalisePhone, parseList, splitForApproval } from '@/lib/admin/people';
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

// ---------- people (employee master: WP3, 02-12-2026 r3 – design reference §3 / 7B)
export async function listPeople() {
  const [rows, users] = await Promise.all([
    prisma.person.findMany({ where: { deletedAt: null }, orderBy: [{ status: 'asc' }, { name: 'asc' }] }),
    prisma.user.findMany({ select: { id: true, name: true, email: true, isActive: true, role: true }, orderBy: { name: 'asc' } }),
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
      confirmationDate: d10(p.confirmationDate),
      exitDate: d10(p.exitDate),
      exitReason: p.exitReason,
      status: p.status,
      userId: p.userId,
      userName: p.userId ? U.get(p.userId)?.name ?? null : null,
      userRole: p.userId ? String(U.get(p.userId)?.role ?? '') || null : null,
      userActive: p.userId ? U.get(p.userId)?.isActive ?? null : null,
      reportsToId: p.reportsToId,
      reportsTo: p.reportsToId ? P.get(p.reportsToId) ?? null : null,
      backupPersonId: p.backupPersonId,
      backup: p.backupPersonId ? P.get(p.backupPersonId) ?? null : null,
      remarks: p.remarks,
      photoKey: p.photoKey,
      location: p.location,
      employmentType: p.employmentType,
      whatsapp: p.whatsapp,
      language: p.language,
      emergencyContactName: p.emergencyContactName,
      emergencyContactPhone: p.emergencyContactPhone,
      shift: p.shift,
      weeklyOff: p.weeklyOff,
      skills: p.skills,
      machinesTrained: p.machinesTrained,
      checksCanSign: p.checksCanSign,
      approvalLimitRs: numOf(p.approvalLimitRs),
      approvalStatus: p.approvalStatus,
      pendingChanges: (p.pendingChanges as Record<string, unknown> | null) ?? null,
      requestedByName: p.requestedByName,
      approvedByName: p.approvedByName,
    })),
  };
}

/** Parse the form into Prisma data (validated). */
function personData(o: Record<string, unknown>, name: string) {
  const data: Record<string, unknown> = {};
  for (const f of PERSON_TEXT_FIELDS) data[f] = f === 'name' ? name : str(o[f], f === 'remarks' ? 1000 : 120);
  if (data.email) data.email = String(data.email).toLowerCase();
  if (data.employmentType && !(EMPLOYMENT_TYPES as readonly string[]).includes(String(data.employmentType))) throw new UserError('Choose the employment type.');
  for (const f of ['mobile', 'whatsapp', 'emergencyContactPhone'] as const) {
    const r = normalisePhone(data[f]);
    if ('error' in r) throw new UserError(r.error);
    data[f] = r.value;
  }
  for (const f of PERSON_LIST_FIELDS) data[f] = parseList(o[f]);
  const jd = isoDate(o.joinDate);
  data.joinDate = jd ? new Date(`${jd}T00:00:00Z`) : null;
  const cd = isoDate(o.confirmationDate);
  data.confirmationDate = cd ? new Date(`${cd}T00:00:00Z`) : null;
  data.userId = Number(o.userId) || null;
  data.reportsToId = Number(o.reportsToId) || null;
  data.backupPersonId = Number(o.backupPersonId) || null;
  const lim = String(o.approvalLimitRs ?? '').replace(/,/g, '').trim();
  if (lim && (!Number.isFinite(Number(lim)) || Number(lim) < 0)) throw new UserError('Approval limit must be a number of Rs.');
  data.approvalLimitRs = lim ? Number(lim) : null;
  return data;
}

const EDIT_FIELDS = [...PERSON_TEXT_FIELDS, ...PERSON_LIST_FIELDS, 'joinDate', 'confirmationDate', 'userId', 'reportsToId', 'backupPersonId', 'approvalLimitRs'] as const;
const showV = (v: unknown) => (v instanceof Date ? d10(v) : Array.isArray(v) ? v.join(', ') : v === null || v === undefined ? '' : String(v));

/**
 * Admin saves apply at once. Others (Satya – people.maintain) save contact / shift / skills directly; a new
 * person, and changes to role / login / authority fields, wait for Puja's approval (approvePersonChanges).
 */
export async function savePerson(input: unknown, user: AuthUser) {
  const o = obj(input);
  const id = Number(o.id) || null;
  const name = str(o.name, 120);
  if (!name) throw new UserError('Give the name.');
  const data = personData(o, name);
  if (id && (data.reportsToId === id || data.backupPersonId === id)) throw new UserError('A person cannot report to or back up himself.');
  const isAdmin = isAdminRole(user.role);
  return prisma.$transaction(async (tx) => {
    if (id) {
      const before = await tx.person.findUnique({ where: { id } });
      if (!before || before.deletedAt) throw new UserError('Not found.');
      const b = { ...before, approvalLimitRs: numOf(before.approvalLimitRs) } as Record<string, unknown>;
      const { direct, held } = splitForApproval(b, data, isAdmin);
      const heldKeys = Object.keys(held);
      const prevHeld = (before.pendingChanges as Record<string, unknown> | null) ?? {};
      await tx.person.update({
        where: { id },
        data: {
          ...direct,
          ...(heldKeys.length ? { pendingChanges: { ...prevHeld, ...Object.fromEntries(Object.entries(held).map(([k, v]) => [k, v instanceof Date ? d10(v) : v])) } as Prisma.InputJsonValue, requestedByName: user.name } : {}),
        },
      });
      for (const f of EDIT_FIELDS) {
        if (!(f in direct)) continue;
        if (showV(b[f]) !== showV(direct[f])) await logEdit(tx, user, 'people', id, f, showV(b[f]) || null, showV(direct[f]) || null);
      }
      if (heldKeys.length) await logEdit(tx, user, 'people', id, 'pending_changes', null, `awaiting Puja: ${heldKeys.join(', ')}`);
      return { id, awaitingApproval: heldKeys };
    }
    const p = await tx.person.create({
      data: { ...(data as { name: string }), approvalStatus: isAdmin ? 'APPROVED' : 'PENDING', requestedByName: user.name, ...(isAdmin ? { approvedByName: user.name, approvedAt: new Date() } : {}) },
    });
    await logEdit(tx, user, 'people', p.id, 'ALL_FIELDS', 'NONE (New Record)', { ...data, approvalStatus: isAdmin ? 'APPROVED' : 'PENDING' });
    return { id: p.id, awaitingApproval: isAdmin ? [] : ['new person'] };
  });
}

/** Admin (Puja): approve or reject a new person / the held role changes. */
export async function approvePersonChanges(id: number, approve: boolean, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin (Puja) approves people / role changes.');
  await prisma.$transaction(async (tx) => {
    const p = await tx.person.findUnique({ where: { id } });
    if (!p || p.deletedAt) throw new UserError('Not found.');
    const held = (p.pendingChanges as Record<string, unknown> | null) ?? {};
    if (p.approvalStatus !== 'PENDING' && !Object.keys(held).length) throw new UserError('Nothing awaiting approval.');
    if (!approve && p.approvalStatus === 'PENDING') {
      await tx.person.update({ where: { id }, data: { deletedAt: new Date(), pendingChanges: Prisma.DbNull, approvedByName: user.name, approvedAt: new Date() } });
      await logEdit(tx, user, 'people', id, 'approval_status', 'PENDING', 'REJECTED (new person removed)');
      return;
    }
    const data: Record<string, unknown> = {};
    if (approve)
      for (const [k, v] of Object.entries(held)) data[k] = (k === 'joinDate' || k === 'confirmationDate') && typeof v === 'string' ? new Date(`${v}T00:00:00Z`) : v;
    await tx.person.update({ where: { id }, data: { ...data, approvalStatus: 'APPROVED', pendingChanges: Prisma.DbNull, approvedByName: user.name, approvedAt: new Date() } });
    for (const [k, v] of Object.entries(held)) await logEdit(tx, user, 'people', id, k, showV((p as Record<string, unknown>)[k]) || null, approve ? showV(v) : `REJECTED: ${showV(v)}`);
    if (p.approvalStatus === 'PENDING') await logEdit(tx, user, 'people', id, 'approval_status', 'PENDING', 'APPROVED');
  });
}

/** Photo to S3 (people/<id>/...), key on the person. */
export async function savePersonPhoto(id: number, file: File, user: AuthUser) {
  if (!file.size) throw new UserError('Choose the photo.');
  if (file.size > 5 * 1024 * 1024) throw new UserError('Photo over 5 MB.');
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new UserError('Photo must be JPG, PNG or WebP.');
  const before = await prisma.person.findUnique({ where: { id } });
  if (!before || before.deletedAt) throw new UserError('Not found.');
  const key = await archiveFile(`people/${id}`, file.name, Buffer.from(await file.arrayBuffer()), file.type);
  if (!key) throw new UserError('File storage (S3) is not configured – the photo was not saved.');
  await prisma.$transaction(async (tx) => {
    await tx.person.update({ where: { id }, data: { photoKey: key } });
    await logEdit(tx, user, 'people', id, 'photo_key', before.photoKey, key);
  });
  return key;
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
