import 'server-only';
import { prisma } from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import { auditUser, type AuthUser } from '@/lib/auth/server';

// LCC PO 42008150 (Puja 17-12-2026), each step checked first and logged:
//  1. Shiw Shakti channels entered twice: the GRN RCV-261210-SSIS121 (invoice 121/26-27; its 200x75 = 300 kg on the bill
//     fits 6914 x 2, not 8650 x 2; count complete per Puja 16-12) stays; the hand entry of 15-12 (two receipts) goes, its
//     mill TC and kanta slip move to the GRN first.
//  2. JB-1, JB-2, BO-17: not in the PO (decided 11-12, the BOM job was never applied).
//  3. Foundation bolts bought from GMD.

const PO = '42008150';
const KEEP = 'RCV-261210-SSIS121';
const DOUBLE = ['RCV-261215-182720', 'RCV-261215-182720-2'];
const REMOVE = ['JB-1', 'JB-2', 'BO-17'];

const lccOrder = async () => {
  const o = await prisma.order.findMany({ where: { poNumber: PO, cancelStatus: null }, select: { id: true } });
  if (o.length !== 1) throw new Error(`PO ${PO} found ${o.length} times`);
  return o[0].id;
};
const up = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();

async function doubleEntry(by: AuthUser): Promise<string[]> {
  const orderId = await lccOrder();
  const keep = await prisma.rmReceipt.findFirst({ where: { orderId, receiptNo: KEEP }, include: { lots: true } });
  if (!keep) throw new Error(`${KEEP} not found – nothing removed`);
  const out: string[] = [];
  for (const no of DOUBLE) {
    const r = await prisma.rmReceipt.findFirst({ where: { orderId, receiptNo: no }, include: { lots: true } });
    if (!r) {
      out.push(`${no}: already gone`);
      continue;
    }
    // Every row must be a section the GRN holds too; a bar already cut from it stops the step.
    if (r.lots.some((l) => !keep.lots.some((k) => k.sectionKey === l.sectionKey))) throw new Error(`${no} has a section that is not on ${KEEP} – not removed`);
    const ids = r.lots.map((l) => l.id);
    const cut = await prisma.productionJobLine.findMany({ where: { job: { sourceType: 'RECEIPT', sourceId: { in: ids } }, OR: [{ bookings: { some: {} } }, { job: { barsPulled: { gt: 0 } } }] }, select: { markNo: true } });
    if (cut.length) throw new Error(`${no}: already cut (${cut.map((x) => x.markNo).join(', ')}) – not removed`);
    await prisma.$transaction(async (tx) => {
      const docs = await tx.rmTcDoc.findMany({ where: { receiptId: r.id }, include: { heats: true } });
      for (const d of docs) {
        await tx.rmTcDoc.update({ where: { id: d.id }, data: { receiptId: keep.id } });
        for (const h of d.heats.filter((x) => x.lotId)) {
          const from = r.lots.find((l) => l.id === h.lotId);
          const to = from ? (keep.lots.find((k) => k.sectionKey === from.sectionKey && k.orderedLengthMm === from.measuredLengthMm) ?? keep.lots.find((k) => k.sectionKey === from.sectionKey)) : undefined;
          await tx.rmTcHeat.update({ where: { id: h.id }, data: { lotId: to?.id ?? null } });
        }
      }
      const slips = await tx.$executeRaw(Prisma.sql`INSERT INTO weighbridge_slip_refs (move_key, ref_kind, ref_id, created_by) SELECT move_key, ref_kind, ${keep.id}, ${by.name} FROM weighbridge_slip_refs WHERE ref_kind = 'RM_RECEIPT' AND ref_id = ${r.id} ON CONFLICT DO NOTHING`);
      await tx.$executeRaw(Prisma.sql`DELETE FROM weighbridge_slip_refs WHERE ref_kind = 'RM_RECEIPT' AND ref_id = ${r.id}`);
      const now = await tx.rmReceipt.findUniqueOrThrow({ where: { id: keep.id }, select: { millTcKey: true } });
      if (!now.millTcKey && r.millTcKey) await tx.rmReceipt.update({ where: { id: keep.id }, data: { millTcKey: r.millTcKey, millTcName: r.millTcName, millTcMake: r.millTcMake } });
      await tx.editLog.create({ data: { tableName: 'rm_receipts', recordId: keep.id, fieldName: 'mill TC / kanta slips taken over', oldValue: null, newValue: `from ${no}: ${docs.length} TC document(s), ${slips} slip(s)${!now.millTcKey && r.millTcKey ? ', mill TC file' : ''}`, ...auditUser(by) } });
    });
    const { deleteReceipt } = await import('@/modules/rm/server/receipts');
    const d = await deleteReceipt(r.id, by);
    out.push(`${no} removed: ${r.lots.map((l) => `${l.sectionLabel ?? l.sectionKey} ${l.measuredLengthMm} x ${l.nos}`).join(', ')}${d.note ? ` (${d.note})` : ''}`);
  }
  const { reallocateOrder } = await import('@/modules/rm/server/receipts');
  const note = await reallocateOrder(orderId, by).catch((e: Error) => `allocation not re-run: ${e.message}`);
  if (note) out.push(String(note));
  return out;
}

async function notInPo(by: AuthUser): Promise<string[]> {
  const orderId = await lccOrder();
  const b = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  const rows = b ? (await prisma.bomPiece.findMany({ where: { uploadId: b.id }, select: { id: true, markNo: true, partNo: true, scopeRemoved: true, description: true } })).filter((p) => REMOVE.includes(up(p.partNo)) || REMOVE.includes(up(p.markNo))) : [];
  const { rowScopeAct, rowScopeFollowUp } = await import('@/modules/bom/server/rowScope');
  const out: string[] = [];
  for (const p of rows.filter((x) => !x.scopeRemoved)) {
    const name = `${p.partNo ?? p.markNo} ${(p.description ?? '').slice(0, 40)}`;
    out.push(await rowScopeAct(p.id, 'SCOPE_REMOVE', 'Not in LCC PO 42008150 (Puja 11-12-2026, again 17-12-2026)', by, { system: true, noFollowUp: true }).then(() => `${name}: removed`).catch((e: Error) => `${name}: NOT removed – ${e.message}`));
  }
  if (out.length) await rowScopeFollowUp(orderId, by, { fabricated: false, confirmed: true });
  return out.length ? out : ['JB-1 / JB-2 / BO-17: nothing left to remove'];
}

export async function boltsFromGmd(by: AuthUser): Promise<string> {
  const orderId = await lccOrder();
  const { syncBoLines } = await import('@/modules/purchase/server/section');
  await syncBoLines();
  const v = await prisma.partyMaster.findMany({ where: { name: { contains: 'DALUI', mode: 'insensitive' } }, select: { id: true, name: true } });
  const vendor = v.length === 1 ? v[0] : null;
  const rows = await prisma.boIndentLine.findMany({ where: { orderId, superseded: false, description: { contains: 'foundation', mode: 'insensitive' } } });
  const note = 'Bought from GMD, 24 dispatched + 48 at the galvaniser of 72 (Puja 17-12-2026); bill / PO no. to be entered';
  for (const r of rows.filter((x) => x.receivedQty.toNumber() < x.qty.toNumber())) {
    const name = vendor?.name ?? 'G.M. Dalui & Sons Pvt. Ltd.';
    await prisma.boIndentLine.update({ where: { id: r.id }, data: { vendorId: vendor?.id ?? null, orderedToName: name, receivedQty: r.qty, receivedNote: note } });
    await prisma.editLog.create({ data: { tableName: 'bo_indent_lines', recordId: r.id, fieldName: 'vendor / received_qty', oldValue: JSON.stringify({ vendor: r.orderedToName, received: r.receivedQty }), newValue: JSON.stringify({ vendor: name, received: r.qty, note }), ...auditUser(by) } });
  }
  return `foundation bolts from GMD: ${rows.map((r) => `${r.markNo ?? r.partNo} ${r.qty}`).join(', ') || 'no line found'} (vendor master: ${vendor ? vendor.name : `${v.length} names with Dalui – name only`})`;
}

export async function lccCorrections(by: AuthUser): Promise<string[]> {
  const out: string[] = [];
  for (const step of [doubleEntry, notInPo, boltsFromGmd]) out.push(...[await step(by).catch((e: unknown) => `NOT done (${step.name}) – ${e instanceof Error ? e.message : String(e)}`.slice(0, 400))].flat());
  return out;
}

/** Puja 18-12-2026: "junction box hamare order mein hi nahi hai" – JB-3 (PT junction box post) goes too. */
export async function lccJb3Off(by: AuthUser): Promise<string[]> {
  const orderId = await lccOrder();
  const b = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  const rows = b ? (await prisma.bomPiece.findMany({ where: { uploadId: b.id, scopeRemoved: false }, select: { id: true, markNo: true, partNo: true, description: true } })).filter((p) => up(p.partNo) === 'JB-3' || up(p.markNo) === 'JB-3' || /junction box/i.test(p.description ?? '')) : [];
  const { rowScopeAct, rowScopeFollowUp } = await import('@/modules/bom/server/rowScope');
  const out: string[] = [];
  for (const p of rows) {
    const name = `${p.partNo ?? p.markNo} ${(p.description ?? '').slice(0, 40)}`;
    out.push(await rowScopeAct(p.id, 'SCOPE_REMOVE', 'Junction box not in the party PO 42008150 (Puja 18-12-2026)', by, { system: true, noFollowUp: true }).then(() => `${name}: removed`).catch((e: Error) => `${name}: NOT removed – ${e.message}`));
  }
  if (out.length) await rowScopeFollowUp(orderId, by, { fabricated: false, confirmed: true });
  return out.length ? out : ['no junction box row left'];
}
