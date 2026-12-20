import { Suspense, type ReactNode } from 'react';
import { AutoTableTabs } from '@/components/hub/AutoTableTabs';
import StoreProvider from '@/components/StoreProvider';
import { OpsShell } from '@/components/OpsShell';
import { getSessionUser } from '@/lib/auth/server';
import { panelInfo } from '@/modules/assistant/server/chat';
import { emptyMenuData, hubContext } from '@/lib/ui/hubServer';
import { ROLES } from '@/lib/ui/hub';
import { orderNamesFor } from '@/lib/orders/orderNamesServer';

export const dynamic = 'force-dynamic';

export default async function OpsLayout({ children }: { children: ReactNode }) {
  // A failed lookup (e.g. DB down) just shows the read-only view.
  const user = await getSessionUser().catch(() => null);
  // Ask Ceebuild side panel (role quick questions, AI access); a failed lookup just hides the extras.
  // The four shell reads are independent of each other: together, on every page.
  const [assistant, hub, empty, orderNames] = await Promise.all([
    panelInfo(user).catch(() => null),
    // Ceebuild UI shell (App Preview, Puja 03-12-2026): language and role menu.
    hubContext(user).catch(() => ({ lang: 'en' as const, role: 'office' as const, realRole: 'office' as const, screens: ROLES.office.screens })),
    // Fix 25: Stores items hidden while the stores master is empty.
    emptyMenuData().catch(() => []),
    // Office logins read project · PO no. in place of WO-<id>; null for Factory / QC (rule 241).
    orderNamesFor(user?.role).catch(() => null),
  ]);
  // An admin looking at the app as Factory / QC sees what they see: WO-<id>.
  const asFactory = hub.role !== hub.realRole && (hub.role === 'production' || hub.role === 'qc');
  return (
    <StoreProvider>
      <OpsShell user={user} hub={{ ...hub, empty }} assistant={assistant} orderNames={asFactory ? null : orderNames}>
        {children}
        {/* Rule 279 (Puja 20-12-2026): two or more tables on a page become tabs. */}
        <Suspense fallback={null}>
          <AutoTableTabs />
        </Suspense>
      </OpsShell>
    </StoreProvider>
  );
}
