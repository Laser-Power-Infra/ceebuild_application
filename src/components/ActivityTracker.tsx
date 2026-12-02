'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { DRAFT_PREFIX, draftKey, idleState, keepDraftField, secondsToLogout, splitActiveIdle, type DraftField } from '@/lib/admin/usage';

/**
 * Usage beacon + auto logout (spec 7D, Puja 01-12-2026), mounted once in the root layout.
 *  - Page views and a heartbeat (active / idle seconds) go to /api/usage/beacon for the usage report.
 *  - Non-admin users (users.is_admin_exempt = false) are signed out after IDLE_LOGOUT_MIN (30) minutes
 *    without activity, with a warning at IDLE_WARN_MIN (25). Activity in any tab of the app counts.
 *  - Before the auto logout the page's unsaved entries are kept in localStorage; after signing in again
 *    the page offers "Restore unsaved entries". Passwords / codes are never stored.
 */

type Config = { signedIn: true; exempt: boolean; logoutMin: number; warnMin: number; idleAfterSec: number; heartbeatSec: number };
const SKIP = ['/login', '/signup', '/change-password', '/vendor-ack'];
const LAST_KEY = 'ceebuild:lastActivity';
const DRAFT_TTL_MS = 7 * 86_400_000;

function send(body: Record<string, unknown>, beacon = false) {
  const json = JSON.stringify(body);
  try {
    if (beacon && navigator.sendBeacon) {
      navigator.sendBeacon('/api/usage/beacon', new Blob([json], { type: 'application/json' }));
      return;
    }
    void fetch('/api/usage/beacon', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json, keepalive: true }).catch(() => {});
  } catch {
    /* ignore */
  }
}

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
function fields(): { key: string; el: Field }[] {
  const els = Array.from(document.querySelectorAll<Field>('main input, main textarea, main select, [role="dialog"] input, [role="dialog"] textarea, [role="dialog"] select'));
  return els.map((el, i) => ({ el, key: `${el.tagName}|${el.id || el.getAttribute('name') || el.getAttribute('aria-label') || el.getAttribute('placeholder') || ''}|${i}` }));
}

function saveDraft(path: string) {
  const out: DraftField[] = [];
  for (const { key, el } of fields()) {
    const type = el instanceof HTMLInputElement ? el.type : el.tagName.toLowerCase();
    if (!keepDraftField(type, key)) continue;
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
      if (el.checked !== el.defaultChecked) out.push({ k: key, v: '', c: el.checked });
    } else if (el.value && el.value !== (el as HTMLInputElement).defaultValue) out.push({ k: key, v: el.value.slice(0, 5000) });
  }
  if (out.length) localStorage.setItem(draftKey(path), JSON.stringify({ at: Date.now(), fields: out }));
}

function restoreDraft(path: string): number {
  const raw = localStorage.getItem(draftKey(path));
  if (!raw) return 0;
  let n = 0;
  try {
    const d = JSON.parse(raw) as { fields: DraftField[] };
    const byKey = new Map(fields().map((f) => [f.key, f.el]));
    for (const f of d.fields) {
      const el = byKey.get(f.k);
      if (!el) continue;
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
        if (el.checked !== !!f.c) el.click();
      } else {
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, f.v);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
      }
      n++;
    }
  } catch {
    /* corrupt draft */
  }
  localStorage.removeItem(draftKey(path));
  return n;
}

export default function ActivityTracker() {
  const pathname = usePathname() || '/';
  const [cfg, setCfg] = useState<Config | null>(null);
  const [warnLeft, setWarnLeft] = useState<number | null>(null);
  const [draftAt, setDraftAt] = useState<number | null>(null);
  const lastInput = useRef(Date.now());
  const since = useRef(Date.now());
  const loggingOut = useRef(false);
  const warned = useRef(false);
  const skip = SKIP.some((p) => pathname === p || pathname.startsWith(p + '/'));

  useEffect(() => {
    if (skip) return;
    let live = true;
    fetch('/api/usage/me', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => live && setCfg(j?.signedIn ? (j as Config) : null))
      .catch(() => live && setCfg(null));
    return () => {
      live = false;
    };
  }, [skip]);

  // page view + draft offer
  useEffect(() => {
    if (!cfg || skip) return;
    send({ kind: 'PAGE', path: pathname });
    const raw = localStorage.getItem(draftKey(pathname));
    if (raw) {
      try {
        const at = (JSON.parse(raw) as { at: number }).at;
        if (Date.now() - at < DRAFT_TTL_MS) setDraftAt(at);
        else localStorage.removeItem(draftKey(pathname));
      } catch {
        localStorage.removeItem(draftKey(pathname));
      }
    } else setDraftAt(null);
    // drop very old drafts of other pages
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k?.startsWith(DRAFT_PREFIX)) continue;
      try {
        if (Date.now() - (JSON.parse(localStorage.getItem(k) || '{}') as { at?: number }).at! > DRAFT_TTL_MS) localStorage.removeItem(k);
      } catch {
        localStorage.removeItem(k);
      }
    }
  }, [cfg, pathname, skip]);

  const touch = useCallback(() => {
    const now = Date.now();
    if (now - lastInput.current > 5000) localStorage.setItem(LAST_KEY, String(now));
    lastInput.current = now;
  }, []);

  const lastActivity = () => Math.max(lastInput.current, Number(localStorage.getItem(LAST_KEY)) || 0);

  const logout = useCallback(() => {
    if (loggingOut.current) return;
    loggingOut.current = true;
    try {
      saveDraft(pathname);
    } catch {
      /* ignore */
    }
    const { activeSec, idleSec } = splitActiveIdle(since.current, Date.now(), lastInput.current, cfg?.idleAfterSec ?? 120);
    send({ kind: 'IDLE_LOGOUT', path: pathname, activeSec, idleSec }, true);
    void signOut({ callbackUrl: `/login?error=IdleLogout&next=${encodeURIComponent(pathname)}` });
  }, [cfg, pathname]);

  useEffect(() => {
    if (!cfg || skip) return;
    const evs = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'wheel'] as const;
    evs.forEach((e) => window.addEventListener(e, touch, { passive: true, capture: true }));
    const hb = window.setInterval(() => {
      const now = Date.now();
      const { activeSec, idleSec } = splitActiveIdle(since.current, now, lastInput.current, cfg.idleAfterSec);
      since.current = now;
      send({ kind: 'HEARTBEAT', path: pathname, activeSec, idleSec });
    }, cfg.heartbeatSec * 1000);
    const tick = window.setInterval(() => {
      const st = idleState(lastActivity(), Date.now(), { warnMin: cfg.warnMin, logoutMin: cfg.logoutMin }, cfg.exempt);
      if (st === 'logout') logout();
      else if (st === 'warn') {
        try {
          saveDraft(pathname); // keep entries even if the tab is closed during the warning
          warned.current = true;
        } catch {
          /* ignore */
        }
        setWarnLeft(secondsToLogout(lastActivity(), Date.now(), cfg.logoutMin));
      } else {
        if (warned.current) {
          // the user came back: the warning-time draft is not needed
          warned.current = false;
          localStorage.removeItem(draftKey(pathname));
        }
        setWarnLeft(null);
      }
    }, 5000);
    return () => {
      evs.forEach((e) => window.removeEventListener(e, touch, { capture: true }));
      window.clearInterval(hb);
      window.clearInterval(tick);
    };
  }, [cfg, pathname, skip, touch, logout]);

  if (!cfg || skip) return null;
  return (
    <>
      {draftAt !== null && (
        <div className="fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 shadow-lg">
          <span>Unsaved entries on this page from {new Date(draftAt).toLocaleString('en-IN')} (before the auto logout).</span>
          <button type="button" className="rounded-lg bg-amber-600 px-3 py-1 text-white" onClick={() => { restoreDraft(pathname); setDraftAt(null); }}>
            Restore
          </button>
          <button type="button" className="rounded-lg px-2 py-1 text-amber-800 hover:bg-amber-100" onClick={() => { localStorage.removeItem(draftKey(pathname)); setDraftAt(null); }}>
            Discard
          </button>
        </div>
      )}
      {warnLeft !== null && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/40 p-4">
          <div role="alertdialog" aria-label="Auto logout warning" className="w-full max-w-sm rounded-xl bg-white p-5 text-sm shadow-2xl">
            <h2 className="text-base font-semibold text-slate-900">Still there?</h2>
            <p className="mt-2 text-slate-600">
              No activity for {cfg.warnMin} minutes. You will be signed out in {Math.floor(warnLeft / 60)}:{String(warnLeft % 60).padStart(2, '0')} min. Unsaved entries on this page are kept as a draft on this device.
            </p>
            <button
              type="button"
              className="mt-4 w-full rounded-lg bg-blue-600 py-2 font-semibold text-white hover:bg-blue-700"
              onClick={() => {
                lastInput.current = Date.now();
                localStorage.setItem(LAST_KEY, String(Date.now()));
                setWarnLeft(null);
              }}
            >
              Stay signed in
            </button>
          </div>
        </div>
      )}
    </>
  );
}
