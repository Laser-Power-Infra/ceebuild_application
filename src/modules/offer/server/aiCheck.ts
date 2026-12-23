import 'server-only';
import { prisma } from '@/lib/prisma';
import { clearableFails, decideOfferCheck, offerPrompt, offerReadersDiffer, OFFER_SCHEMA, type OfferReading } from '@/lib/ai/doubleValidate';
import type { CheckCode, CheckStatus } from '@/lib/bomCheck/types';
import { doubleChecksReady, inputHash, NONE, readerA, readerB, readerC, saveCheck, storedCheck, type Reading } from '@/modules/aiGuard/server/twoReaders';

// BOM + cost of an offer by two AI readers (Puja 23-12-2026: "jaise ai validation rule h waise hi bom and cost ka krk build").
// - Rules C1–C12 passed: the offer goes on only when both readers also find BOM and cost right; else it waits for Puja.
// - Rules held it on soft checks only: both readers agreeing the offer is right = "Approved – auto (double check)".
// - Hard fails, C2 finish, C3 unit, C4 drawing, C12 minimum VA / rate band and an unread drawing are never passed by AI.

export const OFFER_CHECK_BY = 'Auto – double check (two AI readers: BOM + cost)';

export async function offerAiCheck(docketId: number, run: { id: number; status: string; bomIds: unknown; results: { checkCode: string; title: string; status: string; hardFail: boolean; reason: string }[] }): Promise<{ status: string; blocker: string | null }> {
  const keep = { status: run.status, blocker: null };
  if (process.env.NODE_TEST_CONTEXT || !(await doubleChecksReady())) return keep;
  if (run.status !== 'APPROVED_AUTO' && run.status !== 'PENDING_PUJA') return keep;
  // An offer already with the party is not judged again.
  if (await prisma.offerSend.findFirst({ where: { docketId, status: 'SENT' }, select: { id: true } })) return keep;
  const can = clearableFails(run.results.map((r) => ({ code: r.checkCode as CheckCode, status: r.status as CheckStatus, hardFail: r.hardFail })));
  if ('blocked' in can) return keep;

  const { loadDocket } = await import('@/modules/bomCheck/server/load');
  const { input } = await loadDocket(docketId, { allowAi: false, by: OFFER_CHECK_BY });
  const items = input.items.filter((i) => i.structure || i.bom);
  const costs = await prisma.itemCosting.findMany({ where: { id: { in: items.map((i) => i.costing?.id).filter((x): x is number => !!x) } } });
  const data = items.map((i) => {
    const c = costs.find((x) => x.id === i.costing?.id);
    return {
      itemId: i.id,
      enquiry: { text: i.itemNameParty, unit: i.enquiryLine?.unit ?? i.uom, qty: i.enquiryLine?.qty ?? i.qty, finish: i.finish },
      quoted: { ourItem: i.ourItemName, qty: i.qty, unit: i.uomOfQtn ?? i.uom, price: i.price },
      bom: i.bom ? { source: i.bom.source, drawing: i.bom.drawingRef, galvanised: i.bom.galvanised, painted: i.bom.painted, billing: i.bom.billingBasis, groups: i.bom.groups.map((g) => ({ name: g.name, sets: g.sets })), lines: i.bom.lines.map((l) => ({ mark: l.markNo, description: l.description, section: l.section, lengthMm: l.lengthMm, qtyPerSet: l.qtyPerSet, kgPerM: l.kgPerM, unitWtKg: l.unitWtKg, category: l.category, scope: l.scope })) } : null,
      cost: c ? { sets: Number(c.sets), blackKg: Number(c.blackWtKg), galvKg: Number(c.galvWtKg), costTotal: Number(c.costTotal), sellTotal: Number(c.sellTotal), sellPerKg: Number(c.sellPerKg), sellPerSet: Number(c.sellPerSet), nutsBoltsSell: Number(c.nbSellTotal), boughtOutSell: Number(c.boSellTotal), vaPct: Number(c.vaPct), working: JSON.stringify(c.detail).slice(0, 12_000) } : i.manualVa ? { manualPrice: true, ...i.manualVa } : null,
    };
  });
  const failed = run.results.filter((r) => can.codes.includes(r.checkCode)).map((r) => ({ code: r.checkCode, title: r.title, reason: r.reason }));
  const hash = inputHash({ data, failed });
  let res = await storedCheck('OFFER', docketId, hash).then((o) => (o ? { result: o.result, summary: o.summary ?? '' } : null));
  if (!res) {
    const ask = { prompt: offerPrompt(data, failed), schema: OFFER_SCHEMA, purpose: 'offer_double_check', refTable: 'docker-party-name', refId: docketId };
    const ids = items.map((i) => i.id);
    const [a, b] = ids.length ? await Promise.all([readerA<OfferReading>(ask), readerB<OfferReading>(ask)]) : [NONE, NONE];
    let c: Reading<OfferReading> = NONE;
    if (offerReadersDiffer(ids, can.codes, a.r, b.r)) c = await readerC<OfferReading>(ask);
    const d = decideOfferCheck(ids, can.codes, a.r, b.r, c.r);
    if (!ids.length) return keep; // sale items only: nothing to read
    await saveCheck({ kind: 'OFFER', refId: docketId, hash, result: d.result, summary: d.summary, diffs: d.issues, outcome: { runId: run.id, cleared: d.result === 'PASS' ? can.codes : [] }, a, b, c, by: OFFER_CHECK_BY });
    res = { result: d.result, summary: d.summary };
  }

  const setStatus = async (status: 'APPROVED_AUTO' | 'PENDING_PUJA', note: string) => {
    await prisma.$transaction(async (tx) => {
      const n = await tx.bomCheckRun.updateMany({ where: { id: run.id, status: run.status, supersededById: null }, data: { status, decidedByName: status === 'APPROVED_AUTO' ? OFFER_CHECK_BY : null, decidedAt: status === 'APPROVED_AUTO' ? new Date() : null, decisionRemarks: note.slice(0, 1000) } });
      if (!n.count) return;
      await tx.editLog.create({ data: { tableName: 'bom_check_runs', recordId: run.id, fieldName: 'status', oldValue: run.status, newValue: `${status} – ${note}`.slice(0, 4000), userName: OFFER_CHECK_BY } });
      if (status === 'APPROVED_AUTO') await (await import('@/modules/bomCheck/server/run')).confirmBoms(tx, (run.bomIds as number[]) ?? [], OFFER_CHECK_BY, run.id);
    });
  };
  if (res.result === 'PASS') {
    if (run.status === 'APPROVED_AUTO') return keep;
    await setStatus('APPROVED_AUTO', `${res.summary}; cleared ${can.codes.join(', ')}`);
    return { status: 'APPROVED_AUTO', blocker: null };
  }
  if (res.result === 'FAIL' && run.status === 'APPROVED_AUTO') {
    // Puja gets the usual Approve / Send back on it.
    await setStatus('PENDING_PUJA', `AI double check: ${res.summary}`);
    return { status: 'PENDING_PUJA', blocker: res.summary };
  }
  return { status: run.status, blocker: res.summary };
}
