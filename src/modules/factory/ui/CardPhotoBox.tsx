'use client';

import { useState, useTransition } from 'react';
import { uploadCardPhotoAction, confirmCardPhotoAction, rejectCardPhotoLineAction } from '@/app/actions/cardPhoto';

export interface CardPhotoRow { id: number; readId: number; cardNo: string | null; markNo: string | null; operation: string | null; date: string | null; qty: number | null; status: string; note: string | null; by: string | null }

/** Puja 26-12-2026: fill the printed card by hand, take a photo, the app reads it; the supervisor confirms once. */
export function CardPhotoBox({ rows }: { rows: CardPhotoRow[] }) {
  const [msg, setMsg] = useState('');
  const [pending, start] = useTransition();
  const reads = [...new Set(rows.map((r) => r.readId))];
  return (
    <section className="rounded border border-blue-200 bg-blue-50 p-3 text-sm">
      <div className="font-semibold">Card photo entry – no form to fill</div>
      <div className="text-gray-700">Write pcs + date against each step on the printed job card, take a photo and upload it. The app reads it; the supervisor checks the rows below and presses Confirm.</div>
      <form
        className="mt-2 flex flex-wrap items-center gap-2"
        action={(fd) =>
          start(async () => {
            setMsg('Reading the card…');
            const r = await uploadCardPhotoAction(fd);
            setMsg(r.success ? `Card ${r.data.card ?? '?'}: ${r.data.lines} row(s) read${r.data.note ? ` – ${r.data.note}` : ''}. Check and confirm below.` : r.error);
          })
        }
      >
        <input type="file" name="photo" accept="image/*,application/pdf" capture="environment" required />
        <button className="rounded bg-blue-700 px-3 py-1 text-white disabled:opacity-50" disabled={pending}>Upload card photo</button>
      </form>
      {msg && <div className="mt-1">{msg}</div>}
      {reads.map((rid) => {
        const rs = rows.filter((r) => r.readId === rid);
        return (
          <div key={rid} className="mt-3 rounded border bg-white p-2">
            <div className="flex items-center justify-between">
              <b>Card {rs[0].cardNo ?? '?'} · photo #{rid}{rs[0].by ? ` · by ${rs[0].by}` : ''}</b>
              <button
                className="rounded bg-green-700 px-3 py-1 text-white disabled:opacity-50"
                disabled={pending || !rs.some((r) => r.status === 'PENDING')}
                onClick={() => start(async () => { const r = await confirmCardPhotoAction(rid); setMsg(r.success ? r.data.join(' · ') || 'Nothing to book' : r.error); })}
              >
                Confirm – book {rs.filter((r) => r.status === 'PENDING').length} row(s)
              </button>
            </div>
            <table className="mt-1 w-full">
              <thead><tr className="text-left text-gray-500"><th>Mark</th><th>Stage</th><th>Date</th><th>Pcs</th><th>Check</th><th /></tr></thead>
              <tbody>
                {rs.map((r) => (
                  <tr key={r.id} className="border-t">
                    <td>{r.markNo ?? '?'}</td><td>{r.operation ?? '?'}</td><td>{r.date ?? '?'}</td><td>{r.qty ?? '?'}</td>
                    <td className={r.status === 'CHECK' ? 'text-red-700' : 'text-green-700'}>{r.status === 'CHECK' ? r.note : 'OK'}</td>
                    <td>
                      <button className="text-xs text-red-700 underline" disabled={pending} onClick={() => { const why = prompt('Why reject this row?') ?? ''; if (why) start(async () => { await rejectCardPhotoLineAction(r.id, why); }); }}>reject</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </section>
  );
}
