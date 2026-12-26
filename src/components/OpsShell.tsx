import type { ReactNode } from 'react';
import type { AuthUser } from '@/lib/auth/server';
import { HubShell } from '@/components/hub/HubShell';
import { OrderNames } from '@/components/hub/OrderNames';
import type { OrderNames as Names } from '@/lib/orders/orderNames';
import type { HubContext } from '@/lib/ui/hubServer';
import { can } from '@/lib/auth/permissions';
import { AssistantPanel } from '@/modules/assistant/ui/AssistantPanel';
import type { PanelInfo } from '@/modules/assistant/server/chat';
import { PageHelp } from '@/components/ui/template/PageHelp';
import { TemplateContextMenu } from '@/components/ui/template/TemplateContextMenu';

/** Shell for the order-to-execution screens. Viewing is public; edits need sign-in. */
export function OpsShell({ user, hub, assistant = null, orderNames = null, children }: { user: AuthUser | null; hub: HubContext; assistant?: PanelInfo | null; orderNames?: Names | null; children: ReactNode }) {
  return (
    <HubShell user={user ? { name: user.name, role: user.role } : null} role={hub.role} realRole={hub.realRole} screens={hub.screens} lang={hub.lang} empty={hub.empty} hidden={hub.hidden}>
      {/* Fonts of the Ceebuild UI (App Preview); the page falls back to system fonts if they cannot load. */}
      <link rel="stylesheet" precedence="default" href="https://fonts.googleapis.com/css2?family=Manrope:wght@600;700;800&family=Noto+Sans:wght@400;500;600;700&family=Noto+Sans+Devanagari:wght@400;600&family=Noto+Sans+Bengali:wght@400;600&family=Noto+Sans+Oriya:wght@400;600&family=IBM+Plex+Mono:wght@500&display=swap" />
      <div>
        <div className="mx-auto max-w-[1600px]">
          {/* Help (how-to for this page) + Report issue on every page (UI templates rev 1, common_ui.every_page). */}
          <div className="-mt-3 mb-1 flex justify-end print:hidden">
            <PageHelp />
          </div>
          {children}
        </div>
      </div>
      {/* User 04-12-2026: no read / ask button on every tile – read aloud and ask stay on the right-click menu. */}
      {/* Right-click menu: Read aloud / Ask about this / Explain this figure / Copy with source (UI templates rev 1). */}
      <TemplateContextMenu money={can(user?.role ?? 'Guest', 'money.view')} />
      {/* Ask Ceebuild assistant (spec 7D, 02-12-2026): chat button + side panel on every page. */}
      <AssistantPanel info={assistant} />
      {/* Office logins: project · PO no. where a screen says WO-<id>. */}
      {orderNames && <OrderNames names={orderNames} />}
    </HubShell>
  );
}
