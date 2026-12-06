import { currentRole } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { approvalQueue } from '@/modules/drawingmap/server/validation';
import { ApprovalQueue } from '@/modules/drawingmap/ui/ApprovalQueue';
import { Screen, PageHead, Card } from '@/components/hub/ui';

export const metadata = { title: 'Indent lines to approve · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Indent lines to approve (Puja 06-12-2026: indents are released from HO, so the queue moved out of the Factory menu
 * to Purchase / Office). Same queue and actions as /receive?home=indent (that URL still works).
 */
export default async function Page() {
  const role = await currentRole();
  let err: string | null = null;
  const aq = await approvalQueue().catch((e) => ((err = e instanceof Error ? e.message : String(e)), { lines: [], orders: 0 }));
  return (
    <Screen>
      <PageHead eyebrow="Purchase · Indents" title="Indent lines to approve" />
      <Card title={`${aq.lines.length} line(s) on ${aq.orders} draft indent(s)`} icon="purchase">
        {err && <p className="small" style={{ color: 'var(--bad)' }}>The queue could not be read: {err}</p>}
        <ApprovalQueue lines={aq.lines} canApprove={can(role, 'indent.approve')} />
        <p className="small muted" style={{ margin: '8px 0 0' }}>Accept, or Correction with a remark (length / qty, logged). Sections with free stock come first so their cards can be released. The indent is issued only when every line is approved; a line with a drawing flag is fixed first.</p>
      </Card>
    </Screen>
  );
}
