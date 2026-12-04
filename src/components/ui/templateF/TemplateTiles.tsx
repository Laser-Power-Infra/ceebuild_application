'use client';

import Link from 'next/link';
import { fmtKg, fmtLakh, fmtMt, TONE_TILE, type TileDef } from '@/lib/ui/templateF';

/**
 * Tile of Puja's templates (common_ui.tile): label + kg / MT + Rs lakh (money roles only) + count.
 * Click = filter the list below (onClick) or open a link (href). Tiles wrap on tablet / phone.
 */
export function TemplateTile({ tile, money, active, onClick, href, small }: { tile: TileDef; money: boolean; active?: boolean; onClick?: () => void; href?: string; small?: boolean }) {
  const cls = `flex ${small ? 'min-w-[130px]' : 'min-w-[150px]'} flex-1 basis-[140px] flex-col items-start gap-1 rounded-[14px] border px-[14px] pb-[10px] pt-[14px] text-left shadow-cb transition sm:flex-none ${
    active ? 'border-blue-600 bg-blue-100 outline outline-[3px] outline-offset-2 outline-blue-600' : `${TONE_TILE[tile.tone ?? 'neutral']} hover:border-blue-600`
  }`;
  const body = (
    <>
      <span className="text-[0.78rem] font-semibold tracking-[.02em] text-cb-muted">{tile.label}</span>
      {tile.kg !== undefined && tile.kg !== null && (
        <span className={`${small ? 'text-lg' : 'text-[clamp(1.35rem,2.2vw,1.8rem)]'} font-head font-extrabold leading-tight tabular-nums text-cb-fg`}>
          {fmtKg(tile.kg)} <span className="text-xs font-semibold text-slate-500">· {fmtMt(tile.kg)}</span>
        </span>
      )}
      {money && tile.rs !== undefined && tile.rs !== null && <span className="text-xs font-semibold text-slate-700">{fmtLakh(tile.rs)}</span>}
      {tile.count !== undefined && tile.count !== null && (
        <span className={tile.kg === undefined || tile.kg === null ? `${small ? 'text-lg' : 'text-[clamp(1.6rem,2.6vw,2.1rem)]'} font-head font-extrabold leading-tight tabular-nums text-cb-fg` : 'text-[11px] text-slate-600'}>
          {tile.count.toLocaleString('en-IN')}
          {tile.countLabel ? ` ${tile.countLabel}` : ''}
        </span>
      )}
      {tile.sub && <span className="text-[11px] text-slate-500">{tile.sub}</span>}
    </>
  );
  if (href)
    return (
      <Link href={href} className={cls}>
        {body}
      </Link>
    );
  return (
    <button type="button" onClick={onClick} disabled={!onClick} className={`${cls} disabled:cursor-default`}>
      {body}
    </button>
  );
}

/** A wrapping row of tiles; `active` is the selected tile key; clicking the active tile again clears it. */
export function TemplateTiles({ tiles, money, active, onSelect, hrefFor, small }: { tiles: TileDef[]; money: boolean; active?: string | null; onSelect?: (key: string | null) => void; hrefFor?: Record<string, string>; small?: boolean }) {
  return (
    <div className="flex flex-wrap gap-2">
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
