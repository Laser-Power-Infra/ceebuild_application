'use client';

import { useCallback, useEffect, useState } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { can } from '@/lib/auth/permissions';
import { orderDrawingDocsAction } from '@/app/actions/drawingmap';
import { Badge } from '@/modules/rm/ui/parts';
import type { DrawingDocGroup } from '../types';
import { DrawingLink } from './DrawingLink';
import { UploadDrawingDialog } from './UploadDrawingDialog';
import { ApprovalDrawingsPanel } from './ApprovalDrawingsPanel';
import { AnnexLink } from '@/modules/assembly/ui/AnnexLink';

/**
 * "PO documents" (Puja's mail 9, point 3): PO copy, GTP, approved drawings and production drawings,
 * picked up by the app. Each link opens the latest revision; older revisions stay listed as Superseded.
 */
export function PoDocumentsList({ orderId, role }: { orderId: number; role: string }) {
  const [groups, setGroups] = useState<DrawingDocGroup[] | null>(null);
  const [error, setError] = useState('');
  const [history, setHistory] = useState(false);
  const [upload, setUpload] = useState(false);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const r = await orderDrawingDocsAction(orderId);
    if (r.success) setGroups(r.data);
    else setError(r.error);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!groups) return <p className="text-xs text-slate-500">{error || 'Loading documents…'}</p>;
  const superseded = groups.reduce((n, g) => n + g.docs.filter((d) => d.superseded).length, 0);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-xs font-bold text-slate-700">PO documents</h3>
        <div className="flex-1" />
        {superseded > 0 && (
          <label className="flex items-center gap-1 text-[11px] text-slate-600">
            <input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} /> Show superseded ({superseded})
          </label>
        )}
        {can(role, 'drawings.edit') && (
          <Button size="sm" variant="outline" onClick={() => setUpload(true)}>
            <Upload /> Upload GTP / drawing
          </Button>
        )}
      </div>
      {msg && <p className="text-[11px] font-bold text-emerald-700">{msg}</p>}
      {/* Rule 217: every order's assembly drawing annexure (AD-00 + ADs + part drawings, latest revisions). */}
      <div>
        <p className="text-[11px] font-semibold text-slate-500">Assembly drawing annexure</p>
        <AnnexLink orderId={orderId} compact />
      </div>
      {groups.map((g) => {
        const docs = g.docs.filter((d) => history || !d.superseded);
        return (
          <div key={g.kind}>
            <p className="text-[11px] font-semibold text-slate-500">{g.label}</p>
            {docs.length === 0 ? (
              <p className="text-[11px] text-slate-400">None yet.</p>
            ) : (
              <ul className="flex flex-col gap-0.5 text-xs">
                {docs.map((d) => (
                  <li key={d.key} className="flex flex-wrap items-center gap-1.5">
                    <DrawingLink href={d.href} muted={d.superseded} title={d.superseded ? 'Superseded revision (history)' : 'Open (latest revision)'}>
                      {d.title}
                    </DrawingLink>
                    {d.revision !== null && <span className="text-slate-500">Rev {d.revision}</span>}
                    {d.superseded && <Badge tone="slate">Superseded</Badge>}
                    {d.note && <span className="text-[11px] text-slate-400">{d.note}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      <ApprovalDrawingsPanel orderId={orderId} role={role} compact />
      {upload && (
        <UploadDrawingDialog
          orderId={orderId}
          kinds={['GTP', 'APPROVED', 'PRODUCTION']}
          onClose={() => setUpload(false)}
          onSaved={(s) => {
            setUpload(false);
            setMsg(s);
            void load();
          }}
        />
      )}
    </div>
  );
}
