'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Save, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/Modal';
import { loadPdfJs } from '@/modules/costing/ui/shared';
import { saveSheetRegionsAction } from '@/app/actions/assembly';
import type { AssemblyWorkspace } from '../server/service';

// Tag regions on an approved sheet (Puja 01-12-2026, message 8): drag boxes on the page and tag each
// with its assembly prefix (4P, 8P, LA, LS, FB … free text) or EXCLUDE (civil), plus the approved item
// nos shown in the box (for the disclaimer check). The page is rendered in the browser (pdf.js) and its
// JPEG is stored with the boxes (source of the compressed copy).

interface Box {
  prefix: string;
  x: number;
  y: number;
  w: number;
  h: number;
  viewTitle: string;
  itemNos: string;
}
const COMMON = ['4P', '8P', 'LA', 'LS', 'FB', 'EXCLUDE'];
const SNAP_MAX = 2600;
const COLORS = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#0891b2', '#db2777', '#65a30d', '#dc2626'];
const colorOf = (p: string, all: string[]) => (p === 'EXCLUDE' ? '#64748b' : COLORS[Math.max(0, all.indexOf(p)) % COLORS.length]);

type Doc = { numPages: number; getPage: (n: number) => Promise<{ getViewport: (o: { scale: number }) => { width: number; height: number }; render: (o: { canvasContext: CanvasRenderingContext2D; viewport: unknown }) => { promise: Promise<void> } }> };

export function SheetTagger({ ws, onClose, onSaved }: { ws: AssemblyWorkspace; onClose: () => void; onSaved: () => void }) {
  const [fileId, setFileId] = useState<number>(ws.approvedFiles[0]?.id ?? 0);
  const [pageNo, setPageNo] = useState(1);
  const [pages, setPages] = useState(1);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [sel, setSel] = useState<number | null>(null);
  const [label, setLabel] = useState('');
  const [dirty, setDirty] = useState(false);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [pageSize, setPageSize] = useState<{ w: number; h: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const file = ws.approvedFiles.find((f) => f.id === fileId);
  const isPdf = !!file && (/pdf/i.test(file.mimeType ?? '') || /\.pdf$/i.test(file.fileName));
  const prefixes = [...new Set([...COMMON, ...ws.prefixes.map((p) => p.prefix), ...boxes.map((b) => b.prefix).filter(Boolean)])];

  // Load the file (once per file).
  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    setDoc(null);
    setImg(null);
    setError('');
    setLoading(`Loading ${file.fileName}${file.sizeBytes ? ` (${(file.sizeBytes / 1048576).toFixed(1)} MB)` : ''}…`);
    (async () => {
      try {
        // raw=1: the bytes from the app (a Drive-stored file would otherwise redirect to Drive's viewer page).
        const res = await fetch(`${file.href}${file.href.includes('?') ? '&' : '?'}raw=1`, { credentials: 'same-origin' });
        if (!res.ok) throw new Error(`Could not open the drawing (${res.status}).`);
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        if (isPdf) {
          const pdfjs = await loadPdfJs();
          const d = (await (pdfjs.getDocument({ data: buf }) as unknown as { promise: Promise<Doc> }).promise) as Doc;
          if (cancelled) return;
          setDoc(d);
          setPages(d.numPages);
        } else {
          const url = URL.createObjectURL(new Blob([buf], { type: file.mimeType ?? 'image/jpeg' }));
          const im = new Image();
          im.onload = () => !cancelled && setImg(im);
          im.onerror = () => setError('The file could not be shown as an image.');
          im.src = url;
          setPages(1);
        }
        setPageNo(1);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading('');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file?.href, isPdf]);

  // Render the page and load its saved boxes.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || (!doc && !img)) return;
    let cancelled = false;
    (async () => {
      setLoading(`Rendering page ${pageNo}…`);
      try {
        if (doc) {
          const page = await doc.getPage(pageNo);
          const vp1 = page.getViewport({ scale: 1 });
          const scale = Math.min(4, SNAP_MAX / Math.max(vp1.width, vp1.height));
          const vp = page.getViewport({ scale });
          c.width = Math.round(vp.width);
          c.height = Math.round(vp.height);
          const ctx = c.getContext('2d')!;
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, c.width, c.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          if (!cancelled) setPageSize({ w: vp1.width, h: vp1.height });
        } else if (img) {
          const s = Math.min(1, SNAP_MAX / Math.max(img.naturalWidth, img.naturalHeight));
          c.width = Math.round(img.naturalWidth * s);
          c.height = Math.round(img.naturalHeight * s);
          c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
          setPageSize({ w: img.naturalWidth, h: img.naturalHeight });
        }
      } finally {
        if (!cancelled) setLoading('');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [doc, img, pageNo]);

  // Saved boxes of the page.
  useEffect(() => {
    const saved = ws.sheets.find((s) => s.drawingFileId === fileId && s.pageNo === pageNo);
    setBoxes(saved ? saved.regions.map((r) => ({ prefix: r.prefix, x: r.x, y: r.y, w: r.w, h: r.h, viewTitle: r.viewTitle ?? '', itemNos: r.itemNos ?? '' })) : []);
    setLabel(saved?.sheetLabel ?? '');
    setSel(null);
    setDirty(false);
  }, [pageNo, fileId, ws.sheets]);

  const frac = useCallback((e: React.PointerEvent) => {
    const r = overlayRef.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  }, []);
  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).dataset.box) return;
    const p = frac(e);
    overlayRef.current?.setPointerCapture(e.pointerId);
    setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = frac(e);
    setDrag({ ...drag, x1: p.x, y1: p.y });
  };
  const onUp = () => {
    if (!drag) return;
    const x = Math.min(drag.x0, drag.x1);
    const y = Math.min(drag.y0, drag.y1);
    const w = Math.abs(drag.x1 - drag.x0);
    const h = Math.abs(drag.y1 - drag.y0);
    setDrag(null);
    if (w < 0.01 || h < 0.01) return;
    const last = boxes[boxes.length - 1]?.prefix ?? '';
    setBoxes([...boxes, { prefix: last, x, y, w, h, viewTitle: '', itemNos: '' }]);
    setSel(boxes.length);
    setDirty(true);
  };
  const patch = (i: number, p: Partial<Box>) => {
    setBoxes(boxes.map((b, j) => (j === i ? { ...b, ...p } : b)));
    setDirty(true);
  };

  const save = async () => {
    const c = canvasRef.current;
    if (!c || !file) return;
    setError('');
    setMsg('');
    if (boxes.some((b) => !b.prefix.trim())) return setError('Give every box its assembly (4P, 8P, LA, LS, FB …) or EXCLUDE.');
    setLoading('Saving…');
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.78));
    const fd = new FormData();
    fd.set('orderId', String(ws.orderId));
    fd.set('drawingFileId', String(file.id));
    fd.set('pageNo', String(pageNo));
    fd.set('sheetLabel', label);
    if (pageSize) {
      fd.set('pageW', String(pageSize.w));
      fd.set('pageH', String(pageSize.h));
    }
    fd.set('regions', JSON.stringify(boxes.map((b) => ({ ...b, prefix: b.prefix.trim().toUpperCase() }))));
    if (blob) {
      fd.set('snapshot', new File([blob], `page-${pageNo}.jpg`, { type: 'image/jpeg' }));
      fd.set('snapW', String(c.width));
      fd.set('snapH', String(c.height));
    }
    const r = await saveSheetRegionsAction(fd);
    setLoading('');
    if (!r.success) return setError(r.error);
    setDirty(false);
    setMsg(`Saved ${r.data.regions} box(es) on page ${pageNo}.`);
    onSaved();
  };

  const go = (n: number) => {
    if (dirty && !confirm('The boxes of this page are not saved. Leave the page?')) return;
    setPageNo(Math.max(1, Math.min(pages, n)));
  };
  const tagged = ws.sheets.filter((s) => s.drawingFileId === fileId && s.regions.length).map((s) => s.pageNo);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-900/60 p-2">
      <div className="flex min-h-0 flex-1 flex-col rounded-xl bg-white p-3 shadow-2xl">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-bold text-slate-900">Tag approved sheets</h2>
          <select className="h-8 rounded border border-slate-300 px-2 text-xs" value={fileId} onChange={(e) => (!dirty || confirm('Discard the unsaved boxes?')) && setFileId(Number(e.target.value))}>
            {ws.approvedFiles.map((f) => (
              <option key={f.id} value={f.id}>
                {f.fileName} (Rev {f.revision})
              </option>
            ))}
          </select>
          <Button size="sm" variant="outline" disabled={pageNo <= 1} onClick={() => go(pageNo - 1)}>
            ‹
          </Button>
          <span className="text-xs">
            Page{' '}
            <input type="number" className="h-7 w-14 rounded border border-slate-300 px-1 text-xs" value={pageNo} min={1} max={pages} onChange={(e) => go(Number(e.target.value))} /> of {pages}
          </span>
          <Button size="sm" variant="outline" disabled={pageNo >= pages} onClick={() => go(pageNo + 1)}>
            ›
          </Button>
          {tagged.length > 0 && <span className="text-[11px] text-slate-500">tagged pages: {tagged.join(', ')}</span>}
          <input className="h-8 w-48 rounded border border-slate-300 px-2 text-xs" placeholder="Sheet label (e.g. Sheet 3 of 7)" value={label} onChange={(e) => { setLabel(e.target.value); setDirty(true); }} />
          <div className="flex-1" />
          {loading && <span className="text-xs text-blue-700">{loading}</span>}
          {msg && <span className="text-xs font-bold text-emerald-700">{msg}</span>}
          <Button size="sm" disabled={!!loading || !file} onClick={() => void save()}>
            <Save /> Save page
          </Button>
          <Button size="sm" variant="outline" onClick={() => (!dirty || confirm('Close without saving this page?')) && onClose()}>
            <X /> Close
          </Button>
        </div>
        <FormError error={error} />
        {!file && <p className="text-sm text-amber-700">No approved drawing on this order: upload the client&apos;s approved drawing first (Drawings &amp; mapping → Upload).</p>}
        <div className="flex min-h-0 flex-1 gap-3">
          <div className="min-h-0 flex-1 overflow-auto rounded border border-slate-200 bg-slate-100">
            <div className="relative inline-block w-full">
              <canvas ref={canvasRef} className="block h-auto w-full" />
              <div ref={overlayRef} className="absolute inset-0 cursor-crosshair touch-none" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}>
                {boxes.map((b, i) => (
                  <div
                    key={i}
                    data-box="1"
                    onClick={() => setSel(i)}
                    className="absolute border-2"
                    style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, borderColor: colorOf(b.prefix, prefixes), background: sel === i ? 'rgba(37,99,235,0.12)' : 'rgba(255,255,255,0.05)' }}
                  >
                    <span data-box="1" className="absolute left-0 top-0 px-1 text-[11px] font-bold text-white" style={{ background: colorOf(b.prefix, prefixes) }}>
                      {i + 1}. {b.prefix || '?'}
                    </span>
                  </div>
                ))}
                {drag && (
                  <div className="absolute border-2 border-dashed border-blue-600" style={{ left: `${Math.min(drag.x0, drag.x1) * 100}%`, top: `${Math.min(drag.y0, drag.y1) * 100}%`, width: `${Math.abs(drag.x1 - drag.x0) * 100}%`, height: `${Math.abs(drag.y1 - drag.y0) * 100}%` }} />
                )}
              </div>
            </div>
          </div>
          <div className="flex w-[360px] shrink-0 flex-col gap-2 overflow-y-auto">
            <p className="text-[11px] text-slate-500">
              Drag a box around each view. Tag it with its assembly (free text: 4P, 8P, LA, LS, FB …) or EXCLUDE (civil). Item nos = the approved item numbers shown in the box (e.g. <b>1-5, 7, 9A, BO-3</b>) – used for the part numbers and the disclaimer check.
            </p>
            <datalist id="ad-prefixes">
              {prefixes.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
            {boxes.length === 0 && <p className="text-xs text-slate-400">No box on this page yet.</p>}
            {boxes.map((b, i) => (
              <div key={i} onClick={() => setSel(i)} className={`rounded border p-2 ${sel === i ? 'border-blue-500 bg-blue-50' : 'border-slate-200'}`}>
                <div className="mb-1 flex items-center gap-2">
                  <span className="text-xs font-bold" style={{ color: colorOf(b.prefix, prefixes) }}>
                    Box {i + 1}
                  </span>
                  <input list="ad-prefixes" className="h-7 w-24 rounded border border-slate-300 px-1 text-xs font-bold uppercase" placeholder="4P / EXCLUDE" value={b.prefix} onChange={(e) => patch(i, { prefix: e.target.value.toUpperCase() })} />
                  <div className="flex-1" />
                  <button type="button" className="text-slate-400 hover:text-red-600" aria-label="Delete box" onClick={() => { setBoxes(boxes.filter((_, j) => j !== i)); setSel(null); setDirty(true); }}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                {b.prefix !== 'EXCLUDE' && (
                  <>
                    <input className="mb-1 h-7 w-full rounded border border-slate-300 px-1 text-xs" placeholder="View title (e.g. Front elevation)" value={b.viewTitle} onChange={(e) => patch(i, { viewTitle: e.target.value })} />
                    <input className="h-7 w-full rounded border border-slate-300 px-1 text-xs" placeholder="Item nos in this view: 1-5, 7, BO-3" value={b.itemNos} onChange={(e) => patch(i, { itemNos: e.target.value })} />
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
