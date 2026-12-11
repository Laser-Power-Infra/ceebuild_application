import { IndentLineTable } from '@/modules/rm/ui/IndentLineTable';

export const metadata = { title: 'RM Indent · Ceebuild' };
export const dynamic = 'force-dynamic';

export default function Page() {
  return (
    <IndentLineTable
      title="RM Indent"
      text="Open RM indent lines of all orders: item, quantity, length, who it is ordered to and the order status (Pending / Overdue = past the delivery date / Hold). Generate and issue indents from each order's RM Indent tab."
    />
  );
}
