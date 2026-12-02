import { can } from '@/lib/auth/permissions';
import { pageRequires } from '@/lib/useCanEdit';
import { accSettings } from '@/modules/accounts/server/common';
import { AForm, AccountsHeader, Badge, Hidden, Section, Submit, Tbl, Td, readSP, type SP } from '@/modules/accounts/ui/kit';

export const metadata = { title: 'Settings · Accounts' };
export const dynamic = 'force-dynamic';

/** Accounts settings (acc_settings): thresholds, alert windows and pending management inputs. Admin edits. */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('billing.view');
  const { msg } = await readSP(searchParams);
  const admin = can(role, 'accounts.approve');
  const s = await accSettings();
  const rows = Object.entries(s).sort(([, a], [, b]) => Number(b.pending) - Number(a.pending));
  return (
    <div className="flex flex-col gap-4">
      <AccountsHeader title="Accounts settings" sub="Tolerances, alert windows and the inputs management still has to give. Nothing here is a constant in the code; every change is in the Audit Log." active="/accounts/settings" msg={msg} />
      <Section title={`Settings (${rows.filter(([, v]) => v.pending).length} pending input)`}>
        <Tbl head={['Setting', 'Value', 'Unit', 'Note', '']}>
          {rows.map(([key, v]) => (
            <tr key={key} className={v.pending ? 'bg-amber-50' : ''}>
              <Td>
                <div className="font-semibold">{v.label}</div>
                <div className="text-[10px] text-slate-400">{key}</div>
              </Td>
              <Td>{v.num ?? v.text ?? <span className="text-slate-400">–</span>} {v.pending && <Badge tone="amber">pending input</Badge>}</Td>
              <Td>{v.unit ?? ''}</Td>
              <Td><div className="max-w-sm whitespace-normal text-slate-500">{v.note ?? ''}</div></Td>
              <Td>
                <AForm op="settings.save" back="/accounts/settings" canEdit={admin} className="flex items-center gap-1">
                  <Hidden name="key" value={key} />
                  <input name="value" defaultValue={v.num ?? v.text ?? ''} className="w-36 rounded border border-slate-300 px-1 text-xs" aria-label={v.label} />
                  <Submit />
                </AForm>
              </Td>
            </tr>
          ))}
        </Tbl>
        {!admin && <p className="mt-2 text-[11px] text-slate-500">Only an Admin (Puja) changes these.</p>}
      </Section>
    </div>
  );
}
