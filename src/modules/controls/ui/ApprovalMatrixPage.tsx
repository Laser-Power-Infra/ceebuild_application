import { approverUsers, loadControlSettings, loadMatrix } from '../server/settings';
import { saveControlSettingsAction, saveMatrixRowAction } from '@/app/actions/controls';
import { Back, Badge, btn, Card, field, Flash, PageHead, td, th } from './kit';

const HERE = '/admin/approval-matrix';

function UserSelect({ name, value, users }: { name: string; value: number | null; users: { id: number; name: string; role: string }[] }) {
  return (
    <select name={name} defaultValue={value ?? ''} aria-label={name} className={field}>
      <option value="">– no login linked –</option>
      {users.map((u) => (
        <option key={u.id} value={u.id}>
          {u.name} ({u.role})
        </option>
      ))}
    </select>
  );
}

/** Masters & Admin › Approval matrix: delegation of authority + Puja away + control switches. */
export async function ApprovalMatrixPage({ isAdmin, msg, err }: { isAdmin: boolean; msg?: string; err?: string }) {
  const [rows, s, users] = await Promise.all([loadMatrix(), loadControlSettings(), approverUsers()]);
  const dis = !isAdmin;
  return (
    <div className="flex flex-col gap-4">
      <PageHead title="Approval matrix (delegation of authority)">
        Per approval type: value limit (Rs, empty = no limit), approver, backup and the hours after which a pending approval escalates to the backup. Several rows of one type are
        tiers – the lowest limit that covers the value decides. Link a login so the limit is enforced for that person (without a login an Admin decides). Rows marked
        &quot;pending&quot; wait for Puja&apos;s figures (inactive rows are not used). Proposed – under review (spec 7D).
      </PageHead>
      <Flash msg={msg} err={err} />
      <Card title="Puja away and switches">
        <form action={saveControlSettingsAction} className="grid gap-3 md:grid-cols-4">
          <Back to={HERE} />
          {['pujaAway', 'escalationWhatsappOn', 'pendingInputWhatsappOn', 'syncAlertWhatsappOn'].map((k) => (
            <input key={k} type="hidden" name={`${k}__present`} value="1" />
          ))}
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <input type="checkbox" name="pujaAway" defaultChecked={s.pujaAway} disabled={dis} /> &quot;Puja away&quot; mode
          </label>
          <label className="text-xs text-slate-600">
            From
            <input type="date" name="awayFrom" defaultValue={s.awayFrom ?? ''} className={field} disabled={dis} />
          </label>
          <label className="text-xs text-slate-600">
            To
            <input type="date" name="awayTo" defaultValue={s.awayTo ?? ''} className={field} disabled={dis} />
          </label>
          <label className="text-xs text-slate-600">
            Delegate while away
            <input name="awayDelegateName" defaultValue={s.awayDelegateName ?? ''} className={field} disabled={dis} />
          </label>
          <label className="text-xs text-slate-600">
            Delegate login
            <UserSelect name="awayDelegateUserId" value={s.awayDelegateUserId} users={users} />
          </label>
          <label className="text-xs text-slate-600">
            Delegate WhatsApp
            <input name="awayDelegatePhone" defaultValue={s.awayDelegatePhone ?? ''} className={field} disabled={dis} />
          </label>
          <label className="text-xs text-slate-600 md:col-span-2">
            Note
            <input name="awayNote" defaultValue={s.awayNote ?? ''} className={field} disabled={dis} />
          </label>
          <label className="text-xs text-slate-600">
            Approval link valid (hours)
            <input name="tokenTtlHours" type="number" min={1} defaultValue={s.tokenTtlHours} className={field} disabled={dis} />
          </label>
          <label className="text-xs text-slate-600">
            PO splitting window (days)
            <input name="poSplitWindowDays" type="number" min={1} defaultValue={s.poSplitWindowDays} className={field} disabled={dis} />
          </label>
          <label className="text-xs text-slate-600">
            Back-dated entry flag after (days)
            <input name="backdateFlagDays" type="number" min={0} defaultValue={s.backdateFlagDays} className={field} disabled={dis} />
          </label>
          <label className="text-xs text-slate-600">
            Leakage reason due (working days)
            <input name="leakageReasonWd" type="number" min={0} defaultValue={s.leakageReasonWd} className={field} disabled={dis} />
          </label>
          <label className="text-xs text-slate-600">
            Pending-input reminder every (days)
            <input name="pendingInputReminderDays" type="number" min={1} defaultValue={s.pendingInputReminderDays} className={field} disabled={dis} />
          </label>
          <label className="text-xs text-slate-600 md:col-span-2">
            Sync-failure WhatsApp numbers (comma separated)
            <input name="syncAlertPhones" defaultValue={s.syncAlertPhones ?? ''} className={field} disabled={dis} />
          </label>
          <div className="flex flex-col gap-1 text-xs text-slate-700 md:col-span-4">
            <span className="font-semibold">Outbound WhatsApp (default OFF – links are shown in the app until switched on):</span>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="escalationWhatsappOn" defaultChecked={s.escalationWhatsappOn} disabled={dis} /> Send escalation / approval links by WhatsApp
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="pendingInputWhatsappOn" defaultChecked={s.pendingInputWhatsappOn} disabled={dis} /> Send pending-input reminders by WhatsApp
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="syncAlertWhatsappOn" defaultChecked={s.syncAlertWhatsappOn} disabled={dis} /> Send app / Tally sync-failure alerts by WhatsApp
            </label>
          </div>
          {isAdmin && (
            <div>
              <button className={btn}>Save settings</button>
            </div>
          )}
        </form>
      </Card>

      <Card title={`Matrix (${rows.length} rows)`}>
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr>
                {['Type / label', 'Limit Rs', 'Approver', 'Backup', 'Escalate after (h)', 'Status', ''].map((h) => (
                  <th key={h} className={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className={td} colSpan={7}>
                    <form action={saveMatrixRowAction} className="grid items-start gap-2 md:grid-cols-[2fr_1fr_2fr_2fr_1fr_1fr_auto]">
                      <Back to={HERE} />
                      <input type="hidden" name="id" value={r.id} />
                      <div className="flex flex-col gap-1">
                        <input name="approvalType" defaultValue={r.approvalType} aria-label="Type" className={field} disabled={dis} />
                        <input name="label" defaultValue={r.label} aria-label="Label" className={field} disabled={dis} />
                      </div>
                      <input name="valueLimit" defaultValue={r.valueLimit ?? ''} placeholder="no limit" aria-label="Limit" className={field} disabled={dis} />
                      <div className="flex flex-col gap-1">
                        <input name="approverName" defaultValue={r.approverName ?? ''} placeholder="Name" aria-label="Approver" className={field} disabled={dis} />
                        <UserSelect name="approverUserId" value={r.approverUserId} users={users} />
                        <input name="approverPhone" defaultValue={r.approverPhone ?? ''} placeholder="WhatsApp" aria-label="Approver phone" className={field} disabled={dis} />
                      </div>
                      <div className="flex flex-col gap-1">
                        <input name="backupName" defaultValue={r.backupName ?? ''} placeholder="Name" aria-label="Backup" className={field} disabled={dis} />
                        <UserSelect name="backupUserId" value={r.backupUserId} users={users} />
                        <input name="backupPhone" defaultValue={r.backupPhone ?? ''} placeholder="WhatsApp" aria-label="Backup phone" className={field} disabled={dis} />
                      </div>
                      <input name="escalationHours" type="number" min={1} defaultValue={r.escalationHours} aria-label="Escalation hours" className={field} disabled={dis} />
                      <div className="flex flex-col gap-1">
                        <label className="flex items-center gap-1 text-xs">
                          <input type="checkbox" name="active" defaultChecked={r.active} disabled={dis} /> Active
                        </label>
                        {r.pendingInput && <Badge tone="amber">pending</Badge>}
                        <input name="pendingInput" defaultValue={r.pendingInput ?? ''} placeholder="pending note" aria-label="Pending note" className={field} disabled={dis} />
                      </div>
                      {isAdmin && <button className={btn}>Save</button>}
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {isAdmin && (
          <form action={saveMatrixRowAction} className="mt-4 grid gap-2 border-t border-slate-100 pt-3 md:grid-cols-7">
            <Back to={HERE} />
            <input type="hidden" name="active" value="on" />
            <input name="approvalType" required placeholder="Type (e.g. PO)" className={field} />
            <input name="label" required placeholder="Label" className={`${field} md:col-span-2`} />
            <input name="valueLimit" placeholder="Limit Rs (empty = none)" className={field} />
            <input name="approverName" placeholder="Approver" className={field} />
            <input name="backupName" placeholder="Backup" className={field} />
            <button className={btn}>Add row</button>
          </form>
        )}
      </Card>
    </div>
  );
}
