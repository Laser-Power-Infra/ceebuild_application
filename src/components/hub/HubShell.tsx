'use client';

/**
 * App shell of the Ceebuild UI (App Preview, Puja 03-12-2026): role-coloured header (logo, search,
 * role, Ask Ceebuild, language, Guide this screen), module rail with the role's screens only
 * (bottom bar on phones), toast and check-mark pop. The pages inside keep their own content.
 */
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { signOut } from 'next-auth/react';
import { CF_AUTO_LOGIN_FLAG } from '@/components/CloudflareAutoLogin';
import { Icon } from './Icon';
import { TableSort } from './TableSort';
import { TableSearch } from './TableSearch';
import { FitView } from './FitView';
import { NavProgress } from './NavProgress';
import { GUIDE, type GuideStep } from '@/lib/ui/guide';
import { activeSubHref, railLayout, SUB_NAV, type MenuData, type NavLeaf } from '@/lib/ui/hubNav';
import {
  LANGS, LANG_COOKIE, ROLES, SCREENS, VIEW_AS_COOKIE, hubRolesOf, mainScreensFor, navSub, screenHrefFor, screenOf,
  type HubRole, type HubScreen, type Lang,
} from '@/lib/ui/hub';

type ShellUser = { name: string; role: string } | null;

function setCookie(name: string, value: string) {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}

/** Show a toast from any client component: window.dispatchEvent(new CustomEvent('cb:toast', { detail: 'Saved' })). */
export const toast = (text: string) => window.dispatchEvent(new CustomEvent('cb:toast', { detail: text }));
/** Check mark pop on a real win (under 1 s). */
export const popCheck = () => window.dispatchEvent(new Event('cb:pop'));

export function HubShell({ user, role, realRole, screens: screensIn, lang, badge, empty, hidden, children }: {
  user: ShellUser;
  /** Shell role shown (Admin may preview another role's menu). */
  role: HubRole;
  /** The user's own shell role. */
  realRole: HubRole;
  /** Screens of every role the login holds (several roles). */
  screens?: HubScreen[];
  lang: Lang;
  /** Red count on Home (Admin). */
  badge?: number;
  /** Menu data sets that are empty (their items hidden, set-up links shown). */
  empty?: MenuData[];
  /** Pages set Band for this login (/dev/access): left out of the menu. */
  hidden?: string[];
  children: ReactNode;
}) {
  const pathname = usePathname() ?? '/';
  const router = useRouter();
  const screens = screensIn ?? ROLES[role].screens;
  const current = screenOf(pathname, screens);
  // Six sections, every link once (Puja 05-12-2026).
  // Admin-only sub-items for Admin / Management logins (Management holds every Admin right).
  // Seven roles (Puja 06-12-2026): per-role items follow the role shown (Admin's view-as shows that role's menu exactly).
  const roles = role === realRole ? hubRolesOf(user?.role) : [role];
  // Management (Puja 06-12-2026): a short main menu, the rest in the collapsible "More (view only)" group.
  const rail = railLayout(screens, (x) => screenHrefFor(roles, x), SUB_NAV, { admin: realRole === 'admin' || realRole === 'management', adminOnly: realRole === 'admin' && role === 'admin', roles, main: mainScreensFor(roles), empty, hidden });
  const railMain = rail.filter((s) => !s.more);
  const railMore = rail.filter((s) => s.more);
  const inMore = railMore.some((sec) => sec.entries.some((e) => e.screen === current && !e.headless));
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => { if (inMore) setMoreOpen(true); }, [inMore]);
  // Phones: the left panel is the menu drawer (Puja 06-12-2026), closed after each navigation.
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [pathname]);
  // Desktop: the left panel slides closed / open from the same menu button (Puja 06-12-2026); remembered per browser.
  const [railClosed, setRailClosed] = useState(false);
  useEffect(() => setRailClosed(localStorage.getItem('cb-rail-closed') === '1'), []);
  const toggleMenu = () => {
    if (window.matchMedia('(max-width:820px)').matches) return setMenuOpen((o) => !o);
    setRailClosed((c) => {
      localStorage.setItem('cb-rail-closed', c ? '0' : '1');
      return !c;
    });
  };
  const [search, setSearch] = useState('');
  // Query string of the page (tabs inside a screen change only the query); read after each navigation.
  useEffect(() => {
    const read = () => setSearch(window.location.search);
    read();
    const t = setTimeout(read, 50);
    window.addEventListener('popstate', read);
    return () => { clearTimeout(t); window.removeEventListener('popstate', read); };
  }, [pathname]);
  const [toastText, setToastText] = useState('');
  const [popKey, setPopKey] = useState(0);
  const [guide, setGuide] = useState<{ steps: GuideStep[]; i: number } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onToast = (e: Event) => {
      setToastText(String((e as CustomEvent).detail ?? ''));
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToastText(''), 2600);
    };
    const onPop = () => setPopKey((k) => k + 1);
    window.addEventListener('cb:toast', onToast);
    window.addEventListener('cb:pop', onPop);
    return () => {
      window.removeEventListener('cb:toast', onToast);
      window.removeEventListener('cb:pop', onPop);
    };
  }, []);

  const changeLang = async (v: Lang) => {
    setCookie(LANG_COOKIE, v);
    // Saved with the user (rule 50); a failed save keeps the browser cookie.
    fetch('/api/ui/lang', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lang: v }) }).catch(() => {});
    window.dispatchEvent(new CustomEvent('ceebuild:lang', { detail: v }));
    toast(`Language for ${user?.name ?? 'you'}: ${LANGS[v]}`);
    router.refresh();
  };
  const viewAs = (r: HubRole) => {
    setCookie(VIEW_AS_COOKIE, r === realRole ? '' : r);
    router.push(SCREENS[ROLES[r].home].href);
    router.refresh();
  };

  // ---- Guide this screen (rule 58)
  const highlight = useCallback((sel: string | null) => {
    document.querySelectorAll('.cb-hl').forEach((e) => e.classList.remove('cb-hl'));
    const el = sel ? document.querySelector(sel) : null;
    if (el) {
      el.classList.add('cb-hl');
      el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    }
  }, []);
  const startGuide = () => {
    const s = current ?? ROLES[role].home;
    const steps = (GUIDE[s] ?? []).filter((g) => (!g[3] || g[3].includes(role)) && document.querySelector(g[0]));
    const list: GuideStep[] = steps.length ? steps : [['main.cb-main', SCREENS[s].en, 'Tap any underlined name to open its record; tap an R-tag to see the rule behind it.']];
    setGuide({ steps: list, i: 0 });
  };
  useEffect(() => {
    highlight(guide ? guide.steps[guide.i][0] : null);
  }, [guide, highlight]);
  useEffect(() => setGuide(null), [pathname]);

  const out = async () => {
    try { sessionStorage.setItem(CF_AUTO_LOGIN_FLAG, '1'); } catch {}
    await signOut({ callbackUrl: '/login' });
  };

  return (
    <div className="cb-app" data-role={role}>
      <NavProgress />
      <header className="cb-top print:hidden">
        <div className="cb-top-in">
          <button type="button" className="cb-menubtn" aria-label={railClosed ? 'Show the left panel' : 'Menu / hide the left panel'} title={railClosed ? 'Show the left panel' : 'Hide the left panel'} aria-expanded={menuOpen || !railClosed} onClick={toggleMenu}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
          <Link className="cb-logo" href={SCREENS[ROLES[role].home].href} aria-label="Ceebuild Company (P) Ltd. – home">
            {/* Company logo (public/ceebuild-logo.png) on a white strip so it reads on every role colour. */}
            <img src="/ceebuild-logo.png" alt="Ceebuild Company (P) Ltd." width={168} height={34} />
          </Link>
          <form className="cb-search" action="/search" role="search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input name="q" placeholder="Search WO no., PO, drawing, heat no." aria-label="Search" />
          </form>
          <div className="cb-top-actions">
            <div className="cb-rolesel" role="group" aria-label={realRole === 'admin' ? 'View as role' : 'Your role'}>
              {(realRole === 'admin' ? (Object.keys(ROLES) as HubRole[]) : [realRole]).map((r) => (
                <button key={r} type="button" aria-pressed={role === r} onClick={() => realRole === 'admin' && viewAs(r)} title={realRole === 'admin' ? `See the ${ROLES[r].label} menu (your permissions stay Admin)` : undefined}>
                  {ROLES[r].label}
                </button>
              ))}
            </div>
            <button className="cb-hbtn" type="button" onClick={() => window.dispatchEvent(new Event('ceebuild:assistant-open'))}>
              Ask Ceebuild
            </button>
            <select className="cb-hbtn" aria-label="Language" value={lang} onChange={(e) => changeLang(e.target.value as Lang)}>
              {(Object.keys(LANGS) as Lang[]).map((k) => (
                <option key={k} value={k}>{LANGS[k]}</option>
              ))}
            </select>
            <FitView pathname={pathname} />
            <button className="cb-hbtn solid" type="button" onClick={startGuide}>? Guide this screen</button>
            {/* Login toggle at the top right (Puja 06-12-2026). */}
            {user ? (
              <details className="cb-user">
                <summary className="cb-hbtn" title={`${user.name} · ${user.role}`}>
                  <span aria-hidden="true">●</span> {user.name.split(' ')[0]}
                </summary>
                <div className="cb-user-menu">
                  <div className="who">{user.name}<span>{user.role}</span></div>
                  <Link href="/change-password">Change password</Link>
                  <button type="button" onClick={out}>Sign out</button>
                </div>
              </details>
            ) : (
              <Link className="cb-hbtn" href={`/login?callbackUrl=${encodeURIComponent(pathname)}`}>Sign in</Link>
            )}
          </div>
        </div>
      </header>
      <div className={`cb-shell${railClosed ? ' rail-closed' : ''}`}>
        {menuOpen && <button type="button" className="cb-scrim" aria-label="Close menu" onClick={() => setMenuOpen(false)} />}
        {/* Desktop: a slim tab on the window edge opens the closed left panel again (Puja 06-12-2026). */}
        {railClosed && (
          <button type="button" className="cb-rail-show print:hidden" onClick={toggleMenu} aria-label="Show the left panel" title="Show the left panel">
            <span aria-hidden="true">»</span>
          </button>
        )}
        <nav className={`cb-rail print:hidden${menuOpen ? ' open' : ''}`} aria-label="Modules">
          <button type="button" className="cb-rail-hide" onClick={toggleMenu} aria-label="Hide the left panel" title="Hide the left panel (open again with » on the left edge)">
            <span aria-hidden="true">«</span> Hide panel
          </button>
          {(() => {
            const renderSec = (sec: (typeof rail)[number], si: number, many: boolean) => (
            <span key={sec.key} style={{ display: 'contents' }}>
              {many && (sec.hideHead ? si > 0 && <div className="cb-rail-sep" /> : <div className={`cb-rail-sec${si === 0 ? " first" : ""}`}>{lang === 'en' ? sec.en : `${sec.en} · ${sec.hi}`}</div>)}
          {sec.entries.map(({ screen: s, nodes: secNodes, headless }) => {
            const m = SCREENS[s];
            const sub = navSub(lang, s);
            return (
              <span key={s} style={{ display: 'contents' }}>
                {!headless && (
                <Link className="cb-navbtn" href={screenHrefFor(roles, s)} aria-current={current === s ? 'page' : undefined}>
                  <span className="ic"><Icon k={m.ic} /></span>
                  <span>
                    {m.en}
                    {sub && <span className="hi">{sub}</span>}
                  </span>
                  {s === 'home' && role === 'admin' && !!badge && <span className="count">{badge}</span>}
                </Link>
                )}
                {secNodes.length > 0 && (() => {
                  const nodes = secNodes;
                  const flat = (ls: NavLeaf[]): NavLeaf[] => ls.flatMap((l) => [l, ...flat(l.tabs ?? [])]);
                  const act = current === s || nodes.some((n) => flat([...(n.kids ?? []), n]).some((k) => !!k.href && (pathname === k.href.split('?')[0] || pathname.startsWith(k.href.split('?')[0] + '/')))) ? activeSubHref(pathname, pathname === '/receive' && !search ? '?home=production&stage=cut' : pathname === '/receive' && /[?&]home=production/.test(search) && !/stage=/.test(search) ? `${search}&stage=cut` : search, nodes) : null;
                  const L = (x: { en: string; hi: string }) => (lang === 'en' || !x.hi || x.hi === x.en ? x.en : `${x.en} · ${x.hi}`);
                  const go = (href: string) => () => setSearch(href.includes('?') ? `?${href.split('?')[1]}` : '');
                  // A menu item with page tabs: the head opens its first tab and stays expanded (and marked) while one
                  // of its tabs is open; the open tab is highlighted.
                  const inside = (k: NavLeaf): boolean => act === k.href || (k.tabs ?? []).some(inside);
                  const item = (k: NavLeaf, cls?: string): ReactNode => {
                    if (!k.tabs) return <Link key={k.href} className={cls} href={k.href!} aria-current={act === k.href ? 'page' : undefined} onClick={go(k.href!)}>{L(k)}</Link>;
                    const open = inside(k);
                    return (
                      <div key={k.href} className="tg">
                        <Link className={`${cls ?? ''} th${open ? ' open' : ''}`} href={k.href!} aria-expanded={open} onClick={go(k.href!)}>{L(k)}</Link>
                        {open && (
                          <div className="tabs-nav">
                            {k.tabs.map((t) => (t.head || !t.href ? <div key={`h-${t.en}`} className="sh">{L(t)}</div> : item(t)))}
                          </div>
                        )}
                      </div>
                    );
                  };
                  return (
                    <div className="cb-subnav">
                      {nodes.map((n) =>
                        n.kids ? (
                          <div key={n.en} className="grp">
                            <div className="gh">{L(n)}</div>
                            {n.kids.map((k) =>
                              k.head || !k.href ? (
                                <div key={`h-${k.en}`} className="sh">{L(k)}</div>
                              ) : (
                                item(k)
                              ),
                            )}
                          </div>
                        ) : (
                          <span key={n.en} style={{ display: 'contents' }}>{item(n as NavLeaf, 'top')}</span>
                        ),
                      )}
                    </div>
                  );
                })()}
              </span>
            );
          })}
            </span>
            );
            return (
              <>
                {railMain.map((sec, si) => renderSec(sec, si, rail.length > 1))}
                {railMore.length > 0 && (
                  <div className="cb-rail-more">
                    <button type="button" className="cb-rail-more-btn" aria-expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)}>
                      <span aria-hidden="true">{moreOpen ? '▾' : '▸'}</span> More (view only)
                    </button>
                    {moreOpen && railMore.map((sec, si) => renderSec(sec, si + 1, true))}
                  </div>
                )}
              </>
            );
          })()}
          <div className="cb-rail-foot">
            {/* Other sections, view only (Puja 05-12-2026): every page the role may open; edits follow its permissions. */}
            {role !== 'production' && role !== 'qc' && <Link href="/all">All pages (view only)</Link>}
          </div>
        </nav>
        <main className="cb-main" id="cb-main">{children}</main>
        <TableSort />
        <TableSearch />
      </div>

      {guide && (
        <div className="cb-guide" role="dialog" aria-label="Guide this screen">
          <div className="dtop">
            <span>{ROLES[role].label} · {SCREENS[current ?? ROLES[role].home].en} · {guide.i + 1} of {guide.steps.length}</span>
            <span className="dots">{guide.steps.map((_, j) => <i key={j} className={j <= guide.i ? 'on' : ''} />)}</span>
            <button type="button" className="exit" onClick={() => setGuide(null)}>Exit</button>
          </div>
          <h3>{guide.steps[guide.i][1]}</h3>
          <p>{guide.steps[guide.i][2]}</p>
          <div className="dnav">
            {guide.i > 0 && <button type="button" className="back" onClick={() => setGuide({ ...guide, i: guide.i - 1 })}>← Back</button>}
            <button type="button" className="next" onClick={() => {
              if (guide.i + 1 >= guide.steps.length) { setGuide(null); toast('Guide finished. Tap "Guide this screen" any time.'); fetch('/api/ui/guide-done', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ screen: current }) }).catch(() => {}); }
              else setGuide({ ...guide, i: guide.i + 1 });
            }}>{guide.i === guide.steps.length - 1 ? 'Finish' : 'Next →'}</button>
          </div>
        </div>
      )}
      <div key={popKey} className={`cb-pop${popKey ? ' go' : ''}`} aria-hidden="true">
        <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
      </div>
      <div className={`cb-toast${toastText ? ' on' : ''}`} role="status">{toastText}</div>
    </div>
  );
}
