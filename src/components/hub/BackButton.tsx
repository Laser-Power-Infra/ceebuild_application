'use client';
import { useRouter } from 'next/navigation';

/**
 * Back from a tile's list (Puja 06-12-2026 tile rule): the browser's own back, so the page comes back with its
 * filters (URL) and scroll position; a list opened directly (no history) goes to `fallback`.
 */
export function BackButton({ fallback, label = '← Back' }: { fallback: string; label?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      className="lnk small"
      style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontWeight: 600 }}
      onClick={() => (window.history.length > 1 && document.referrer.startsWith(window.location.origin) ? router.back() : router.push(fallback))}
    >
      {label}
    </button>
  );
}
