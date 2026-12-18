'use server';

import { read, write, cleanQuery, toId, UserError } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { can, canViewRegister, registerEditCap, rolesWith } from '@/lib/auth/permissions';
import { currentRole } from '@/lib/useCanEdit';
import { isRegisterKey, listRegister, listRegisterFacet, registerOptions } from '@/modules/registers/server/query';
import { addRegisterEntry, deleteRegisterEntry, getDi, updateDi, updateSecurityStatus } from '@/modules/registers/server/mutations';

function keyOf(v: unknown) {
  if (!isRegisterKey(v)) throw new UserError('Unknown register.');
  return v;
}
/** Register key the current user may view (billing registers are not for Production). */
async function viewableKey(v: unknown) {
  const key = keyOf(v);
  if (!canViewRegister(await currentRole(), key)) throw new UserError('Your account cannot view this.');
  return key;
}
const orderOf = (v: unknown) => (v === undefined || v === null || v === '' ? null : toId(v, 'order'));

export async function listRegisterAction(query: unknown) {
  const q = cleanQuery(query);
  return read(async () => listRegister(await viewableKey(q.extra?.register), orderOf(q.extra?.orderId), q));
}

export async function listRegisterFacetAction(field: unknown, query: unknown) {
  const q = cleanQuery(query);
  return read(async () => listRegisterFacet(await viewableKey(q.extra?.register), orderOf(q.extra?.orderId), String(field), q));
}

export async function registerOptionsAction(orderId: unknown) {
  return read(async () => {
    const opts = await registerOptions(toId(orderId, 'order'));
    if (can(await currentRole(), 'billing.view')) return opts;
    return { ...opts, invoices: [] }; // Production: no invoices / outstanding amounts in the pick lists
  });
}

export async function addRegisterEntryAction(register: unknown, orderId: unknown, input: unknown) {
  // Shop-floor registers (stage, galvanising, inspection) are open to Production; DI, dispatch and billing are not.
  return write(
    async (user) => {
      const key = keyOf(register);
      if (!can(user.role, registerEditCap(key))) throw new UserError('Your account cannot make this change.');
      const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
      const oid = toId(orderId, 'order');
      // Puja 09-12-2026: galvanising OUT without a challan no. = kanta slip lot, challan pending from Tally.
      if (key === 'galv' && i.direction !== 'IN' && !String(i.challanNo ?? '').trim()) {
        const lines = (Array.isArray(i.lines) ? i.lines : []) as { markNo?: unknown; pieces?: unknown }[];
        const { saveGalvOutLot } = await import('@/modules/registers/server/galvOutLots');
        const clean = lines.map((l) => ({ orderId: oid, markNo: String(l.markNo ?? '').trim(), pieces: Math.floor(Number(l.pieces)) })).filter((l) => l.markNo && l.pieces > 0);
        if (!clean.length) throw new UserError('Each line needs a mark no and pieces.');
        const msg = await saveGalvOutLot(i, clean, user);
        return { id: 0, warning: msg };
      }
      const r = await addRegisterEntry(key, oid, i, user);
      // Kanta slips (Puja 09-12-2026) attached in the form go with the saved dispatch / galvanising challan.
      if (i.moveKey && (key === 'dispatch' || key === 'galv')) {
        const { linkMovement } = await import('@/modules/factory/server/kantaSlips');
        await linkMovement(i.moveKey, key === 'dispatch' ? 'DISPATCH' : 'GALV_CHALLAN', [r.id], user).catch(() => 0);
      }
      // Mark-wise dispatch (Puja 18-12-2026): the packing list of the truck is made from its mark lines (no second entry).
      if (key === 'dispatch' && r.id && Array.isArray(i.lines) && i.lines.some((l) => l && typeof l === 'object' && String((l as { markNo?: unknown }).markNo ?? '').trim())) {
        const { createPackingList } = await import('@/modules/packing/server');
        await createPackingList({ source: 'DISPATCH', sourceId: r.id }, user).catch((e: Error) => console.error('[dispatch packing]', e.message));
      }
      return r;
    },
    { roles: [...new Set([...rolesWith('stage.edit'), ...rolesWith('billing.edit')])] }, // + Accounts for invoice / collection / PBG-LC
  );
}

export async function deleteRegisterEntryAction(register: unknown, id: unknown) {
  return write((user) => deleteRegisterEntry(keyOf(register), toId(id, 'entry'), user), { roles: ADMIN_ROLES });
}

/** Inline status change of a PBG / LC / retention entry (Editors). */
export async function updateSecurityStatusAction(id: unknown, status: unknown) {
  return write((user) => updateSecurityStatus(toId(id, 'entry'), status, user), { roles: rolesWith('billing.edit') });
}

/** Galvanising job work pane / pop-up (user 04-12-2026): material live for OUT / IN, and the multi-select save. */
export async function galvReadyAction() {
  return read(async () => {
    const { galvReady } = await import('@/modules/registers/server/galvReady');
    const { galvaniserList } = await import('@/modules/vendor/server/galvOptions');
    const { currentRole } = await import('@/lib/useCanEdit');
    const [d, vendors] = await Promise.all([galvReady(), currentRole().then((r) => galvaniserList(r))]);
    // Fix 20: OUT only to galvanisers with a GI master contract (Admin also "other"); IN from any galvaniser.
    return { ...d, vendors, vendorsIn: d.vendors };
  });
}
export async function saveGalvEntriesAction(input: unknown) {
  return write(
    async (user) => {
      if (!can(user.role, 'galv.edit')) throw new UserError('Your account cannot make this change.');
      const { saveGalvEntries } = await import('@/modules/registers/server/galvReady');
      return saveGalvEntries((input && typeof input === 'object' ? input : {}) as Record<string, unknown>, user);
    },
    { roles: rolesWith('galv.edit'), fallback: 'Could not save the challan' },
  );
}

// Invoice / dispatch / galvanising / annealing challan copies (user 05-12-2026): link on save, list per row, backward trace.
export async function linkCopiesAction(register: unknown, entryId: unknown, docIds: unknown, lines: unknown) {
  return write(async (user) => {
    const { isCopyRegister, linkCopies } = await import('@/modules/registers/server/dispatchDocs');
    if (!isCopyRegister(register)) throw new UserError('Unknown register.');
    if (!can(user.role, register === 'outside' ? 'production.edit' : registerEditCap(register))) throw new UserError('Your account cannot make this change.');
    const ids = (Array.isArray(docIds) ? docIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    const ls = (Array.isArray(lines) ? lines : []) as import('@/lib/registers/dispatchTrace').SectionLine[];
    return linkCopies(register, toId(entryId, 'entry'), ids, ls.slice(0, 200), user);
  });
}
export async function copiesForAction(register: unknown, ids: unknown) {
  return read(async () => {
    const { isCopyRegister, copiesFor } = await import('@/modules/registers/server/dispatchDocs');
    if (!isCopyRegister(register)) throw new UserError('Unknown register.');
    if (register === 'invoice' || register === 'dispatch' || register === 'tsale' || register === 'tscrap' || register === 'scrap') {
      if (!can(await currentRole(), 'billing.view')) return [];
    }
    return copiesFor(register, (Array.isArray(ids) ? ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500));
  });
}
export async function linkLooseCopyAction(docId: unknown, register: unknown, entryId: unknown) {
  return write(async (user) => {
    const { isCopyRegister, linkLooseCopy } = await import('@/modules/registers/server/dispatchDocs');
    if (!isCopyRegister(register)) throw new UserError('Unknown register.');
    if (!can(user.role, register === 'outside' ? 'production.edit' : registerEditCap(register))) throw new UserError('Your account cannot make this change.');
    return linkLooseCopy(toId(docId, 'copy'), register, toId(entryId, 'entry'), user);
  });
}

/** DI edit (Puja 18-12-2026): load one DI with its lines / save the edit (DI editors). */
export async function getDiAction(id: unknown) {
  return read(() => getDi(toId(id, 'DI')));
}

export async function updateDiAction(id: unknown, input: unknown) {
  return write(
    (user) => updateDi(toId(id, 'DI'), (input && typeof input === 'object' ? input : {}) as Record<string, unknown>, user),
    { roles: rolesWith('di.edit') },
  );
}
