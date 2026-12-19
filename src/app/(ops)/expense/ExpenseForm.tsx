'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { addOfficeExpenseAction } from '@/app/actions/expense';

const cellInput = 'h-8 w-full rounded border border-slate-300 bg-white px-2 text-[13px] text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600';

export function ExpenseForm() {
  const router = useRouter();
  const [itemName, setItemName] = useState('');
  const [amount, setAmount] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    if (!itemName.trim()) return setMsg({ ok: false, text: 'Item name is required.' });
    if (!Number.isFinite(n) || n <= 0) return setMsg({ ok: false, text: 'Amount must be greater than 0.' });
    start(async () => {
      const res = await addOfficeExpenseAction({ itemName, amount: n });
      if (!res.success) return setMsg({ ok: false, text: res.error });
      setItemName('');
      setAmount('');
      setMsg({ ok: true, text: 'Saved.' });
      router.refresh();
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
      <label className="flex min-w-[240px] flex-1 flex-col gap-1 text-xs font-semibold text-slate-800">
        Item name *
        <input className={cellInput} value={itemName} onChange={(e) => setItemName(e.target.value)} required maxLength={500} placeholder="e.g. Printer cartridge" />
      </label>
      <label className="flex w-48 flex-col gap-1 text-xs font-semibold text-slate-800">
        Amount (₹) *
        <input className={cellInput} type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required placeholder="0.00" />
      </label>
      <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save'}</Button>
      {msg && <span className={`text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</span>}
    </form>
  );
}
