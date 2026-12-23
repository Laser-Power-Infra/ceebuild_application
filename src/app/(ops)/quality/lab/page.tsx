import { currentRole } from '@/lib/useCanEdit';
import { instrumentNeedsAction, instrumentTypesAction, labInstrumentsAction } from '@/app/actions/factory';
import { LabInstrumentsPage } from '@/modules/factory/ui/LabInstrumentsPage';
import { fixHref } from '@/lib/ui/fixHref';
import { execSettings } from '@/modules/orderExec/server/common';
import { textSetting } from '@/lib/orderExec/settings';

export const metadata = { title: 'Lab and instruments (F-09) · Ceebuild' };

const VIEWS = ['ACTIVE', 'PENDING', 'DUE'];

// F-09 calibration register, extended to the Lab & Instruments master (factory floor 02-12-2026). Template QA-01 /quality/lab (was /production/instruments).
// ?view=ACTIVE | PENDING | DUE opens the drill-down of the QC page instruments line (with Back).
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const v = String(sp.view ?? '').toUpperCase();
  const view = VIEWS.includes(v) ? v : null;
  const [role, rows, types, needs, ex] = await Promise.all([currentRole(), labInstrumentsAction(), instrumentTypesAction(), instrumentNeedsAction(), execSettings()]);
  return <LabInstrumentsPage role={role} initial={{ rows, types, needs }} labOwner={textSetting(ex, 'LAB_OWNER_NAME')} initialTile={view} backHref={view ? '/quality' : null} approvalsHref={fixHref(role, '/production/approval-requests')} />;
}
