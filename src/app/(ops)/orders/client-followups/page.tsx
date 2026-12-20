import { currentRole } from '@/lib/useCanEdit';
import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { ClientFollowupsPage } from '@/modules/orders/ui/ClientFollowupsPage';

export const metadata = { title: 'Client query follow-ups · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Client query follow-ups (Puja 21-12-2026): pending points reminded in the client's WhatsApp group every N hours. */
export default async function Page() {
  const role = await currentRole();
  return <ClientFollowupsPage isAdmin={isAdminRole(role)} canEdit={isAdminRole(role) || can(role, 'orders.edit')} />;
}
