import 'server-only';
import { cache } from 'react';
import { createHash } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { accountsAiJson } from '@/lib/accounts/ai';
import { geminiConfigured } from '@/lib/gemini';
import { itemKey, ruleSectionMatch, type SectionOpt } from '@/lib/fix/itemMatch';
import { isRmItem } from '@/lib/finance/takeover';
import { categoryLabel, genericFamily } from '@/lib/fix/genericSteel';
import { FIX_MIGRATION_TEXT, fixTableMissing } from './records';

// Tally item name -> section (Puja 06-12-2026): saved once from a Fix, applies to every voucher with that item name and
// with the same normalised name ("similar fixes are auto applied"). Recorded in edit_logs.

export interface ItemMapHit {
  sectionKey: string | null;
  notSteel: boolean;
  via: 'name' | 'similar';
}

/** Lookup of saved item mappings (per request): exact name, else the same normalised name. */
export const itemMapLookup = cache(async () => {
  const rows = await prisma.tallyItemMap.findMany({ where: { status: 'CONFIRMED' } }).catch(() => []);
  const byName = new Map(rows.map((r) => [r.itemName.trim().toUpperCase(), r]));
  const byKey = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!byKey.has(r.itemKey)) byKey.set(r.itemKey, r);
  return (name: string | null | undefined): ItemMapHit | null => {
    if (!name) return null;
    const r = byName.get(name.trim().toUpperCase());
    if (r) return { sectionKey: r.sectionKey, notSteel: r.notSteel, via: 'name' };
    const k = itemKey(name);
    const s = k ? byKey.get(k) : undefined;
    return s ? { sectionKey: s.sectionKey, notSteel: s.notSteel, via: 'similar' } : null;
  };
});

/** RM steel test that honours the saved item mappings first (then the name rule). */
export const rmItemTest = cache(async () => {
  const look = await itemMapLookup();
  return (name: string | null | undefined) => {
    const h = look(name);
    // Generic steel item ("MS FLAT"): category only – steel unless saved as not steel (Puja 06-12-2026).
    if (genericFamily(name)) return !h?.notSteel;
    if (h) return !h.notSteel && !!h.sectionKey;
    return isRmItem(name);
  };
});

export const sectionOptions = cache(async (): Promise<SectionOpt[]> => {
  const s = await prisma.sectionMaster.findMany({ where: { approved: true }, select: { sectionKey: true, label: true }, orderBy: { sectionKey: 'asc' } });
  return s;
});

/** Best section for an item name: rules first; AI (lite, cached per name) only when the rules find nothing. */
export async function suggestSection(itemName: string): Promise<{ sectionKey: string | null; by: 'rule' | 'AI' | null; how: string | null; others: string[] }> {
  const opts = await sectionOptions();
  const rule = ruleSectionMatch(itemName, opts);
  if (rule.length) return { sectionKey: rule[0].sectionKey, by: 'rule', how: rule[0].how, others: rule.slice(1).map((r) => r.sectionKey) };
  if (!geminiConfigured()) return { sectionKey: null, by: null, how: null, others: [] };
  try {
    const keys = opts.map((o) => o.sectionKey);
    const { data } = await accountsAiJson<{ sectionKey: string | null; notSteel: boolean }>({
      purpose: 'fix_suggest_item',
      guardPurpose: 'fix_suggest',
      hash: createHash('sha256').update(itemName.trim().toUpperCase()).digest('hex'),
      lite: true,
      prompt: `A Tally purchase item name of a steel fabricator: "${itemName}". Pick the one section key from this list that the item is (same family and size), or null if none fits or the item is not steel stock (consumable, service, bolts, paint):\n${keys.join(', ')}`,
      schema: { type: 'object', properties: { sectionKey: { type: 'string', nullable: true }, notSteel: { type: 'boolean' } }, required: ['sectionKey', 'notSteel'] },
    });
    const k = data.sectionKey && keys.includes(data.sectionKey) ? data.sectionKey : null;
    return { sectionKey: k, by: k ? 'AI' : null, how: k ? 'AI best match' : data.notSteel ? 'AI: looks like not steel stock' : null, others: [] };
  } catch {
    return { sectionKey: null, by: null, how: null, others: [] };
  }
}

/** Save a mapping (section, or not steel). Returns how many other Tally item names with the same normalised name it now covers. */
export async function saveItemMap(o: { itemName: string; sectionKey: string | null; notSteel: boolean; how: string }, user: AuthUser) {
  const name = o.itemName.trim();
  if (!name) throw new UserError('Item name missing.');
  if (!o.notSteel && genericFamily(o.itemName))
    throw new UserError(`"${o.itemName}" has no size: it maps to the category ${categoryLabel(genericFamily(o.itemName)!)} only. The size is taken per voucher from the GRN (Fix screen of the voucher).`);
  if (!o.notSteel) {
    if (!o.sectionKey) throw new UserError('Choose the section.');
    const s = await prisma.sectionMaster.findUnique({ where: { sectionKey: o.sectionKey }, select: { sectionKey: true } });
    if (!s) throw new UserError('That section is not in the section master – add it there first.');
  }
  const key = itemKey(name);
  const cur = await prisma.tallyItemMap.findUnique({ where: { itemName: name } }).catch((e) => {
    if (fixTableMissing(e)) throw new UserError(FIX_MIGRATION_TEXT);
    throw e;
  });
  const data = { itemKey: key, sectionKey: o.notSteel ? null : o.sectionKey, notSteel: o.notSteel, status: 'CONFIRMED', how: o.how, mappedByName: user.name, mappedAt: new Date() };
  const row = cur ? await prisma.tallyItemMap.update({ where: { id: cur.id }, data }) : await prisma.tallyItemMap.create({ data: { itemName: name, ...data } });
  // Similar names (same normalised name) in the Tally purchases / stock now map through this row.
  const similar = await prisma.tlPurchase.findMany({ where: { itemName: { not: null } }, select: { itemName: true }, distinct: ['itemName'] }).catch(() => []);
  const covered = similar.filter((s) => s.itemName && s.itemName.trim().toUpperCase() !== name.toUpperCase() && itemKey(s.itemName) === key).map((s) => s.itemName!);
  const who = auditUser(user);
  await prisma.editLog.create({ data: { tableName: 'tally_item_map', recordId: row.id, fieldName: cur ? 'MAPPING' : 'ALL_FIELDS', oldValue: cur ? JSON.stringify({ section: cur.sectionKey, notSteel: cur.notSteel }) : 'NONE (New Record)', newValue: JSON.stringify({ item: name, section: data.sectionKey, notSteel: o.notSteel, how: o.how, alsoCovers: covered.slice(0, 20) }), userId: who.userId ?? null, userName: who.userName } });
  return { id: row.id, covered };
}
