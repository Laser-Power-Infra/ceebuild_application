import 'server-only';
import { cache } from 'react';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { accountsAiJson } from '@/lib/accounts/ai';
import { geminiConfigured } from '@/lib/gemini';
import { TALLY_FROM_DATE } from '@/lib/finance/tally';
import { isRmItem, kgOfQty } from '@/lib/finance/takeover';
import { sectionSig } from '@/lib/finance/reconcile';
import { sameParty } from '@/lib/stores/tallyIncoming';
import { categoryLabel, familyOfSection, genericFamily, resolveVoucherSize, type SizeResult, type SizeSource, type SizeSourceLine } from '@/lib/fix/genericSteel';
import { partyResolver } from '@/modules/accounts/server/partyMap';
import { reconSettings } from '@/modules/finance/server/reconcile';
import { tallyHref } from '@/modules/finance/server/tally';
import { itemMapLookup, sectionOptions } from './itemMap';
import { fixStates, saveFix } from './records';
import type { FixModel } from '@/lib/fix/core';
import type { FixInput, FixProvider } from './types';

// Size per voucher for generic Tally steel items (Puja 06-12-2026): "MS FLAT" maps to the category only; the size of
// each voucher comes from the GRN / AD Report gate inward / indent (rules), else an AI suggestion (kept for Puja's
// review), else Stores fills it from the GRN. Saved sizes are in tally_voucher_size (split = several rows).

const sql = Prisma.sql;
export const VSIZE_MIGRATION = '20261208150000_tally_voucher_size';
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? null : Number(d));
const kgTxt = (n: number) => `${Math.round(n).toLocaleString('en-IN')} kg`;
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('-') : '–');

export interface VoucherSizeRow {
  id: string;
  voucherNo: string | null;
  date: string;
  party: string | null;
  invoiceNo: string | null;
  item: string;
  family: string;
  category: string;
  kg: number;
  amount: number | null;
  href: string;
  /** SAVED (confirmed / filled), FOUND (rule – auto), PENDING (Stores). */
  status: 'SAVED' | 'FOUND' | 'PENDING';
  lines: SizeSourceLine[];
  how: string;
  source: string | null;
  ref: string | null;
}

export interface VoucherSizeView {
  migrated: boolean;
  rows: VoucherSizeRow[];
  totals: {
    vouchers: number;
    kg: number;
    savedKg: number;
    foundKg: number;
    pendingKg: number;
    pending: number;
    /** Steel bought in Tally: old rule (sized names only) vs new rule (sized + generic categories). */
    boughtOldKg: number;
    boughtNewKg: number;
    stockOldKg: number | null;
    stockNewKg: number | null;
    stockAsOn: string | null;
    byCategory: { category: string; kg: number; pendingKg: number }[];
  };
}

async function savedSizes(): Promise<Map<string, { lines: SizeSourceLine[]; source: string; how: string | null; ref: string | null }> | null> {
  const rows = await prisma
    .$queryRaw<{ id: string; section_key: string; kg: number; source: string; how: string | null; ref: string | null }[]>`SELECT tl_purchase_id::text AS id, section_key, kg::float AS kg, source, how, ref FROM tally_voucher_size ORDER BY id`
    .catch(() => null);
  if (!rows) return null;
  const m = new Map<string, { lines: SizeSourceLine[]; source: string; how: string | null; ref: string | null }>();
  for (const r of rows) {
    const c = m.get(r.id) ?? { lines: [], source: r.source, how: r.how, ref: r.ref };
    c.lines.push({ sectionKey: r.section_key, kg: Number(r.kg) });
    m.set(r.id, c);
  }
  return m;
}

/** Sources for the backward mapping: factory GRNs, AD Report purchase rows, indent lines with our PO ref. */
async function sizeSources(): Promise<SizeSource[]> {
  const from = new Date(Date.parse(TALLY_FROM_DATE) - 60 * 86_400_000);
  const [rc, ad, il] = await Promise.all([
    prisma.rmReceipt
      .findMany({ where: { receiptDate: { gte: from } }, select: { id: true, receiptNo: true, receiptDate: true, supplier: true, invoiceNo: true, lots: { select: { sectionKey: true, wtKg: true, nos: true, measuredLengthMm: true, decision: true } } } })
      .catch(() => []),
    prisma
      .$queryRaw<{ id: number; d: Date | null; party: string | null; challan: string | null; by_section: Record<string, number> | null }[]>(
        sql`SELECT lg_row_id::int AS id, move_date AS d, party_raw AS party, challan_no AS challan, by_section FROM lg_s6_movement WHERE move_type = 'PURCHASE'`,
      )
      .catch(() => []),
    prisma.rmIndentLine
      .findMany({ where: { orderRef: { not: null }, indent: { status: { not: 'CANCELLED' } } }, select: { id: true, sectionKey: true, orderRef: true, orderedBars: true, bars: true, bufferBars: true, barLengthMm: true, kgPerM: true, wtKg: true, orderedToName: true } })
      .catch(() => []),
  ]);
  const kgpm = new Map((await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } })).map((s) => [s.sectionKey, Number(s.kgPerM)]));
  const out: SizeSource[] = [];
  for (const r of rc)
    out.push({
      kind: 'GRN',
      ref: `rc:${r.id}`,
      label: `GRN ${r.receiptNo}`,
      date: ymd(r.receiptDate),
      party: r.supplier,
      invoiceNo: r.invoiceNo,
      lines: r.lots.filter((l) => l.decision !== 'REJECTED').map((l) => ({ sectionKey: l.sectionKey, kg: num(l.wtKg) ?? (l.nos * l.measuredLengthMm * (kgpm.get(l.sectionKey) ?? 0)) / 1000 })),
    });
  for (const a of ad)
    out.push({ kind: 'AD_REPORT', ref: `ad:${a.id}`, label: `AD Report row ${a.id}${a.challan ? ` (${a.challan})` : ''}`, date: ymd(a.d), party: a.party, lines: Object.entries(a.by_section ?? {}).map(([sectionKey, kg]) => ({ sectionKey, kg: Number(kg) || 0 })) });
  for (const l of il) {
    const kgm = num(l.kgPerM);
    const bars = l.orderedBars ?? l.bars + l.bufferBars;
    out.push({ kind: 'INDENT', ref: `il:${l.id}`, label: `Indent line (our PO ${l.orderRef})`, date: null, party: l.orderedToName, orderRef: l.orderRef, lines: [{ sectionKey: l.sectionKey, kg: kgm !== null ? (bars * l.barLengthMm * kgm) / 1000 : (num(l.wtKg) ?? 0) }] });
  }
  return out;
}

/** Every generic-item Tally purchase since the Tally start, with its size (saved / rule) or "size pending". */
export const voucherSizeView = cache(async (): Promise<VoucherSizeView> => {
  const [look, saved, sources, resolve, rs] = await Promise.all([itemMapLookup(), savedSizes(), sizeSources(), partyResolver(), reconSettings()]);
  const purch = await prisma.tlPurchase
    .findMany({ where: { voucherDate: { gte: new Date(TALLY_FROM_DATE) } }, select: { id: true, voucherNo: true, voucherDate: true, partyName: true, supplierInvoiceNo: true, orderRef: true, itemName: true, ledgerName: true, qty: true, uom: true, amount: true }, orderBy: { voucherDate: 'asc' } })
    .catch(() => []);
  const same = (a: string, b: string) => sameParty(resolve(a) ?? a, resolve(b) ?? b);
  const rows: VoucherSizeRow[] = [];
  let boughtOldKg = 0;
  let boughtNewKg = 0;
  for (const p of purch) {
    const item = p.itemName ?? p.ledgerName ?? '';
    const kg = kgOfQty(num(p.qty), p.uom) ?? 0;
    const sized = (() => {
      const s = sectionSig(item);
      return !!s.family && s.dims.length > 0;
    })();
    const notSteel = look(item)?.notSteel ?? false;
    if (sized && !notSteel) {
      boughtOldKg += kg;
      boughtNewKg += kg;
    }
    const family = genericFamily(item);
    if (!family || notSteel) continue;
    boughtNewKg += kg;
    const id = String(p.id);
    const date = ymd(p.voucherDate)!;
    const s = saved?.get(id);
    const res: SizeResult | null = s ? null : resolveVoucherSize({ id, date, party: p.partyName, invoiceNo: p.supplierInvoiceNo, orderRef: p.orderRef, family, kg }, sources, { days: rs.poWaitDays, tolPct: rs.qtyTolPct, sameParty: same });
    rows.push({
      id,
      voucherNo: p.voucherNo,
      date,
      party: p.partyName,
      invoiceNo: p.supplierInvoiceNo,
      item,
      family,
      category: categoryLabel(family),
      kg,
      amount: num(p.amount),
      href: tallyHref('tl_purchase', p.id),
      status: s ? 'SAVED' : res!.status,
      lines: s ? s.lines : res!.lines,
      how: s ? (s.how ?? `Saved (${s.source})`) : res!.how,
      source: s ? s.source : res!.source,
      ref: s ? s.ref : res!.ref,
    });
  }

  // Tally book stock, latest date: generic items now count as steel stock.
  const asOn = (await prisma.tlStock.aggregate({ _max: { asOnDate: true } }).catch(() => null))?._max.asOnDate ?? null;
  let stockOldKg: number | null = null;
  let stockNewKg: number | null = null;
  if (asOn) {
    const st = await prisma.tlStock.findMany({ where: { asOnDate: asOn }, select: { itemName: true, closingQty: true, uom: true, closingWeightKg: true } }).catch(() => []);
    stockOldKg = 0;
    stockNewKg = 0;
    for (const r of st) {
      const k = num(r.closingWeightKg) ?? kgOfQty(num(r.closingQty), r.uom) ?? 0;
      if (look(r.itemName)?.notSteel) continue;
      const sg = sectionSig(r.itemName);
      if (sg.family && sg.dims.length) stockOldKg += k;
      if (isRmItem(r.itemName)) stockNewKg += k;
    }
  }
  const cat = new Map<string, { kg: number; pendingKg: number }>();
  for (const r of rows) {
    const c = cat.get(r.category) ?? { kg: 0, pendingKg: 0 };
    c.kg += r.kg;
    if (r.status === 'PENDING') c.pendingKg += r.kg;
    cat.set(r.category, c);
  }
  const sum = (f: (r: VoucherSizeRow) => boolean) => rows.filter(f).reduce((t, r) => t + r.kg, 0);
  return {
    migrated: saved !== null,
    rows,
    totals: {
      vouchers: rows.length,
      kg: sum(() => true),
      savedKg: sum((r) => r.status === 'SAVED'),
      foundKg: sum((r) => r.status === 'FOUND'),
      pendingKg: sum((r) => r.status === 'PENDING'),
      pending: rows.filter((r) => r.status === 'PENDING').length,
      boughtOldKg,
      boughtNewKg,
      stockOldKg,
      stockNewKg,
      stockAsOn: ymd(asOn),
      byCategory: [...cat].map(([category, v]) => ({ category, ...v })).sort((a, b) => b.kg - a.kg),
    },
  };
});

// ------------------------------------------------------------------ AI suggestion (only when the rules find nothing)

async function aiSize(r: VoucherSizeRow, options: string[], sources: SizeSource[]): Promise<string | null> {
  if (!geminiConfigured() || !options.length) return null;
  const near = sources
    .filter((s) => (s.kind === 'GRN' || s.kind === 'AD_REPORT') && s.party && r.party && sameParty(s.party, r.party) && s.date && Math.abs(Date.parse(s.date) - Date.parse(r.date)) <= 45 * 86_400_000)
    .map((s) => `${s.label} ${s.date}: ${s.lines.filter((l) => familyOfSection(l.sectionKey) === r.family).map((l) => `${l.sectionKey} ${Math.round(l.kg)} kg`).join(', ')}`)
    .filter((x) => !x.endsWith(': '))
    .slice(0, 12);
  try {
    const { data } = await accountsAiJson<{ sectionKey: string | null }>({
      purpose: 'fix_suggest_vsize',
      guardPurpose: 'fix_suggest',
      lite: true,
      hash: createHash('sha256').update(`${r.id}|${r.item}|${r.kg}|${near.join(';')}`).digest('hex'),
      prompt: `A steel fabricator's Tally purchase voucher has a generic item without size: "${r.item}" (${categoryLabel(r.family)}), ${Math.round(r.kg)} kg, supplier "${r.party ?? '?'}", bill ${r.invoiceNo ?? '?'}, date ${r.date}${r.amount ? `, ₹${Math.round(r.amount)}` : ''}.
Goods received from this supplier around that date (factory GRN / gate register):
${near.length ? near.join('\n') : '(none found)'}
Pick the ONE most likely section key for this voucher from this list, or null if you cannot tell: ${options.join(', ')}.`,
      schema: { type: 'object', properties: { sectionKey: { type: 'string', nullable: true } }, required: ['sectionKey'] },
    });
    return data.sectionKey && options.includes(data.sectionKey) ? data.sectionKey : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ saving

async function saveSizes(r: VoucherSizeRow, lines: SizeSourceLine[], source: string, how: string, ref: string | null, user: AuthUser) {
  const ok = await prisma.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('tally_voucher_size')::text AS t`.catch(() => [{ t: null }]);
  if (!ok[0]?.t) throw new UserError(`Sizes per voucher need migration ${VSIZE_MIGRATION} on the server.`);
  const before = await prisma.$queryRaw<{ section_key: string; kg: number }[]>`SELECT section_key, kg::float AS kg FROM tally_voucher_size WHERE tl_purchase_id = ${BigInt(r.id)}`;
  await prisma.$transaction([
    prisma.$executeRaw`DELETE FROM tally_voucher_size WHERE tl_purchase_id = ${BigInt(r.id)}`,
    ...lines.map((l) => prisma.$executeRaw`INSERT INTO tally_voucher_size (tl_purchase_id, section_key, kg, source, ref, how, set_by_name) VALUES (${BigInt(r.id)}, ${l.sectionKey}, ${l.kg}, ${source}, ${ref}, ${how.slice(0, 500)}, ${user.name})`),
  ]);
  await prisma.editLog.create({
    data: {
      tableName: 'tally_voucher_size',
      recordId: Number(r.id),
      fieldName: 'SIZES',
      oldValue: before.length ? JSON.stringify(before) : null,
      newValue: JSON.stringify({ voucher: r.voucherNo, item: r.item, source, how, lines }).slice(0, 5000),
      ...auditUser(user),
    },
  });
}

// ------------------------------------------------------------------ Fix screen provider

export const vsizeRowKey = (id: string) => `tp:${id}`;
const sizesTxt = (lines: SizeSourceLine[]) => lines.map((l) => `${l.sectionKey} ${kgTxt(l.kg)}`).join(' + ');

async function load(rowKey: string): Promise<FixModel | null> {
  const v = await voucherSizeView();
  const r = v.rows.find((x) => vsizeRowKey(x.id) === rowKey);
  if (!r) return null;
  const states = await fixStates('vsize');
  const opts = (await sectionOptions()).filter((o) => familyOfSection(o.sectionKey) === r.family);
  const m: FixModel = {
    listKey: 'vsize',
    rowKey,
    title: `Steel – size per voucher (${r.category})`,
    owner: 'Stores',
    whatsWrong:
      r.status === 'SAVED'
        ? `Sizes saved: ${sizesTxt(r.lines)} (${r.how}).`
        : r.status === 'FOUND'
          ? `Size found by the rules: ${sizesTxt(r.lines)} – ${r.how}. Counted automatically.`
          : `Tally item "${r.item}" has no size. ${r.how}. The kg is already counted in steel bought (${r.category}).`,
    facts: [
      { label: 'Category (auto)', value: r.category },
      { label: 'Tally voucher', value: `${r.voucherNo ?? '?'} · ${dmy(r.date)}` },
      { label: 'Supplier', value: r.party ?? 'not given' },
      { label: 'Supplier bill no.', value: r.invoiceNo ?? 'not given' },
      { label: 'Tally item', value: r.item },
      { label: 'Quantity', value: kgTxt(r.kg) },
      ...(r.amount != null ? [{ label: 'Value', value: `₹${Math.round(r.amount).toLocaleString('en-IN')}` }] : []),
    ],
    suggestions: [],
    creates: [{ label: 'Open the GRN / material receipt entry', href: '/receive?home=purchase&tab=enter', note: 'Read the sizes from the GRN of this bill, then choose the size below.' }],
    state: states.get(rowKey),
    back: '/accounts/tally?t=steel',
  };
  if (r.status === 'FOUND')
    m.suggestions.push({ choice: 'rule', title: `Sizes from ${r.how.split(':')[0]}`, detail: sizesTxt(r.lines), ruleOk: true, ruleNote: null, score: 1 });
  if (r.status === 'PENDING') {
    const ai = await aiSize(r, opts.map((o) => o.sectionKey), await sizeSources());
    if (ai) m.suggestions.push({ choice: `ai:${ai}`, title: `AI suggestion: ${ai} for the whole voucher`, detail: `${kgTxt(r.kg)} · kept for Puja's review with a remark`, ruleOk: true, ruleNote: null, score: 0.6, ai: true });
  }
  m.map = {
    label: `Size for the whole voucher (from the GRN) – ${r.category}`,
    options: opts.map((o) => ({ value: o.sectionKey, label: o.label })),
    suggested: m.suggestions.find((s) => s.ai)?.choice.slice(3) ?? r.lines[0]?.sectionKey ?? null,
    suggestedBy: m.suggestions.some((s) => s.ai) ? 'AI' : r.lines.length ? 'rule' : null,
    help: 'Only sizes of this category are offered. Several sizes on one bill: use the GRN suggestion (split by its lines), or ask Admin.',
  };
  return m;
}

async function apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string> {
  const v = await voucherSizeView();
  const r = v.rows.find((x) => vsizeRowKey(x.id) === rowKey);
  if (!r) throw new UserError('This voucher is no longer in the list.');
  if (input.kind === 'suggestion' && input.choice === 'rule') {
    if (r.status !== 'FOUND') throw new UserError('No size found by the rules for this voucher.');
    await saveSizes(r, r.lines, r.source ?? 'GRN', r.how, r.ref, user);
    await saveFix({ listKey: 'vsize', rowKey, action: 'MAP', ruleOk: true, targetLabel: `Sizes ${sizesTxt(r.lines)}`, owner: 'Stores' }, user);
    return `Saved: ${sizesTxt(r.lines)}.`;
  }
  const opts = new Set((await sectionOptions()).filter((o) => familyOfSection(o.sectionKey) === r.family).map((o) => o.sectionKey));
  const pick = input.kind === 'suggestion' && input.choice.startsWith('ai:') ? input.choice.slice(3) : input.kind === 'map' ? input.value : null;
  if (!pick) throw new UserError('Choose the size.');
  if (!opts.has(pick)) throw new UserError(`${pick} is not a ${r.category} size in the section master.`);
  const ai = input.kind === 'suggestion';
  const lines = [{ sectionKey: pick, kg: r.kg }];
  await saveSizes(r, lines, ai ? 'AI' : 'STORES', ai ? 'AI suggestion (for Puja’s review)' : `Filled by ${user.name} from the GRN`, null, user);
  await saveFix({ listKey: 'vsize', rowKey, action: 'MAP', ruleOk: true, targetLabel: `Size ${pick} ${kgTxt(r.kg)}`, owner: 'Stores', ai }, user);
  return `Saved: ${pick} ${kgTxt(r.kg)}${ai ? ' – AI suggestion, kept for Puja’s review' : ''}.`;
}

/**
 * Rule 243 (Puja 11-12-2026, Tally data mapped on arrival): after every Tally load the sizes the rules found (GRN of the
 * same bill > GRN same supplier > AD Report gate inward > indent / our PO ref – never AI) are saved per voucher, the
 * same as "Sizes from …" on the Fix screen. A saved size is never overwritten; the rest stay "size pending" for Stores.
 */
export async function runVoucherSizeAutoSave(user: AuthUser): Promise<{ saved: number; pending: number; skipped?: string }> {
  const ok = await prisma.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('tally_voucher_size')::text AS t`.catch(() => [{ t: null }]);
  if (!ok[0]?.t) return { saved: 0, pending: 0, skipped: `migration ${VSIZE_MIGRATION} not applied` };
  const v = await voucherSizeView();
  let saved = 0;
  for (const r of v.rows) {
    if (r.status !== 'FOUND' || !r.lines.length) continue;
    await saveSizes(r, r.lines, r.source ?? 'RULE', r.how, r.ref, user);
    await saveFix({ listKey: 'vsize', rowKey: vsizeRowKey(r.id), action: 'MAP', ruleOk: true, ruleNote: r.how.slice(0, 300), targetLabel: `Sizes ${sizesTxt(r.lines)}`, owner: 'Stores' }, { ...user, name: `Auto – rule (${user.name})` });
    saved++;
  }
  return { saved, pending: v.rows.filter((r) => r.status === 'PENDING').length };
}

export const vsizeProvider: FixProvider = {
  listKey: 'vsize',
  title: 'Steel – size per voucher (generic Tally items)',
  caps: ['stock.edit', 'accounts.edit'],
  load,
  apply,
};
