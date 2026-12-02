import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { geminiJson, getGeminiLiteModel } from '@/lib/gemini';
import { CATEGORY_LABEL, isCategory } from '@/lib/orderExec/purchase';
import { cleanSuggestions, extraNum, nameKey, type VendorSuggestion } from '@/lib/purchase/extras';
import { addDays, gstinValid } from '@/lib/admin/gstin';
import { saveVendor } from '@/modules/vendor/server/master';
import { istToday, logEdit, optText, txt, ymd } from '@/modules/orderExec/server/common';
import { extraSettings } from './extras';

// AI new-vendor suggestions (Puja's purchase mail, GAPS WP7): ONLY when an Admin presses "Suggest" –
// never automatic, never from a job. One Gemini call per request through geminiJson, which runs inside
// the AI spend guard (guardedAiCall: budget / pause, ledger, cache by input, purpose allow-list
// "vendor_suggest"). Excluded vendors are never suggested; master entry only after Puja's approval,
// as a vendor on probation (approval PENDING = no PO until the vendor approval is complete).

export type SuggestAi = (prompt: string, schema: object) => Promise<unknown>;

const defaultAi: SuggestAi = async (prompt, schema) => (await geminiJson<{ vendors: unknown }>({ files: [], prompt, schema, model: getGeminiLiteModel(), purpose: 'vendor_suggest', maxOutputTokens: 4000, refTable: 'vendor_suggestions' })).data.vendors;

const SCHEMA = {
  type: 'object',
  properties: {
    vendors: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          city: { type: 'string' },
          state: { type: 'string' },
          gstin: { type: 'string' },
          millAuthorised: { type: 'boolean' },
          sourceUrl: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['name'],
      },
    },
  },
  required: ['vendors'],
};

/** Run one guarded AI request and store the cleaned suggestions (status SUGGESTED). */
export async function suggestVendors(input: Record<string, unknown>, user: AuthUser, ai: SuggestAi = defaultAi): Promise<VendorSuggestion[]> {
  const category = txt(input.category).toUpperCase();
  if (!isCategory(category)) throw new UserError('Choose the category.');
  const item = txt(input.itemText).slice(0, 200);
  const region = txt(input.region).slice(0, 80) || 'West Bengal / Eastern India';
  // Supplier enquiries never carry our client / party names.
  const clients = await prisma.order.findMany({ where: { client: { not: null } }, select: { client: true }, distinct: ['client'] });
  const low = item.toLowerCase();
  const hit = clients.map((c) => c.client!).find((c) => c.length > 3 && low.includes(c.toLowerCase()));
  if (hit) throw new UserError('Remove the client name from the item text – supplier searches never show client names.');
  const s = await extraSettings();
  const [vendors, excluded] = await Promise.all([
    prisma.partyMaster.findMany({ select: { name: true, gstNo: true } }),
    prisma.vendorExclusion.findMany({ where: { deletedAt: null } }),
  ]);
  const prev = await prisma.vendorSuggestion.findMany({ where: { status: { in: ['REJECTED', 'EXCLUDED'] } }, select: { name: true, gstin: true } });
  const prompt = [
    `List up to ${extraNum(s, 'VENDOR_SUGGEST_MAX')} real Indian suppliers (from public business listings such as IndiaMART / TradeIndia / manufacturer dealer lists) for: ${CATEGORY_LABEL[category]}${item ? ` – ${item}` : ''}, near ${region}.`,
    category === 'RM' ? 'Only steel dealers authorised by a primary mill (SAIL / JSW / Tata / JSPL / RINL); set millAuthorised true only when the listing says so.' : '',
    'Give legal name, city, state, GSTIN only if shown in the listing (else leave empty), the listing URL, and one line why. Do not invent GSTINs or URLs.',
  ]
    .filter(Boolean)
    .join('\n');
  const raw = await ai(prompt, SCHEMA);
  const list = cleanSuggestions(raw, {
    category,
    existingKeys: new Set(vendors.map((v) => nameKey(v.name))),
    excludedKeys: new Set([...excluded.map((e) => nameKey(e.name)), ...prev.map((p) => nameKey(p.name))]),
    excludedGstins: new Set([...excluded.map((e) => e.gstin), ...prev.map((p) => p.gstin)].filter((g): g is string => !!g).map((g) => g.toUpperCase())),
    max: extraNum(s, 'VENDOR_SUGGEST_MAX'),
    gstinOk: gstinValid,
  });
  for (const v of list) {
    const r = await prisma.vendorSuggestion.create({ data: { category, itemText: item || null, ...v, createdByName: user.name } });
    await logEdit(user, 'vendor_suggestions', r.id, 'created', null, `${v.name} (${category})`);
  }
  return list;
}

export async function listSuggestions() {
  const [rows, excluded] = await Promise.all([
    prisma.vendorSuggestion.findMany({ orderBy: { id: 'desc' }, take: 200 }),
    prisma.vendorExclusion.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' } }),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, probationTill: ymd(r.probationTill), decidedAt: r.decidedAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString() })),
    excluded: excluded.map((e) => ({ id: e.id, name: e.name, gstin: e.gstin, reason: e.reason })),
  };
}

/**
 * Puja decides a suggestion: APPROVE = vendor master entry on probation (vendor approval PENDING until
 * documents + GSTIN check are complete, so no PO yet); REJECT; EXCLUDE = never suggested again.
 */
export async function decideSuggestion(id: number, decision: string, input: Record<string, unknown>, user: AuthUser) {
  const r = await prisma.vendorSuggestion.findUnique({ where: { id } });
  if (!r || r.status !== 'SUGGESTED') throw new UserError('Only an open suggestion can be decided.');
  const remark = optText(input.remark);
  if (decision !== 'APPROVE' && !remark) throw new UserError('Give the reason.');
  if (decision === 'APPROVE') {
    const days = Number(input.probationDays) > 0 ? Math.round(Number(input.probationDays)) : 90;
    const till = addDays(istToday(), days);
    const v = await saveVendor(
      null,
      { name: r.name, gstNo: r.gstinOk ? r.gstin : null, state: r.state, vendorTypes: [r.category === 'RM' ? 'RM_SUPPLIER' : r.category === 'SERVICE' ? 'JOB_WORKER' : 'BOUGHT_OUT'], itemsSupplied: r.itemText ?? r.category, vendorRemarks: `Probation till ${till} (AI suggestion #${r.id}${r.sourceUrl ? `, ${r.sourceUrl}` : ''})` },
      user,
    );
    await prisma.vendorApproval.upsert({ where: { partyId: v.id }, create: { partyId: v.id, status: 'PENDING', remarks: `Probation till ${till}` }, update: {} });
    await prisma.vendorSuggestion.update({ where: { id }, data: { status: 'PROBATION', partyId: v.id, probationTill: new Date(`${till}T00:00:00Z`), decidedByName: user.name, decidedAt: new Date(), decisionRemark: remark } });
    await logEdit(user, 'vendor_suggestions', id, 'status', r.status, `PROBATION → vendor ${v.vendorCode}`);
    return { partyId: v.id };
  }
  if (decision !== 'REJECT' && decision !== 'EXCLUDE') throw new UserError('Approve, reject or exclude.');
  await prisma.vendorSuggestion.update({ where: { id }, data: { status: decision === 'EXCLUDE' ? 'EXCLUDED' : 'REJECTED', decidedByName: user.name, decidedAt: new Date(), decisionRemark: remark } });
  if (decision === 'EXCLUDE') await prisma.vendorExclusion.create({ data: { name: r.name, gstin: r.gstin, reason: remark, createdByName: user.name } });
  await logEdit(user, 'vendor_suggestions', id, 'status', r.status, decision);
  return { partyId: null };
}

/** Vendors that are never suggested (Puja's excluded list). */
export async function addExclusion(input: Record<string, unknown>, user: AuthUser) {
  const name = txt(input.name).slice(0, 200);
  if (!name) throw new UserError('Give the vendor name.');
  const e = await prisma.vendorExclusion.create({ data: { name, gstin: optText(input.gstin)?.toUpperCase() ?? null, reason: optText(input.reason), createdByName: user.name } });
  await logEdit(user, 'vendor_exclusions', e.id, 'created', null, name);
}
export async function removeExclusion(id: number, user: AuthUser) {
  await prisma.vendorExclusion.update({ where: { id }, data: { deletedAt: new Date() } });
  await logEdit(user, 'vendor_exclusions', id, 'deleted_at', null, 'soft deleted');
}
