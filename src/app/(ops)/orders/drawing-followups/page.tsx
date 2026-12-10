import { currentRole } from '@/lib/useCanEdit';
import { isAdminRole } from '@/lib/auth/session';
import { DrawingFollowupsPage } from '@/modules/drawingmap/ui/DrawingFollowupsPage';

export const metadata = { title: 'Drawing follow-ups · Ceebuild' };
export const dynamic = 'force-dynamic';

/** Drawing follow-ups to clients (Puja 10-12-2026): approved drawings not available / drawings to confirm. */
export default async function Page() {
  return <DrawingFollowupsPage isAdmin={isAdminRole(await currentRole())} />;
}
