'use client';
import { useState } from 'react';
import { ds } from '@/components/ui/ds';
import { fyChoices, isFyKind, IMPORT_KIND_LABEL, type ImportKind } from '@/lib/accounts/gstChecks';

/**
 * Fields of the GST / TDS statement upload (inside the server AForm): statement, period picker that follows the
 * statement (month picker for monthly returns, FY list for 26AS / TDS return), file incl. PDF, or pasted rows.
 */
export function StatementUploadFields({ month, fy }: { month: string; fy: string }) {
  const [kind, setKind] = useState<ImportKind>('GSTR2B');
  const [file, setFile] = useState<string>('');
  const fyKind = isFyKind(kind);
  const pdf = /\.pdf$/i.test(file);
  return (
    <>
      <label className={ds.label}>
        Statement
        <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as ImportKind)} className={`${ds.field} w-72`} required>
          {(Object.entries(IMPORT_KIND_LABEL) as [ImportKind, string][]).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
      </label>
      {fyKind ? (
        <label className={ds.label} key="fy">
          Financial year
          <select name="period" defaultValue={fy} className={`${ds.field} w-32`} required>
            {fyChoices(fy).map((f) => (
              <option key={f} value={f}>FY {f}</option>
            ))}
          </select>
        </label>
      ) : (
        <label className={ds.label} key="month">
          Month
          <input type="month" name="period" defaultValue={month} className={`${ds.field} w-40`} required />
        </label>
      )}
      <label className="flex flex-col gap-0.5 text-[11px] text-slate-600">
        File (PDF / Excel / CSV{kind === 'GSTR2B' || kind === 'GSTR3B' ? ' / JSON' : ''})
        <input type="file" name="file" accept=".pdf,.xlsx,.xls,.csv,.txt,.json,application/pdf" onChange={(e) => setFile(e.target.files?.[0]?.name ?? '')} className="text-xs" />
        {pdf && <span className="text-[10px] text-amber-700">PDF is read once by AI (copied as printed) – check the row count after import.</span>}
      </label>
      <label className="flex flex-col gap-0.5 text-[11px] text-slate-600">
        or paste rows (with the header row)
        <textarea name="text" rows={2} className="w-72 rounded border border-slate-300 px-1 text-xs" />
      </label>
    </>
  );
}
