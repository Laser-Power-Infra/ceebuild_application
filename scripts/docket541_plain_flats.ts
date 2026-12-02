// CEE-000541 (Puja 02-12-2026): GI flats quoted per running metre had no BOM and no rate.
// Adds the missing flat sizes to the RM purchase list (standard kg/m from the section master, FLAT family
// rate), makes one plain-supply BOM per item (1 m of the section, finish from the item), runs the BOM
// check and saves the costing (applied when the check passes, else a draft for Puja).
//   node --env-file=.env --conditions=react-server --import tsx scripts/docket541_plain_flats.ts [--apply]
export {};
const APPLY = process.argv.includes('--apply');
async function main() {
  process.env.BOM_CHECK_MAIL = 'off';
  const { prisma } = await import('../src/lib/prisma');
  const { upsertPurchaseItem } = await import('../src/modules/costing/server/master');
  const { createBomFromLines } = await import('../src/modules/costing/server/itemBom');
  const { saveCosting, previewCosting } = await import('../src/modules/costing/server/compute');
  const { runBomCheck } = await import('../src/modules/bomCheck/server/run');
  const { sectionKey } = await import('../src/lib/bom/parse');
  const u = await prisma.user.findFirst({ where: { role: 'Admin', name: { contains: 'Puja', mode: 'insensitive' } } });
  if (!u) throw new Error('No Puja admin user');
  const user = { id: u.id, username: u.username, name: `${u.name} (CEE-000541 plain flats fix)`, role: 'Admin' } as import('../src/lib/auth/server').AuthUser;
  const docket = await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: 'CEE-000541' } });
  const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: 'CEE-000541' }, orderBy: { id: 'asc' } });
  const plan = items.map((i) => {
    const m = String(i.itemNameParty).match(/flat\s*(\d+)\s*x\s*(\d+)/i);
    const section = m ? `FLAT ${m[1]}x${m[2]}` : null;
    return { i, section, key: section ? sectionKey(section) : null };
  });
  for (const p of plan) console.log(p.i.id, p.i.itemNameParty, p.i.uom, p.i.qty, '->', p.section, p.key);
  if (!APPLY) return console.log('dry run; add --apply');
  const onList = new Set((await prisma.rmPurchaseItem.findMany({ select: { sectionKey: true } })).map((x) => x.sectionKey));
  for (const p of plan) if (p.key && !onList.has(p.key)) { await upsertPurchaseItem({ label: p.section!.replace('FLAT', 'Flat'), category: 'FLAT', active: true, sortOrder: 0 }, user); onList.add(p.key); console.log('added to RM list', p.key); }
  const bomIds: number[] = [];
  for (const p of plan) {
    if (!p.section) continue;
    const has = await prisma.itemBom.findFirst({ where: { itemId: p.i.id } });
    if (has) { console.log('item', p.i.id, 'already has BOM', has.id); bomIds.push(has.id); continue; }
    const r = await createBomFromLines(p.i.id, { source: 'MANUAL', structureType: `${p.section} – plain supply`, note: 'Plain section supply per running metre: 1 m of the section (CEE-000541, Puja 02-12-2026)', lines: [{ description: `${p.i.itemNameParty} – plain supply (1 m of section)`, section: p.section, lengthMm: 1000, qtyPerSet: 1, category: 'STRUCTURE', scope: 'IN_SCOPE', fabCat: 'CH_ANG' }] }, user);
    console.log('BOM', r.id, 'for item', p.i.id); bomIds.push(r.id);
  }
  const run = await runBomCheck(docket!.id, { trigger: 'BOM_CREATED', triggerDetail: 'CEE-000541 plain flats fix', byName: user.name, force: true, skipOffer: true });
  console.log('BOM check', JSON.stringify(run).slice(0, 1500));
  for (const bomId of bomIds) {
    const bom = await prisma.itemBom.findUnique({ where: { id: bomId } });
    const pv = await previewCosting(bomId, {});
    const apply = bom!.status === 'CONFIRMED' && pv.result.checks.ok;
    const c = await saveCosting(bomId, { apply, note: 'CEE-000541 plain flats fix (Puja 02-12-2026)' }, user);
    const it = await prisma.itemTable.findUnique({ where: { id: bom!.itemId } });
    console.log('item', bom!.itemId, 'bom', bomId, bom!.status, 'applied', apply, 'sell/kg', String(pv.result.structure?.sellPerKg ?? ''), 'item price', it!.price, it!.uomOfQtn, 'checks', pv.result.checks.messages.join(' | '), JSON.stringify(c).slice(0, 200));
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
