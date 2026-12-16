'use client';

import { useEffect, useState } from 'react';
import { issuedIndentDriftAction } from '@/app/actions/rm';
import type { IssuedIndentDrift } from '../server/bomDrift';
import { fmtNum } from '@/components/ServerTable';
import { Notice } from './parts';

const WORD = { SHORT: 'Short', EXCESS: 'Excess', CHANGED: 'Size changed' } as const;

/** Red notice: the issued indent was made from an older BOM – mark by mark what is short / excess against today's BOM. */
export function IssuedIndentDriftNote({ orderId, reloadKey }: { orderId: number; reloadKey: number }) {
  const [d, setD] = useState<IssuedIndentDrift | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void issuedIndentDriftAction(orderId).then((r) => {
      if (!live) return;
      setD(r.success ? r.data : null);
      setError(r.success ? '' : r.error);
    });
    return () => {
      live = false;
    };
  }, [orderId, reloadKey]);
  if (error) return <Notice tone="amber">Issued indent against the latest BOM could not be checked: {error}</Notice>;
  if (!d) return null;
  return (
    <Notice tone="red">
      <p className="font-semibold">
        {d.indentNo} was issued from an older BOM – {d.lines.length} mark(s) differ from the {d.latestCorrect ? '✓ Correct' : 'latest (draft)'} BOM. Check before placing or amending the PO.
      </p>
      {d.supplementary.length > 0 && <p>Supplementary indents not counted here: {d.supplementary.join(', ')}.</p>}
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left">
              <th className="pr-3">Mark</th>
              <th className="pr-3">Indent made for</th>
              <th className="pr-3">BOM now</th>
              <th className="pr-3 text-right">Pcs (indent → now)</th>
              <th className="pr-3 text-right">Difference kg</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l) => (
              <tr key={l.markNo} className="border-t border-red-200">
                <td className="pr-3 font-semibold">{l.markNo}</td>
                <td className="pr-3">{l.was ?? 'not on that BOM'}</td>
                <td className="pr-3">{l.now ?? 'not on the BOM'}</td>
                <td className="pr-3 text-right tabular-nums">{fmtNum(l.wasPcs, 0)} → {fmtNum(l.nowPcs, 0)}</td>
                <td className="pr-3 text-right tabular-nums">{l.diffKg === null ? '–' : `${l.diffKg > 0 ? '+' : ''}${fmtNum(l.diffKg, 1)}`}</td>
                <td>{WORD[l.kind]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Notice>
  );
}
