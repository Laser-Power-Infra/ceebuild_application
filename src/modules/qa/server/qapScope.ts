import 'server-only';
import { prisma } from '@/lib/prisma';
import { execSettings } from '@/modules/orderExec/server/common';
import { textSetting } from '@/lib/orderExec/settings';
import { QAP_SCOPE_KEY, parseQapScope, qapNotRequiredBy, qapScopeText } from '@/lib/qa/qapScope';

type Db = Pick<typeof prisma, 'order'>;

/** QAP not required for this order (exec_settings QAP_NOT_REQUIRED_FOR) -> the reason text, else null. */
export async function qapNotRequiredReason(orderId: number, db: Db = prisma): Promise<string | null> {
  const [s, o] = await Promise.all([execSettings(), db.order.findUnique({ where: { id: orderId }, select: { state: true, client: true, endClient: true, project: true } })]);
  if (!o) return null;
  const r = qapNotRequiredBy(o, parseQapScope(textSetting(s, QAP_SCOPE_KEY)));
  return r ? qapScopeText(r) : null;
}
