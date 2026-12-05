'use client';

import Link from 'next/link';
import { fmtKg, fmtLakh, fmtMt, TONE_TILE, type TileDef } from '@/lib/ui/templateF';
import { MINI_LABEL, MINI_ROW, MINI_TILE, MINI_VALUE, miniTitle } from '@/lib/ui/miniTile';

/**
 * Tile of Puja's templates (common_ui.tile) as a 1 cm mini tile (Puja 05-12-2026, src/lib/ui/miniTile.ts):
 * label + the main figure (kg, else the count); MT, Rs lakh (money roles only), count and sub-text are in the hover
 * title. Click = filter the list below (onClick) or open a link (href). Tiles wrap on tablet / phone.
 */
export function TemplateTile({ tile, money, active, onClick, href }: { tile: TileDef; money: boolean; active?: boolean; onClick?: () => void; href?: string; small?: boolean }) {
  const hasKg = tile.kg !== undefined && tile.kg !== null;
  const hasCount = tile.count !== undefined && tile.count !== null;
  const main = hasKg ? fmtKg(tile.kg!) : hasCount ? `${tile.count!.toLocaleString('en-IN')}` : '–';
  const title = miniTitle(
    tile.label,
    hasKg && `${fmtKg(tile.kg!)} (${fmtMt(tile.kg!)})`,
    money && tile.rs !== undefined && tile.rs !== null && fmtLakh(tile.rs),
    hasCount && `${tile.count!.toLocaleString('en-IN')}${tile.countLabel ? ` ${tile.countLabel}` : ''}`,
    typeof tile.sub === 'string' ? tile.sub : null,
  );
  const cls = `${MINI_TILE} transition ${active ? 'border-blue-600 bg-blue-100 outline outline-2 outline-offset-1 outline-blue-600' : `${TONE_TILE[tile.tone ?? 'neutral']} hover:border-blue-600`}`;
  const body = (
    <>
      <span className={MINI_LABEL}>{tile.label}</span>
      <span className={`${MINI_VALUE} text-cb-fg`}>{main}</span>
    </>
  );
  if (href)
    return (
      <Link href={href} className={cls} title={title}>
        {body}
      </Link>
    );
  return (
    <button type="button" onClick={onClick} disabled={!onClick} className={`${cls} disabled:cursor-default`} title={title}>
      {body}
    </button>
  );
}

/** A wrapping row of mini tiles; `active` is the selected tile key; clicking the active tile again clears it. */
export function TemplateTiles({ tiles, money, active, onSelect, hrefFor, small }: { tiles: TileDef[]; money: boolean; active?: string | null; onSelect?: (key: string | null) => void; hrefFor?: Record<string, string>; small?: boolean }) {
  return (
    <div className={MINI_ROW}>
      {tiles.map((t) => (
        <TemplateTile
          key={t.key}
          tile={t}
          money={money}
          small={small}
          active={active === t.key}
          href={hrefFor?.[t.key]}
          onClick={onSelect ? () => onSelect(active === t.key ? null : t.key) : undefined}
        />
      ))}
    </div>
  );
}
