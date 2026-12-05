import { drawingHref } from '@/lib/ui/templateF';

/** Production drawing of a mark (in-app viewer) – "drawing links where a part / mark is shown". Nothing when no order / mark. */
export function DrawingLink({ orderId, mark, label = 'drawing' }: { orderId: number | null | undefined; mark: string | null | undefined; label?: string }) {
  const href = drawingHref(orderId, mark);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="whitespace-nowrap text-xs text-blue-700 hover:underline" title={`Production drawing of ${mark}`}>
      {label}
    </a>
  );
}
