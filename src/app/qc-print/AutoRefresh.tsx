'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** An open report follows the entries: read again every minute and when the window is opened again. */
export function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const go = () => document.visibilityState === 'visible' && router.refresh();
    const t = setInterval(go, 60_000);
    document.addEventListener('visibilitychange', go);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', go);
    };
  }, [router]);
  return null;
}
