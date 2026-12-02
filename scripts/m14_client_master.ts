export {};
// M14 (Puja 28-11 / 01-12-2026, audit B task 5): one-time link of orders.client spellings to the customer
// master (party_master type Customer + party_aliases), e.g. "LANARSY INFRA LIMITED" / "Lanarsy Infra Limited"
// / "M/S Lanarsy Infra Limited" -> one master. Matching key = legacy partyKey() (legal form, state suffix and
// a leading "M/S" dropped). When several masters share the key (duplicate masters), the one whose own key
// equals it wins and the others are reported as merge candidates (never merged / deleted here).
// --apply: sets orders.customer_party_id, sets orders.client to the master name (so every screen shows the
// master name), adds the order spelling as an alias (source ORDERS) – all logged in edit_logs.
// Orders with no master are only listed (create the customer in the master, then re-run).
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/m14_client_master.ts [--apply]
import { prisma } from '../src/lib/prisma';
import { partyKey } from '../src/lib/legacy/masters';
import { normaliseClientName } from '../src/lib/orders/clientRef';

const apply = process.argv.includes('--apply');
const WHO = 'M14 client master script';
const keyOf = (s: string | null | undefined) => partyKey(String(s ?? '').replace(/^\s*M\s*\/\s*S\.?\s+/i, ''));

(async () => {
  console.log(apply ? '== APPLY ==' : '== DRY RUN (add --apply) ==');
  const masters = await prisma.partyMaster.findMany({ where: { partyTypes: { has: 'Customer' } }, include: { aliases: true }, orderBy: { id: 'asc' } });
  const byKey = new Map<string, typeof masters>();
  for (const m of masters) {
    const keys = new Set([keyOf(m.name), ...m.aliases.map((a) => keyOf(a.alias))].filter(Boolean));
    for (const k of keys) byKey.set(k, [...(byKey.get(k) ?? []), m]);
  }
  const orders = await prisma.order.findMany({ select: { id: true, poNumber: true, client: true, customerPartyId: true, docket: { select: { partyName: true } } }, orderBy: { id: 'asc' } });
  const unmatched: string[] = [];
  const dupNote = new Set<string>();
  let changed = 0;
  let same = 0;
  for (const o of orders) {
    const raw = o.client || o.docket?.partyName || null;
    const k = keyOf(normaliseClientName(raw));
    const hits = [...new Map((byKey.get(k) ?? []).map((m) => [m.id, m])).values()];
    if (!k || !hits.length) {
      unmatched.push(`${o.poNumber}: "${raw ?? ''}"`);
      continue;
    }
    const m = hits.find((h) => h.partyKey === k) ?? hits[0];
    if (hits.length > 1) dupNote.add(`key ${k}: masters ${hits.map((h) => `#${h.id} "${h.name}"`).join(', ')} -> using #${m.id}`);
    if (o.customerPartyId === m.id && o.client === m.name) {
      same++;
      continue;
    }
    changed++;
    console.log(`${o.poNumber}: "${o.client ?? ''}" (party ${o.customerPartyId ?? '-'}) -> #${m.id} "${m.name}"`);
    if (!apply) continue;
    await prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id: o.id }, data: { customerPartyId: m.id, client: m.name } });
      await tx.editLog.create({ data: { tableName: 'orders', recordId: o.id, fieldName: 'client', oldValue: o.client, newValue: m.name, userName: WHO } });
      if (o.customerPartyId !== m.id)
        await tx.editLog.create({ data: { tableName: 'orders', recordId: o.id, fieldName: 'customer_party_id', oldValue: o.customerPartyId === null ? null : String(o.customerPartyId), newValue: String(m.id), userName: WHO } });
      if (raw && !m.aliases.some((a) => a.alias === raw)) {
        const exists = await tx.partyAlias.findUnique({ where: { alias: raw } });
        if (!exists) {
          const a = await tx.partyAlias.create({ data: { partyId: m.id, alias: raw, sources: ['ORDERS'] } });
          m.aliases.push(a);
          await tx.editLog.create({ data: { tableName: 'party_aliases', recordId: a.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ partyId: m.id, alias: raw }), userName: WHO } });
        }
      }
    });
  }
  console.log(`\nOrders: ${orders.length}, to link / rename: ${changed}, already on the master: ${same}, no master: ${unmatched.length}`);
  if (dupNote.size) console.log(`Duplicate customer masters (merge candidates, not touched):\n  ${[...dupNote].join('\n  ')}`);
  if (unmatched.length) console.log(`No customer master (add to party_master as Customer, then re-run):\n  ${unmatched.join('\n  ')}`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
