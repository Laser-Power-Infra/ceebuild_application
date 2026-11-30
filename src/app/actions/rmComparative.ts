'use server';

import { read, toId } from '@/lib/actionResult';
import { assertCan } from '@/lib/useCanEdit';
import { indentSupplierComparative } from '@/modules/rm/server/supplierComparative';

/** Line-wise supplier comparative (current quotes) for one RM indent. */
export async function indentSupplierComparativeAction(indentId: unknown) {
  // Supplier Rs/kg and values: money (not for Production).
  return read(async () => {
    await assertCan('money.view');
    return indentSupplierComparative(toId(indentId, 'indent'));
  }, 'Could not load the supplier comparative');
}
