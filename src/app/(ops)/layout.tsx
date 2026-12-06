import type { ReactNode } from 'react';
import StoreProvider from '@/components/StoreProvider';
import { OpsShell } from '@/components/OpsShell';
import { getSessionUser } from '@/lib/auth/server';
import { panelInfo } from '@/modules/assistant/server/chat';
import { emptyMenuData, hubContext } from '@/lib/ui/hubServer';
import { ROLES } from '@/lib/ui/hub';

export const dynamic = 'force-dynamic';

export default async function OpsLayout({ children }: { children: ReactNode }) {
  // A failed lookup (e.g. DB down) just shows the read-only view.
  const user = await getSessionUser().catch(() => null);
  // Ask Ceebuild side panel (role quick questions, AI access); a failed lookup just hides the extras.
  const assistant = await panelInfo(user).catch(() => null);
  // Ceebuild UI shell (App Preview, Puja 03-12-2026): language and role menu.
  const hub = await hubContext(user).catch(() => ({ lang: 'en' as const, role: 'office' as const, realRole: 'office' as const, screens: ROLES.office.screens }));
  // Fix 25: Stores items hidden while the stores master is empty.
  const empty = await emptyMenuData().catch(() => []);
  return (
    <StoreProvider>
      <OpsShell user={user} hub={{ ...hub, empty }} assistant={assistant}>{children}</OpsShell>
    </StoreProvider>
  );
}
