// Short-supply rework for an earlier order (Puja 05-12-2026: "assam short supply 100 sets k against jo 75 x 6 ka flat h
// uska rework request create krk indent create krk auto approve krdo" – "assam ka jo previous order h wo identify krk usi
// k against marking krna h").
//
// 1. Finds the parent order: delivery / billing state, project or client text matching --state (default Assam), not a
//    rework order itself, whose current BOM has a line of --section (default FLAT 75x6). Prints every candidate.
// 2. Plan: every matching BOM mark × --sets (default 100) sets: nos = qty per set × sets, kg from the BOM unit weight.
// 3. --apply (one candidate, or --po <PO no.>): creates the rework order (createRework: Rs 0, parent's client / state,
//    stages from the parent mark's routing + galvanising / inspection / packing / dispatch), puts the parent's section,
//    cut length and kg/m on the rework BOM marks and the parent's routing on them, runs the indent job (draft indent of
//    the rework order) and issues it with the override "auto-approved by <Admin>" (R96 misses logged, not blocked).
//    Every step is in edit_logs through the app functions; the rework order is shown on the parent PO.
//
//   node --env-file=.env --conditions=react-server --import tsx scripts/short_supply_rework.ts             (dry run)
//   ... --state Assam --section "FLAT 75x6" --sets 100 [--po <PO no.>]
//   ... --apply --by <active Admin username> [--po <PO no.>]
//
// Take a DB backup before --apply.

export {};

const argv = process.argv.slice(2);
const arg = (k: string) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const apply = argv.includes('--apply');
const stateQ = (arg('--state') ?? 'Assam').trim();
const sectionQ = (arg('--section') ?? 'FLAT 75x6').trim();
const sets = Number(arg('--sets') ?? 100);
const poQ = arg('--po')?.trim();

/** "FLAT 75x6" → family FLAT + dims [75, 6]; matches "MS FLAT 75 X 6", "FLAT75x6", "75x6 flat". */
const famOf = (s: string) => (/FLAT|STRIP/i.test(s) ? 'FLAT' : /ANGLE|ISA|\bL\b/i.test(s) ? 'ANGLE' : /CHANNEL|ISMC/i.test(s) ? 'CHANNEL' : /PLATE/i.test(s) ? 'PLATE' : /ROUND|ROD/i.test(s) ? 'ROUND' : /PIPE|TUBE/i.test(s) ? 'PIPE' : null);
const dimsOf = (s: string) => (s.match(/\d+(?:\.\d+)?(?:\s*[x×*]\s*\d+(?:\.\d+)?)+/i)?.[0] ?? '').split(/\s*[x×*]\s*/i).map(Number).filter((n) => n > 0);
const want = { fam: famOf(sectionQ), dims: dimsOf(sectionQ) };
const sameSection = (s: string | null | undefined) => {
  const t = String(s ?? '');
  const d = dimsOf(t);
  return famOf(t) === want.fam && d.length >= want.dims.length && want.dims.every((x, i) => d[i] === x);
};
const num = (d: { toNumber(): number } | null | undefined) => (d === null || d === undefined ? null : d.toNumber());

async function main() {
  if (!want.fam || !want.dims.length) throw new Error(`--section "${sectionQ}" is not a section (e.g. "FLAT 75x6").`);
  if (!Number.isInteger(sets) || sets <= 0) throw new Error('--sets must be a whole number above 0.');
  const { prisma } = await import('../src/lib/prisma');
  const like = `%${stateQ}%`;
  const orders = await prisma.$queryRawUnsafe<{ id: number; po_number: string; po_date: Date | null; client: string | null; state: string | null; project: string | null; delivery_due: Date | null; cancel_status: string | null }[]>(
    `SELECT o.id, o.po_number, o.po_date, o.client, o.state, o.project, o.delivery_due, o.cancel_status FROM orders o
      WHERE coalesce(o.order_type, '') <> 'REWORK'
        AND (o.state ILIKE $1 OR o.project ILIKE $1 OR o.client ILIKE $1 OR coalesce(o.delivery_address, '') ILIKE $1 OR coalesce(o.remarks, '') ILIKE $1)
      ${poQ ? 'AND o.po_number = $2' : ''}
      ORDER BY o.po_date DESC NULLS LAST, o.id DESC`,
    ...(poQ ? [like, poQ] : [like]),
  );
  type Cand = { order: (typeof orders)[number]; uploadId: number; pieces: { id: number; markNo: string; section: string | null; sectionKey: string | null; lengthMm: number | null; qtyPerSet: number | null; kgPerM: number | null; unitWtKg: number | null; description: string | null }[] };
  const cands: Cand[] = [];
  for (const o of orders) {
    const up = await prisma.bomUpload.findFirst({ where: { orderId: o.id }, orderBy: { id: 'desc' }, select: { id: true } });
    if (!up) continue;
    const ps = await prisma.bomPiece.findMany({ where: { uploadId: up.id }, select: { id: true, markNo: true, section: true, sectionKey: true, lengthMm: true, qtyPerSet: true, kgPerM: true, unitWtKg: true, description: true } });
    const hit = ps.filter((p) => p.markNo && (sameSection(p.sectionKey) || sameSection(p.section) || sameSection(p.description)));
    if (hit.length) cands.push({ order: o, uploadId: up.id, pieces: hit.map((p) => ({ ...p, markNo: p.markNo!.trim(), qtyPerSet: num(p.qtyPerSet), kgPerM: num(p.kgPerM), unitWtKg: num(p.unitWtKg) })) });
  }
  console.log(`Orders matching "${stateQ}"${poQ ? ` and PO ${poQ}` : ''}: ${orders.length}; with ${sectionQ} on the current BOM: ${cands.length}`);
  for (const c of cands) {
    console.log(`\n#${c.order.id} PO ${c.order.po_number} dt ${c.order.po_date?.toISOString().slice(0, 10) ?? '–'} · ${c.order.client ?? '–'} · ${c.order.state ?? '–'} · ${c.order.project ?? '–'}${c.order.cancel_status ? ` · ${c.order.cancel_status}` : ''}`);
    for (const p of c.pieces) console.log(`   mark ${p.markNo} · ${p.sectionKey ?? p.section} · ${p.lengthMm ?? '?'} mm · ${p.qtyPerSet ?? '?'} per set · ${p.unitWtKg ?? '?'} kg each`);
  }
  if (!cands.length) return console.log('\nNothing found – give --po <PO no.> or check --state / --section.');
  if (cands.length > 1) {
    console.log(`\n${cands.length} candidate orders – run again with --po <PO no.> to choose one.`);
    if (apply) throw new Error('More than one candidate: --po is required with --apply.');
    return;
  }
  const c = cands[0];
  const missing = c.pieces.filter((p) => !p.qtyPerSet || !p.lengthMm);
  if (missing.length) throw new Error(`Mark(s) without qty per set or length on the BOM: ${missing.map((p) => p.markNo).join(', ')} – fix the parent BOM first.`);
  const items = c.pieces.map((p) => {
    const nos = Math.round(p.qtyPerSet! * sets);
    const kgEach = p.unitWtKg ?? (p.kgPerM && p.lengthMm ? Math.round(p.kgPerM * (p.lengthMm / 1000) * 1000) / 1000 : null);
    return { markNo: p.markNo, item: `${p.sectionKey ?? p.section ?? sectionQ} ${p.lengthMm} mm (mark ${p.markNo})`, nos: String(nos), kgEach: kgEach === null ? '' : String(kgEach), note: `Short supply ${sets} sets × ${p.qtyPerSet}/set` };
  });
  const routings = await prisma.pieceRouting.findMany({ where: { orderId: c.order.id, markNo: { in: c.pieces.map((p) => p.markNo) } } });
  const { REWORK_STAGES, reworkOperationText } = await import('../src/modules/rework/types');
  void REWORK_STAGES;
  const stages = new Set<string>(['CUTTING', 'MARKING', 'GALVANISING', 'INSPECTION', 'PACKING', 'DISPATCH']);
  for (const r of routings) {
    if (r.holes) stages.add('HOLING');
    if (r.notches) stages.add('NOTCHING');
    if (r.bends) stages.add('BENDING');
    if (r.welds) stages.add('WELDING');
    if (r.threads) stages.add('THREADING');
  }
  const operation = reworkOperationText([...stages], `Short supply of ${sets} sets – ${sectionQ} (marks ${c.pieces.map((p) => p.markNo).join(', ')})`);
  const totalKg = items.reduce((a, i) => a + (Number(i.kgEach) || 0) * Number(i.nos), 0);
  console.log(`\nPlan for PO ${c.order.po_number}: rework order RW-${c.order.po_number}-n, Rs 0, ${items.length} mark(s), ${(totalKg / 1000).toFixed(3)} MT`);
  for (const i of items) console.log(`   ${i.markNo}: ${i.nos} nos × ${i.kgEach || '?'} kg`);
  console.log(`   ${operation}`);
  console.log('   then: parent section / length / routing on the marks → indent job (draft) → issue (auto-approved, logged)');
  if (!apply) return console.log('\nDry run – nothing written. Add --apply --by <Admin username> after a DB backup.');

  const by = arg('--by');
  const u = by ? await prisma.user.findUnique({ where: { username: by } }) : null;
  if (!u || u.role !== 'Admin' || !u.isActive) throw new Error('--apply needs --by <active Admin username>.');
  const user = { id: u.id, username: u.username, name: u.name, role: u.role } as unknown as import('../src/lib/auth/server').AuthUser;
  const { createRework } = await import('../src/modules/rework/server/service');
  const rw = await createRework(
    { parentOrderId: c.order.id, reason: `Short supply of ${sets} sets – ${sectionQ} on PO ${c.order.po_number} (Puja 05-12-2026)`, items, operation, whereDone: 'IN_HOUSE', status: 'IN_REWORK', statusNote: 'New material: indent made and issued by the short-supply script' } as never,
    user,
  );
  console.log(`Rework order ${rw.reworkNo} (#${rw.orderId}) created.`);
  // Parent section, length, kg/m and routing on the rework marks (createRework stores returned items without them).
  const byMark = new Map(c.pieces.map((p) => [p.markNo.toUpperCase(), p]));
  const rwPieces = await prisma.bomPiece.findMany({ where: { uploadId: rw.bomUploadId } });
  for (const rp of rwPieces) {
    const p = byMark.get(String(rp.markNo ?? '').toUpperCase());
    if (!p) continue;
    await prisma.bomPiece.update({ where: { id: rp.id }, data: { section: p.section, sectionKey: p.sectionKey, lengthMm: p.lengthMm, kgPerM: p.kgPerM, qtyPerSet: p.qtyPerSet, sets } });
    await prisma.editLog.create({ data: { tableName: 'bom_pieces', recordId: rp.id, fieldName: 'section/length', oldValue: null, newValue: `From parent PO ${c.order.po_number} mark ${p.markNo}: ${p.sectionKey ?? p.section} ${p.lengthMm} mm, ${p.qtyPerSet}/set × ${sets} sets (short-supply script)`, userId: u.id, userName: u.name } });
    const r = routings.find((x) => x.markNo.toUpperCase() === p.markNo.toUpperCase());
    if (r) await prisma.pieceRouting.update({ where: { orderId_markNo: { orderId: rw.orderId, markNo: String(rp.markNo) } }, data: { cutOp: r.cutOp, holes: r.holes, notches: r.notches, bends: r.bends, welds: r.welds, threads: r.threads, numbering: r.numbering, updatedByName: u.name } }).catch(() => null);
  }
  const { runIndentJob } = await import('../src/modules/poIntake/server/job');
  const job = await runIndentJob(rw.orderId, user);
  console.log(`Indent job: ${job.status} – ${job.note}`);
  const ind = await prisma.rmIndent.findFirst({ where: { orderId: rw.orderId, status: 'DRAFT' }, orderBy: { id: 'desc' }, select: { id: true, indentNo: true } });
  if (!ind) return console.log('No draft indent made – see the job note above (the rework order is created; issue the indent from its RM Indent tab).');
  const { issueIndent } = await import('../src/modules/rm/server/indents');
  await issueIndent(ind.id, user, { override: `Auto-approved by ${u.name} (short-supply rework ${rw.reworkNo}, Puja 05-12-2026)` });
  console.log(`Indent ${ind.indentNo} issued (auto-approved, logged).`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
