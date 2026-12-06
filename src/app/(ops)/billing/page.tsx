import { TallyPendingHere } from '@/modules/finance/ui/FlowPending';
import { pageRequires } from '@/lib/useCanEdit';
import { BillingTab } from '@/modules/billing/ui/BillingTab';
import { GenericSalePanel } from '@/modules/fix/ui/GenericSalePanel';

export const metadata = { title: 'Billing & Collection · Ceebuild' };

export default async function Page({ searchParams }: { searchParams: Promise<{ reg?: string }> }) {
  const role = await pageRequires('billing.view');
  const { reg } = await searchParams;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Billing &amp; Collection</h1>
        <p className="mt-0.5 text-[13px] text-slate-500">Invoices, receipts, retention and PBG / LC across all orders. Entries are added from each order&apos;s Billing tab.</p>
      </div>
      <TallyPendingHere flows={['inv', 'rcpt']} />
      <GenericSalePanel back="/billing" />
      <BillingTab key={reg ?? 'invoice'} role={role} reg={reg ?? null} />
    </div>
  );
}
