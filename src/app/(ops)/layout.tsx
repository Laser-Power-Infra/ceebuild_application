import type { ReactNode } from 'react';
import StoreProvider from '@/components/StoreProvider';
import { OpsShell } from '@/components/OpsShell';
import { getSessionUser } from '@/lib/auth/server';
import { panelInfo } from '@/modules/assistant/server/chat';

export const dynamic = 'force-dynamic';

export default async function OpsLayout({ children }: { children: ReactNode }) {
  // A failed lookup (e.g. DB down) just shows the read-only view.
  const user = await getSessionUser().catch(() => null);
  // Ask Ceebuild side panel (role quick questions, AI access); a failed lookup just hides the extras.
  const assistant = await panelInfo(user).catch(() => null);
  return (
    <StoreProvider>
      <OpsShell user={user} assistant={assistant}>{children}</OpsShell>
    </StoreProvider>
  );
}
