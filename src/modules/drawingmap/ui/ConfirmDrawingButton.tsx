'use client';

import { useState } from 'react';
import { Modal, FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { confirmApprovedFileAction } from '@/app/actions/approvedDrawings';

/**
 * "Confirm drawing no. / rev" of a client file attached to confirm (Puja 10-12-2026). Admin or the BOM owner (the
 * server checks), with a reason; the file then counts as the approved drawing of that no. + revision.
 */
export function ConfirmDrawingButton({ fileId, fileName, hint, onDone }: { fileId: number; fileName: string; hint?: string | null; onDone?: () => void }) {
  const [open, setOpen] = useState(false);
  const [no, setNo] = useState('');
  const [rev, setRev] = useState('');
  const [sheet, setSheet] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    const r = await confirmApprovedFileAction(fileId, { drawingNo: no, revision: rev, sheet, reason });
    setBusy(false);
    if (!r.success) return setError(r.error);
    setDone(`Confirmed ${r.data.drawingNo} rev ${r.data.revision} – ${r.data.library}; marks linked: ${r.data.linked.length ? r.data.linked.join(', ') : 'none'}${r.data.kept.length ? `; kept (other drawing no. on the line): ${r.data.kept.join(', ')}` : ''}.`);
    onDone?.();
  };
  if (done) return <span className="text-emerald-700">{done}</span>;
  return (
    <>
      <button type="button" className="text-amber-800 underline" onClick={() => setOpen(true)} title="Admin or the BOM owner: give the drawing no. / revision printed on the sheet">
        Confirm drawing no. / rev
      </button>
      {open && (
        <Modal title={`Confirm drawing no. / revision – ${fileName}`} onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-3 text-sm">
            <p className="text-xs text-slate-600">
              Open the file and type the drawing no. and revision exactly as printed in its title block. The file then counts as the client&apos;s approved drawing, the Approved Drawing Library row is added if missing and
              the marks it was attached to are linked. Logged with your reason.
              {hint ? <> Read so far (not used until you confirm): <b>{hint}</b>.</> : null}
            </p>
            <label>
              <span className={labelCls}>Drawing no.</span>
              <input className={fieldCls} value={no} onChange={(e) => setNo(e.target.value)} />
            </label>
            <div className="flex gap-2">
              <label className="flex-1">
                <span className={labelCls}>Revision (0 when none printed)</span>
                <input className={fieldCls} value={rev} onChange={(e) => setRev(e.target.value)} />
              </label>
              <label className="flex-1">
                <span className={labelCls}>Sheet (optional)</span>
                <input className={fieldCls} value={sheet} onChange={(e) => setSheet(e.target.value)} />
              </label>
            </div>
            <label>
              <span className={labelCls}>Reason</span>
              <input className={fieldCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. checked the title block of the sheet" />
            </label>
            <FormError error={error} />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button size="sm" disabled={busy} onClick={() => void save()}>
                {busy ? 'Saving…' : 'Confirm'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
