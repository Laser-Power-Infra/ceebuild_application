'use client';

import { useState } from 'react';
import { BomChip } from '@/components/BomChip';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { DOC_TYPES, DOC_TYPE_LABEL, PENDING_FLAG_WORKING_DAYS, REGISTER_STATUSES, isApproved, todayYmd } from '@/lib/approvals/register';
import { addRegisterEntryAction, updateRegisterEntryAction } from '@/app/actions/approvals';
import { Badge, type Tone } from '@/modules/rm/ui/parts';
import type { RegisterRow } from '../server/register';

const tone = (r: RegisterRow): Tone => (r.overdue ? 'red' : r.status === 'Sent' ? 'blue' : isApproved(r.status) ? 'green' : r.status === 'Rejected' ? 'red' : 'slate');
const dmy = (s: string | null) => (s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : '–');

function LinkCell({ href, label }: { href: string | null; label: string }) {
  if (!href) return <span className="text-slate-400">–</span>;
  const parts = href.split(' | ');
  return (
    <span className="flex flex-col">
      {parts.map((p, i) => {
        const [lbl, url] = p.includes(': ') && !/^https?:/.test(p) ? [p.split(': ')[0], p.split(': ').slice(1).join(': ')] : [i ? `${label} ${i + 1}` : label, p];
        return (
          <a key={i} href={url} target="_blank" rel="noreferrer" className="text-blue-700 underline">
            {lbl}
          </a>
        );
      })}
    </span>
  );
}

/** Approval register rows (order tab and the company-wide pending list). */
export function RegisterTable({ rows, canEdit, showOrder, onChanged }: { rows: RegisterRow[]; canEdit: boolean; showOrder?: boolean; onChanged: () => void }) {
  const [edit, setEdit] = useState<RegisterRow | null>(null);
  const [showSuperseded, setShowSuperseded] = useState(false);
  const list = rows.filter((r) => showSuperseded || r.status !== 'Superseded');
  const superseded = rows.length - rows.filter((r) => r.status !== 'Superseded').length;
  return (
    <div className="flex flex-col gap-2">
      {superseded > 0 && (
        <label className="flex items-center gap-1 self-end text-[11px] text-slate-600">
          <input type="checkbox" checked={showSuperseded} onChange={(e) => setShowSuperseded(e.target.checked)} /> Show superseded ({superseded})
        </label>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1100px] border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-left text-[11px] text-slate-500">
              {showOrder && <th className="py-1 pr-2">Order</th>}
              <th className="py-1 pr-2">Type</th>
              <th className="py-1 pr-2">Doc no.</th>
              <th className="py-1 pr-2">Rev</th>
              <th className="py-1 pr-2">Sent</th>
              <th className="py-1 pr-2">To / cc</th>
              <th className="py-1 pr-2">Mail / file</th>
              <th className="py-1 pr-2">Status</th>
              <th className="py-1 pr-2">Approval ref / date</th>
              <th className="py-1 pr-2">Approved copy</th>
              <th className="py-1 pr-2">Client comments / disclaimer</th>
              <th className="py-1 pr-2 text-right">Days pending</th>
              {canEdit && <th className="py-1" />}
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && (
              <tr>
                <td colSpan={13} className="py-3 text-center text-slate-400">
                  Nothing in the register.
                </td>
              </tr>
            )}
            {list.map((r) => (
              <tr key={r.id} className={`border-b border-slate-100 align-top ${r.status === 'Superseded' ? 'text-slate-400' : ''}`}>
                {showOrder && (
                  <td className="py-1.5 pr-2">
                    <Link href={`/orders/${r.orderId}?tab=approvals`} className="font-medium text-blue-700 underline">
                      {r.poNumber ?? `#${r.orderId}`}
                    </Link>
                    <div className="text-[11px] text-slate-500">{r.client}</div>
                    <BomChip orderId={r.orderId} />
                  </td>
                )}
                <td className="py-1.5 pr-2">{r.docType}</td>
                <td className="py-1.5 pr-2">
                  <div className="font-medium">{r.docNo}</div>
                  {r.title && <div className="text-[11px] text-slate-500">{r.title}{r.sheets ? ` · ${r.sheets} sheet(s)` : ''}</div>}
                </td>
                <td className="py-1.5 pr-2 tabular-nums">{r.rev}</td>
                <td className="py-1.5 pr-2 whitespace-nowrap">{dmy(r.dateSent)}</td>
                <td className="py-1.5 pr-2">
                  <div>{r.sentTo ?? '–'}</div>
                  {r.sentCc && <div className="text-[11px] text-slate-500">cc {r.sentCc}</div>}
                </td>
                <td className="py-1.5 pr-2">
                  <LinkCell href={r.mailThreadLink} label="Mail thread" />
                  <LinkCell href={r.fileHref} label="File" />
                </td>
                <td className="py-1.5 pr-2">
                  <Badge tone={tone(r)}>{r.status}</Badge>
                  {r.overdue && <div className="text-[11px] font-bold text-red-700">&gt; {PENDING_FLAG_WORKING_DAYS} working days</div>}
                  <div className="text-[10px] text-slate-400">{r.source === 'APP' ? 'logged by the app' : r.source === 'N8N' ? 'mail reader' : r.source === 'SEED' ? 'entered from Puja\'s list' : 'manual'}</div>
                </td>
                <td className="py-1.5 pr-2">
                  {r.approvalRef ?? '–'}
                  {r.approvalDate && <div className="text-[11px] text-slate-500">{dmy(r.approvalDate)}</div>}
                </td>
                <td className="py-1.5 pr-2">{r.approvedCopyHref ? <a className="text-blue-700 underline" href={r.approvedCopyHref} target="_blank" rel="noreferrer">{r.approvedCopyName ?? 'open'}</a> : '–'}</td>
                <td className="max-w-[280px] py-1.5 pr-2">
                  {r.clientComments && <div>{r.clientComments}</div>}
                  {r.disclaimer && <div className="mt-0.5 rounded border border-red-300 bg-red-50 px-1 text-[11px] font-semibold text-red-700">DISCLAIMER: {r.disclaimer}</div>}
                  {!r.clientComments && !r.disclaimer && '–'}
                </td>
                <td className={`py-1.5 pr-2 text-right tabular-nums ${r.overdue ? 'font-bold text-red-700' : ''}`}>{r.daysPending ?? '–'}</td>
                {canEdit && (
                  <td className="py-1.5">
                    <Button size="sm" variant="outline" onClick={() => setEdit(r)}>
                      Update
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && <UpdateDialog row={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); onChanged(); }} />}
    </div>
  );
}

function UpdateDialog({ row, onClose, onDone }: { row: RegisterRow; onClose: () => void; onDone: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(row.status);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const fd = new FormData(e.currentTarget);
    fd.set('id', String(row.id));
    const f = fd.get('file');
    if (f instanceof File && f.size === 0) fd.delete('file');
    const r = await updateRegisterEntryAction(fd);
    setBusy(false);
    if (!r.success) return setError(r.error);
    onDone();
  };
  return (
    <Modal title={`${row.docNo} Rev ${row.rev}`} onClose={onClose} wide>
      <form onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label>
          <span className={labelCls}>Status</span>
          <select name="status" className={fieldCls} value={status} onChange={(e) => setStatus(e.target.value)}>
            {REGISTER_STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Date sent</span>
          <input type="date" name="dateSent" className={fieldCls} defaultValue={row.dateSent ?? ''} />
        </label>
        <label>
          <span className={labelCls}>Approval ref. (letter / mail no.){isApproved(status) ? ' *' : ''}</span>
          <input name="approvalRef" className={fieldCls} defaultValue={row.approvalRef ?? ''} />
        </label>
        <label>
          <span className={labelCls}>Approval date</span>
          <input type="date" name="approvalDate" className={fieldCls} defaultValue={row.approvalDate ?? (isApproved(status) ? todayYmd() : '')} />
        </label>
        <label>
          <span className={labelCls}>Sent to</span>
          <input name="sentTo" className={fieldCls} defaultValue={row.sentTo ?? ''} />
        </label>
        <label>
          <span className={labelCls}>cc</span>
          <input name="sentCc" className={fieldCls} defaultValue={row.sentCc ?? ''} />
        </label>
        <label>
          <span className={labelCls}>Mail thread link</span>
          <input name="mailThreadLink" className={fieldCls} defaultValue={row.mailThreadLink ?? ''} />
        </label>
        <label>
          <span className={labelCls}>File / Drive link</span>
          <input name="fileLink" className={fieldCls} defaultValue={row.fileLink ?? ''} />
        </label>
        <label className="sm:col-span-2">
          <span className={labelCls}>Client comments</span>
          <textarea name="clientComments" rows={2} className={fieldCls} defaultValue={row.clientComments ?? ''} />
        </label>
        <label className="sm:col-span-2">
          <span className={labelCls}>Approved copy (signed by the client){row.approvedCopyName ? ` – now: ${row.approvedCopyName}` : ''}</span>
          <input type="file" name="file" className={fieldCls} />
        </label>
        <div className="sm:col-span-2">
          <FormError error={error} />
        </div>
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Enter a document sent outside the app. */
export function AddEntryDialog({ orderId, onClose, onDone }: { orderId: number; onClose: () => void; onDone: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const input = Object.fromEntries(new FormData(e.currentTarget).entries());
    const r = await addRegisterEntryAction({ ...input, orderId });
    setBusy(false);
    if (!r.success) return setError(r.error);
    onDone();
  };
  return (
    <Modal title="Document sent for approval" onClose={onClose} wide>
      <form onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label>
          <span className={labelCls}>Type</span>
          <select name="docType" className={fieldCls} defaultValue="DRAWING">
            {DOC_TYPES.map((d) => (
              <option key={d} value={d}>
                {DOC_TYPE_LABEL[d]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Document no. *</span>
          <input name="docNo" required className={fieldCls} />
        </label>
        <label>
          <span className={labelCls}>Rev</span>
          <input name="rev" className={fieldCls} defaultValue="0" />
        </label>
        <label className="sm:col-span-2">
          <span className={labelCls}>Title</span>
          <input name="title" className={fieldCls} />
        </label>
        <label>
          <span className={labelCls}>Sheets</span>
          <input name="sheets" type="number" min={1} className={fieldCls} />
        </label>
        <label>
          <span className={labelCls}>Date sent *</span>
          <input name="dateSent" type="date" required className={fieldCls} defaultValue={todayYmd()} />
        </label>
        <label>
          <span className={labelCls}>Sent to</span>
          <input name="sentTo" className={fieldCls} />
        </label>
        <label>
          <span className={labelCls}>cc</span>
          <input name="sentCc" className={fieldCls} />
        </label>
        <label className="sm:col-span-3">
          <span className={labelCls}>Mail thread link</span>
          <input name="mailThreadLink" className={fieldCls} />
        </label>
        <label className="sm:col-span-3">
          <span className={labelCls}>File / Drive link</span>
          <input name="fileLink" className={fieldCls} />
        </label>
        <label className="sm:col-span-3">
          <span className={labelCls}>Disclaimer (items excluded until the client confirms)</span>
          <input name="disclaimer" className={fieldCls} />
        </label>
        <div className="sm:col-span-3">
          <FormError error={error} />
        </div>
        <div className="flex justify-end gap-2 sm:col-span-3">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Add'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
