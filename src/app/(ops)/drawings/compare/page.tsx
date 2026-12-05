import Link from 'next/link';
import { getSessionUser } from '@/lib/auth/server';
import { itemPartDrawings } from '@/modules/drawingValidation/server/service';
import { aiCheckItem, type AiPartFinding } from '@/modules/drawingValidation/server/itemPdf';
import { Screen, PageHead, Card, Tbl, Chip } from '@/components/hub/ui';

export const metadata = { title: 'Validate production drawings · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Validation side by side (user 04-12-2026): the item's approved / pre-approved drawing on the left, all its part
 * drawings in one PDF on the right (1 or 5 per page, scrolls on its own), and the AI check against the approved drawing.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string; item?: string; per?: string; ai?: string }> }) {
  const sp = await searchParams;
  const user = await getSessionUser();
  const orderId = Number(sp.order);
  const item = sp.item ?? '';
  if (!user || !orderId || !item) return <Screen><PageHead eyebrow="Validate" title="Pick an item from the order's production drawing tab" /></Screen>;
  const per = sp.per === '5' ? '5' : '1';
  const data = await itemPartDrawings(orderId, item).catch((e: Error) => e);
  if (data instanceof Error) return <Screen><PageHead eyebrow="Validate" title={data.message} /></Screen>;
  let ai: { findings: AiPartFinding[]; model: string; note: string | null } | Error | null = null;
  if (sp.ai === '1') ai = await aiCheckItem(orderId, item).catch((e: Error) => e);
  const q = (o: Record<string, string>) => `/drawings/compare?${new URLSearchParams({ order: String(orderId), item, per, ...o }).toString()}`;
  const pdf = `/api/item-part-drawings?order=${orderId}&item=${encodeURIComponent(item)}&per=${per}`;
  return (
    <Screen>
      <PageHead
        eyebrow="Validate production drawings"
        title={data.itemLabel}
        action={<Link className="secondary" href={`/orders/${orderId}?tab=mapping`}>Back to the order</Link>}
      />
      <div className="tabs" style={{ marginBottom: 10 }}>
        <Link aria-selected={per === '1'} href={q({ per: '1' })}>One per page</Link>
        <Link aria-selected={per === '5'} href={q({ per: '5' })}>5 per page</Link>
        <Link href={q({ ai: '1' })}>AI check against the approved drawing</Link>
        <a href={pdf} target="_blank" rel="noreferrer">Open production drawings PDF</a>
      </div>
      {ai && (
        <Card title="AI check – production drawings vs approved drawing" icon="qc">
          {ai instanceof Error ? (
            <p className="small" style={{ color: 'var(--bad)' }}>{ai.message}</p>
          ) : (
            <>
              <Tbl
                head={['Mark', 'Result', 'Differences found']}
                rows={ai.findings.map((f) => [f.mark, <Chip key="r" s={f.ok ? 'green' : 'red'}>{f.ok ? 'Matches' : 'Check'}</Chip>, f.issues.length ? f.issues.join(' · ') : '–'])}
                empty="No finding."
              />
              <p className="small muted" style={{ margin: '8px 0 0' }}>AI advice ({ai.model}){ai.note ? ` · ${ai.note}` : ''}. The approver still approves or comments each part.</p>
            </>
          )}
        </Card>
      )}
      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 10, alignItems: 'start' }}>
        <Card title={`Approved drawing · ${data.approved?.label ?? 'not mapped'}`} icon="drawing">
          {data.approved ? (
            <iframe title="Approved drawing" src={`/api/drawings/open?id=${data.approved.fileId}`} style={{ width: '100%', height: '78vh', border: 0 }} />
          ) : (
            <p className="small" style={{ color: 'var(--bad)' }}>No approved / pre-approved drawing sheet is mapped to this item – flagged to Puja.</p>
          )}
        </Card>
        <Card title={`Production drawings · ${data.parts.length} part(s)`} icon="drawing">
          <iframe title="Production drawings" src={pdf} style={{ width: '100%', height: '78vh', border: 0 }} />
        </Card>
      </div>
    </Screen>
  );
}
