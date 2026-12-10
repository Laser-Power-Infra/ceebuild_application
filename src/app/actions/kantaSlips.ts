'use server';

import { read, write, UserError } from '@/lib/actionResult';
import { can, rolesWith, type Capability } from '@/lib/auth/permissions';
import { getSessionUser } from '@/lib/auth/server';
import type { Role } from '@/lib/auth/session';
import { isKantaStage, isMoveKey, isSlipRefKind, type KantaStage } from '@/lib/factory/kantaSlip';
import type { MovementView } from '@/modules/factory/server/kantaSlips';
import type { GalvOutPreview } from '@/modules/registers/server/galvOutLots';

/** Who may attach / confirm kanta slips at each stage (Puja 09-12-2026). */
const STAGE_CAP: Record<KantaStage, Capability> = {
  GALV_OUT: 'galv.edit',
  GALV_IN: 'galv.edit',
  RM_INWARD: 'receipt.edit',
  DISPATCH: 'dispatch.edit',
  OUTSIDE_OUT: 'production.edit',
  OUTSIDE_IN: 'production.edit',
  // Rule 218 (Puja 10-12-2026): every screen with photos and notes – same capability as the screen's own entry.
  PRODUCTION: 'productionEntry.edit',
  SCRAP_SALE: 'stock.edit',
  VEHICLE_TRIP: 'vehicle.indent',
  CASH_PURCHASE: 'purchase.propose',
};
const check = (role: string | null | undefined, stage: unknown) => {
  if (!isKantaStage(stage)) throw new UserError('Unknown stage for the kanta slip.');
  if (!can(role, STAGE_CAP[stage])) throw new UserError('Your account cannot add kanta slips here.');
  return stage;
};
/**
 * Puja 10-12-2026 (factory could not add kanta slips): write() without `roles` lets only Admin / User / Execution in, so
 * the Factory login (Production) was refused before the per-stage check ran. The gate is every role holding one of the
 * stage capabilities; `check` then decides per stage.
 */
const KANTA_ROLES: Role[] = [...new Set(Object.values(STAGE_CAP).flatMap((c) => rolesWith(c)))];

/** Upload one slip (fd: moveKey, stage, kind EMPTY | LOADED, file). Read values come back to confirm. */
export async function addKantaSlipAction(fd: FormData) {
  return write(
    async (u) => {
      const stage = check(u.role, fd.get('stage'));
      const file = fd.get('file');
      if (!(file instanceof File)) throw new UserError('Choose the photo / PDF of the kanta slip.');
      const { addSlip, movementView } = await import('@/modules/factory/server/kantaSlips');
      const r = await addSlip(String(fd.get('moveKey') ?? ''), stage, String(fd.get('kind') ?? ''), file, u);
      return { message: r.message, slipId: r.slip?.id ?? null, movement: await movementView(String(fd.get('moveKey') ?? '')) };
    },
    { roles: KANTA_ROLES, fallback: 'Could not add the kanta slip – try again, or type the slip values by hand' },
  );
}

/** Puja 10-12-2026: a slip typed by hand with no file (slip no., vehicle, empty / loaded kg). */
export async function addManualKantaSlipAction(stage: unknown, moveKey: unknown, kind: unknown, input: unknown) {
  return write<MovementView>(
    async (u) => {
      const st = check(u.role, stage);
      const { addManualSlip } = await import('@/modules/factory/server/kantaSlips');
      const mv = await addManualSlip(String(moveKey ?? ''), st, String(kind ?? ''), (input && typeof input === 'object' ? input : {}) as Record<string, unknown>, u);
      const { refreshLotsOfMovement } = await import('@/modules/registers/server/galvOutLots');
      await refreshLotsOfMovement(mv, u).catch(() => null);
      return mv;
    },
    { roles: KANTA_ROLES, fallback: 'Could not save the typed slip' },
  );
}

/** Confirm / correct the read values of a slip. */
export async function confirmKantaSlipAction(stage: unknown, id: unknown, input: unknown) {
  return write<MovementView>(
    async (u) => {
      check(u.role, stage);
      const n = Number(id);
      if (!Number.isInteger(n) || n <= 0) throw new UserError('Slip not found.');
      const { confirmSlip } = await import('@/modules/factory/server/kantaSlips');
      const mv = await confirmSlip(n, (input && typeof input === 'object' ? input : {}) as Record<string, unknown>, u);
      // A lot already saved takes the kanta net once both slips are there.
      const { refreshLotsOfMovement } = await import('@/modules/registers/server/galvOutLots');
      await refreshLotsOfMovement(mv, u).catch(() => null);
      return mv;
    },
    { roles: KANTA_ROLES, fallback: 'Could not confirm the slip' },
  );
}

export async function kantaMovementAction(moveKey: unknown) {
  return read(async () => {
    if (!(await getSessionUser().catch(() => null))) throw new UserError('Sign in again.');
    if (!isMoveKey(moveKey)) throw new UserError('Unknown movement.');
    const { movementView } = await import('@/modules/factory/server/kantaSlips');
    return movementView(moveKey);
  });
}

/** Rule 218: kanta slips linked to saved records (list cells, record pages) – refId → movements. */
export async function kantaRecordsAction(refKind: unknown, ids: unknown) {
  return read(async () => {
    if (!(await getSessionUser().catch(() => null))) throw new UserError('Sign in again.');
    if (!isSlipRefKind(refKind)) throw new UserError('Unknown record kind.');
    const list = (Array.isArray(ids) ? ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
    const { movementsByRef } = await import('@/modules/factory/server/kantaSlips');
    return movementsByRef(refKind, list);
  });
}

/** Rule 218: slips attached on a saved record ("+ kanta slip") are linked to it at once. */
export async function linkKantaRecordAction(stage: unknown, moveKey: unknown, refKind: unknown, refId: unknown) {
  return write<MovementView[]>(
    async (u) => {
      const st = check(u.role, stage);
      if (!isSlipRefKind(refKind)) throw new UserError('Unknown record kind.');
      if (!isMoveKey(moveKey)) throw new UserError('Open the slip box again – it lost its key.');
      const { linkRecordMovement } = await import('@/modules/factory/server/kantaSlips');
      return linkRecordMovement(st, moveKey, refKind, Number(refId), u);
    },
    { roles: KANTA_ROLES, fallback: 'Could not link the kanta slips' },
  );
}

/** "Match Tally now" on the galvanising page (same as the scheduler job). */
export async function galvTallyMatchAction() {
  return write(
    async (u) => {
      if (!can(u.role, 'galv.edit') && !can(u.role, 'billing.edit')) throw new UserError('Your account cannot make this change.');
      const { runGalvTallyChallanMatch } = await import('@/modules/registers/server/galvTallyLink');
      const r = await runGalvTallyChallanMatch(u);
      return r.tallyLoaded ? `${r.linked} lot(s) linked to their Tally challan; ${r.unclear} with several fits (Fix); ${r.none} not in Tally yet.` : 'Tally job-work / delivery notes are not loaded – lots stay "Challan pending – from Tally".';
    },
    // The galvanising page shows the button to galv.edit (Factory too) – the gate must let those roles in.
    { roles: [...new Set([...rolesWith('galv.edit'), ...rolesWith('billing.edit')])], fallback: 'Could not match the Tally challans' },
  );
}

/** Admin override: challan no. typed by hand (reason required). */
export async function galvLotTypedChallanAction(lotId: unknown, input: unknown) {
  return write(
    async (u) => {
      const { isAdminRole } = await import('@/lib/auth/session');
      if (!isAdminRole(u.role)) throw new UserError('Only an Admin can type the challan no. – it normally comes from Tally.');
      const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
      const reason = String(i.reason ?? '').trim();
      if (reason.length < 4) throw new UserError('Give the reason for typing the challan no.');
      const kg = String(i.kg ?? '').trim() ? Number(String(i.kg).replace(/,/g, '')) : null;
      if (kg !== null && !(Number.isFinite(kg) && kg > 0)) throw new UserError('Challan kg must be a weight.');
      const { linkLotChallan } = await import('@/modules/registers/server/galvTallyLink');
      return linkLotChallan(Number(lotId), { key: null, no: String(i.challanNo ?? ''), date: String(i.date ?? ''), kg }, { status: 'MANUAL', source: `Admin – typed (${u.name})`, reason: reason.slice(0, 300) }, u);
    },
    { fallback: 'Could not save the challan' },
  );
}

/** Galvanising OUT screen: RM-trail kg per mark + kanta net + difference vs the receipt weight tolerance. */
export async function galvOutPreviewAction(lines: unknown, moveKey: unknown) {
  return read<GalvOutPreview>(async () => {
    const u = await getSessionUser().catch(() => null);
    if (!u || !can(u.role, 'galv.edit')) throw new UserError('Your account cannot open this.');
    const ls = (Array.isArray(lines) ? lines : []) as { orderId: unknown; markNo: unknown; pieces: unknown }[];
    const clean = ls.map((l) => ({ orderId: Number(l.orderId), markNo: String(l.markNo ?? '').trim(), pieces: Math.floor(Number(l.pieces)) })).filter((l) => l.orderId > 0 && l.markNo && l.pieces > 0);
    const { galvOutPreview } = await import('@/modules/registers/server/galvOutLots');
    return galvOutPreview(clean, isMoveKey(moveKey) ? moveKey : null);
  });
}
