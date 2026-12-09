'use server';

import { read, write, UserError } from '@/lib/actionResult';
import { can, type Capability } from '@/lib/auth/permissions';
import { getSessionUser } from '@/lib/auth/server';
import { isKantaStage, isMoveKey, type KantaStage } from '@/lib/factory/kantaSlip';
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
};
const check = (role: string | null | undefined, stage: unknown) => {
  if (!isKantaStage(stage)) throw new UserError('Unknown stage for the kanta slip.');
  if (!can(role, STAGE_CAP[stage])) throw new UserError('Your account cannot add kanta slips here.');
  return stage;
};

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
    { fallback: 'Could not add the kanta slip' },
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
    { fallback: 'Could not confirm the slip' },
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
