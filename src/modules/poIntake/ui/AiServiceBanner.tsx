import { AlertTriangle } from 'lucide-react';
import type { AiServiceStatus } from '@/lib/ai/serviceStatus';

const fmt = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
};

/** Red banner while the AI mail reading is down: why no order / docket is being made from mail. */
export function AiServiceBanner({ status }: { status: AiServiceStatus | null }) {
  if (!status?.down) return null;
  return (
    <div role="alert" className="flex gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-bold">
          Mail reading stopped since {status.since ? fmt(status.since) : '–'}: {status.reason}.
        </p>
        <p className="mt-0.5">
          No order or docket is being made from mail. {status.waiting.po} PO mail reading(s) and {status.waiting.enquiry} enquiry mail reading(s) failed and are read again
          automatically once the AI works. Fix: raise the spending cap / add credits on the Gemini &quot;PAID API&quot; project (Google AI Studio → Billing), or switch the
          n8n Gemini credential. Meanwhile add urgent orders with &quot;Add order (attach PO)&quot; → Manual entry.
        </p>
      </div>
    </div>
  );
}
