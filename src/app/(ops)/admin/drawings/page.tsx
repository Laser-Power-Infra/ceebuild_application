import { isAdminRole } from '@/lib/auth/session';
import Link from 'next/link';
import { currentRole } from '@/lib/useCanEdit';
import { DrawingLibraryPage } from '@/modules/costing/ui/DrawingLibraryPage';
import { listUtilityRules } from '@/modules/itemMaster/server/items';
import { UtilityRuleForm } from '@/modules/itemMaster/ui/forms';

export const metadata = { title: 'Approved Drawing Library · Ceebuild' };

export default async function Page() {
  const [role, rules] = await Promise.all([currentRole(), listUtilityRules().catch(() => [])]);
  return (
    <div className="flex flex-col gap-4">
      {/* r3 (Puja 01-12-2026 §6): utilities that require their own pre-approved drawings. */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">State-specific mandatory utilities</h2>
        <p className="mb-2 text-[11px] text-slate-600">
          Only this utility&apos;s own approved drawings can be referred on its enquiries; no approved drawing = quote subject to approval, or regret. Item BOMs:{' '}
          <Link className="text-blue-800 hover:underline" href="/costing/items">Item / BOM master</Link>.
        </p>
        <div className="flex flex-col gap-1">
          {rules.map((r) =>
            isAdminRole(role) ? (
              <UtilityRuleForm key={r.id} rule={r} />
            ) : (
              <div key={r.id} className="text-[12px]">
                {r.utility} {r.state ? `– ${r.state}` : ''} {r.mandatory ? '(mandatory)' : ''} {r.active ? '' : '(inactive)'} {r.note ?? ''}
              </div>
            ),
          )}
          {rules.length === 0 && <div className="text-[12px] text-slate-600">No utility marked yet.</div>}
          {isAdminRole(role) && <UtilityRuleForm />}
        </div>
      </section>
      <DrawingLibraryPage role={role} />
    </div>
  );
}
