import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { partyKey } from '@/lib/legacy/masters';
import { canonicalState } from '@/lib/orders/clientRef';
import { cleanGstin, cleanPan, cleanPhone, matchParty, partyIndex } from '@/lib/vendor/customers';
import { logEdit, obj, str } from '@/modules/registers/server/parse';

// Customer master (Puja 01-12-2026, item 21): party_master rows of type "Customer" + party_contacts.
// Extends the existing party master / aliases (no separate customer table). Dockets and orders carry
// customer_party_id, filled by party name / alias (linkCustomers) – the typed names stay as they are.

const sql = Prisma.sql;

export interface ContactView {
  id: number;
  name: string;
  designation: string | null;
  phone: string | null;
  email: string | null;
  whatsapp: string | null;
  isPrimary: boolean;
  active: boolean;
}
export interface CustomerView {
  id: number;
  name: string;
  address: string | null;
  gstNo: string | null;
  panNo: string | null;
  state: string | null;
  /** Party group (Laser etc., r3 02-12-2026): clubbed in the enquiries party-wise summary. */
  partyGroup: string | null;
  aliases: string[];
  contacts: ContactView[];
  dockets: number;
  orders: number;
  pastOrders: number;
  missing: string[];
}

export async function listCustomers(): Promise<{ customers: CustomerView[]; unlinkedDockets: number; unlinkedOrders: number }> {
  const parties = await prisma.partyMaster.findMany({
    where: { OR: [{ partyTypes: { has: 'Customer' } }, { id: { in: (await prisma.$queryRaw<{ id: number }[]>(sql`SELECT DISTINCT customer_party_id AS id FROM "docket-party-name" WHERE customer_party_id IS NOT NULL`)).map((r) => r.id) } }] },
    include: { aliases: { select: { alias: true } } },
    orderBy: { name: 'asc' },
  });
  const ids = parties.map((p) => p.id);
  const [contacts, counts, [un]] = await Promise.all([
    prisma.partyContact.findMany({ where: { partyId: { in: ids } }, orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }] }),
    ids.length
      ? prisma.$queryRaw<{ id: number; dockets: number; orders: number; past: number }[]>(sql`SELECT p.id,
          (SELECT count(*)::int FROM "docket-party-name" d WHERE d.customer_party_id = p.id) AS dockets,
          (SELECT count(*)::int FROM orders o LEFT JOIN "docket-party-name" d ON d.id = o.docket_id WHERE coalesce(o.customer_party_id, d.customer_party_id) = p.id) AS orders,
          (SELECT count(*)::int FROM lg_order lo WHERE lo.party_id = p.id) AS past
        FROM party_master p WHERE p.id IN (${Prisma.join(ids)})`)
      : Promise.resolve([]),
    prisma.$queryRaw<{ dockets: number; orders: number }[]>(sql`SELECT
        (SELECT count(*)::int FROM "docket-party-name" WHERE customer_party_id IS NULL AND nullif(btrim(party_name), '') IS NOT NULL) AS dockets,
        (SELECT count(*)::int FROM orders o JOIN "docket-party-name" d ON d.id = o.docket_id WHERE o.customer_party_id IS NULL AND d.customer_party_id IS NULL) AS orders`),
  ]);
  const cnt = new Map(counts.map((c) => [c.id, c]));
  return {
    customers: parties.map((p) => {
      const cs = contacts.filter((c) => c.partyId === p.id);
      const missing = [!p.address && 'address', !p.gstNo && 'GST', !p.state && 'state', !cs.some((c) => c.active) && 'contact'].filter((x): x is string => !!x);
      return {
        id: p.id,
        name: p.name,
        address: p.address,
        gstNo: p.gstNo,
        panNo: p.panNo,
        state: p.state,
        partyGroup: p.partyGroup,
        aliases: p.aliases.map((a) => a.alias).filter((a) => a !== p.name),
        contacts: cs.map((c) => ({ id: c.id, name: c.name, designation: c.designation, phone: c.phone, email: c.email, whatsapp: c.whatsapp, isPrimary: c.isPrimary, active: c.active })),
        dockets: cnt.get(p.id)?.dockets ?? 0,
        orders: cnt.get(p.id)?.orders ?? 0,
        pastOrders: cnt.get(p.id)?.past ?? 0,
        missing,
      };
    }),
    unlinkedDockets: un?.dockets ?? 0,
    unlinkedOrders: un?.orders ?? 0,
  };
}

/** Create (id null) or update a customer: name, address, GST, PAN, state. An existing party of the same name gets the Customer type. */
export async function saveCustomer(id: number | null, raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const data: Prisma.PartyMasterUpdateInput = {};
  if ('address' in i) data.address = str(i.address, 1000);
  if ('gstNo' in i) {
    const g = cleanGstin(i.gstNo);
    if (g.error) throw new UserError(g.error);
    data.gstNo = g.gst;
    if (g.gst && !String(i.panNo ?? '').trim()) data.panNo = g.gst.slice(2, 12);
  }
  if ('panNo' in i && String(i.panNo ?? '').trim()) {
    const p = cleanPan(i.panNo);
    if (p.error) throw new UserError(p.error);
    data.panNo = p.pan;
  }
  if ('state' in i) {
    const s = str(i.state, 60);
    const c = s ? canonicalState(s) : null;
    if (s && !c) throw new UserError(`"${s}" is not an Indian state / UT.`);
    data.state = c;
  }
  return prisma.$transaction(async (tx) => {
    if (id === null) {
      const name = str(i.name, 200);
      if (!name) throw new UserError('Customer name is required.');
      const key = partyKey(name);
      if (!key) throw new UserError('Customer name is not valid.');
      const ex = await tx.partyMaster.findUnique({ where: { partyKey: key } });
      const rec = ex
        ? await tx.partyMaster.update({ where: { id: ex.id }, data: { ...data, partyTypes: [...new Set([...ex.partyTypes, 'Customer'])] } })
        : await tx.partyMaster.create({ data: { ...(data as Prisma.PartyMasterCreateInput), name, partyKey: key, partyTypes: ['Customer'], source: `Customer master (${user.name})` } });
      if (!(await tx.partyAlias.findUnique({ where: { alias: name } }))) await tx.partyAlias.create({ data: { partyId: rec.id, alias: name, sources: ['CUSTOMER_MASTER'] } });
      await logEdit(tx, user, 'party_master', rec.id, 'CUSTOMER (new)', ex ? 'existing party' : null, { name, ...data });
      return { id: rec.id };
    }
    const before = await tx.partyMaster.findUnique({ where: { id } });
    if (!before) throw new UserError('Customer not found.');
    const upd: Prisma.PartyMasterUpdateInput = { ...data };
    if (!before.partyTypes.includes('Customer')) upd.partyTypes = [...before.partyTypes, 'Customer'];
    await tx.partyMaster.update({ where: { id }, data: upd });
    const b = before as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(data)) if (String(b[k] ?? '') !== String(v ?? '')) await logEdit(tx, user, 'party_master', id, k, b[k] ?? null, v ?? null);
    return { id };
  });
}

export async function addContact(partyId: number, raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const name = str(i.name, 120);
  if (!name) throw new UserError('Contact name is required.');
  const phone = cleanPhone(i.phone);
  const wa = cleanPhone(i.whatsapp === undefined || i.whatsapp === '' ? i.phone : i.whatsapp);
  if (phone.error) throw new UserError(phone.error);
  if (wa.error) throw new UserError(`WhatsApp: ${wa.error}`);
  const email = str(i.email, 200);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new UserError(`"${email}" is not an e-mail address.`);
  if (!phone.phone && !email && !wa.phone) throw new UserError('Give a phone, e-mail or WhatsApp number.');
  return prisma.$transaction(async (tx) => {
    if (!(await tx.partyMaster.findUnique({ where: { id: partyId }, select: { id: true } }))) throw new UserError('Customer not found.');
    const isPrimary = i.isPrimary === true || i.isPrimary === 'true';
    if (isPrimary) await tx.partyContact.updateMany({ where: { partyId }, data: { isPrimary: false } });
    const c = await tx.partyContact.create({
      data: { partyId, name, designation: str(i.designation, 120), phone: phone.phone, email, whatsapp: wa.phone, isPrimary, remarks: str(i.remarks, 300), createdByName: user.name },
    });
    await logEdit(tx, user, 'party_contacts', c.id, 'CREATED', null, { partyId, name, phone: phone.phone, email, whatsapp: wa.phone });
    return { id: c.id };
  });
}

export async function setContactActive(id: number, active: boolean, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const c = await tx.partyContact.findUnique({ where: { id } });
    if (!c) throw new UserError('Contact not found.');
    await tx.partyContact.update({ where: { id }, data: { active, ...(active ? {} : { isPrimary: false }) } });
    await logEdit(tx, user, 'party_contacts', id, 'active', c.active, active);
    return { id };
  });
}

/**
 * Link dockets and orders to the customer master by party name / alias (only where not linked yet).
 * A docket party with no match becomes a new customer (type Customer, source "Dockets") when `create`.
 */
export async function linkCustomers(create: boolean, user: AuthUser) {
  const parties = await prisma.partyMaster.findMany({ include: { aliases: { select: { alias: true } } } });
  const index = partyIndex(parties.map((p) => ({ id: p.id, name: p.name, aliases: p.aliases.map((a) => a.alias) })));
  const dockets = await prisma.$queryRaw<{ id: number; party_name: string }[]>(sql`SELECT id, party_name FROM "docket-party-name" WHERE customer_party_id IS NULL AND nullif(btrim(party_name), '') IS NOT NULL`);
  let created = 0;
  let docketsLinked = 0;
  const unmatched = new Set<string>();
  await prisma.$transaction(
    async (tx) => {
      for (const d of dockets) {
        let pid = matchParty(d.party_name, index);
        if (pid === null && create) {
          const name = d.party_name.replace(/\s+/g, ' ').trim();
          const key = partyKey(name);
          if (key) {
            const p = await tx.partyMaster.create({ data: { name, partyKey: key, partyTypes: ['Customer'], source: 'Dockets (customer link)' } });
            if (!(await tx.partyAlias.findUnique({ where: { alias: name } }))) await tx.partyAlias.create({ data: { partyId: p.id, alias: name, sources: ['DOCKET'] } });
            await logEdit(tx, user, 'party_master', p.id, 'CUSTOMER (from dockets)', null, name);
            index.set(key, p.id);
            pid = p.id;
            created++;
          }
        }
        if (pid === null) {
          unmatched.add(d.party_name);
          continue;
        }
        await tx.$executeRaw(sql`UPDATE "docket-party-name" SET customer_party_id = ${pid} WHERE id = ${d.id} AND customer_party_id IS NULL`);
        // a matched existing party becomes a customer too
        await tx.$executeRaw(sql`UPDATE party_master SET party_types = array_append(party_types, 'Customer') WHERE id = ${pid} AND NOT ('Customer' = ANY(party_types))`);
        await logEdit(tx, user, 'docket-party-name', d.id, 'customer_party_id', null, pid);
        docketsLinked++;
      }
    },
    { timeout: 120_000 },
  );
  // Orders: the PO's own client name when it names a known party, else the docket's customer.
  const orders = await prisma.$queryRaw<{ id: number; client: string | null; dc: number | null }[]>(sql`SELECT o.id, o.client, d.customer_party_id AS dc FROM orders o JOIN "docket-party-name" d ON d.id = o.docket_id WHERE o.customer_party_id IS NULL`);
  let ordersLinked = 0;
  await prisma.$transaction(async (tx) => {
    for (const o of orders) {
      const pid = matchParty(o.client, index) ?? o.dc;
      if (pid === null) continue;
      await tx.$executeRaw(sql`UPDATE orders SET customer_party_id = ${pid} WHERE id = ${o.id} AND customer_party_id IS NULL`);
      await logEdit(tx, user, 'orders', o.id, 'customer_party_id', null, pid);
      ordersLinked++;
    }
  });
  return { docketsLinked, ordersLinked, created, unmatched: [...unmatched].slice(0, 50) };
}

/** Dockets and orders of one customer. */
export async function customerLinks(partyId: number) {
  const [dockets, orders] = await Promise.all([
    prisma.$queryRaw<{ id: number; docket_no: string | null; party_name: string | null; state: string | null }[]>(sql`SELECT id, docket_no_qtn_no AS docket_no, party_name, state FROM "docket-party-name" WHERE customer_party_id = ${partyId} ORDER BY id DESC LIMIT 200`),
    prisma.$queryRaw<{ id: number; po_number: string; po_date: Date; state: string | null }[]>(sql`SELECT o.id, o.po_number, o.po_date, o.state FROM orders o LEFT JOIN "docket-party-name" d ON d.id = o.docket_id
      WHERE coalesce(o.customer_party_id, d.customer_party_id) = ${partyId} ORDER BY o.po_date DESC LIMIT 200`),
  ]);
  return {
    dockets: dockets.map((d) => ({ id: d.id, docketNo: d.docket_no, partyName: d.party_name, state: d.state })),
    orders: orders.map((o) => ({ id: o.id, poNumber: o.po_number, poDate: o.po_date.toISOString().slice(0, 10), state: o.state })),
  };
}
