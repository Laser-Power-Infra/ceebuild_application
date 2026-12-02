import type { ReactNode } from 'react';
import type { AuthUser } from '@/lib/auth/server';
import { AppSidebar } from '@/components/AppSidebar';
import { SpeakAskLayer } from '@/components/SpeakAsk';
import { can } from '@/lib/auth/permissions';
import { AssistantPanel } from '@/modules/assistant/ui/AssistantPanel';
import type { PanelInfo } from '@/modules/assistant/server/chat';

/** Shell for the order-to-execution screens. Viewing is public; edits need sign-in. */
export function OpsShell({ user, assistant = null, children }: { user: AuthUser | null; assistant?: PanelInfo | null; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 lg:flex">
      <AppSidebar user={user ? { name: user.name, role: user.role } : null} />
      <main className="min-w-0 flex-1 px-4 py-6 lg:px-8">
        <div className="mx-auto max-w-[1600px]">{children}</div>
      </main>
      {/* Read aloud + "Ask about this" on every heading, panel, card and table row (Puja 01-12-2026, rev 4). */}
      <SpeakAskLayer money={can(user?.role ?? 'Guest', 'money.view')} />
      {/* Ask Ceebuild assistant (spec 7D, 02-12-2026): chat button + side panel on every page. */}
      <AssistantPanel info={assistant} />
    </div>
  );
}
