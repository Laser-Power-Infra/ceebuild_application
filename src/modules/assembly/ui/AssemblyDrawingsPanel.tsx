'use client';

import { useCallback, useEffect, useState } from 'react';
import { DraftingCompass, Send, SquareDashedMousePointer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError, Modal, fieldCls, labelCls } from '@/components/Modal';
import { can } from '@/lib/auth/permissions';
import { todayYmd } from '@/lib/approvals/register';
import { assemblyWorkspaceAction, confirmSupplyAction, generateAssemblyDrawingsAction, markAdsSentAction, setLinesPrefixAction, validateAssemblyDrawingAction } from '@/app/actions/assembly';
import { Badge } from '@/modules/rm/ui/parts';
import type { AdFileView, AssemblyWorkspace } from '../server/service';
import { SheetTagger } from './SheetTagger';
import { AdDrivePanel } from './AdDrivePanel';

const kg = (n: number | null | undefined) => (n === null || n === undefined ? '–' : n.toLocaleString('en-IN', { maximumFractionDigits: 1 }));
const mb = (b: number | null | undefined) => (b ? `${(b / 1048576).toFixed(b < 1048576 ? 2 : 1)} MB` : '');

/** Factory validation of an AD revision (rule 217): parts-list sheets / AD-00 start DRAFT until Satya validates them. */
function AdValidation({ f, canValidate, onDone }: { f: AdFileView; canValidate: boolean; onDone: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);
  if (f.validated) return <Badge tone="green">Validated – {f.validated.by}{f.validated.at ? ` ${f.validated.at.slice(0, 10)}` : ''}</Badge>;
  return (
    <span className="flex flex-col gap-0.5">
      <Badge tone={f.type === 'DRAWN' ? 'slate' : 'amber'}>{f.type === 'DRAWN' ? 'Not validated' : 'DRAFT – to validate'}</Badge>
      {canValidate && (
        <button
          type="button"
          disabled={busy}
          className="self-start text-[11px] text-blue-700 underline disabled:opacity-50"
          onClick={async () => {
            const remarks = prompt(`Validate ${f.drawingNo} ${f.revision} (checked against the BOM / part drawings / approved drawing). Remarks (optional):`, '');
            if (remarks === null) return;
            setBusy(true);
            const r = await validateAssemblyDrawingAction(f.id, remarks);
            setBusy(false);
            onDone(r.success ? `${r.data.drawingNo} ${r.data.revision} validated by ${r.data.by}.${r.data.taskClosed ? ' Every assembly drawing validated – task closed.' : r.data.left ? ` ${r.data.left} still to validate.` : ''}` : r.error);
          }}
        >
          {busy ? 'Validating…' : 'Validate'}
        </button>
      )}
    </span>
  );
}

function AdLinks({ f }: { f: AdFileView }) {
  return (
    <span className="flex flex-col">
      <a href={f.href} target="_blank" rel="noreferrer" className="font-medium text-blue-700 underline">
        {f.drawingNo} {f.revision}
      </a>
      <span className="text-[10px] text-slate-500">{f.type === 'PARTS_LIST' ? 'parts-list sheet (views not tagged)' : f.type === 'INDEX' ? 'index' : 'drawn from the approved-sheet views'}</span>
      <span className="text-[11px] text-slate-500">
        PDF {mb(f.sizeBytes)}
        {f.liteHref && (
          <>
            {' · '}
            <a href={f.liteHref} target="_blank" rel="noreferrer" className="text-blue-700 underline">
              compressed {mb(f.liteSizeBytes)}
            </a>
          </>
        )}
        {f.sheets ? ` · ${f.sheets} sheet(s)` : ''}
      </span>
    </span>
  );
}

/**
 * Item-wise assembly drawings (Puja 01-12-2026, message 8): tag the views on the client's approved
 * sheets, generate one AD per assembly (CB/<docket>/AD-<prefix>) + the AD-00 index, track sending /
 * approval in the approval register. Production drawings wait for the AD approval.
 */
export function AssemblyDrawingsPanel({ orderId, role }: { orderId: number; role: string }) {
  const [ws, setWs] = useState<AssemblyWorkspace | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [tagging, setTagging] = useState(false);
  const [sending, setSending] = useState(false);
  const [showLines, setShowLines] = useState(false);
  const [tick, setTick] = useState(0);
  const edit = can(role, 'drawings.edit');
  const canValidate = can(role, 'parts.validate');

  const load = useCallback(async () => {
    const r = await assemblyWorkspaceAction(orderId);
    if (r.success) setWs(r.data);
    else setError(r.error);
  }, [orderId]);
  useEffect(() => {
    void load();
  }, [load]);

  const generate = async (force = false) => {
    setBusy('gen');
    setError('');
    setMsg('');
    const r = await generateAssemblyDrawingsAction(orderId, { force });
    setBusy('');
    if (!r.success) return setError(r.error);
    const made = r.data.drawings.filter((d) => !d.skipped);
    const idx = r.data.index;
    setMsg(
      `${made.length ? made.map((d) => `${d.drawingNo} ${d.revision}${d.disclaimers ? ` (${d.disclaimers} disclaimer)` : ''}`).join(', ') : 'No assembly changed'}${idx ? ` · index ${idx.drawingNo} ${idx.revision}: ${idx.ok ? 'total = BOM weight' : `WEIGHT MISMATCH ${idx.diffKg} kg`}` : ''}.`,
    );
    void load();
  };

  if (!ws) return <p className="text-xs text-slate-500">{error || 'Loading assembly drawings…'}</p>;
  const unassigned = ws.lines.filter((l) => !l.prefix);
  const held = ws.lines.filter((l) => l.supplyHold);
  const taggedPages = ws.sheets.filter((s) => s.regions.length).length;

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-bold text-slate-800">Item-wise assembly drawings (AD)</h3>
        <span className="text-[11px] text-slate-500">one drawing per assembly + index AD-00 · views tagged on the client&apos;s approved sheets = drawn AD, no views = parts-list sheet (nothing drawn)</span>
        <div className="flex-1" />
        {(ws.index || ws.prefixes.some((p) => p.current)) && (
          <span className="flex items-center gap-2 text-xs">
            <a href={ws.annexPartsHref} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 underline" title="AD-00 + every assembly drawing + every per-mark part drawing in mark order (latest revisions)">
              Assembly &amp; part drawing annexure{ws.poNumber ? ` – ${ws.poNumber}` : ''}
            </a>
            <a href={ws.annexHref} target="_blank" rel="noreferrer" className="text-blue-700 underline">
              (ADs only)
            </a>
          </span>
        )}
        {edit && (
          <>
            <Button size="sm" variant="outline" onClick={() => setTagging(true)} disabled={!ws.approvedFiles.length}>
              <SquareDashedMousePointer /> Tag approved sheets{taggedPages ? ` (${taggedPages} page(s) tagged)` : ''}
            </Button>
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void generate(false)}>
              <DraftingCompass /> {busy === 'gen' ? 'Generating…' : 'Generate / update ADs'}
            </Button>
            <Button size="sm" variant="outline" disabled={!ws.prefixes.some((p) => p.current)} onClick={() => setSending(true)}>
              <Send /> Mark as sent to client
            </Button>
          </>
        )}
      </div>
      {!ws.approvedFiles.length && <p className="text-[11px] text-amber-700">No approved drawing on this order yet – upload the client&apos;s approved drawing to tag its views.</p>}
      <FormError error={error} />
      {msg && <p className="text-[11px] font-bold text-emerald-700">{msg}</p>}
      <div className="flex flex-wrap gap-3 text-xs">
        <span>
          BOM weight <b>{kg(ws.bomKg)} kg</b>
        </span>
        <span>
          in assemblies <b>{kg(ws.adKg)} kg</b>
        </span>
        {!ws.weightOk && <Badge tone="red">Weight mismatch {kg(ws.adKg - ws.bomKg)} kg – {unassigned.length} line(s) without an assembly</Badge>}
        {ws.index && (
          <span className="flex items-center gap-1">
            Index: <AdLinks f={ws.index} />
            {ws.index.disclaimers.length > 0 ? <Badge tone="red">{ws.index.disclaimers[0]}</Badge> : <Badge tone="green">total = BOM weight ✓</Badge>}
            <AdValidation f={ws.index} canValidate={canValidate} onDone={(m) => { setMsg(m); void load(); }} />
          </span>
        )}
      </div>
      {ws.prefixes.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-left text-[11px] text-slate-500">
                <th className="py-1 pr-2">Assembly</th>
                <th className="py-1 pr-2 text-right">Views</th>
                <th className="py-1 pr-2 text-right">Lines</th>
                <th className="py-1 pr-2 text-right">kg</th>
                <th className="py-1 pr-2">Assembly drawing</th>
                <th className="py-1 pr-2">Factory</th>
                <th className="py-1 pr-2">Register</th>
                <th className="py-1 pr-2">Disclaimers</th>
              </tr>
            </thead>
            <tbody>
              {ws.prefixes.map((p) => (
                <tr key={p.prefix} className="border-b border-slate-100 align-top">
                  <td className="py-1.5 pr-2">
                    <span className="font-bold">{p.prefix}</span>
                    {p.label && <div className="max-w-[180px] text-[10px] text-slate-500">{p.label}</div>}
                  </td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{p.views}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{p.lines}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{kg(p.weightKg)}</td>
                  <td className="py-1.5 pr-2">
                    {p.current ? <AdLinks f={p.current} /> : <span className="text-slate-400">not generated</span>}
                    {p.history.length > 0 && (
                      <div className="text-[10px] text-slate-400">
                        superseded:{' '}
                        {p.history.map((h, i) => (
                          <span key={h.id}>
                            {i ? ', ' : ''}
                            <a href={h.href} target="_blank" rel="noreferrer" className="underline">
                              {h.revision}
                            </a>
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="py-1.5 pr-2">{p.current ? <AdValidation f={p.current} canValidate={canValidate} onDone={(m) => { setMsg(m); void load(); }} /> : ''}</td>
                  <td className="py-1.5 pr-2">
                    {p.approved ? <Badge tone="green">{p.current?.type === 'PARTS_LIST' ? 'Approved by client' : 'Approved – production drawings released'}</Badge> :p.current?.register ? <Badge tone="blue">{p.current.register.status}{p.current.register.dateSent ? ` ${p.current.register.dateSent}` : ''}</Badge> : <Badge>Not sent</Badge>}
                  </td>
                  <td className="max-w-[340px] py-1.5 pr-2">
                    {p.current?.disclaimers.map((d, i) => (
                      <div key={i} className="mb-0.5 rounded border border-red-300 bg-red-50 px-1 text-[11px] text-red-700">
                        {d}
                      </div>
                    ))}
                    {p.current && p.current.unchecked.length > 0 && <div className="text-[11px] text-amber-700">Item nos not entered on {p.current.unchecked.length} view(s) – check incomplete.</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {ws.prefixes.some((p) => p.current) && <AdDrivePanel orderId={orderId} edit={edit} prefixes={ws.prefixes.filter((p) => p.current).map((p) => p.prefix)} refreshKey={tick} />}
      <button type="button" className="self-start text-[11px] text-blue-700 underline" onClick={() => setShowLines(!showLines)}>
        {showLines ? 'Hide' : 'Show'} part numbers ({ws.lines.length} BOM lines{unassigned.length ? `, ${unassigned.length} without assembly` : ''}{held.length ? `, ${held.length} on disclaimer hold` : ''})
      </button>
      {showLines && <LinesTable ws={ws} edit={edit} onChanged={() => void load()} />}
      {tagging && <SheetTagger ws={ws} onClose={() => setTagging(false)} onSaved={() => void load()} />}
      {sending && (
        <SendDialog
          orderId={orderId}
          prefixes={ws.prefixes.filter((p) => p.current).map((p) => p.prefix)}
          onClose={() => setSending(false)}
          onDone={(n) => {
            setSending(false);
            setMsg(`${n} drawing(s) logged as sent in the approval register (Documents for approval).`);
            setTick((x) => x + 1);
            void load();
          }}
        />
      )}
    </div>
  );
}

function LinesTable({ ws, edit, onChanged }: { ws: AssemblyWorkspace; edit: boolean; onChanged: () => void }) {
  const [picked, setPicked] = useState<number[]>([]);
  const [prefix, setPrefix] = useState('');
  const [error, setError] = useState('');
  const setAssembly = async () => {
    setError('');
    const r = await setLinesPrefixAction(ws.orderId, picked, prefix);
    if (!r.success) return setError(r.error);
    setPicked([]);
    onChanged();
  };
  const confirm = async (pieceId: number) => {
    const ref = prompt('Client\'s written confirmation (letter / mail ref.):');
    if (!ref) return;
    const r = await confirmSupplyAction(pieceId, ref);
    if (!r.success) return setError(r.error);
    onChanged();
  };
  return (
    <div className="flex flex-col gap-1">
      {edit && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span>{picked.length} selected → assembly</span>
          <input className="h-7 w-24 rounded border border-slate-300 px-1 text-xs uppercase" placeholder="4P / FB" value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase())} />
          <Button size="sm" variant="outline" disabled={!picked.length} onClick={() => void setAssembly()}>
            Set assembly
          </Button>
        </div>
      )}
      <FormError error={error} />
      <div className="max-h-[360px] overflow-auto">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 bg-white">
            <tr className="border-b border-slate-200 text-left text-[11px] text-slate-500">
              {edit && <th className="py-1 pr-2" />}
              <th className="py-1 pr-2">Mark</th>
              <th className="py-1 pr-2">Part No</th>
              <th className="py-1 pr-2">Assembly</th>
              <th className="py-1 pr-2">Description</th>
              <th className="py-1 pr-2 text-right">kg</th>
              <th className="py-1 pr-2">Supply</th>
            </tr>
          </thead>
          <tbody>
            {ws.lines.map((l) => (
              <tr key={l.pieceId} className={`border-b border-slate-100 ${l.supplyHold ? 'bg-red-50' : ''}`}>
                {edit && (
                  <td className="py-1 pr-2">
                    <input type="checkbox" checked={picked.includes(l.pieceId)} onChange={(e) => setPicked(e.target.checked ? [...picked, l.pieceId] : picked.filter((x) => x !== l.pieceId))} />
                  </td>
                )}
                <td className="py-1 pr-2">{l.markNo}</td>
                <td className="py-1 pr-2 font-bold">{l.partNo ?? '–'}</td>
                <td className="py-1 pr-2">{l.prefix ?? <span className="text-amber-700">none</span>}</td>
                <td className="py-1 pr-2">{l.description}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{kg(l.weightKg)}</td>
                <td className="py-1 pr-2">
                  {l.supplyHold ? (
                    <span className="flex flex-col">
                      <span className="font-bold text-red-700">DISCLAIMER – excluded until the client confirms</span>
                      {edit && (
                        <button type="button" className="self-start text-[11px] text-blue-700 underline" onClick={() => void confirm(l.pieceId)}>
                          Client confirmed…
                        </button>
                      )}
                    </span>
                  ) : l.supplyConfirmRef ? (
                    <span className="text-emerald-700">confirmed: {l.supplyConfirmRef}</span>
                  ) : (
                    ''
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SendDialog({ orderId, prefixes, onClose, onDone }: { orderId: number; prefixes: string[]; onClose: () => void; onDone: (n: number) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<string[]>([...prefixes, '00']);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    const f = Object.fromEntries(new FormData(e.currentTarget).entries());
    const r = await markAdsSentAction(orderId, { ...f, prefixes: pick });
    setBusy(false);
    if (!r.success) return setError(r.error);
    onDone(r.data.logged);
  };
  return (
    <Modal title="Assembly drawings sent to the client" onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2 text-xs">
          {['00', ...prefixes].map((p) => (
            <label key={p} className="flex items-center gap-1">
              <input type="checkbox" checked={pick.includes(p)} onChange={(e) => setPick(e.target.checked ? [...pick, p] : pick.filter((x) => x !== p))} /> AD-{p}
            </label>
          ))}
        </div>
        <label>
          <span className={labelCls}>Date sent</span>
          <input type="date" name="dateSent" required className={fieldCls} defaultValue={todayYmd()} />
        </label>
        <label>
          <span className={labelCls}>Sent to</span>
          <input name="sentTo" required className={fieldCls} />
        </label>
        <label>
          <span className={labelCls}>cc</span>
          <input name="sentCc" className={fieldCls} />
        </label>
        <label>
          <span className={labelCls}>Mail thread link (order thread)</span>
          <input name="mailThreadLink" className={fieldCls} />
        </label>
        <p className="text-[11px] text-slate-500">The download links (full PDF and compressed copy, stored in S3) are put in the register; paste them in the mail on the order thread.</p>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !pick.length}>
            {busy ? 'Saving…' : 'Log as sent'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
