import { isAdminRole } from '@/lib/auth/session';
import { pageRequires } from '@/lib/useCanEdit';
import { prisma } from '@/lib/prisma';
import { card } from '@/modules/costing/ui/shared';
import { getBrandTemplate } from '@/modules/growth/server/settings';
import { SettingsForm, type FieldDef } from '@/modules/growth/ui/forms';
import { GrowthHeader } from '@/modules/growth/ui/parts';

export const metadata = { title: 'Growth settings · Ceebuild' };
export const dynamic = 'force-dynamic';

const GROWTH_FIELDS: FieldDef[] = [
  { name: 'annualTargetMt', label: 'Annual target MT (pending – Puja)', type: 'number' },
  { name: 'annualTargetValueRs', label: 'Annual target value Rs (pending – Puja)', type: 'number' },
  { name: 'outsideLaserSharePct', label: 'Outside-Laser share target % (pending – Puja)', type: 'number' },
  { name: 'capacityMtPerDay', label: 'Sellable capacity MT / working day (blank = actual output)', type: 'number' },
  { name: 'workDaysPerMonth', label: 'Working days per month', type: 'number', required: true },
  { name: 'laserPartyPatterns', label: 'Laser party name patterns (comma)', required: true },
  { name: 'dormantClientDays', label: 'Dormant client after (days)', type: 'number', required: true },
  { name: 'quoteFollowupDays', label: 'Quote follow-up days (e.g. 3,7,15)', required: true },
  { name: 'vendorRegAlertDays', label: 'Registration renewal alert (days before)', type: 'number', required: true },
  { name: 'priceBandStep', label: 'Price band step Rs/kg', type: 'number', required: true },
  { name: 'brandName', label: 'Brand name every post must carry', required: true },
  { name: 'socialBannedWords', label: 'Words never allowed in posts (comma)', required: true },
  { name: 'websiteUrl', label: 'Website URL (tracked links)' },
  { name: 'posterMonthlyCapRs', label: 'Poster monthly spend cap Rs (pending)', type: 'number' },
  { name: 'posterProvider', label: 'Poster provider', type: 'select', options: [{ value: 'CLAUDE', label: 'Claude (company Claude key – SVG posters)' }, { value: 'OPENAI', label: 'OpenAI image API (needs OPENAI_API_KEY)' }] },
  { name: 'posterSize', label: 'Poster size (1024x1024 square, 1024x1536 portrait, 1536x1024 landscape)', required: true },
  { name: 'posterClaudeModel', label: 'Claude poster model (blank = Ask Ceebuild model)' },
  { name: 'posterClaudeMaxTokens', label: 'Claude poster max output tokens', type: 'number', required: true },
  { name: 'posterClaudeUsdPerMtokIn', label: 'Claude USD per million input tokens', type: 'number', required: true },
  { name: 'posterClaudeUsdPerMtokOut', label: 'Claude USD per million output tokens', type: 'number', required: true },
  { name: 'posterModel', label: 'OpenAI poster model', required: true },
  { name: 'posterQuality', label: 'OpenAI poster quality', required: true },
  { name: 'posterUsdPerImage', label: 'OpenAI USD per image (price list)', type: 'number', required: true },
  { name: 'usdInr', label: 'USD → INR', type: 'number', required: true },
  { name: 'tenderKeywords', label: 'Structure-heavy tender keywords (comma)', required: true },
  { name: 'misDayOfMonth', label: 'MIS day of month (open: confirm)', type: 'number', required: true },
  { name: 'socialPublishEnabled', label: 'Social publishing integrations ON (stubs – keep OFF)', type: 'checkbox' },
  { name: 'posterApiEnabled', label: 'Poster API (paid – Claude or OpenAI as chosen) ON', type: 'checkbox' },
  { name: 'tenderRegisterEnabled', label: 'Tender bid / EMD register ON', type: 'checkbox' },
];

const BRAND_FIELDS: FieldDef[] = [
  { name: 'companyName', label: 'Company name', required: true },
  { name: 'tagline', label: 'Tagline (pending)' },
  { name: 'phone', label: 'Phone' },
  { name: 'email', label: 'Email' },
  { name: 'website', label: 'Website' },
  { name: 'logoKey', label: 'Logo file key (S3)' },
  { name: 'primaryColor', label: 'Strip colour (#hex)', required: true },
  { name: 'textColor', label: 'Text colour (#hex)', required: true },
];

/** Growth settings (Admin): targets, thresholds, integration switches, brand template. Every change in the audit log. */
export default async function Page() {
  const role = await pageRequires('growth.view');
  const admin = isAdminRole(role);
  const [row, brand] = await Promise.all([prisma.growthSettings.findUnique({ where: { id: 1 } }), getBrandTemplate()]);
  const init = Object.fromEntries(
    GROWTH_FIELDS.map((f) => {
      const v = (row as Record<string, unknown> | null)?.[f.name];
      return [f.name, v === null || v === undefined ? (f.type === 'checkbox' ? false : '') : typeof v === 'boolean' ? v : typeof v === 'object' && v && 'toNumber' in v ? String((v as { toNumber(): number }).toNumber()) : String(v)];
    }),
  ) as Record<string, string | boolean>;
  return (
    <div className="flex flex-col gap-4">
      <GrowthHeader title="Growth settings" active="/growth/settings">
        {admin ? 'Admin only. Blank = pending input from management (the tiles show "pending input").' : 'Read-only – only an Admin can change these.'} {row ? `Last changed by ${row.updatedByName ?? '–'}.` : 'Settings row not created yet (migration 20261203070000_growth_management).'}
      </GrowthHeader>
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Targets, thresholds, switches</h2>
        {admin ? <SettingsForm fields={GROWTH_FIELDS} initial={init} /> : <pre className="text-[12px]">{JSON.stringify(init, null, 2)}</pre>}
      </section>
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Brand template (poster overlay, capability profile)</h2>
        {admin ? (
          <SettingsForm action="brand" fields={BRAND_FIELDS} initial={{ companyName: brand.companyName, tagline: brand.tagline, phone: brand.phone, email: brand.email, website: brand.website, logoKey: brand.logoKey, primaryColor: brand.primaryColor, textColor: brand.textColor }} />
        ) : (
          <div className="text-[13px]">{brand.companyName}</div>
        )}
      </section>
    </div>
  );
}
