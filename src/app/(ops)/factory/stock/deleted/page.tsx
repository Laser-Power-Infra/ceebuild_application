import { pageRequires } from '@/lib/useCanEdit';
import { can } from '@/lib/auth/permissions';
import { isAdminRole } from '@/lib/auth/session';
import { deletedStoreEntries, restoreReady, RESTORE_NOT_SET_UP } from '@/modules/exceptions/server/restore';
import { requestRestoreForm, restoreEntryForm } from '@/app/actions/exceptions';
import { Screen, PageHead, Card, Tbl, Chip, Lnk } from '@/components/hub/ui';
import { BackButton } from '@/components/hub/BackButton';
import { Msg } from '@/modules/stores/ui/kit';

export const metadata = { title: 'Deleted stock entries · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Factory › Stock › Deleted (management 11-12-2026): soft-deleted store stock entries. Admin restores with a reason;
 * the factory asks for a restore (Exceptions to clear). Refused when the stock was re-entered or the row changed since.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const role = await pageRequires('stock.view');
  const admin = isAdminRole(role);
  const asker = can(role, 'stock.edit');
  const sp = await searchParams;
  const [ready, rows] = await Promise.all([restoreReady(), deletedStoreEntries()]);
  const field = 'rounded border border-slate-300 px-2 py-1 text-xs';
  return (
    <Screen>
      <BackButton fallback="/factory/stock" />
      <PageHead eyebrow="Factory › Stock" title={<>Deleted stock entries · {rows.length}</>} />
      <Msg msg={sp.msg} />
      {!ready && <p className="text-sm text-amber-800">{RESTORE_NOT_SET_UP}</p>}
      <Card>
        <Tbl
          head={['Stock #', 'Section × length × pcs', 'Deleted', 'Delete reason', 'Restore']}
          empty="No deleted stock entry."
          rows={rows.map((r) => [
            r.stockId,
            <span key="s" className="text-xs">{r.section} × {r.lengthMm} mm × {r.qty}{r.location ? ` · ${r.location}` : ''}</span>,
            <span key="d" className="text-xs">{r.deletedAt.slice(0, 10).split('-').reverse().join('-')} · {r.deletedBy ?? '–'}</span>,
            <span key="r" className="text-xs">{r.reason}</span>,
            r.blocked ? (
              <span key="x" className="text-xs text-rose-700">Cannot restore: {r.blocked}</span>
            ) : r.requestId && !admin ? (
              <Chip key="x" s="amber">Restore asked #{r.requestId} – Admin decides</Chip>
            ) : admin ? (
              <form key="x" action={restoreEntryForm} className="flex flex-col gap-1">
                <input type="hidden" name="_back" value="/factory/stock/deleted" />
                <input type="hidden" name="deleteId" value={r.deleteId} />
                <input name="reason" required minLength={5} placeholder="Reason (required)" className={`${field} w-56`} />
                <button className="w-fit rounded bg-green-600 px-2 py-1 text-xs font-semibold text-white">Restore</button>
                {r.requestId ? <span className="text-[11px] text-amber-800">Restore asked #{r.requestId} – or decide it in <Lnk href="/home/exceptions?k=ENTRY_RESTORE">Exceptions</Lnk></span> : null}
              </form>
            ) : asker ? (
              <form key="x" action={requestRestoreForm} className="flex flex-col gap-1">
                <input type="hidden" name="_back" value="/factory/stock/deleted" />
                <input type="hidden" name="deleteId" value={r.deleteId} />
                <input name="reason" required minLength={5} placeholder="Why it should come back" className={`${field} w-56`} />
                <button className="w-fit rounded bg-blue-600 px-2 py-1 text-xs font-semibold text-white">Ask Admin to restore</button>
              </form>
            ) : (
              <span key="x" className="text-xs text-slate-500">Admin restores</span>
            ),
          ])}
        />
      </Card>
      <p className="mt-2 text-xs text-slate-500">A delete is soft: the row is kept, its pcs are off stock, the original values are kept. Restore checks first that the same section × length was not entered again after the delete and the row did not change – else it would be counted twice. Delete and restore are both in the audit log.</p>
    </Screen>
  );
}
