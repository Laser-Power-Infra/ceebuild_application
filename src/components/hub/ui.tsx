/**
 * Building blocks of the 13 screens (App Preview, Puja 03-12-2026). Server-safe (no hooks).
 * Status colours only for status: green on track / done, amber attention, red late / blocked, grey not started.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { IconKey } from '@/lib/ui/hub';
import { Icon } from './Icon';
import { miniTitle } from '@/lib/ui/miniTile';

export type Status = 'green' | 'amber' | 'red' | 'grey';

/** Screen root: every screen is wrapped in this so the .cb styles apply. */
export function Screen({ children }: { children: ReactNode }) {
  return <div className="cb">{children}</div>;
}

export function PageHead({ eyebrow, title, action }: { eyebrow: ReactNode; title: ReactNode; action?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
      </div>
      {action}
    </div>
  );
}

/** The one primary action of a screen (big coloured button). */
export function Primary({ href, icon, children, id }: { href: string; icon?: IconKey; children: ReactNode; id?: string }) {
  return (
    <Link href={href} className="primary" id={id}>
      {icon && <Icon k={icon} size={18} />} {children}
    </Link>
  );
}
export function Secondary({ href, children, small }: { href: string; children: ReactNode; small?: boolean }) {
  return (
    <Link href={href} className={`secondary${small ? ' small' : ''}`}>
      {children}
    </Link>
  );
}

export function Chip({ s, children, title }: { s: Status; children: ReactNode; title?: string }) {
  return (
    <span className={`chip s-${s}`} title={title}>
      {children}
    </span>
  );
}

/** Rule tag (R39 …): opens the rule in the Rule book. */
export function RuleTag({ n }: { n: number }) {
  return (
    <Link className="rule" href={`/rules#rule-${n}`} title={`Rule ${n}`}>
      R{n}
    </Link>
  );
}

/** Underlined record link: every number and document number opens its record. */
export function Lnk({ href, children, title }: { href: string | null | undefined; children: ReactNode; title?: string }) {
  if (!href) return <>{children}</>;
  return (
    <Link className="lnk" href={href} title={title}>
      {children}
    </Link>
  );
}

export function Card({ id, title, icon, right, children, style }: { id?: string; title?: ReactNode; icon?: IconKey; right?: ReactNode; children: ReactNode; style?: React.CSSProperties }) {
  return (
    <div className="card" id={id} style={style}>
      {(title || right) && (
        <div className="card-head">
          {title && (
            <h3>
              {icon && <Icon k={icon} size={18} />} {title}
            </h3>
          )}
          {right && <span className="pill-row" style={{ alignItems: 'center' }}>{right}</span>}
        </div>
      )}
      {children}
    </div>
  );
}

/** "Missing source" note: a figure we cannot show says why, never a guess. */
export function Missing({ children }: { children: ReactNode }) {
  return <p className="small muted" style={{ margin: '6px 0 0' }}>– {children}</p>;
}

export function Spark({ vals, color = 'var(--accent)' }: { vals: (number | null)[]; color?: string }) {
  const v = vals.filter((x): x is number => x != null && Number.isFinite(x));
  if (v.length < 2) return null;
  const w = 160, h = 34, mn = Math.min(...v), mx = Math.max(...v), r = mx - mn || 1;
  const pts = v.map((x, i) => [(i * (w - 6)) / (v.length - 1) + 3, h - 4 - ((x - mn) / r) * (h - 10)]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const last = pts[pts.length - 1];
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={`${d} L${last[0]} ${h} L3 ${h}Z`} fill={color} opacity={0.1} />
      <path d={d} fill="none" stroke={color} strokeWidth={1.8} vectorEffect="non-scaling-stroke" />
      <circle cx={last[0]} cy={last[1]} r={3} fill={color} />
    </svg>
  );
}

export { asOfInfo } from '@/lib/ui/asOf';
import { asOfInfo } from '@/lib/ui/asOf';

/** Wraps a tile (or a custom tile) with the "i" toggle: a short summary of what the tile counts (Puja 06-12-2026). */
export function TileBox({ info, stale, children }: { info?: ReactNode; stale?: boolean; children: ReactNode }) {
  if (!info && !stale) return <>{children}</>;
  return (
    <span className={`tilebox${stale ? ' stale' : ''}`}>
      {children}
      {info && (
        <details className="tinfo">
          <summary aria-label="What this tile shows" title="What this tile shows">i</summary>
          <div>{info}</div>
        </details>
      )}
    </span>
  );
}

/** Big-number tile with sparkline, delta vs last week and source line; optional "i" summary and "as of" date. */
export function Tile({ label, value, delta, deltaUp, spark, src, href, sparkColor, valueColor, children, info, asOf, today, staleDays }: {
  label: ReactNode; value: ReactNode; delta?: ReactNode; deltaUp?: boolean; spark?: (number | null)[]; src?: ReactNode; href?: string; sparkColor?: string; valueColor?: string; children?: ReactNode;
  /** What the tile counts, its source and basis (shown on the "i" toggle). */
  info?: ReactNode;
  /** Date of the data (yyyy-mm-dd); shown as "as of", amber when older than staleDays. */
  asOf?: string | null;
  today?: string;
  staleDays?: number | null;
}) {
  const ao = today ? asOfInfo(asOf, today, staleDays) : null;
  const body = (
    <>
      <span className="lab">{label}</span>
      <span className="big" style={valueColor ? { color: valueColor } : undefined}>{value}</span>
      {delta && <span className={`delta ${deltaUp ? 'up' : 'down'}`}>{delta}</span>}
      {spark && <Spark vals={spark} color={sparkColor} />}
      {children}
      {ao && <span className="asof">{ao.text}{ao.stale ? ` · ${ao.age} d old` : ''}</span>}
      {src && <span className="src">Source: {src}</span>}
    </>
  );
  // 1 cm mini tile (Puja 05-12-2026): the sparkline and source are hidden (cb-ui.css), so they go in the hover title.
  const txt = (x: ReactNode) => (typeof x === 'string' || typeof x === 'number' ? String(x) : null);
  const title = miniTitle(txt(label) ?? '', txt(value), txt(delta), src ? (txt(src) ? `Source: ${txt(src)}` : null) : null) || undefined;
  const tile = href ? <Link className="tile" href={href} title={title}>{body}</Link> : <div className="tile" title={title}>{body}</div>;
  // Every tile gets the "i" toggle: its own summary, else its source line.
  return <TileBox info={info ?? (src ? <>Source: {src}</> : undefined)} stale={ao?.stale}>{tile}</TileBox>;
}

/** VA ring against a floor (rule 39: 20% floor for per-set items). */
export function Ring({ pct, floor = 0, label, text }: { pct: number | null; floor?: number; label: string; text?: string }) {
  const r = 38, c = 2 * Math.PI * r;
  const p = pct ?? 0;
  const v = Math.max(0, Math.min(p, 50)) / 50, f = floor / 50;
  const col = pct == null ? 'var(--idle)' : p < floor ? 'var(--bad)' : p < floor + 5 ? 'var(--warn)' : 'var(--ok)';
  const fa = f * 2 * Math.PI - Math.PI / 2;
  return (
    <svg viewBox="0 0 92 92" aria-label={label} width={92} height={92}>
      <circle cx={46} cy={46} r={r} fill="none" stroke="var(--idle-soft)" strokeWidth={9} />
      {pct != null && <circle cx={46} cy={46} r={r} fill="none" stroke={col} strokeWidth={9} strokeLinecap="round" strokeDasharray={`${(c * v).toFixed(1)} ${c.toFixed(1)}`} transform="rotate(-90 46 46)" />}
      {floor > 0 && <line x1={46 + 30 * Math.cos(fa)} y1={46 + 30 * Math.sin(fa)} x2={46 + 46 * Math.cos(fa)} y2={46 + 46 * Math.sin(fa)} stroke="var(--fg)" strokeWidth={2} />}
      <text x={46} y={51} textAnchor="middle" fontFamily="var(--f-head)" fontWeight={800} fontSize={17} fill="var(--fg)">{text ?? (pct == null ? '–' : `${Math.round(p * 10) / 10}%`)}</text>
    </svg>
  );
}

/** Pieces-done ring (0–100 %) with a centre text. */
export function ProgressRing({ pct, text, label }: { pct: number; text: string; label: string }) {
  const r = 38, c = 2 * Math.PI * r, v = Math.max(0, Math.min(1, pct / 100));
  return (
    <svg viewBox="0 0 92 92" aria-label={label} width={92} height={92}>
      <circle cx={46} cy={46} r={r} fill="none" stroke="var(--idle-soft)" strokeWidth={9} />
      <circle cx={46} cy={46} r={r} fill="none" stroke={pct >= 100 ? 'var(--ok)' : 'var(--accent)'} strokeWidth={9} strokeLinecap="round" strokeDasharray={`${(c * v).toFixed(1)} ${c.toFixed(1)}`} transform="rotate(-90 46 46)" />
      <text x={46} y={51} textAnchor="middle" fontFamily="var(--f-head)" fontWeight={800} fontSize={17} fill="var(--fg)">{text}</text>
    </svg>
  );
}

/** Machine-load gauge (green ≤ 85 %, amber ≤ 100 %, red above). */
export function Gauge({ pct, label }: { pct: number; label: string }) {
  const a = (Math.PI * Math.min(pct, 120)) / 120;
  const x = 55 - 44 * Math.cos(a), y = 58 - 44 * Math.sin(a);
  const col = pct > 100 ? 'var(--bad)' : pct > 85 ? 'var(--warn)' : 'var(--ok)';
  return (
    <div className="gauge">
      <svg viewBox="0 0 110 64" aria-hidden="true">
        <path d="M11 58a44 44 0 0 1 88 0" fill="none" stroke="var(--idle-soft)" strokeWidth={10} strokeLinecap="round" />
        <path d={`M11 58A44 44 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}`} fill="none" stroke={col} strokeWidth={10} strokeLinecap="round" />
        <text x={55} y={56} textAnchor="middle" fontFamily="var(--f-head)" fontWeight={800} fontSize={16} fill="var(--fg)">{Math.round(pct)}%</text>
      </svg>
      <b>{label}</b>
    </div>
  );
}

/** Segmented stage bar: `stage` steps done, the current one accent (red when late). */
export function SegBar({ steps, stage, late }: { steps: number; stage: number; late?: boolean }) {
  return (
    <span className="seg">
      {Array.from({ length: steps }, (_, i) => (
        <span key={i} className={i < stage ? 'on' : i === stage ? (late ? 'late' : 'now') : ''} />
      ))}
    </span>
  );
}

export function PBar({ pct }: { pct: number }) {
  return (
    <div className="pbar">
      <i style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}

export function Tbl({ head, rows, id, empty }: { head: ReactNode[]; rows: ReactNode[][]; id?: string; empty?: ReactNode }) {
  return (
    <div className="tw" id={id}>
      <table>
        <thead>
          <tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.length ? (
            rows.map((r, i) => (
              <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
            ))
          ) : (
            <tr>
              <td colSpan={head.length} className="muted" style={{ textAlign: 'center', padding: 18 }}>{empty ?? 'Nothing here yet.'}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Kv({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="kv">
      {items.map(([k, v], i) => (
        <div key={i} style={{ display: 'contents' }}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Friendly empty state with the next step (never a blank table). */
export function Empty({ icon = 'order', title, text, action }: { icon?: IconKey; title: ReactNode; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="eic"><Icon k={icon} size={26} /></span>
      <b>{title}</b>
      {text && <span>{text}</span>}
      {action}
    </div>
  );
}

/** "Needs you today" row: stripe, avatar, text, one button. */
export function TodoRow({ s, avatar, avatarBg, title, sub, href, button, extra }: { s: Status; avatar: ReactNode; avatarBg: string; title: ReactNode; sub?: ReactNode; href: string; button: string; extra?: ReactNode }) {
  return (
    <div className={`todo-row ${s}`}>
      <span className="stripe" />
      <span className="avatar" style={{ background: avatarBg }}>{avatar}</span>
      <span style={{ minWidth: 0 }}>
        <span className="t">{title}</span>
        {sub && (<><br /><span className="w">{sub}</span></>)}
      </span>
      <span className="act">
        <Link className="secondary" href={href}>{button}</Link>
        {extra}
      </span>
    </div>
  );
}

/** Module button (big icon + label). */
export function Mod({ href, icon, children }: { href: string; icon: IconKey; children: ReactNode }) {
  return (
    <Link className="mod" href={href}>
      <span className="ic"><Icon k={icon} size={22} /></span>
      {children}
    </Link>
  );
}

/** Collapsible management section. */
export function Sec({ n, title, children, open }: { n: number; title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="msec" open={open}>
      <summary><span>{n}. {title}</span></summary>
      <div>{children}</div>
    </details>
  );
}
