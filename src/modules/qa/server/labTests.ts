import 'server-only';
import { prisma } from '@/lib/prisma';

// Chemical / mechanical tests as on date (user 04-12-2026, Inspection sub-functions). Until the in-house lab tables
// exist (lab_tests, DB pending), this is the PROVISIONAL view: what has to be tested is derived from the production
// plan as on date (open card lines → order + section → the heats received for them), and the results are the heat
// results on record (mill TC heats, rm_tc_heats). One chemical and one mechanical result is needed per heat.

export type TestKind = 'chem' | 'mech';
export const TEST_PARAMS: Record<TestKind, string[]> = { chem: ['C', 'Mn', 'S', 'P', 'Si', 'CE'], mech: ['YS', 'UTS', 'EL'] };
export type TestStatus = 'PASS' | 'FAIL' | 'PENDING' | 'NO_HEAT';

export interface HeatResult { heatNo: string; section: string; grade: string | null; poNumber: string | null; mill: string | null; tcNo: string | null; tcDate: string | null; values: string; status: TestStatus; flags: string[] }
export interface MarkRow { orderId: number; poNumber: string; markNo: string; partCode: string | null; section: string; cardNo: string; cardDate: string; plannedPcs: number; kg: number; heats: string[]; status: TestStatus }
export interface SectionRow { section: string; orders: string[]; marks: number; kg: number; heats: number; tested: number; failed: number; pending: number; noHeat: boolean }

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, '').toUpperCase();
const valuesOf = (j: unknown, keys: string[]) => {
  const o = (j && typeof j === 'object' ? j : {}) as Record<string, unknown>;
  const ks = Object.keys(o);
  return keys.map((k) => ks.find((x) => x.toUpperCase() === k.toUpperCase())).filter((k): k is string => !!k && o[k] != null && o[k] !== '').map((k) => `${k} ${o[k]}`);
};

export async function labTestView(kind: TestKind): Promise<{ sections: SectionRow[]; marks: MarkRow[]; results: HeatResult[] }> {
  const params = TEST_PARAMS[kind];
  // Production plan as on date: card lines not closed.
  const lines = await prisma.planCardLine.findMany({
    where: { status: { not: 'CLOSED' }, card: { status: { not: 'CLOSED' } } },
    select: { orderId: true, poNumber: true, markNo: true, partCode: true, plannedPcs: true, unitWtKg: true, cardNo: true, card: { select: { sectionKey: true, sectionLabel: true, cardDate: true } } },
    orderBy: [{ card: { cardDate: 'asc' } }, { id: 'asc' }],
    take: 3000,
  });
  const sectionKeys = [...new Set(lines.map((l) => l.card.sectionKey))];
  // Heats received for those sections (order's own receipts first, else any receipt of the section = old stock).
  const lots = await prisma.rmReceiptLot.findMany({
    where: { sectionKey: { in: sectionKeys }, heatNo: { not: null } },
    select: { id: true, sectionKey: true, sectionLabel: true, heatNo: true, receipt: { select: { orderId: true, order: { select: { poNumber: true } } } } },
  });
  const heatNos = [...new Set(lots.map((l) => norm(l.heatNo)))].filter(Boolean);
  const tcHeats = heatNos.length
    ? await prisma.rmTcHeat.findMany({
        where: { tc: { active: true } , OR: [{ lotId: { in: lots.map((l) => l.id) } }, { heatNo: { in: [...new Set(lots.map((l) => l.heatNo!))] } }] },
        select: { heatNo: true, grade: true, chem: true, mech: true, flags: true, clear: true, lotId: true, tc: { select: { mill: true, tcNo: true, tcDate: true } } },
      })
    : [];
  const byHeat = new Map<string, (typeof tcHeats)[number]>();
  for (const h of tcHeats) byHeat.set(norm(h.heatNo), h);
  const statusOf = (heatNo: string): { status: TestStatus; values: string; flags: string[] } => {
    const h = byHeat.get(norm(heatNo));
    if (!h) return { status: 'PENDING', values: '', flags: [] };
    const vals = valuesOf(kind === 'chem' ? h.chem : h.mech, params);
    const flags = (Array.isArray(h.flags) ? h.flags : []).map(String).filter((f) => params.some((p) => new RegExp(`\\b${p}\\b`, 'i').test(f)));
    if (!vals.length) return { status: 'PENDING', values: '', flags };
    return { status: flags.length ? 'FAIL' : 'PASS', values: vals.join(' · '), flags };
  };

  const heatsFor = (orderId: number, sectionKey: string) => {
    const own = lots.filter((l) => l.sectionKey === sectionKey && l.receipt.orderId === orderId);
    return [...new Set((own.length ? own : lots.filter((l) => l.sectionKey === sectionKey)).map((l) => l.heatNo!))];
  };
  const marks: MarkRow[] = lines.map((l) => {
    const heats = heatsFor(l.orderId, l.card.sectionKey);
    const st = heats.map(statusOf).map((x) => x.status);
    const status: TestStatus = !heats.length ? 'NO_HEAT' : st.includes('FAIL') ? 'FAIL' : st.includes('PENDING') ? 'PENDING' : 'PASS';
    return { orderId: l.orderId, poNumber: l.poNumber, markNo: l.markNo, partCode: l.partCode, section: l.card.sectionLabel ?? l.card.sectionKey, cardNo: l.cardNo, cardDate: l.card.cardDate.toISOString().slice(0, 10), plannedPcs: l.plannedPcs, kg: Math.round(l.plannedPcs * Number(l.unitWtKg ?? 0)), heats, status };
  });

  const secMap = new Map<string, SectionRow & { heatSet: Set<string> }>();
  for (const m of marks) {
    const s = secMap.get(m.section) ?? { section: m.section, orders: [], marks: 0, kg: 0, heats: 0, tested: 0, failed: 0, pending: 0, noHeat: false, heatSet: new Set<string>() };
    if (!s.orders.includes(m.poNumber)) s.orders.push(m.poNumber);
    s.marks += 1;
    s.kg += m.kg;
    if (!m.heats.length) s.noHeat = true;
    m.heats.forEach((h) => s.heatSet.add(h));
    secMap.set(m.section, s);
  }
  const sections: SectionRow[] = [...secMap.values()].map(({ heatSet, ...s }) => {
    const st = [...heatSet].map((h) => statusOf(h).status);
    return { ...s, heats: heatSet.size, tested: st.filter((x) => x !== 'PENDING').length, failed: st.filter((x) => x === 'FAIL').length, pending: st.filter((x) => x === 'PENDING').length };
  }).sort((a, b) => b.pending + Number(b.noHeat) - (a.pending + Number(a.noHeat)) || a.section.localeCompare(b.section));

  const used = new Set(marks.flatMap((m) => m.heats.map(norm)));
  const results: HeatResult[] = [];
  const seen = new Set<string>();
  for (const l of lots) {
    const k = norm(l.heatNo);
    if (!used.has(k) || seen.has(k)) continue;
    seen.add(k);
    const h = byHeat.get(k);
    const s = statusOf(l.heatNo!);
    results.push({ heatNo: l.heatNo!, section: l.sectionLabel ?? l.sectionKey, grade: h?.grade ?? null, poNumber: l.receipt.order?.poNumber ?? null, mill: h?.tc.mill ?? null, tcNo: h?.tc.tcNo ?? null, tcDate: h?.tc.tcDate ? h.tc.tcDate.toISOString().slice(0, 10) : null, values: s.values, status: s.status, flags: s.flags });
  }
  results.sort((a, b) => (a.status === b.status ? a.section.localeCompare(b.section) : a.status === 'FAIL' ? -1 : b.status === 'FAIL' ? 1 : a.status === 'PENDING' ? -1 : 1));
  return { sections, marks, results };
}
