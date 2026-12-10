'use client';

import React, { useEffect, useState, use, useRef } from 'react';
import { Printer, ArrowLeft, Download, FileText, CheckCircle, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { offerHsn } from '@/lib/po/hsn';
import { FINISH_NOT_SPECIFIED, isFinish, offerFinishText } from '@/lib/finish';
import { offerUnitOfQtn } from '@/lib/offer/offerUnit';
import { offerDrawingText } from '@/lib/drawings/drawingRef';

interface Docket {
  id: number;
  docketNoQtnNo: string | null;
  partyName: string | null;
  address: string | null;
  state: string | null;
  utility: string | null;
  deliveryLocation: string | null;
  price: string | null;
  payment: string | null;
  delivery: string | null;
  warranty: string | null;
  approval: string | null;
  inspection: string | null;
}

interface Item {
  /** C6: typed price, not from a BOM costing. */
  manualPrice?: { approvedBy: string | null };
  /** String for the M14 separate N&B / bought-out lines. */
  id: number | string;
  itemNameParty: string | null;
  ourItemName: string | null;
  qty: string | null;
  uom: string | null;
  price: string | null;
  uomOfQtn: string | null;
  unitWtOfMemberKg?: string | null;
  hsn?: string | null;
  /** MS_BLACK | PRIMER_PAINTED | HDG | OTHER (null = not specified); absent on separate N&B / bought-out lines. */
  finish?: string | null;
  finishNote?: string | null;
  separateLine?: boolean;
  /** Puja 30-11: the offer in the enquiry's unit (rate, value = qty x rate, kg working; mismatch blocks). */
  offer?: { same: boolean; rate: number | null; value: number | null; working: string | null; mismatch: string | null };
  /** r4: "Subject to approval of drawing / QAP by <utility>" / "Regret - not quoted" (printed). */
  approval?: { mark: 'SUBJECT_TO_APPROVAL' | 'REGRET'; text: string } | null;
  /** Puja 09-12-2026: client's approved drawing no. with ours in brackets (printed under the item). */
  drawingRef?: string | null;
}

const inr = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function QuotationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [docket, setDocket] = useState<Docket | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [approvalTerm, setApprovalTerm] = useState<{ label: string; text: string } | null>(null);
  const [loading, setLoading] = useState(true);
  /** Puja 01-12: BOM check gate – no PDF / print until "Approved – auto" or "Approved – Puja". */
  const [bomGate, setBomGate] = useState<{ ok: boolean; label: string; reason: string | null } | null>(null);
  /** Puja 06-12-2026: a used rate older than RATE_AGE_DAYS RED_DAYS blocks the PDF (Admin override on the docket costing page). */
  const [rateGate, setRateGate] = useState<{ ok: boolean; reason: string | null } | null>(null);
  /** Welding Assumptions / variation clauses (printed after the other terms). */
  const [weldTerms, setWeldTerms] = useState<{ label: string; text: string }[]>([]);
  const gateBlocked = (!!bomGate && !bomGate.ok) || (!!rateGate && !rateGate.ok);
  const gateTitle = bomGate && !bomGate.ok ? `BOM check: ${bomGate.label}` : rateGate && !rateGate.ok ? 'Rates too old' : '';
  const [downloading, setDownloading] = useState(false);
  const quotationRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    async function fetchData() {
      try {
        const res = await fetch(`/api/quotation/${id}`);
        const data = await res.json();
        if (data.docket) setDocket(data.docket);
        if (data.items) setItems(data.items);
        setApprovalTerm(data.approvalTerm ?? null);
        if (data.bomGate) setBomGate(data.bomGate);
        if (data.rateGate) setRateGate(data.rateGate);
        setWeldTerms(Array.isArray(data.weldTerms) ? data.weldTerms : []);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, [id]);

  const [aiCategorizing, setAiCategorizing] = useState(false);
  const [notification, setNotification] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 4000);
  };

  const docketNo = (docket?.docketNoQtnNo || '').trim();

  const handleAiCategorize = async () => {
    if (!docket) return;
    // The categorize API only works per docket; without a number it would touch unrelated items.
    if (!docketNo) {
      showToast('Autofill by AI needs a docket number. Set the Docket / Qtn No on the dashboard first.');
      return;
    }
    setAiCategorizing(true);
    try {
      const res = await fetch('/api/ai/categorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          docketNoQtnNo: docketNo,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI categorization failed');

      if (data.updatedCount === 0) {
        showToast('AI Check Complete: No unclassified Manufacturing/Trading items found.');
      } else {
        showToast(`✨ AI Categorization Complete! Updated ${data.updatedCount} items.`);
        // Refetch updated items for this quotation
        const refreshedRes = await fetch(`/api/quotation/${id}`);
        const refreshedData = await refreshedRes.json().catch(() => ({}));
        if (refreshedRes.ok && refreshedData.items) setItems(refreshedData.items);
      }
    } catch (err: any) {
      console.error('AI Error:', err);
      showToast(`AI Error: ${err.message || 'Categorization failed'}`);
    } finally {
      setAiCategorizing(false);
    }
  };

  // Download PDF function using html2pdf.js dynamically loaded
  const handleDownloadPDF = async () => {
    if (!quotationRef.current || !docket) return;
    if (gateBlocked) return;
    setDownloading(true);

    try {
      // Load html2pdf script dynamically if not present
      if (!(window as any).html2pdf) {
        await new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';
          script.onload = resolve;
          script.onerror = reject;
          document.body.appendChild(script);
        });
      }

      const element = quotationRef.current;
      const docketNoStr = (docket.docketNoQtnNo || `CEE-${docket.id}`).replace(/[/\\?%*:|"<>]/g, '_').trim();
      const partyNameStr = (docket.partyName || 'PARTY').replace(/[/\\?%*:|"<>]/g, '_').trim();
      const fileName = `${docketNoStr}_${partyNameStr}.pdf`;

      const opt = {
        margin: [6, 6, 6, 6],
        filename: fileName,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: {
          scale: 2,
          useCORS: true,
          logging: false,
          letterRendering: true,
          scrollY: 0,
          scrollX: 0,
          // Internal checks (manual price, unit mismatch, finish missing) are shown on screen only, never in the customer's PDF.
          ignoreElements: (el: Element) => el.classList?.contains('pdf-hide'),
        },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak: {
          mode: ['css', 'legacy'],
          before: '.page-break-before',
          avoid: ['tr', '.keep-together'],
        },
      };

      await (window as any).html2pdf().set(opt).from(element).save();
    } catch (err) {
      console.error('PDF Generation Error:', err);
      // Fallback to print dialog
      window.print();
    } finally {
      setDownloading(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 font-sans">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto"></div>
          <p className="text-slate-600 font-bold text-sm">Loading CEEBUILD Quotation Sheet...</p>
        </div>
      </div>
    );
  }

  if (!docket) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-100 font-sans p-6">
        <h2 className="text-xl font-bold text-slate-800">Quotation Record Not Found</h2>
        <p className="text-slate-500 text-sm mt-1">Unable to locate docket record #{id}.</p>
        <Link
          href="/"
          className="mt-4 px-4 py-2 bg-blue-600 text-white font-bold rounded-xl text-sm hover:bg-blue-700 transition-all"
        >
          Return to Dashboard
        </Link>
      </div>
    );
  }

  const CHUNK_SIZE = 20;
  const itemChunks: Item[][] = [];
  if (items.length === 0) {
    itemChunks.push([]);
  } else {
    for (let i = 0; i < items.length; i += CHUNK_SIZE) {
      itemChunks.push(items.slice(i, i + CHUNK_SIZE));
    }
  }
  const totalPages = 1 + itemChunks.length;

  return (
    <div className="quotation-wrapper min-h-screen bg-slate-200 text-slate-900 font-sans p-4 sm:p-8 flex flex-col items-center">
      {/* Global CSS for Print and PDF Alignment */}
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 6mm;
          }
          html, body {
            background-color: white !important;
            background: white !important;
            margin: 0 !important;
            padding: 0 !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .print\\:hidden {
            display: none !important;
          }
          .quotation-wrapper {
            background-color: white !important;
            background: white !important;
            padding: 0 !important;
            margin: 0 !important;
            min-height: 0 !important;
            width: 100% !important;
            display: block !important;
          }
          .pdf-page {
            border: none !important;
            box-shadow: none !important;
            margin: 0 !important;
            padding: 0 !important;
            width: 100% !important;
            page-break-after: always !important;
            break-after: page !important;
            min-height: 0 !important;
          }
          .page-break-before {
            break-before: page !important;
            page-break-before: always !important;
          }
          .keep-together {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          .annexure-banner {
            break-after: avoid !important;
            page-break-after: avoid !important;
          }
          thead {
            display: table-header-group !important;
          }
          tr {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
        }
      `}</style>

      {/* Toast Notification */}
      {notification && (
        <div className="fixed top-5 right-5 z-50 bg-emerald-600 text-white px-5 py-3 rounded-xl shadow-2xl flex items-center space-x-3 text-sm font-semibold animate-bounce print:hidden">
          <CheckCircle className="w-5 h-5 text-emerald-200" />
          <span>{notification}</span>
        </div>
      )}

      {/* Internal checks: on screen only (never in the PDF / print). */}
      {(() => {
        // Manual-price approval is shown on the docket costing page only (user 01-12: rate only, no warning here).
        const manual = 0;
        const unit = items.filter((i) => i.offer?.mismatch || (i.offer && !i.offer.same && i.offer.rate !== null)).length;
        const finish = items.filter((i) => !i.separateLine && !isFinish(i.finish)).length;
        if (!manual && !unit && !finish) return null;
        return (
          <div className="pdf-hide w-full max-w-4xl mb-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-800 print:hidden">
            Internal check (not printed in the PDF):{manual ? ` ${manual} line(s) manual – Admin approval pending;` : ''}
            {unit ? ` ${unit} line(s) not quoted in the enquiry unit;` : ''}
            {finish ? ` ${finish} line(s) finish not specified;` : ''} confirm before sending this offer to the customer.
          </div>
        );
      })()}

      {bomGate && !bomGate.ok && (
        <div className="pdf-hide w-full max-w-4xl mb-3 rounded-xl border border-rose-400 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-900 print:hidden">
          BOM check: {bomGate.label}. {bomGate.reason} The offer PDF cannot be generated until the BOM is &quot;Approved – auto&quot; or &quot;Approved – Puja&quot; (see the docket costing page).
        </div>
      )}
      {rateGate && !rateGate.ok && (
        <div className="pdf-hide w-full max-w-4xl mb-3 rounded-xl border border-rose-400 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-900 print:hidden">
          {rateGate.reason} The offer PDF cannot be generated until the rates are updated and the items re-costed, or an Admin overrides it on the docket costing page.
        </div>
      )}

      {/* Top Action Bar (Hidden on Print) */}
      <div className="w-full max-w-4xl mb-6 flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-300 shadow-md print:hidden">
        <Link
          href="/"
          className="flex items-center space-x-2 text-slate-700 hover:text-slate-900 font-bold text-sm bg-slate-100 hover:bg-slate-200 px-4 py-2 rounded-xl transition-all"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Dashboard</span>
        </Link>

        <div className="flex items-center space-x-3">
          <button
            onClick={handleAiCategorize}
            disabled={aiCategorizing || !docketNo}
            className="flex items-center space-x-2 bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 disabled:opacity-50 text-white font-extrabold text-sm px-4 py-2.5 rounded-xl shadow-md transition-all"
            title={
              docketNo
                ? 'Autofill unclassified Manufacturing & Trading items using Groq AI'
                : 'Autofill by AI is unavailable: this docket has no Docket / Qtn No'
            }
          >
            {aiCategorizing ? (
              <>
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                <span>AI Categorizing...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4 text-yellow-300 animate-pulse" />
                <span>Autofill by AI</span>
              </>
            )}
          </button>

          <button
            onClick={() => window.print()}
            disabled={gateBlocked}
            title={gateTitle}
            className="flex items-center space-x-2 bg-slate-800 hover:bg-slate-900 text-white font-bold text-sm px-4 py-2.5 rounded-xl shadow-md transition-all"
          >
            <Printer className="w-4 h-4" />
            <span>Print View</span>
          </button>

          <button
            onClick={handleDownloadPDF}
            disabled={downloading || gateBlocked}
            title={gateTitle}
            className="flex items-center space-x-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-bold text-sm px-5 py-2.5 rounded-xl shadow-md transition-all"
          >
            {downloading ? (
              <>
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                <span>Downloading PDF...</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>Download PDF File</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Printable Quotation Document Container */}
      <div
        ref={quotationRef}
        className={`w-full max-w-4xl space-y-6 print:space-y-0 ${gateBlocked ? 'print:hidden' : ''}`}
      >
        {/* PAGE 1: COVER LETTER & COMMERCIAL TERMS */}
        <div className="pdf-page bg-white p-2 box-border shadow-md">
          <div className="pdf-page-frame border-2 border-[#0284c7] p-5 sm:p-7 bg-white flex flex-col justify-between min-h-[268mm] box-border text-xs text-slate-900 leading-relaxed font-sans">
            <div className="space-y-3">
              {/* Header Block with Official Company Logo */}
              <div className="border border-blue-400 grid grid-cols-4 overflow-hidden rounded-none">
                <div className="col-span-3 bg-[#0284c7] text-white p-2.5 space-y-1 font-medium text-[10.5px] leading-snug">
                  <div>
                    <strong className="text-white font-bold">Head Office : </strong>
                    <span>ADVENTZ INFINITY@5, 19th Floor Near Technopolis, Sector V, Salt Lake, Kolkata-700091, WB, India.</span>
                  </div>
                  <div>
                    <strong className="text-white font-bold">Factory Address : </strong>
                    <span>Clipcon Complex, NH-6, Dhulagorh, Sankrail Howrah-711302</span>
                  </div>
                  <div>
                    <strong className="text-white font-bold">Email id : </strong>
                    <span>Info@ceebuildcompany.com</span>
                  </div>
                  <div>
                    <strong className="text-white font-bold">Phone : </strong>
                    <span>(+91) 9674766820</span>
                  </div>
                </div>
                <div className="bg-white flex flex-col justify-center items-center p-2 border-l border-blue-400">
                  <img src="/ceebuild-logo.png" alt="CEEBUILD Logo" className="max-h-12 w-auto object-contain" />
                </div>
              </div>

              {/* Offer No Header Strip */}
              <div className="grid grid-cols-4 border border-blue-400 font-bold text-xs">
                <div className="bg-[#0284c7] text-white p-2 text-[11px] tracking-wider uppercase">OFFER NO</div>
                <div className="col-span-3 p-2 border-l border-blue-400 text-xs font-extrabold text-blue-900 bg-slate-50">
                  {docket.docketNoQtnNo || 'CEE-000000'}
                </div>
              </div>

              {/* Recipient Party Info */}
              <div className="border border-blue-400 p-2.5 bg-slate-50 space-y-0.5 text-xs">
                <p className="font-bold text-slate-800">TO,</p>
                <p className="font-extrabold text-xs text-slate-900 uppercase pl-3">
                  {docket.partyName || '<PARTY NAME>'}
                </p>
                <p className="text-slate-700 pl-3 whitespace-pre-line font-medium text-[11px] leading-snug">
                  {docket.address || '<ADDRESS>'}
                </p>
              </div>

              {/* Subject Strip */}
              <div className="grid grid-cols-4 border border-blue-400 font-bold text-xs">
                <div className="bg-[#0284c7] text-white p-1.5 text-[11px]">SUB: Offer For Supply under</div>
                <div className="col-span-3 p-1.5 border-l border-blue-400 text-[11px] font-extrabold text-slate-900 bg-slate-50">
                  {docket.utility || '<UTILITY>'}
                </div>
              </div>

              {/* Cover Letter Body */}
              <div className="space-y-1.5 text-slate-800 text-[11px] leading-relaxed font-medium">
                <p>
                  We are pleased to submit our offer for your kind consideration. This offer has been prepared in accordance with the technical requirements and commercial discussions held, and is subject to the terms and conditions outlined below. The detailed price schedule for the proposed scope of supply is enclosed herewith as Annexure–A for your reference.
                </p>
                <p>
                  We trust that our proposal meets your requirements and assures you of our commitment to quality, reliability, and timely execution. We look forward to the opportunity of working with your esteemed organization and request you to kindly review the enclosed details.
                </p>
                <p>
                  Please feel free to contact us for any clarification or additional information required.
                </p>
              </div>

              {/* Terms & Conditions Section */}
              <div className="border border-blue-400 rounded-none overflow-hidden">
                <div className="bg-[#0284c7] text-white px-2.5 py-1 font-bold text-[11px]">
                  Terms & Conditions :
                </div>
                <div className="p-2 bg-white space-y-1 text-[11px] divide-y divide-slate-100 font-medium">
                  <div className="grid grid-cols-3 pt-0.5">
                    <span className="font-bold text-blue-900">1. Price :</span>
                    <span className="col-span-2 text-slate-800">{docket.price || '-'}</span>
                  </div>
                  <div className="grid grid-cols-3 pt-0.5">
                    <span className="font-bold text-blue-900">2. Payment Terms :</span>
                    <span className="col-span-2 text-slate-800">{docket.payment || '-'}</span>
                  </div>
                  <div className="grid grid-cols-3 pt-0.5">
                    <span className="font-bold text-blue-900">3. Delivery :</span>
                    <span className="col-span-2 text-slate-800">{docket.delivery || '-'}</span>
                  </div>
                  <div className="grid grid-cols-3 pt-0.5">
                    <span className="font-bold text-blue-900">4. Warranty :</span>
                    <span className="col-span-2 text-slate-800">{docket.warranty || '-'}</span>
                  </div>
                  <div className="grid grid-cols-3 pt-0.5">
                    <span className="font-bold text-blue-900">5. Approval :</span>
                    <span className="col-span-2 text-slate-800">{docket.approval || '-'}</span>
                  </div>
                  <div className="grid grid-cols-3 pt-0.5">
                    <span className="font-bold text-blue-900">6. Inspection :</span>
                    <span className="col-span-2 text-slate-800">{docket.inspection || '-'}</span>
                  </div>
                  <div className="grid grid-cols-3 pt-0.5">
                    <span className="font-bold text-blue-900">7. Delivery Destination :</span>
                    <span className="col-span-2 text-slate-800">{docket.deliveryLocation || '-'}</span>
                  </div>
                  {approvalTerm && (
                    <div className="grid grid-cols-3 pt-0.5">
                      <span className="font-bold text-blue-900">8. {approvalTerm.label}</span>
                      <span className="col-span-2 text-slate-800">{approvalTerm.text}</span>
                    </div>
                  )}
                  {/* Welding content (Puja 06-12-2026): Assumptions + variation per extra weld-m. */}
                  {weldTerms.map((t, i) => (
                    <div key={t.label} className="grid grid-cols-3 pt-0.5">
                      <span className="font-bold text-blue-900">{(approvalTerm ? 9 : 8) + i}. {t.label}</span>
                      <span className="col-span-2 text-slate-800">{t.text}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Signature & Enclosure Block */}
              <div className="pt-1 space-y-0.5 font-medium text-[11px] text-slate-800">
                <p className="font-bold">Thanks & Regards,</p>
                <p className="font-extrabold text-blue-900">For CEEBUILD COMPANY PRIVATE LIMITED</p>
                <p className="font-bold pt-0.5">Ms. Puja Agarwal</p>
                <p className="text-slate-600">Contact: 88200 44755 / 96747 55238</p>

                <div className="pt-1 flex items-center space-x-2 text-[11px] font-bold text-blue-900">
                  <span>Enclosed :</span>
                  <span className="underline text-blue-600">Annexure-A (Price Bid)</span>
                </div>
              </div>
            </div>

            {/* Document Footer for Page 1 */}
            <div className="pt-2 mt-3 border-t border-slate-300 flex justify-between items-center text-[10px] text-slate-500 font-mono">
              <span>Offer Ref: #{docket.docketNoQtnNo || docket.id}</span>
              <span>Page 1 of {totalPages}</span>
              <span>CEEBUILD Company (P) Ltd.</span>
            </div>
          </div>
        </div>

        {/* ANNEXURE A PAGES (EACH WITH A COMPLETE 4-SIDED BLUE BORDER FRAME - 20 ITEMS PER SHEET) */}
        {itemChunks.map((chunk, chunkIdx) => (
          <div
            key={chunkIdx}
            className="page-break-before pdf-page bg-white p-2 box-border shadow-md"
            style={{ pageBreakBefore: 'always', breakBefore: 'page' }}
          >
            <div className="pdf-page-frame border-2 border-[#0284c7] p-5 sm:p-7 bg-white flex flex-col justify-between min-h-[268mm] box-border text-xs text-slate-900 leading-relaxed font-sans">
              <div className="space-y-3">
                {/* Annexure Banner */}
                <div className="annexure-banner bg-[#0284c7] text-white p-2 text-center font-extrabold text-xs uppercase tracking-wider rounded-none border border-blue-500 box-border w-full flex justify-between items-center px-3">
                  <span className="tracking-wide">Annexure–A (Price Bid)</span>
                  <span className="text-[10px] font-semibold normal-case bg-blue-900/60 px-2.5 py-0.5 rounded border border-blue-300/30">
                    Sheet {chunkIdx + 1} of {itemChunks.length}
                  </span>
                </div>

                {/* Table with Explicit Cell Borders and Fixed Proportions */}
                <table className="w-full table-fixed border-collapse border border-blue-400 text-[10px] m-0 p-0 box-border">
                  <thead className="bg-[#e0f2fe] text-blue-900 font-extrabold uppercase text-[9.5px]">
                    <tr>
                      <th className="w-[5%] p-1.5 border border-blue-400 text-center whitespace-nowrap font-extrabold">SL NO</th>
                      <th className="w-[27%] p-1.5 border border-blue-400 text-left font-extrabold">PARTY ITEM NAME</th>
                      <th className="w-[16%] p-1.5 border border-blue-400 text-left font-extrabold">OUR ITEM NAME</th>
                      <th className="w-[6%] p-1.5 border border-blue-400 text-center whitespace-nowrap font-extrabold">HSN</th>
                      <th className="w-[7%] p-1.5 border border-blue-400 text-center whitespace-nowrap font-extrabold">QTY</th>
                      <th className="w-[6%] p-1.5 border border-blue-400 text-center whitespace-nowrap font-extrabold">UNIT</th>
                      <th className="w-[13%] p-1.5 border border-blue-400 text-center whitespace-nowrap font-extrabold">RATE/UNIT</th>
                      <th className="w-[7%] p-1.5 border border-blue-400 text-center font-extrabold leading-tight">UNIT OF QTN</th>
                      <th className="w-[13%] p-1.5 border border-blue-400 text-center whitespace-nowrap font-extrabold">VALUE</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-blue-200 font-medium">
                    {chunk.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="p-6 text-center text-slate-500 font-semibold border border-blue-300">
                          No quotation items listed under offer #{docket.docketNoQtnNo}.
                        </td>
                      </tr>
                    ) : (
                      chunk.map((item, idx) => (
                        <tr key={item.id} className="hover:bg-slate-50 border-b border-blue-200">
                          <td className="p-1.5 border border-blue-300 text-center font-bold text-slate-700 whitespace-nowrap">
                            {chunkIdx * CHUNK_SIZE + idx + 1}
                          </td>
                          <td className="p-1.5 border border-blue-300 text-left font-medium leading-tight text-slate-800 break-words">
                            {item.itemNameParty || '-'}
                          </td>
                          <td className="p-1.5 border border-blue-300 text-left text-blue-900 font-bold leading-tight break-words">
                            {item.ourItemName || '-'}
                            {/* Puja 30-11: the offer states the same finish as the enquiry. */}
                            {!item.separateLine && (
                              <div className={`text-[9.5px] font-semibold ${isFinish(item.finish) ? 'text-slate-700' : 'pdf-hide print:hidden text-rose-700'}`}>
                                {offerFinishText(item.finish, item.finishNote) ?? FINISH_NOT_SPECIFIED}
                              </div>
                            )}
                            {!item.separateLine && offerDrawingText(item.drawingRef) && <div className="text-[9.5px] font-semibold text-slate-700">{offerDrawingText(item.drawingRef)}</div>}
                            {item.approval && <div className="text-[9.5px] font-bold text-rose-700">{item.approval.text}</div>}
                          </td>
                          <td className="p-1.5 border border-blue-300 text-center text-slate-700 whitespace-nowrap">{offerHsn(item)}</td>
                          <td className="p-1.5 border border-blue-300 text-center font-bold text-slate-800 whitespace-nowrap">
                            {item.qty || '-'}
                          </td>
                          <td className="p-1.5 border border-blue-300 text-center text-slate-700 whitespace-nowrap">
                            {item.uom || '-'}
                          </td>
                          <td className="p-1.5 border border-blue-300 text-center font-extrabold text-blue-900">
                            {/* Puja 30-11: rate in the enquiry's unit; kg working beside it; never a silent per-kg rate. */}
                            {/* Rate column shows the rate only – no warnings / working (user 01-12). */}
                            {item.approval?.mark === 'REGRET'
                              ? 'REGRET'
                              : item.offer && !item.offer.mismatch && !item.offer.same && item.offer.rate !== null
                                ? inr(item.offer.rate)
                                : item.price || '-'}
                          </td>
                          <td className="p-1.5 border border-blue-300 text-center font-bold text-slate-700 whitespace-nowrap">
                            {offerUnitOfQtn(item)}
                          </td>
                          <td className="p-1.5 border border-blue-300 text-right font-bold text-slate-800 whitespace-nowrap">
                            {item.offer?.value !== null && item.offer?.value !== undefined ? inr(item.offer.value) : '-'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Document Footer */}
              <div className="pt-2 mt-3 border-t border-slate-300 flex justify-between items-center text-[10px] text-slate-500 font-mono">
                <span>Offer Ref: #{docket.docketNoQtnNo || docket.id}</span>
                <span>Page {chunkIdx + 2} of {totalPages}</span>
                <span>CEEBUILD Company (P) Ltd.</span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
