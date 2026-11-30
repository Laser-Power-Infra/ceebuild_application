'use server';

import { read, toId } from '@/lib/actionResult';
import { indentSupplierComparative } from '@/modules/rm/server/supplierComparative';

/** Line-wise supplier comparative (current quotes) for one RM indent. */
export async function indentSupplierComparativeAction(indentId: unknown) {
  return read(() => indentSupplierComparative(toId(indentId, 'indent')), 'Could not load the supplier comparative');
}
