'use client';

import { useState } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { uploadDrawingFileAction } from '@/app/actions/drawingmap';

type Kind = 'APPROVED' | 'PRODUCTION' | 'GTP';

/**
 * Upload a drawing file against an order or a library drawing. No link is typed: the app keeps the
 * file and links it to the BOM lines by drawing no. / sheet / marks. Drawing no., revision and sheet
 * are read from the file name when left blank.
 */
export function UploadDrawingDialog({
  orderId,
  approvedDrawingId,
  drawingNo: fixedNo,
  kinds = ['APPROVED', 'PRODUCTION', 'GTP'],
  drawingNos = [],
  onClose,
  onSaved,
}: {
  orderId?: number;
  approvedDrawingId?: number;
  drawingNo?: string;
  kinds?: Kind[];
  /** Approved drawing numbers of the order (suggestions). */
  drawingNos?: string[];
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const [kind, setKind] = useState<Kind>(kinds[0]);
  const [file, setFile] = useState<File | null>(null);
  const [drawingNo, setDrawingNo] = useState(fixedNo ?? '');
  const [basis, setBasis] = useState('');
  const [revision, setRevision] = useState('');
  const [sheet, setSheet] = useState('');
  const [marks, setMarks] = useState('');
  const [letterNo, setLetterNo] = useState('');
  const [letterDate, setLetterDate] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!file) return setError('Choose the file.');
    const form = new FormData();
    form.set('file', file);
    form.set('kind', kind);
    if (orderId) form.set('orderId', String(orderId));
    if (approvedDrawingId) form.set('approvedDrawingId', String(approvedDrawingId));
    form.set('drawingNo', drawingNo);
    form.set('basisDrawingNo', basis);
    form.set('revision', revision);
    form.set('sheet', sheet);
    form.set('marks', marks);
    if (letterNo) form.set('approvalLetterNo', letterNo);
    if (letterDate) form.set('approvalDate', letterDate);
    setBusy(true);
    setError('');
    const r = await uploadDrawingFileAction(form);
    setBusy(false);
    if (!r.success) return setError(r.error);
    onSaved(`${r.data.drawingNo} Rev ${r.data.revision}${r.data.sheet ? ` sheet ${r.data.sheet}` : ''} stored${r.data.status === 'SUPERSEDED' ? ' as history (a newer revision exists)' : ''}${r.data.superseded ? `; ${r.data.superseded} older revision(s) marked Superseded` : ''}.`);
  };

  return (
    <Modal title="Upload drawing" onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {kinds.length > 1 && (
          <fieldset className="flex flex-wrap gap-3 text-sm">
            <legend className={labelCls}>Kind</legend>
            {kinds.map((k) => (
              <label key={k} className="flex items-center gap-1.5">
                <input type="radio" name="dkind" checked={kind === k} onChange={() => setKind(k)} />
                {k === 'APPROVED' ? 'Approved (party / department) drawing' : k === 'PRODUCTION' ? 'Production (part / item) drawing' : 'GTP'}
              </label>
            ))}
          </fieldset>
        )}
        <div>
          <label className={labelCls} htmlFor="dw-file">
            File (PDF or image)
          </label>
          <input id="dw-file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" className="text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </div>
        {kind !== 'GTP' && (
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-3">
              <label className={labelCls} htmlFor="dw-no">
                Drawing no. {fixedNo ? '' : '(blank = read from the file name)'}
              </label>
              <input id="dw-no" list="dw-nos" className={fieldCls} value={drawingNo} disabled={!!fixedNo} onChange={(e) => setDrawingNo(e.target.value)} />
              <datalist id="dw-nos">
                {drawingNos.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </div>
            {kind === 'PRODUCTION' && (
              <div className="sm:col-span-3">
                <label className={labelCls} htmlFor="dw-basis">
                  Made from approved drawing no.
                </label>
                <input id="dw-basis" list="dw-nos" className={fieldCls} value={basis} onChange={(e) => setBasis(e.target.value)} />
              </div>
            )}
            <div>
              <label className={labelCls} htmlFor="dw-rev">
                Revision
              </label>
              <input id="dw-rev" className={fieldCls} placeholder="from file name / 0" value={revision} onChange={(e) => setRevision(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="dw-sheet">
                Sheet
              </label>
              <input id="dw-sheet" className={fieldCls} placeholder="all" value={sheet} onChange={(e) => setSheet(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="dw-marks">
                Marks on it
              </label>
              <input id="dw-marks" className={fieldCls} placeholder={kind === 'PRODUCTION' ? 'blank = item drawing' : 'blank = whole drawing'} value={marks} onChange={(e) => setMarks(e.target.value)} />
            </div>
            {kind === 'APPROVED' && approvedDrawingId && (
              <>
                <div className="sm:col-span-2">
                  <label className={labelCls} htmlFor="dw-letter">
                    Approval letter no. (new revision only)
                  </label>
                  <input id="dw-letter" className={fieldCls} placeholder="blank = as the current revision" value={letterNo} onChange={(e) => setLetterNo(e.target.value)} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="dw-letter-date">
                    Letter date
                  </label>
                  <input id="dw-letter-date" type="date" className={fieldCls} value={letterDate} onChange={(e) => setLetterDate(e.target.value)} />
                </div>
                <p className="text-[11px] text-slate-500 sm:col-span-3">A higher revision than the library row adds that revision to the approved drawing master and marks the older revision Superseded; linked parts then show the new one.</p>
              </>
            )}
          </div>
        )}
        <p className="text-[11px] text-slate-500">The file is linked to the BOM lines automatically. A newer revision of the same drawing and sheet marks the older one Superseded; links always open the latest.</p>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" disabled={busy || !file}>
            <Upload /> {busy ? 'Uploading…' : 'Upload'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
