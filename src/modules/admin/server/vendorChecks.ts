import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { addDays, checkGstin, gstinMismatches, holdReason } from '@/lib/admin/gstin';
import { d10, logEdit, obj, str } from '@/modules/registers/server/parse';
import { getSettings, numSetting } from './settings';

// Vendor approval extras (Puja admin mail §4, GAPS WP8): GSTIN format + checksum, manual "verified on the
// GST portal" step with the portal print / screenshot uploaded (no portal API call from the app),
// mismatches flagged; "documents pending" grace for existing vendors (admin_settings
// VENDOR_DOCS_GRACE_DAYS, 30); expired documents → vendor on hold.

const today = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

export interface VendorGstState {
  /** Latest check: verified on portal, mismatches. */
  portalVerified: boolean;
  mismatches: string[];
  checkedOn: string | null;
  checkedBy: string | null;
  hasFile: boolean;
}

/** Grace end + latest GST check per vendor (empty maps while the migration is not applied). */
export async function vendorCheckMaps(): Promise<{ grace: Map<number, string>; gst: Map<number, VendorGstState> }> {
  const [grace, checks] = await Promise.all([
    prisma.vendorDocGrace.findMany().catch(() => []),
    prisma.vendorGstCheck.findMany({ orderBy: { id: 'desc' } }).catch(() => []),
  ]);
  const gst = new Map<number, VendorGstState>();
  for (const c of checks)
    if (!gst.has(c.partyId)) gst.set(c.partyId, { portalVerified: c.portalVerified, mismatches: c.mismatches, checkedOn: c.createdAt.toISOString().slice(0, 10), checkedBy: c.verifiedByName, hasFile: !!c.fileKey });
  return { grace: new Map(grace.map((g) => [g.partyId, d10(g.endsOn)!])), gst };
}

/** Extra PO-blocking reasons from the GSTIN (vendor master value) and the latest portal check. */
export function gstReasons(gstNo: string | null, g: VendorGstState | undefined): string[] {
  const out: string[] = [];
  if (gstNo) {
    const c = checkGstin(gstNo);
    if (c.formatOk && !c.checksumOk) out.push('GSTIN check digit wrong');
  }
  if (g?.mismatches.length) out.push(`GST portal mismatch: ${g.mismatches.join('; ')}`);
  return out;
}

/** Record a GSTIN check: format + checksum always; "verified on portal" with what the portal showed. */
export async function recordGstCheck(partyId: number, input: unknown, user: AuthUser) {
  const o = obj(input);
  const p = await prisma.partyMaster.findUnique({ where: { id: partyId }, select: { id: true, name: true, gstNo: true, panNo: true, state: true } });
  if (!p) throw new UserError('Vendor not found.');
  const gstin = String(o.gstin ?? p.gstNo ?? '').toUpperCase().replace(/\s/g, '');
  const c = checkGstin(gstin);
  if (!c.gstin) throw new UserError('No GSTIN on the vendor – enter it on the vendor page first.');
  const portalVerified = o.portalVerified === true || o.portalVerified === 'true';
  const legalName = str(o.legalName, 200);
  const tradeName = str(o.tradeName, 200);
  const status = str(o.status, 40);
  const fileKey = str(o.fileKey, 400);
  if (portalVerified && !legalName) throw new UserError('Type the legal name the GST portal shows.');
  if (portalVerified && !status) throw new UserError('Type the registration status the portal shows (Active / Cancelled / Suspended).');
  if (portalVerified && !fileKey) throw new UserError('Upload the portal screenshot / print as proof.');
  if (fileKey && !fileKey.startsWith('vendor-compliance/')) throw new UserError('Upload the file again.');
  const mismatches = portalVerified ? gstinMismatches(p, { gstin: c.gstin, legalName, tradeName, status }) : c.problems;
  const r = await prisma.$transaction(async (tx) => {
    const rec = await tx.vendorGstCheck.create({
      data: { partyId, gstin: c.gstin, formatOk: c.formatOk, checksumOk: c.checksumOk, portalVerified, portalLegalName: legalName, portalTradeName: tradeName, portalStatus: status, mismatches, fileKey, fileName: str(o.fileName, 200), verifiedByName: user.name },
    });
    await logEdit(tx, user, 'vendor_gst_checks', rec.id, 'created', null, { partyId, gstin: c.gstin, portalVerified, mismatches });
    return rec;
  });
  return { id: r.id, formatOk: c.formatOk, checksumOk: c.checksumOk, portalVerified, mismatches };
}

/** Start the documents-pending grace for an existing vendor (days from admin_settings). */
export async function startDocsGrace(partyId: number, input: unknown, user: AuthUser) {
  const s = await getSettings();
  const days = numSetting(s, 'VENDOR_DOCS_GRACE_DAYS') ?? 30;
  const before = await prisma.vendorDocGrace.findUnique({ where: { partyId } });
  if (before) throw new UserError(`Grace already given (till ${d10(before.endsOn)}); it is given once.`);
  const p = await prisma.partyMaster.findUnique({ where: { id: partyId }, select: { id: true } });
  if (!p) throw new UserError('Vendor not found.');
  const t = today();
  const ends = addDays(t, days);
  await prisma.$transaction(async (tx) => {
    await tx.vendorDocGrace.create({ data: { partyId, startedOn: new Date(`${t}T00:00:00Z`), endsOn: new Date(`${ends}T00:00:00Z`), reason: str(obj(input).reason, 300), createdByName: user.name } });
    await logEdit(tx, user, 'vendor_doc_grace', partyId, 'ends_on', null, ends);
  });
  return ends;
}

/**
 * Put vendors on hold whose required documents expired (or are still missing after the grace).
 * `rows` = the vendor approval list (reasons per vendor). Returns the vendors put on hold.
 */
export async function applyDocHolds(rows: { partyId: number; name: string; vendorStatus: string; docReasons: string[] }[], user: AuthUser) {
  const { grace } = await vendorCheckMaps();
  const t = today();
  const held: { name: string; reason: string }[] = [];
  for (const r of rows) {
    const reason = holdReason({ reasons: r.docReasons, vendorStatus: r.vendorStatus, graceEndsOn: grace.get(r.partyId) ?? null }, t);
    if (!reason) continue;
    await prisma.$transaction(async (tx) => {
      await tx.partyMaster.update({ where: { id: r.partyId }, data: { vendorStatus: 'ON_HOLD' } });
      await logEdit(tx, user, 'party_master', r.partyId, 'vendorStatus', r.vendorStatus, `ON_HOLD – ${reason}`);
    });
    held.push({ name: r.name, reason });
  }
  return held;
}
