'use server';

import { redirect } from 'next/navigation';
import { UserError, write } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import { mergeForm, reportDetails, saveReportDetails } from '@/modules/inspection/server/reportDetails';

/** Details and results of the inspection report (F-13), typed on the report page itself. */
export async function saveInspectionReportAction(fd: FormData): Promise<void> {
  const order = Number(fd.get('order')) || 0;
  const r = await write<string>(
    async (u) => {
      if (!order) throw new UserError('Order missing.');
      const cur = await reportDetails(order);
      await saveReportDetails(cur.orderIds, mergeForm(cur.data, fd), { id: u.id, name: u.name || u.username });
      return 'Saved';
    },
    { roles: rolesWith('inspection.edit') },
  );
  redirect(`/qc-print?kind=f13&order=${order}&msg=${encodeURIComponent(r.success ? r.data : r.error)}`);
}
