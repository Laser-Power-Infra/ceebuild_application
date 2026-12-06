/**
 * The ONE shared tile + drill-down list of the app (Puja 06-12-2026 tile rule). Server-safe.
 *
 *  - <DrillTile drill="/drill/receivable?from=/home" …/> : the hub tile ("i" toggle, "as of"), always a link to its list;
 *    `drill={null}` = no list yet (listed on Admin → Tiles without a list).
 *  - <DrillHead list={…} from="/home" /> : Back + "Tile · figure · N rows · filter" + basis / data date / total check.
 *  - <DrillListView list={…} from="/home" money /> : DrillHead + the rows (each opens its record) + the total row.
 *
 * A new tile: add a source to src/modules/drill/server/sources.ts (rows + value per row) and point the tile at
 * drillHref('<key>', '<this page>'). The list total then equals the tile because both come from the same rows.
 */
import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { Tile } from './ui';
import { BackButton } from './BackButton';
import { cellText, ddmmyyyy, drillFigure, drillHeading, listTotal, totalMatches, whyZeroLine, type DrillList } from '@/lib/ui/drill';

type TileProps = ComponentProps<typeof Tile>;

/** Shared tile: `drill` is the list it opens (a 0 tile still opens); null = not drillable yet. */
export function DrillTile({ drill, ...p }: Omit<TileProps, 'href'> & { drill: string | null }) {
  return <Tile {...p} href={drill ?? undefined} />;
}

export function DrillHead({ list, from, right }: { list: DrillList; from: string; right?: ReactNode }) {
  const chk = totalMatches(list);
  const empty = !list.notLoaded && list.rows.length === 0;
  return (
    <div className="page-head" style={{ display: 'block' }} id="drill-head">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
        <BackButton fallback={from} />
        {right}
      </div>
      <h1 style={{ marginTop: 6 }}>{list.notLoaded ? `${list.tile} · – · ${list.filter}` : drillHeading(list)}</h1>
      <p className="small muted" style={{ marginTop: 4 }}>
        {list.basis}
        {list.asOf ? ` · data as of ${ddmmyyyy(list.asOf)}` : ''}
      </p>
      {list.notLoaded && <p className="small" style={{ color: 'var(--bad)', marginTop: 4 }}>Not loaded: {list.notLoaded}. The tile shows “–”, never 0.</p>}
      {empty && <p className="small" style={{ color: 'var(--warn)', marginTop: 4 }} id="drill-why-zero">{whyZeroLine(list)}</p>}
      {!list.notLoaded && chk.tile !== null && (
        <p className="small" style={{ marginTop: 4, color: chk.ok ? 'var(--ok)' : 'var(--bad)', fontWeight: chk.ok ? 400 : 600 }} id="drill-check">
          List total = tile {chk.ok ? '✓' : `✗ – list ${drillFigure(chk.list, list.unit)} vs tile ${drillFigure(chk.tile, list.unit)}`}
        </p>
      )}
      {list.notes?.map((n, i) => (
        <p key={i} className="small muted" style={{ marginTop: 4 }}>{n}</p>
      ))}
    </div>
  );
}

export function DrillListView({ list, from, money }: { list: DrillList; from: string; money: boolean }) {
  const cols = list.cols.filter((c) => money || !c.money);
  const num = (k: string | undefined) => k === 'num' || k === 'inr' || k === 'mt';
  const total = listTotal(list.rows);
  return (
    <>
      <DrillHead list={list} from={from} />
      {!list.notLoaded && (
        <div className="tw" id="drill-list">
          <table>
            <thead>
              <tr>{cols.map((c) => <th key={c.key} style={num(c.kind) ? { textAlign: 'right' } : undefined}>{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {list.rows.length ? (
                list.rows.map((r, i) => (
                  <tr key={i} style={r.tone === 'red' ? { background: 'var(--bad-soft, #fff1f2)' } : r.tone === 'amber' ? { background: 'var(--warn-soft, #fffbeb)' } : undefined}>
                    {cols.map((c, j) => {
                      const t = cellText(r.cells[c.key] ?? null, c.kind);
                      return (
                        <td key={c.key} style={num(c.kind) ? { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } : undefined}>
                          {j === 0 && r.href ? <Link className="lnk" href={r.href}>{t}</Link> : t}
                        </td>
                      );
                    })}
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={cols.length} className="muted" style={{ textAlign: 'center', padding: 18 }}>{whyZeroLine(list)}</td>
                </tr>
              )}
            </tbody>
            {list.rows.length > 0 && (list.unit !== 'inr' || money) && (
              <tfoot>
                <tr>
                  <td colSpan={cols.length} style={{ textAlign: 'right', fontWeight: 700 }}>
                    Total {list.unit === 'count' ? `${list.rows.length} ${list.rows.length === 1 ? list.noun[0] : list.noun[1]}` : drillFigure(total, list.unit)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </>
  );
}
