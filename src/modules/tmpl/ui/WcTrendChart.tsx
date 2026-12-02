/**
 * MGT-01 "Working capital days (6-month trend)": debtor / creditor / net days per month as a small line
 * chart (inline SVG, no library). Months without a month-end snapshot are gaps, never estimated.
 */
export interface WcPointView {
  month: string;
  debtorDays: number | null;
  creditorDays: number | null;
  netDays: number | null;
}

const SERIES: { key: keyof Omit<WcPointView, 'month'>; label: string; color: string }[] = [
  { key: 'debtorDays', label: 'Debtor days', color: '#2563eb' },
  { key: 'creditorDays', label: 'Creditor days', color: '#d97706' },
  { key: 'netDays', label: 'Net days', color: '#0f766e' },
];

export function WcTrendChart({ points }: { points: WcPointView[] }) {
  const W = 560;
  const H = 180;
  const P = { l: 36, r: 10, t: 10, b: 28 };
  const vals = points.flatMap((p) => SERIES.map((s) => p[s.key])).filter((v): v is number => v !== null);
  const has = vals.length > 0;
  const max = has ? Math.max(10, ...vals) : 10;
  const min = has ? Math.min(0, ...vals) : 0;
  const x = (i: number) => P.l + (points.length <= 1 ? 0 : (i * (W - P.l - P.r)) / (points.length - 1));
  const y = (v: number) => P.t + ((max - v) * (H - P.t - P.b)) / (max - min || 1);
  const ticks = [min, (min + max) / 2, max].map((v) => Math.round(v));
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">Working capital days – 6-month trend</h2>
        <div className="flex gap-3 text-[11px] text-slate-700">
          {SERIES.map((s) => (
            <span key={s.key} className="flex items-center gap-1">
              <span className="inline-block h-0.5 w-4" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      </div>
      {!has ? (
        <p className="text-xs text-slate-600">– No month-end receivable / payable snapshot yet (Tally T10 / T11 with T01 / T05). The app stores one per month from the daily &quot;wc-snapshot&quot; job; the trend fills month by month.</p>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full max-w-2xl" role="img" aria-label="Working capital days, last 6 months">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke="#e2e8f0" />
              <text x={P.l - 4} y={y(t) + 3} fontSize="9" textAnchor="end" fill="#64748b">{t}</text>
            </g>
          ))}
          {points.map((p, i) => (
            <text key={p.month} x={x(i)} y={H - 10} fontSize="9" textAnchor="middle" fill="#64748b">{p.month}</text>
          ))}
          {SERIES.map((s) => {
            const segs: string[] = [];
            let cur = '';
            points.forEach((p, i) => {
              const v = p[s.key];
              if (v === null) {
                if (cur) segs.push(cur);
                cur = '';
              } else cur += `${cur ? 'L' : 'M'}${x(i)},${y(v)}`;
            });
            if (cur) segs.push(cur);
            return (
              <g key={s.key}>
                {segs.map((d) => <path key={d} d={d} fill="none" stroke={s.color} strokeWidth="2" />)}
                {points.map((p, i) => (p[s.key] === null ? null : <circle key={p.month} cx={x(i)} cy={y(p[s.key] as number)} r="2.5" fill={s.color}><title>{`${s.label} ${p.month}: ${p[s.key]}`}</title></circle>))}
              </g>
            );
          })}
        </svg>
      )}
    </section>
  );
}

/** Rows of the MIS table "Working capital days – 6 months" (formatted strings) back to numbers. */
export function wcPointsFromTable(rows: string[][]): WcPointView[] {
  const n = (s: string | undefined) => {
    if (s === undefined || s === '–' || s === '') return null;
    const v = Number(String(s).replace(/,/g, ''));
    return Number.isFinite(v) ? v : null;
  };
  return rows.map((r) => ({ month: String(r[0]), debtorDays: n(r[1]), creditorDays: n(r[2]), netDays: n(r[3]) }));
}
