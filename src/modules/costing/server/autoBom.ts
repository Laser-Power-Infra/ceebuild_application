import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { familyOf } from '@/lib/costing/calc';
import { plainSectionOf } from '@/lib/costing/plainSection';
import { createBomFromLines } from './itemBom';
import { previewCosting, saveCosting } from './compute';

export interface AutoBomResult {
  bomId: number;
  section: string;
  applied: boolean;
  note: string;
}

/**
 * Plain section supply (Puja 02-12-2026, CEE-000541): when the BOM page of an item that is just a rolled
 * section ("GI Flat 65X12 mm" per m / kg / MT) opens with no BOM, the BOM is made automatically – 1 m of the
 * section, cutting only, finish from the item – then the BOM check runs and the costing is saved; the price is
 * applied when the check passes (Approved – auto), else it waits for Puja like any other BOM.
 * A section with a standard kg/m but not yet on the RM purchase list is added to it (its family RM rate
 * applies), logged in edit_logs. Returns null when nothing was done.
 */
export async function autoPlainSectionBom(itemId: number, user: AuthUser): Promise<AutoBomResult | null> {
  const item = await prisma.itemTable.findUnique({ where: { id: itemId }, select: { id: true, itemNameParty: true, uom: true, docketNoQtnNo: true } });
  if (!item) return null;
  const plain = plainSectionOf(item.itemNameParty, item.uom);
  if (!plain) return null;
  if (await prisma.itemBom.findFirst({ where: { itemId }, select: { id: true } })) return null;

  // Standard weight must exist (section master) – weights are never typed.
  const sec = await prisma.sectionMaster.findUnique({ where: { sectionKey: plain.key }, select: { sectionKey: true, approved: true } });
  if (!sec) return null;
  const onList = await prisma.rmPurchaseItem.findUnique({ where: { sectionKey: plain.key } });
  if (!onList) {
    const fam = familyOf(plain.key);
    if (!fam) return null;
    const row = await prisma.rmPurchaseItem.create({ data: { sectionKey: plain.key, label: plain.section.replace(/^FLAT/, 'Flat'), category: fam, active: true, sortOrder: 0 } });
    await prisma.editLog.create({
      data: {
        tableName: 'rm_purchase_items',
        recordId: row.id,
        fieldName: 'ALL_FIELDS',
        oldValue: 'NONE (New Record)',
        newValue: JSON.stringify({ sectionKey: plain.key, label: row.label, category: fam, reason: `auto: plain supply item #${itemId}` }),
        ...auditUser(user),
      },
    });
  } else if (!onList.active) return null;

  const bom = await createBomFromLines(
    itemId,
    {
      source: 'MANUAL',
      structureType: `${plain.section} – plain supply`,
      note: 'Made automatically: plain section supply = 1 m of the section (cutting only).',
      lines: [{ description: `${item.itemNameParty} – plain supply (1 m of section)`, section: plain.section, lengthMm: 1000, qtyPerSet: 1, category: 'STRUCTURE', scope: 'IN_SCOPE' }],
    },
    user,
  );

  // Run the BOM check now (not after the debounce) so the price can be applied in the same visit.
  const docket = item.docketNoQtnNo ? await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: item.docketNoQtnNo }, select: { id: true } }) : null;
  if (docket) {
    const { runBomCheck } = await import('@/modules/bomCheck/server/run');
    await runBomCheck(docket.id, { trigger: 'BOM_CREATED', triggerDetail: `auto plain-supply BOM #${bom.id} for item #${itemId}`, byName: user.name, skipOffer: true }).catch((e) =>
      console.error('auto BOM check failed', e),
    );
  }
  const fresh = await prisma.itemBom.findUnique({ where: { id: bom.id }, select: { status: true } });
  const pv = await previewCosting(bom.id, {});
  const apply = fresh?.status === 'CONFIRMED' && pv.result.checks.ok;
  await saveCosting(bom.id, { apply, note: 'Auto: plain section supply' }, user);
  return {
    bomId: bom.id,
    section: plain.section,
    applied: apply,
    note: apply ? 'BOM made and costed automatically; price applied.' : `BOM made and costed automatically; price not applied yet: ${pv.result.checks.messages.slice(0, 2).join(' ')}`,
  };
}
