import Link from 'next/link';
import { isAdminRole } from '@/lib/auth/session';
import { currentRole } from '@/lib/useCanEdit';
import { listDrawingStandards } from '@/modules/fabdrawings/server/standards';
import { CutTypesTab } from '@/modules/fabdrawings/ui/CutTypesTab';
import { DrawingStandardsPage } from '@/modules/fabdrawings/ui/DrawingStandardsPage';

export const metadata = { title: 'Drawing Standards · Ceebuild' };

const TABS = [
  { key: 'rules', label: 'Drawing rules' },
  { key: 'cuts', label: 'Cut names' },
] as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const tab = (await searchParams).tab === 'cuts' ? 'cuts' : 'rules';
  const role = await currentRole();
  if (!isAdminRole(role)) {
    return (
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold text-slate-900">Drawing Standards</h1>
        <p className="text-sm text-slate-600">Only an Admin can view and change the drawing standards.</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <nav className="flex flex-wrap gap-1 border-b border-slate-200 pb-2" aria-label="Drawing standards">
        {TABS.map((t) => (
          <Link key={t.key} href={`/admin/drawing-standards?tab=${t.key}`} aria-current={t.key === tab ? 'page' : undefined} className={`rounded border px-2 py-1 text-sm ${t.key === tab ? 'border-orange-600 bg-orange-50 font-semibold' : 'border-slate-300'}`}>
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === 'cuts' ? <CutTypesTab /> : <DrawingStandardsPage initial={await listDrawingStandards()} />}
    </div>
  );
}
