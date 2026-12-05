import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { can } from '@/lib/auth/permissions';
import { pickRate } from '@/lib/costing/calc';
import { allRates } from '@/modules/costing/server/master';
import type { MoqLimits } from '@/lib/rules/puja0412';
import { categoryOf, itemKey } from '@/lib/stores/storesMaster';
import { commonSpares, machineCost, moqDecision, type PurchaseLine, type SpareRow } from '@/lib/stores/sparesList';
import { storeItems } from './storesMaster';
import { audit, num, optNum, str, todayIst, ymd } from './common';

// Common spares & consumables list (Puja 05-12-2026) – see src/lib/stores/sparesList.ts.

export const SPARES_MIGRATION = 'Spares list table missing – apply migration 20261207180000_store_item_spares on the server (after a DB backup).';
const missing = (e: unknown) => /store_item_spares/.test((e as Error)?.message ?? '') && /does not exist|relation/i.test((e as Error)?.message ?? '');

async function spareRows(): Promise<{ rows: SpareRow[]; ready: boolean }> {
  try {
    const r = await prisma.storeItemSpare.findMany();
    return {
      ready: true,
      rows: r.map((s) => ({ itemId: s.itemId, machineIds: s.machineIds, moq: num(s.moq), moqProposed: num(s.moqProposed), moqStatus: s.moqStatus, moqFormula: num(s.moqFormula), usedFor: s.usedFor, confirmedAt: s.confirmedAt ? s.confirmedAt.toISOString() : null, confirmedBy: s.confirmedByName })),
    };
  } catch (e) {
    if (missing(e)) return { rows: [], ready: false };
    throw e;
  }
}

/** R82 limits in force today (Costing Master CONSUMABLE_MOQ); null when not all three are set. */
async function moqLimits(): Promise<MoqLimits | null> {
  const rates = await allRates();
  const today = todayIst();
  const v = (s: string) => pickRate(rates, 'CONSUMABLE_MOQ', s, today, false)?.value ?? null;
  const [m, w, d] = [v('MOQ_MONTHS'), v('REORDER_WEEKS'), v('DEVIATION_PCT')];
  return m !== null && w !== null && d !== null ? { moqMonths: m, reorderWeeks: w, deviationPct: d } : null;
}

/** Average dispatched MT per month over the window (the load the purchases were used for). */
async function avgMtPerMonth(since: Date, months: number): Promise<number | null> {
  const r = await prisma.dispatch.aggregate({ where: { dispatchDate: { gte: since } }, _sum: { wtKg: true } });
  const kg = num(r._sum.wtKg) ?? 0;
  return kg > 0 ? Math.round((kg / 1000 / months) * 10) / 10 : null;
}

export async function sparesList(opts: { windowMonths?: number; minBuys?: number } = {}) {
  const windowMonths = Math.min(60, Math.max(3, opts.windowMonths ?? 30));
  const minBuys = Math.min(10, Math.max(1, opts.minBuys ?? 2));
  const since = new Date(Date.now() - windowMonths * 30.44 * 86400000);
  const [items, sp, limits, mt, appBuys, tally, machines] = await Promise.all([
    storeItems(),
    spareRows(),
    moqLimits(),
    avgMtPerMonth(since, windowMonths),
    prisma.storeMove.findMany({ where: { deletedAt: null, kind: 'PURCHASE', direction: 'IN', moveDate: { gte: since } }, select: { moveDate: true, qty: true, rate: true, vendorName: true, item: { select: { name: true, uom: true } } } }),
    prisma.tlPurchase.findMany({ where: { voucherDate: { gte: since }, itemName: { not: null } }, select: { voucherDate: true, itemName: true, qty: true, uom: true, rate: true, amount: true, partyName: true } }).catch(() => []),
    prisma.machine.findMany({ where: { active: true }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } }),
  ]);
  const lines: PurchaseLine[] = [
    ...appBuys.map((m) => ({ src: 'APP' as const, date: ymd(m.moveDate) ?? '', name: m.item.name, qty: Number(m.qty), uom: m.item.uom, rate: num(m.rate), amount: null, vendor: m.vendorName })),
    ...tally.map((t) => ({ src: 'TALLY' as const, date: ymd(t.voucherDate) ?? '', name: t.itemName ?? '', qty: num(t.qty) ?? 0, uom: t.uom, rate: num(t.rate), amount: num(t.amount), vendor: t.partyName })),
  ];
  const master = items.map((i) => ({ id: i.id, itemKey: i.itemKey, name: i.name, uom: i.uom, category: i.category, balance: i.balance, lastRate: num(i.lastRate) }));
  // Planned load = the average actually dispatched (no planned-load master yet), shown on the screen.
  const rows = commonSpares(lines, master, sp.rows, { minBuys, windowMonths, avgMtPerMonth: mt, plannedMtPerMonth: mt, limits });
  return { rows, machines, limits, avgMt: mt, windowMonths, minBuys, ready: sp.ready, tallyLines: tally.length, appLines: appBuys.length };
}

/** Consumable cost per machine over the last `months` (issues at their rate, else the item's last rate). */
export async function sparesMachineCost(months = 12) {
  const since = new Date(Date.now() - months * 30.44 * 86400000);
  const [issues, sp, items, machines] = await Promise.all([
    prisma.storeMove.findMany({ where: { deletedAt: null, direction: 'OUT', kind: 'ISSUE', moveDate: { gte: since } }, select: { itemId: true, machineId: true, qty: true, rate: true } }),
    spareRows(),
    prisma.storeItem.findMany({ select: { id: true, lastRate: true } }),
    prisma.machine.findMany({ select: { id: true, code: true, name: true } }),
  ]);
  const cost = machineCost(
    issues.map((i) => ({ itemId: i.itemId, machineId: i.machineId, qty: Number(i.qty), rate: num(i.rate) })),
    new Map(sp.rows.map((s) => [s.itemId, s.machineIds])),
    new Map(items.map((i) => [i.id, num(i.lastRate)])),
  );
  const mName = new Map(machines.map((m) => [m.id, `${m.code} – ${m.name}`]));
  return cost.map((c) => ({ ...c, machine: c.machineId === null ? 'Not allocated (no machine on the issue or the item)' : (mName.get(c.machineId) ?? `#${c.machineId}`) }));
}

/**
 * Save one row of the spares list: creates the stores item when it came only from purchases, records the machines
 * (multi), usage note and MOQ (within DEVIATION_PCT of the formula = applied, else proposed to Puja; Admin applies),
 * marks the row confirmed on the spares master. Current stock goes through the physical count (Satya confirms).
 */
export async function saveSpareRow(input: Record<string, unknown>, machineIds: number[], user: AuthUser): Promise<string> {
  const name = str(input.name, 200);
  if (!name) throw new UserError('Item name missing.');
  const key = itemKey(name);
  const formula = optNum(input.formulaMoq, 'Formula MOQ', 0, 1e7);
  const moq = optNum(input.moq, 'MOQ', 0, 1e7);
  const usedFor = str(input.usedFor, 300);
  const isAdmin = can(user.role, 'setup.approve');
  const validMachines = machineIds.length ? (await prisma.machine.findMany({ where: { id: { in: machineIds } }, select: { id: true } })).map((m) => m.id) : [];
  let created = false;
  const out = await prisma.$transaction(async (tx) => {
    let item = Number(input.itemId) > 0 ? await tx.storeItem.findUnique({ where: { id: Number(input.itemId) } }) : await tx.storeItem.findUnique({ where: { itemKey: key } });
    if (!item) {
      item = await tx.storeItem.create({ data: { itemKey: key, name, category: categoryOf(name), uom: (str(input.uom, 20) || 'NOS').toUpperCase(), source: 'SPARES_LIST', lastRate: optNum(input.lastRate, 'Last rate', 0, 1e9), lastVendor: str(input.lastVendor, 200) } });
      created = true;
      await audit(tx, user, 'store_items', item.id, 'ALL_FIELDS', 'NONE (New Record)', { name, source: 'SPARES_LIST' });
    }
    const old = await tx.storeItemSpare.findUnique({ where: { itemId: item.id } });
    const data: Record<string, unknown> = { machineIds: validMachines, usedFor: usedFor || null, moqFormula: formula, updatedAt: new Date() };
    if (!old?.confirmedAt) Object.assign(data, { confirmedAt: new Date(), confirmedByName: user.name });
    let moqMsg = '';
    const oldMoq = num(old?.moq);
    if (moq !== null && moq !== oldMoq && !(old?.moqStatus === 'PROPOSED' && num(old.moqProposed) === moq)) {
      const lim = await moqLimits();
      if (moqDecision(moq, formula, lim, isAdmin) === 'APPLY') {
        Object.assign(data, { moq, moqProposed: null, moqStatus: 'APPLIED', moqByName: user.name, moqAt: new Date(), ...(isAdmin ? { moqApprovedByName: user.name, moqApprovedAt: new Date() } : {}) });
        moqMsg = ` MOQ ${moq} applied.`;
      } else {
        Object.assign(data, { moqProposed: moq, moqStatus: 'PROPOSED', moqByName: user.name, moqAt: new Date() });
        moqMsg = ` MOQ ${moq} is more than ${lim?.deviationPct ?? '–'} % from the formula (${formula ?? 'none'}) – sent to Puja.`;
      }
    }
    const row = old ? await tx.storeItemSpare.update({ where: { id: old.id }, data }) : await tx.storeItemSpare.create({ data: { itemId: item.id, ...data } as never });
    await audit(tx, user, 'store_item_spares', row.id, 'ALL_FIELDS', old ? { machineIds: old.machineIds, moq: oldMoq, usedFor: old.usedFor } : 'NONE (New Record)', { item: item.name, machineIds: validMachines, moq: num(row.moq), moqProposed: num(row.moqProposed), usedFor });
    return { item, moqMsg };
  }).catch((e) => {
    if (missing(e)) throw new UserError(SPARES_MIGRATION);
    throw e;
  });
  let countMsg = '';
  const stock = String(input.currentStock ?? '').trim();
  if (stock !== '') {
    const { enterCount } = await import('./wip');
    countMsg = ' ' + (await enterCount({ itemId: out.item.id, physicalQty: stock, remarks: 'Spares list – current stock' }, user));
  }
  return `${out.item.name}: ${created ? 'added to the stores master and ' : ''}saved on the spares list.${out.moqMsg}${countMsg}`;
}

/** Puja approves / rejects a proposed MOQ. */
export async function decideSpareMoq(itemId: number, approve: boolean, user: AuthUser): Promise<string> {
  const s = await prisma.storeItemSpare.findUnique({ where: { itemId } });
  if (!s || s.moqStatus !== 'PROPOSED') throw new UserError('No MOQ waits for approval.');
  await prisma.$transaction(async (tx) => {
    await tx.storeItemSpare.update({ where: { id: s.id }, data: approve ? { moq: s.moqProposed, moqStatus: 'APPLIED', moqApprovedByName: user.name, moqApprovedAt: new Date(), updatedAt: new Date() } : { moqStatus: 'REJECTED', moqApprovedByName: user.name, moqApprovedAt: new Date(), updatedAt: new Date() } });
    await audit(tx, user, 'store_item_spares', s.id, 'moq', num(s.moq), approve ? num(s.moqProposed) : `REJECTED ${num(s.moqProposed)}`);
  });
  return approve ? `MOQ ${num(s.moqProposed)} approved.` : 'MOQ proposal rejected.';
}
