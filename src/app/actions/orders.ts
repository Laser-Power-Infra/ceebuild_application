'use server';

import { read, write, cleanQuery, toId, UserError } from '@/lib/actionResult';
import { prisma } from '@/lib/prisma';
import { normalizeDocketNo } from '@/lib/dockets';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { currentRole, moneySafeOrder, withoutMoney } from '@/lib/useCanEdit';
import { isFactoryLogin, ordersScopeFor } from '@/lib/auth/permissions';
import { factoryOrderView } from '@/lib/orders/worksOrder';
import { orderSectionCounts } from '@/modules/orders/server/sectionCounts';
import { getOrder, listOrders, listOrdersFacet, searchDockets } from '@/modules/orders/server/query';
import { noDocketId } from '@/modules/orders/server/noDocket';
import { createOrder, changeOrderDocket, deleteOrder, updateOrderTerms, cancelOrder, reopenOrder, setCancelledMt } from '@/modules/orders/server/mutations';

// Production sees only "his" orders (production activity), ordersScopeFor() in permissions.ts.
export async function listOrdersAction(query: unknown) {
  return read(async () => {
    const scope = ordersScopeFor(await currentRole());
    return withoutMoney(cleanQuery(query), (q) => listOrders(q, scope));
  });
}

export async function listOrdersFacetAction(key: unknown, query: unknown) {
  return read(async () => listOrdersFacet(String(key), cleanQuery(query), ordersScopeFor(await currentRole())));
}

/** Record counts per order-page sub-section (no money): empty ones are folded away on the order page. */
export async function orderSectionCountsAction(id: unknown) {
  return read(() => orderSectionCounts(toId(id, 'order')));
}

export async function getOrderAction(id: unknown) {
  // Rule 241: a Factory / QC login gets the order as its works order no. (no party fields), as on the order page.
  return read(async () => {
    const o = await moneySafeOrder(await getOrder(toId(id, 'order')));
    return o && isFactoryLogin(await currentRole()) ? factoryOrderView(o) : o;
  });
}

export async function searchDocketsAction(q: unknown) {
  return read(() => searchDockets(String(q ?? '').slice(0, 100)));
}

export async function createOrderAction(input: unknown) {
  const i = (input ?? {}) as Record<string, unknown>;
  return write(async (user) =>
    createOrder(
      {
        // "No docket for this order": the shared placeholder docket (an Admin moves it to the real docket later).
        docketId: i.noDocket === true ? await noDocketId(user.name) : toId(i.docketId, 'docket'),
        poNumber: String(i.poNumber ?? ''),
        poDate: String(i.poDate ?? ''),
        client: i.client ? String(i.client) : undefined,
        remarks: i.remarks ? String(i.remarks) : undefined,
      },
      user,
    ),
  );
}

/** Admin, from the PO tab: the docket is given by its number (e.g. CEE-000527). */
export async function changeOrderDocketByNoAction(id: unknown, docketNo: unknown, reason: unknown, client?: unknown) {
  return write(async (user) => {
    const no = normalizeDocketNo(String(docketNo ?? ''));
    const d = no ? await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: { equals: no, mode: 'insensitive' } }, select: { id: true } }) : null;
    if (!d) throw new UserError(`Docket ${String(docketNo ?? '').trim() || '(blank)'} not found.`);
    return changeOrderDocket(toId(id, 'order'), d.id, String(reason ?? ''), user, { client: typeof client === 'string' && client.trim() ? client : undefined });
  }, { roles: ADMIN_ROLES });
}

/** Admin: put the order on another docket (offer), with the reason; optional customer name fix. */
export async function changeOrderDocketAction(id: unknown, docketId: unknown, reason: unknown, client?: unknown) {
  return write((user) => changeOrderDocket(toId(id, 'order'), toId(docketId, 'docket'), String(reason ?? ''), user, { client: typeof client === 'string' ? client : undefined }), { roles: ADMIN_ROLES });
}

export async function deleteOrderAction(id: unknown) {
  return write((user) => deleteOrder(toId(id, 'order'), user), { roles: ADMIN_ROLES });
}

export async function updateOrderTermsAction(id: unknown, input: unknown) {
  const i = (input ?? {}) as Record<string, unknown>;
  return write((user) =>
    updateOrderTerms(
      toId(id, 'order'),
      { ...('contractValue' in i ? { contractValue: i.contractValue } : {}), ...('deliveryDue' in i ? { deliveryDue: i.deliveryDue } : {}) },
      user,
    ),
  );
}

/** Admin: cancel / supersede an order (FormData: reason, replacedByPo, cancelDate, note, file). */
export async function cancelOrderAction(id: unknown, form: FormData) {
  return write(async (user) => {
    const f = form.get('file');
    const file = f instanceof File && f.size > 0 ? { name: f.name, type: f.type, buffer: Buffer.from(await f.arrayBuffer()) } : null;
    if (file && file.buffer.length > 15 * 1024 * 1024) throw new UserError('The attachment is larger than 15 MB.');
    return cancelOrder(toId(id, 'order'), { reason: String(form.get('reason') ?? ''), replacedByPo: String(form.get('replacedByPo') ?? ''), cancelDate: String(form.get('cancelDate') ?? ''), note: String(form.get('note') ?? ''), file }, user);
  }, { roles: ADMIN_ROLES });
}

/** Upload the client's PO copy on the order (supply-history orders: "PO copy pending – upload gradually"). */
export async function uploadPoCopyAction(id: unknown, form: FormData) {
  return write(async (user) => {
    const f = form.get('file');
    const file = f instanceof File && f.size > 0 ? { name: f.name, type: f.type, buffer: Buffer.from(await f.arrayBuffer()) } : null;
    const { uploadPoCopy } = await import('@/modules/orders/server/poCopyUpload');
    return uploadPoCopy(toId(id, 'order'), file, user);
  });
}

export async function reopenOrderAction(id: unknown, why: unknown) {
  return write((user) => reopenOrder(toId(id, 'order'), String(why ?? ''), user), { roles: ADMIN_ROLES });
}

export async function setCancelledMtAction(id: unknown, mt: unknown, why: unknown) {
  return write((user) => setCancelledMt(toId(id, 'order'), mt, String(why ?? ''), user), { roles: ADMIN_ROLES });
}

/** Contract document repository: every document of the order in the 11 folders, nested (Puja 05-12-2026). */
export async function orderRepositoryAction(id: unknown) {
  return read(async () => {
    const { orderRepository } = await import('@/modules/orders/server/docRepository');
    return orderRepository(toId(id, 'order'), (await currentRole()) ?? 'Guest');
  });
}
