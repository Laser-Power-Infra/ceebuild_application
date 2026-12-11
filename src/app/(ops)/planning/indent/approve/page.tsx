import { ApprovePageNote } from '@/modules/drawingmap/ui/ApprovePageNote';
import { Screen, PageHead, Card } from '@/components/hub/ui';

export const metadata = { title: 'Indent lines to approve · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Indent lines to approve (Puja 06-12-2026: indents are released from HO, so the queue moved out of the Factory menu
 * to Purchase / Office). Puja 11-12-2026 (rule 230): drafts – indents not issued – are not listed here. An indent is
 * issued only when every line is approved and an issued indent is never changed, so a draft's lines are approved on
 * its order's RM Indent tab ("Lines to approve") and this page, issued indents only, has no line left to approve.
 * Same as /receive?home=indent.
 */
export default function Page() {
  return (
    <Screen>
      <PageHead eyebrow="Purchase · Indents" title="Indent lines to approve" />
      <Card title="Issued indents only" icon="purchase">
        <ApprovePageNote />
      </Card>
    </Screen>
  );
}
