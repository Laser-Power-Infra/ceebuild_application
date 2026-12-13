import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { checkPieces } from '@/lib/bom/checks';
import { ACCEPT_KIND_LABEL, acceptableItem, acceptancesFrom, blankQtyText, groupFlags, isAcceptKind, type AcceptKind, type FlagPiece } from '@/lib/bom/flagAccept';
import { saleItemOfRaw } from '@/lib/bom/saleItems';
import { ACCEPT_MIGRATION, acceptTableReady, activeAcceptances } from './acceptances';
import { checkRows, lockOrderRow, lockUpload, recheckUpload, sectionMaster } from './mutations';

// "To validate this BOM" (Puja 10-12-2026, "BOM shows validation but nothing can be validated", UPCL NC26Y-00008):
// the checklist on the BOM tab (open issues per kind with their rows), accepting a section / mark lengths /
// fractional row with a reason (bom_flag_acceptances + edit_logs), withdrawing an acceptance, and "Use standard
// kg/m". Every change re-runs the checks under the BOM lock, so the flags, the tiles and confirmBom agree.

const sql = Prisma.sql;
type Tx = Prisma.TransactionClient;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export interface ValidationRow {
  id: number;
  rowNo: number;
  markNo: string | null;
  section: string | null;
  description: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  kgPerM: number | null;
  unitWtKg: number | null;
}
export interface BomValidationView {
  uploadId: number;
  orderId: number;
  status: 'DRAFT' | 'CORRECT';
  /** bom_flag_acceptances exists (else accepting is refused with the migration name). */
  tableReady: boolean;
  migration: string;
  /** The stored flags were out of date and were re-checked now (reload the table). */
  rechecked: boolean;
  open: { rows: number; blankQty: number; markLength: number; fractional: number; kgm: number; section: number };
  blankQty: (ValidationRow & { text: string })[];
  markLengths: { key: string; mark: string; lengths: number[]; rows: ValidationRow[] }[];
  fractional: { key: string; text: string; rows: ValidationRow[] }[];
  sections: { key: string; label: string; blank: boolean; inMaster: boolean; rows: number; rowNos: number[] }[];
  kgm: (ValidationRow & { sectionKey: string | null; given: number | null; std: number | null; pct: number | null })[];
  /** Order BOM checks C2 / C4 / C6 / C7 / C8 / C11 (Puja 13-12-2026). */
  orderChecks: import('@/lib/bomCheck/orderChecks').OrderCheckResult[];
  accepted: { id: number; kind: AcceptKind; kindLabel: string; itemKey: string; detail: string | null; reason: string; by: string | null; at: string; inThisBom: boolean }[];
}

const brief = (r: Awaited<ReturnType<typeof checkRows>>[number]): ValidationRow => ({
  id: r.id, rowNo: r.rowNo, markNo: r.markNo, section: r.section, description: r.description, lengthMm: r.lengthMm,
  qtyPerSet: r.qtyPerSet, sets: r.sets, totalQty: r.totalQty, kgPerM: r.kgPerM, unitWtKg: r.unitWtKg,
});

/** Fresh flags of one upload: raw (no acceptances) and effective (with them), grouped for the checklist. */
async function evaluate(db: Tx | typeof prisma, uploadId: number) {
  const rows = await checkRows(db, uploadId);
  const master = await sectionMaster(db);
  const acceptedRows = rows.length ? await activeAcceptances(db, rows[0].orderId) : [];
  const pieces: FlagPiece[] = rows;
  const raw = checkPieces(pieces, master);
  const eff = checkPieces(pieces, master, acceptancesFrom(acceptedRows));
  return { rows, master, acceptedRows, raw, eff, groups: groupFlags(pieces, raw, eff) };
}

/** The checklist of the BOM. A stale stored flag (e.g. a BOM written before a rule change) is re-checked first. */
export async function bomValidation(uploadId: number): Promise<BomValidationView> {
  const up = await prisma.bomUpload.findUnique({ where: { id: uploadId }, select: { id: true, orderId: true, status: true } });
  if (!up) throw new UserError('BOM not found.');
  let ev = await evaluate(prisma, uploadId);
  const stale = ev.rows.some((r, i) => {
    const f = ev.eff[i];
    return r.flagMarkLength !== f.flagMarkLength || r.flagBlankQty !== f.flagBlankQty || r.flagKgm !== f.flagKgm || r.flagFractionalSets !== f.flagFractionalSets || r.flagSection !== f.flagSection;
  });
  let rechecked = false;
  if (stale && up.status === 'DRAFT') {
    await prisma.$transaction(
      async (tx) => {
        await lockOrderRow(tx, up.orderId);
        if (!(await lockUpload(tx, uploadId))) return;
        const cur = await tx.bomUpload.findUnique({ where: { id: uploadId }, select: { status: true } });
        if (cur?.status === 'DRAFT') await recheckUpload(tx, uploadId);
      },
      { timeout: 30_000 },
    );
    rechecked = true;
    ev = await evaluate(prisma, uploadId);
  }
  const { rows, master, acceptedRows, eff, groups } = ev;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const rowsOf = (ids: number[]) => ids.map((id) => brief(byId.get(id)!)).sort((a, b) => a.rowNo - b.rowNo);
  const rawKeys = new Set<string>([
    ...groups.sections.map((g) => `SECTION:${g.key}`),
    ...groups.markLengths.map((g) => `MARK_LENGTH:${g.key}`),
    ...groups.fractional.map((g) => `FRACTIONAL_SETS:${g.key}`),
  ]);
  const orderChecks = await (await import('./orderChecks')).orderBomChecks(uploadId).catch(() => []);
  return {
    uploadId,
    orderChecks,
    orderId: up.orderId,
    status: up.status === 'CORRECT' ? 'CORRECT' : 'DRAFT',
    tableReady: await acceptTableReady(prisma),
    migration: ACCEPT_MIGRATION,
    rechecked,
    open: {
      rows: eff.filter((f) => f.flagMarkLength || f.flagBlankQty || f.flagKgm || f.flagFractionalSets || f.flagSection).length,
      blankQty: eff.filter((f) => f.flagBlankQty).length,
      markLength: eff.filter((f) => f.flagMarkLength).length,
      fractional: eff.filter((f) => f.flagFractionalSets).length,
      kgm: eff.filter((f) => f.flagKgm).length,
      section: eff.filter((f) => f.flagSection).length,
    },
    blankQty: rowsOf(groups.blankQty).map((r) => ({ ...r, text: blankQtyText(r) })),
    markLengths: groups.markLengths.filter((g) => g.open).map((g) => ({ key: g.key, mark: g.mark, lengths: g.lengths, rows: rowsOf(g.ids) })),
    fractional: groups.fractional.filter((g) => g.open).map((g) => ({ key: g.key, text: g.text, rows: rowsOf(g.ids) })),
    sections: groups.sections
      .filter((g) => g.open)
      .map((g) => ({ key: g.key, label: g.label, blank: g.blank, inMaster: !!g.key && master.has(g.key), rows: g.ids.length, rowNos: rowsOf(g.ids).map((r) => r.rowNo) })),
    kgm: rowsOf(groups.kgm).map((r) => {
      const row = byId.get(r.id)!;
      const std = row.sectionKey ? (master.get(row.sectionKey)?.kgPerM ?? null) : null;
      const given = row.kgPerM ?? (row.unitWtKg !== null && row.lengthMm ? (row.unitWtKg * 1000) / row.lengthMm : null);
      return { ...r, sectionKey: row.sectionKey, std, given: given === null ? null : round3(given), pct: std && given !== null ? Math.round(((given - std) / std) * 1000) / 10 : null };
    }),
    accepted: acceptedRows
      .filter((a) => isAcceptKind(a.kind))
      .map((a) => ({
        id: a.id,
        kind: a.kind as AcceptKind,
        kindLabel: ACCEPT_KIND_LABEL[a.kind as AcceptKind],
        itemKey: a.itemKey,
        detail: a.detail,
        reason: a.reason,
        by: a.acceptedByName,
        at: new Date(a.acceptedAt).toISOString(),
        inThisBom: rawKeys.has(`${a.kind}:${a.itemKey}`),
      })),
  };
}

/** Lock the order + BOM, and refuse unless it is the order's latest BOM and still a draft. */
async function lockDraft(tx: Tx, uploadId: number): Promise<{ orderId: number }> {
  const ref = await tx.bomUpload.findUnique({ where: { id: uploadId }, select: { orderId: true } });
  if (!ref) throw new UserError('BOM not found.');
  await lockOrderRow(tx, ref.orderId);
  if (!(await lockUpload(tx, uploadId))) throw new UserError('BOM not found.');
  const up = await tx.bomUpload.findUnique({ where: { id: uploadId }, select: { status: true } });
  if (up?.status !== 'DRAFT') throw new UserError('This BOM is marked correct. Reopen it to change it.');
  const latest = await tx.bomUpload.findFirst({ where: { orderId: ref.orderId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (latest?.id !== uploadId) throw new UserError('Only the latest BOM of the order can be changed.');
  return ref;
}

/**
 * Accept open flags with one reason: a section for this order (all its rows), a mark's lengths as on purpose, a
 * fractional row. Only items flagged right now are accepted; blank qty / kg / blank section never. One row per item in
 * bom_flag_acceptances + edit_logs, then the BOM is re-checked.
 */
export async function acceptBomFlags(uploadId: number, items: { kind: string; key: string }[], reason: string, user: AuthUser) {
  const why = reason.trim().slice(0, 1000);
  if (why.length < 3) throw new UserError('Write the reason for accepting (who said so / why it is right).');
  const wanted = items.filter((i) => isAcceptKind(i.kind) && typeof i.key === 'string' && i.key.length <= 300) as { kind: AcceptKind; key: string }[];
  if (wanted.length === 0) throw new UserError('Nothing to accept.');
  if (wanted.length > 500) throw new UserError('Too many items at once.');
  return prisma.$transaction(
    async (tx) => {
      const { orderId } = await lockDraft(tx, uploadId);
      if (!(await acceptTableReady(tx))) throw new UserError(`Accepting is not set up yet: an Admin applies migration ${ACCEPT_MIGRATION} in Admin › Maintenance.`);
      const { groups } = await evaluate(tx, uploadId);
      const items2 = wanted.map((w) => {
        const it = acceptableItem(groups, w.kind, w.key);
        if (!it) throw new UserError(`${w.kind === 'SECTION' ? `Section ${w.key || '(blank)'}` : w.kind === 'MARK_LENGTH' ? `Mark ${w.key.split('@')[0]}` : `Mark ${w.key.split('|')[0] || '(no mark)'}`} is not an open issue of this BOM any more (fixed, accepted or blank) – reload the BOM tab.`);
        return { ...w, ...it };
      });
      let made = 0;
      for (const it of items2) {
        const ins = await tx.$queryRaw<{ id: number }[]>(sql`INSERT INTO bom_flag_acceptances (order_id, upload_id, kind, item_key, detail, reason, accepted_by_id, accepted_by_name)
          VALUES (${orderId}, ${uploadId}, ${it.kind}, ${it.key}, ${it.detail}, ${why}, ${user.id}, ${user.name})
          ON CONFLICT (order_id, kind, item_key) WHERE revoked_at IS NULL DO NOTHING RETURNING id`);
        if (!ins[0]) continue;
        made++;
        await tx.editLog.create({
          data: {
            tableName: 'bom_flag_acceptances',
            recordId: ins[0].id,
            fieldName: `accept_${it.kind.toLowerCase()}`,
            oldValue: `flagged: ${it.detail}`,
            newValue: JSON.stringify({ orderId, uploadId, kind: it.kind, key: it.key, rows: it.rows, reason: why }),
            ...auditUser(user),
          },
        });
      }
      await recheckUpload(tx, uploadId);
      return { accepted: made };
    },
    { timeout: 30_000 },
  );
}

/** Withdraw an acceptance (kept with revoked_at, never deleted): the flag comes back on the draft BOM. */
export async function withdrawBomAcceptance(acceptanceId: number, user: AuthUser) {
  return prisma.$transaction(
    async (tx) => {
      if (!(await acceptTableReady(tx))) throw new UserError('Nothing to withdraw.');
      const [a] = await tx.$queryRaw<{ orderId: number; kind: string; itemKey: string; detail: string | null; reason: string }[]>(sql`SELECT order_id AS "orderId", kind, item_key AS "itemKey", detail, reason
        FROM bom_flag_acceptances WHERE id = ${acceptanceId} AND revoked_at IS NULL`);
      if (!a) throw new UserError('This acceptance was already withdrawn.');
      await lockOrderRow(tx, a.orderId);
      const latest = await tx.bomUpload.findFirst({ where: { orderId: a.orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
      if (latest?.status === 'CORRECT') throw new UserError('The BOM is marked correct. Reopen it first, then withdraw.');
      const done = await tx.$executeRaw(sql`UPDATE bom_flag_acceptances SET revoked_at = now(), revoked_by_name = ${user.name} WHERE id = ${acceptanceId} AND revoked_at IS NULL`);
      if (!done) throw new UserError('This acceptance was already withdrawn.');
      await tx.editLog.create({
        data: {
          tableName: 'bom_flag_acceptances',
          recordId: acceptanceId,
          fieldName: 'revoked',
          oldValue: `accepted: ${a.detail ?? a.itemKey} – ${a.reason}`,
          newValue: 'withdrawn (flag back on the BOM)',
          ...auditUser(user),
        },
      });
      if (latest && (await lockUpload(tx, latest.id))) await recheckUpload(tx, latest.id);
      return { id: acceptanceId };
    },
    { timeout: 30_000 },
  );
}

/**
 * kg/m off by more than ±5%: put the section master's standard kg/m on the row(s) (weights are standard, never typed –
 * CLAUDE.md), unit wt = kg/m × length, total wt = unit wt × total qty (a sale item stays 0). One row or every kg/m row.
 */
export async function applyStandardKgm(uploadId: number, pieceId: number | null, user: AuthUser) {
  return prisma.$transaction(
    async (tx) => {
      await lockDraft(tx, uploadId);
      const master = await sectionMaster(tx);
      const rows = await tx.bomPiece.findMany({
        where: { uploadId, flagKgm: true, ...(pieceId ? { id: pieceId } : {}) },
        select: { id: true, sectionKey: true, lengthMm: true, totalQty: true, kgPerM: true, unitWtKg: true, totalWtKg: true, raw: true },
      });
      let changed = 0;
      for (const r of rows) {
        const std = r.sectionKey ? master.get(r.sectionKey)?.kgPerM : undefined;
        if (!std) continue;
        const unitWtKg = r.lengthMm ? round3((std * r.lengthMm) / 1000) : (r.unitWtKg?.toNumber() ?? null);
        const qty = r.totalQty?.toNumber() ?? null;
        const totalWtKg = saleItemOfRaw(r.raw) ? (qty === null ? null : 0) : qty === null || unitWtKg === null ? null : round3(unitWtKg * qty);
        await tx.bomPiece.update({ where: { id: r.id }, data: { kgPerM: std, unitWtKg, totalWtKg } });
        await tx.editLog.create({
          data: {
            tableName: 'bom_pieces',
            recordId: r.id,
            fieldName: 'kgPerM',
            oldValue: `${r.kgPerM?.toString() ?? ''} (unit wt ${r.unitWtKg?.toString() ?? '–'}, total wt ${r.totalWtKg?.toString() ?? '–'})`,
            newValue: `${std} standard – section master ${r.sectionKey} (unit wt ${unitWtKg ?? '–'}, total wt ${totalWtKg ?? '–'})`,
            ...auditUser(user),
          },
        });
        changed++;
      }
      if (rows.length && !changed) throw new UserError('No standard kg/m in the section master for these rows – correct the section first.');
      await recheckUpload(tx, uploadId);
      return { changed };
    },
    { timeout: 30_000 },
  );
}
