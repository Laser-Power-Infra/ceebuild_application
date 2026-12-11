'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fieldCls } from '@/components/Modal';
import { fmtNum } from '@/components/ServerTable';
import { MoreList } from '@/components/MoreList';
import { can } from '@/lib/auth/permissions';
import { orderMappingAction } from '@/app/actions/drawingmap';
import { issueIndentAction } from '@/app/actions/rm';
import { Badge, Card, LINE_TYPE_LABEL } from '@/modules/rm/ui/parts';
import type { OrderMapping } from '../server/load';
import { DrawingLink } from './DrawingLink';
import { INDENT_STATE_LABEL, INDENT_STATE_TONE, approvedHref, productionHref } from './MappingTab';

/**
 * Under the RM indent: validation status ("Unvalidated" until production confirms every BOM line),
 * the drawing gate (lines with "Drawing mapping missing" / mismatches block the issue; Admin can
 * override with a remark), and the drawing + mark behind each indent line.
 */
export function IndentDrawingPanel({ orderId, indentId, role, reloadKey, onIssued }: { orderId: number; indentId: number; role: string; reloadKey?: number; onIssued?: () => void }) {
  const [m, setM] = useState<OrderMapping | null>(null);
  const [error, setError] = useState('');
  const [remark, setRemark] = useState('');
  const [busy, setBusy] = useState(false);
  const [mark, setMark] = useState('');

  const load = useCallback(async () => {
    const r = await orderMappingAction(orderId, indentId);
    if (r.success) setM(r.data);
    else setError(r.error);
  }, [orderId, indentId]);
  // reloadKey (IndentTab's reload count): re-read after an accept / fix in the draft's Lines to approve (Puja 11-12-2026).
  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const lines = useMemo(() => {
    if (!m) return [];
    const k = mark.trim().toUpperCase();
    return m.rows
      .flatMap((r) => r.indent.map((i) => ({ r, i })))
      .filter(({ r }) => !k || r.markNo.includes(k) || (r.approvedNo ?? '').toUpperCase().includes(k))
      .sort((a, b) => (a.r.sectionKey ?? '').localeCompare(b.r.sectionKey ?? '') || a.i.barLengthMm - b.i.barLengthMm || a.r.markNo.localeCompare(b.r.markNo));
  }, [m, mark]);

  if (!m) return error ? <p className="text-xs text-rose-700">{error}</p> : null;
  const ind = m.indent;
  if (!ind || ind.id !== indentId) return null;
  const draft = ind.status === 'DRAFT';
  const v = ind.validation;
  const flagged = m.rows.filter((r) => r.blocking);
  const mayOverride = can(role, 'indent.gateOverride');

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          Drawing check &amp; validation
          {draft && <Badge tone={INDENT_STATE_TONE[v.state]}>{INDENT_STATE_LABEL[v.state]}</Badge>}
        </span>
      }
      actions={
        <a href={`/orders/${orderId}?tab=mapping`} className="text-xs font-semibold text-blue-700 hover:underline">
          Open the item mapping
        </a>
      }
    >
      {draft && (
        <div className="mb-3 flex flex-col gap-2 text-xs">
          <p>
            Production validation: <strong>{v.done}</strong> of <strong>{v.total}</strong> BOM lines confirmed.{' '}
            {v.state === 'REGENERATE' ? 'Lines were corrected after this draft was made – generate the indent again.' : v.state === 'UNVALIDATED' ? 'Only a validated indent can be issued to purchase.' : 'Ready to issue.'}
          </p>
          {flagged.length > 0 ? (
            <p className="font-semibold text-rose-700">
              <ShieldAlert className="mr-1 inline h-3.5 w-3.5" />
              {flagged.length} BOM line(s) flagged (drawing mapping missing / mismatch / revised) – the issue is blocked: <MoreList items={flagged.map((r) => r.markNo)} limit={8} />
            </p>
          ) : (
            <p className="text-emerald-700">Every BOM line has its approved and production drawing, with no mismatch.</p>
          )}
          {flagged.length > 0 && mayOverride && (
            <div className="flex flex-wrap items-center gap-2">
              <input className={`${fieldCls} max-w-md`} placeholder="Admin override remark (why issue with flagged lines)" value={remark} maxLength={500} onChange={(e) => setRemark(e.target.value)} />
              <Button
                size="sm"
                variant="destructive"
                disabled={busy || !remark.trim() || v.state !== 'VALIDATED'}
                title={v.state !== 'VALIDATED' ? 'The indent must be validated by production first' : 'Issue with the override (audited)'}
                onClick={async () => {
                  if (!window.confirm(`Issue ${ind.indentNo} with ${flagged.length} flagged line(s)? The override and remark are logged.`)) return;
                  setBusy(true);
                  setError('');
                  const r = await issueIndentAction(indentId, remark);
                  setBusy(false);
                  if (!r.success) return setError(r.error);
                  setRemark('');
                  onIssued?.();
                }}
              >
                <CheckCircle2 /> Issue with override
              </Button>
            </div>
          )}
          {error && <p className="text-rose-700">{error}</p>}
        </div>
      )}
      <div className="mb-2 flex items-center gap-2">
        <span className="text-xs font-semibold text-slate-700">Drawing and mark behind each indent line</span>
        <input className={`${fieldCls} max-w-[12rem]`} placeholder="Filter mark / drawing" value={mark} onChange={(e) => setMark(e.target.value)} />
      </div>
      <div className="max-h-96 overflow-auto">
        <table className="min-w-full text-[11px]">
          <thead className="sticky top-0 bg-white text-left text-slate-500">
            <tr>
              {['Section', 'Bar (mm)', 'Type', 'Pcs/bar', 'Bars', 'Mark', 'Length', 'Approved drawing', 'Production drawing', 'Flags'].map((h) => (
                <th key={h} className="px-2 py-1 font-bold">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && (
              <tr>
                <td colSpan={10} className="px-2 py-3 text-slate-500">No indent pattern found for this BOM.</td>
              </tr>
            )}
            {lines.map(({ r, i }, n) => {
              const ah = approvedHref(r, orderId);
              const ph = productionHref(r, orderId);
              return (
                <tr key={`${r.pieceId}-${n}`} className={`border-t border-slate-100 ${r.blocking ? 'bg-rose-50/60' : ''}`}>
                  <td className="px-2 py-1">{r.section ?? r.sectionKey}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{fmtNum(i.barLengthMm, 0)}</td>
                  <td className="px-2 py-1">{LINE_TYPE_LABEL[i.lineType] ?? i.lineType}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{i.piecesPerBar}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{i.bars}</td>
                  <td className="px-2 py-1 font-semibold">{r.markNo}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{r.lengthMm}</td>
                  <td className="px-2 py-1">
                    {r.approved ? ah ? <DrawingLink href={ah}>{`${r.approved.drawingNo} / ${r.approved.mark}`}</DrawingLink> : `${r.approved.drawingNo} / ${r.approved.mark}` : <span className="text-slate-400">{r.approvedNo ?? '–'}</span>}
                  </td>
                  <td className="px-2 py-1">{r.production ? ph ? <DrawingLink href={ph}>{`${r.production.drawingNo} r${r.production.rev}`}</DrawingLink> : `${r.production.drawingNo} r${r.production.rev}` : '–'}</td>
                  <td className="px-2 py-1">{r.flags.filter((f) => f.blocking).map((f) => f.code.replace(/_/g, ' ').toLowerCase()).join(', ') || '–'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
