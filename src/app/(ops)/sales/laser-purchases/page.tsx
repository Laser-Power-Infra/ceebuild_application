import Link from 'next/link';
import { pageRequires } from '@/lib/useCanEdit';
import { Screen, PageHead, Card, Tile, Chip, RuleTag } from '@/components/hub/ui';
import { FilterHead } from '@/components/hub/FilterHead';
import { filterHref } from '@/lib/ui/drillFilter';
import {
  LASER_PURCHASE_FILE,
  LASER_PURCHASE_HREF,
  LASER_PURCHASE_MIGRATION,
  LASER_PURCHASE_SOURCE,
  colLabel,
  fmtCell,
  fmtCr,
  fmtValue,
  fmtLakhOfCr,
  orderValueCol,
  tabsInOrder,
  tileValueCols,
  type Cell,
} from '@/lib/legacy/laserPurchase';
import { lpAggregate, lpBlocks, lpRows, lpSnapshots, type LpFilter, type LpRow, type LpTabMeta } from '@/modules/legacy/server/laserPurchase';
import { laserSyncStatus, type LaserSyncStatus } from '@/modules/legacy/server/laserPurchaseSync';
import { LASER_PURCHASE_SYNC_MIGRATION, noAccessText, shareWith } from '@/lib/legacy/laserPurchaseSync';
import { LaserSyncButton } from '@/modules/legacy/ui/LaserSyncButton';
import { grnCheck, priceGap } from '@/modules/legacy/server/laserPriceGap';
import { GrnCheckView, PriceGapView } from '@/modules/legacy/ui/LaserGapViews';
import { GAP_CATS, GRN_VERDICT_LABEL, type GapCat, type GrnVerdict } from '@/lib/legacy/laserPriceGap';

export const metadata = { title: 'Project purchase history (Laser) · Ceebuild' };
export const dynamic = 'force-dynamic';

type SP = Promise<Record<string, string | string[] | undefined>>;
const PAGE_ROWS = 300;
const ANCHOR = 'lp-rows';
const dmy = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '–');
const n = (x: number) => x.toLocaleString('en-IN');
const field = 'rounded border border-slate-300 px-2 py-1 text-xs';
/** dd-mm-yyyy hh:mm in IST. */
const dmyhm = (iso: string) => {
  const d = new Date(new Date(iso).getTime() + 5.5 * 3600_000).toISOString();
  return `${dmy(d.slice(0, 10))} ${d.slice(11, 16)}`;
};

/**
 * Google Sheet connection (rule 245, Puja 11-12-2026 "connect the gsheet directly"): the sheet, the last sync and its
 * result, Sync now (Admin); no access = which Google account must get Viewer access on the sheet (address only).
 */
function SheetSync({ s, admin }: { s: LaserSyncStatus | null; admin: boolean }) {
  if (!s) return null;
  if (!s.ready)
    return <p className="mb-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">Google Sheet connection not set up yet – apply migration {LASER_PURCHASE_SYNC_MIGRATION} (set up by the app on its next start).</p>;
  const name = s.title ?? (s.sheetId ? `sheet ${s.sheetId}` : '–');
  const tone = s.kind === 'loaded' || s.kind === 'no-change' ? 'text-emerald-700' : s.kind ? 'text-rose-700' : 'text-slate-500';
  const result = s.lastText ? (s.lastText.length > 240 ? `${s.lastText.slice(0, 239)}…` : s.lastText) : null;
  const who = shareWith(s.accounts);
  return (
    <div className="mb-2 flex flex-col gap-1 text-xs">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
        <span>
          Connected to Google Sheet{' '}
          {s.sheetHref ? (
            <a href={s.sheetHref} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 underline">
              “{name}”
            </a>
          ) : (
            <b>“{name}”</b>
          )}{' '}
          – {s.lastRunAt ? <>last synced {dmyhm(s.lastRunAt)}</> : 'not synced yet'}
          {result && (
            <span className={tone} title={s.lastText ?? undefined}>
              {' '}
              ({result})
            </span>
          )}
          <span className="text-slate-500"> · {s.enabled ? `daily ${s.schedule === '0 7 * * *' ? '07:00 IST' : `(${s.schedule ?? '–'}, IST)`}` : 'daily sync switched off (Admin › Scheduler)'}</span>
        </span>
        {admin && s.sheetId && <LaserSyncButton />}
      </div>
      {s.sheetProblem && <p className="rounded bg-rose-50 px-2 py-1 text-rose-800">{s.sheetProblem}</p>}
      {s.kind === 'no-access' && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
          {who.length ? (
            <>
              <b>The app cannot open the sheet.</b> Give <b>Viewer</b> access on the sheet to {who.length > 1 ? 'one of these Google accounts' : 'this Google account'}:
              <ul className="my-1 list-disc pl-5">
                {who.map((w) => (
                  <li key={w} className="font-mono">
                    {w}
                  </li>
                ))}
              </ul>
              How: open the sheet › Share › type the address › Viewer › Send (no need to notify) › then press Sync now here. If the sheet&apos;s owner allows sharing only inside its own organisation, the owner has to allow this address.
            </>
          ) : (
            noAccessText(s.accounts)
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Sales › Project purchase history (Laser) – rule 245 (Puja 11-12-2026). Laser Power & Infra's Power BI report
 * "Project Purchase Execution Tracking" (its purchase orders to vendors) loaded as-is per snapshot; one inner tab per
 * sheet table, each filterable, with the sheet's own column names; value columns in Rs crore as exported. A VRNO that is
 * a Ceebuild order (exactly one app order by PO no. / order ref alias) links to it. Tiles filter the list below
 * (list total = tile). Admin / Management only (values, party names).
 */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const role = await pageRequires('management.open');
  const raw = await searchParams;
  const get = (k: string) => (typeof raw[k] === 'string' ? (raw[k] as string).trim() : '');
  const [{ ready, snapshots }, sync] = await Promise.all([
    lpSnapshots().catch((e) => {
      console.error('[laser purchases]', e);
      return { ready: false, snapshots: [] };
    }),
    laserSyncStatus().catch((e) => {
      console.error('[laser purchases] sync status', e);
      return null;
    }),
  ]);
  const syncBox = <SheetSync s={sync} admin={role === 'Admin'} />;
  const snap = snapshots.find((s) => String(s.id) === get('snap')) ?? snapshots[0] ?? null;
  const tabs = snap ? tabsInOrder(snap.tabs) : [];
  const [tab, meta] = tabs.find(([k]) => k === get('t')) ?? tabs[0] ?? [null, undefined];
  const base = (extra: Record<string, string | number | null | undefined> = {}, anchor: string | null = ANCHOR) =>
    filterHref(LASER_PURCHASE_HREF, { snap: snap && snap !== snapshots[0] ? snap.id : null, t: tab, ...extra }, anchor);

  const filter: LpFilter = { q: get('q') || null, po: get('po') || null, item: get('item') || null, party: get('party') || null, block: get('block') || null, f: get('f') || null };
  const searching = !!(filter.q || filter.po || filter.item || filter.party || filter.block);
  const page = Math.max(0, Number(get('p')) || 0);

  const sourceLine = (
    <p className="mb-2 text-xs text-slate-600">
      Source: Google Sheet “{LASER_PURCHASE_SOURCE}” = Laser Power &amp; Infra&apos;s Power BI report PROJECT PURCHASE EXECUTION TRACKING – Laser&apos;s purchase orders to its vendors; Ceebuild&apos;s own orders are Laser POs with the same nos. (e.g. OZ26826-003, N926Y-00023). Read directly from the Google Sheet (daily + Sync now) and kept as dated snapshots, as-is (alternate: or n8n), never edited here; values in Rs crore as exported (0.0015 Cr = Rs 0.15 L = Rs 15,000). <RuleTag n={245} /> <RuleTag n={63} />
    </p>
  );
  if (!ready || !snap || !tab || !meta) {
    return (
      <Screen>
        <PageHead eyebrow="Sales" title="Project purchase history (Laser)" />
        {sourceLine}
        {syncBox}
        <div className="tiles">
          <Tile label="POs" value="–" src="not loaded" />
          <Tile label="Ceebuild orders" value="–" src="not loaded" />
        </div>
        <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {!ready
            ? `Not loaded – migration ${LASER_PURCHASE_MIGRATION} is not applied yet (set up by the app on its next start). Figures show “–”, never 0.`
            : `No snapshot loaded yet – Sync now (Admin) reads the Google Sheet (or wait for the daily sync).`}
        </p>
      </Screen>
    );
  }

  // Rule 63 (Puja 21-12-2026): price gap + GRN check as sub-tabs of this page (?view=gap / ?view=grn), not new pages.
  const view = get('view') === 'gap' || get('view') === 'grn' ? get('view') : null;
  const snapParam = snap === snapshots[0] ? null : snap.id;
  const tabRow = (
    <div className="mb-3 flex flex-wrap gap-1 text-xs">
      {(
        [
          ['gap', 'Price gap – target items'],
          ['grn', 'GRN check – Ceebuild POs'],
        ] as const
      ).map(([k, label]) => (
        <Link key={k} href={filterHref(LASER_PURCHASE_HREF, { snap: snapParam, view: k })} className={`rounded-full border px-3 py-1 ${view === k ? 'border-emerald-700 bg-emerald-600 font-semibold text-white' : 'border-emerald-300 bg-emerald-50 text-emerald-800'}`}>
          {label}
        </Link>
      ))}
      <span className="mx-1 self-center text-slate-300">|</span>
      {tabs.map(([k, m]) => (
        <Link key={k} href={filterHref(LASER_PURCHASE_HREF, { snap: snapParam, t: k })} className={`rounded-full border px-3 py-1 ${!view && k === tab ? 'border-blue-700 bg-blue-600 font-semibold text-white' : 'border-slate-300 bg-white text-slate-700'}`} title={m.sheet}>
          {m.label} · {n(snap.rowCounts[k] ?? m.rows)}
        </Link>
      ))}
    </div>
  );
  if (view) {
    const cat = (GAP_CATS.find((c) => c.key === get('cat'))?.key ?? null) as GapCat | null;
    const who = get('who') === 'ceebuild' || get('who') === 'all' ? (get('who') as 'ceebuild' | 'all') : 'market';
    const v = (get('v') in GRN_VERDICT_LABEL ? get('v') : null) as GrnVerdict | null;
    const body =
      view === 'gap' ? (
        <PriceGapView d={await priceGap(snap.id)} snap={snapParam} asOf={snap.snapshotDate} cat={cat} who={who} />
      ) : (
        <GrnCheckView d={await grnCheck(snap.id)} snap={snapParam} asOf={snap.snapshotDate} v={v} />
      );
    return (
      <Screen>
        <PageHead eyebrow="Sales" title="Project purchase history (Laser)" />
        {sourceLine}
        {syncBox}
        <p className="mb-2 text-xs text-slate-600">
          Snapshot {dmy(snap.snapshotDate)} · loaded {dmy(snap.loadedAt.slice(0, 10))} by {snap.loadedBy ?? '–'}
        </p>
        {tabRow}
        {body}
      </Screen>
    );
  }

  const fields = meta.fields ?? {};
  const isRaw = !!meta.raw;
  const valueCol = filter.f?.startsWith('v:') ? meta.cols.find((c) => c.value && c.letter === filter.f!.slice(2)) ?? null : null;
  const [all, list, rows, blocks] = await Promise.all([
    lpAggregate(snap.id, tab, meta),
    lpAggregate(snap.id, tab, meta, filter),
    lpRows(snap.id, tab, meta, filter, page * PAGE_ROWS, PAGE_ROWS),
    isRaw ? lpBlocks(snap.id, tab) : Promise.resolve([] as { block: string; n: number }[]),
  ]);
  const ov = orderValueCol(meta.cols);
  const valueTiles = tileValueCols(meta.cols);
  const hasPo = fields.vrno !== undefined;

  // Heading of the list: the tile it was opened from (or the whole tab), its figure, rows, filter; list = tile check
  // (shown without a search – a search narrows the list on purpose).
  const tileName = filter.f === 'ceebuild' ? 'Ceebuild orders' : valueCol ? colLabel(valueCol) : hasPo ? 'POs' : 'Rows';
  const tileFigure = filter.f === 'ceebuild' ? `${n(all.mappedPos)} POs` : valueCol ? fmtValue(all.sums[valueCol.letter], valueCol.unit) : hasPo ? `${n(all.pos)} POs` : null;
  const check = searching
    ? null
    : filter.f === 'ceebuild'
      ? { tile: all.mappedPos, list: list.mappedPos }
      : valueCol
        ? { tile: all.sums[valueCol.letter] ?? 0, list: list.sums[valueCol.letter] ?? 0, tol: 1e-6, fmt: (x: number) => fmtValue(x, valueCol.unit) }
        : hasPo
          ? { tile: all.pos, list: list.pos }
          : { tile: all.rows, list: list.rows };
  const filterWords = [
    filter.f === 'ceebuild' ? 'rows of POs that are Ceebuild orders' : valueCol ? `rows with a value in ${valueCol.name}` : `all rows of ${meta.sheet}`,
    filter.q ? `text “${filter.q}”` : null,
    filter.po ? `PO no. “${filter.po}”` : null,
    filter.item ? `item “${filter.item}”` : null,
    filter.party ? `party “${filter.party}”` : null,
    filter.block ? `block “${filter.block}”` : null,
    searching ? 'search on – list total = tile only without it' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  // Columns of the table: the header columns; raw tabs = the column letters used by the rows shown.
  const cols = isRaw
    ? [...new Set(rows.flatMap((r) => Object.keys(r.data)))]
        .sort((a, b) => a.length - b.length || a.localeCompare(b))
        .map((letter) => ({ letter, name: '', value: false as boolean | undefined, unit: null as LpTabMeta['cols'][number]['unit'] }))
    : meta.cols;
  const vrnoLetter = hasPo ? meta.cols[fields.vrno!]?.letter : null;
  // Cells of a row by column letter (header tabs store "<letter>:<header>", raw tabs the letter).
  const byLetter = (r: LpRow) => new Map<string, Cell>(Object.entries(r.data).map(([k, v]) => [k.split(':')[0], v]));
  const pages = Math.ceil(list.rows / PAGE_ROWS);

  return (
    <Screen>
      <PageHead eyebrow="Sales" title="Project purchase history (Laser)" />
      {sourceLine}
      {syncBox}

      {/* Snapshots: latest = default; older ones stay. */}
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-600">Snapshot:</span>
        {snapshots.map((s, i) => (
          <Link key={s.id} href={filterHref(LASER_PURCHASE_HREF, { snap: i === 0 ? null : s.id, t: tab })} className={`rounded-full border px-3 py-1 ${s.id === snap.id ? 'border-slate-900 font-bold' : 'border-slate-300'}`}>
            {dmy(s.snapshotDate)}
            {i === 0 ? ' (latest)' : ''} · {n(Object.values(s.rowCounts).reduce((t, x) => t + Number(x || 0), 0))} rows · {s.source === 'N8N' ? 'n8n' : s.source === 'GSHEET' ? 'Google Sheet' : 'file'}
          </Link>
        ))}
      </div>
      <p className="mb-2 text-xs text-slate-600">
        Snapshot {dmy(snap.snapshotDate)} · loaded {dmy(snap.loadedAt.slice(0, 10))} by {snap.loadedBy ?? '–'}
        {snap.fileName ? ` · file “${snap.fileName}”` : ''} · {snap.sourceTitle}
      </p>
      {snap.note && <p className="mb-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">{snap.note}</p>}

      {/* Inner tabs = the sheet's tables, after the rule 63 views. */}
      {tabRow}

      {/* Summary strip of the tab: each tile filters the list below (list total = tile). */}
      <div className="tiles">
        <Tile label="Rows" value={n(all.rows)} href={base()} src={meta.sheet} info={`Rows of “${meta.sheet}” in this snapshot (sheet rows; empty rows not stored).`} asOf={snap.snapshotDate} />
        {hasPo && <Tile label="POs" value={n(all.pos)} href={base()} src={`${meta.sheet} › VRNO`} info="Distinct Laser PO nos. (VRNO, compared without spaces / symbols) in this tab." asOf={snap.snapshotDate} />}
        {fields.itemCode !== undefined && <Tile label="Items" value={n(all.items)} href={base()} src={`${meta.sheet} › ${meta.cols[fields.itemCode]?.name}`} info="Distinct item codes in this tab." asOf={snap.snapshotDate} />}
        {fields.party !== undefined && <Tile label="Parties" value={n(all.parties)} href={base()} src={`${meta.sheet} › ${meta.cols[fields.party]?.name}`} info="Distinct party names in this tab." asOf={snap.snapshotDate} />}
        {valueTiles.map((c) => (
          <Tile key={c.letter} label={colLabel(c)} value={fmtValue(all.sums[c.letter], c.unit ?? null)} href={base({ f: `v:${c.letter}` })} src={`${meta.sheet} › column ${c.letter}`} info={`Sum of “${c.name}” over the rows of this tab, as exported (${c.unit}). ${c.unit === 'Rs Cr' ? fmtLakhOfCr(all.sums[c.letter]) : ''}`} asOf={snap.snapshotDate} />
        ))}
        {hasPo && (
          <Tile
            label="Ceebuild orders"
            value={`${n(all.mappedPos)} POs`}
            href={base({ f: 'ceebuild' })}
            src="PO no. / order ref alias = one app order"
            info={`Laser POs that are Ceebuild orders: exactly one app order with this PO no. (or a saved order ref alias). ${ov ? `${ov.name}: ${fmtCr(all.mappedSums[ov.letter])} over ${n(all.mappedRows)} rows.` : ''} Several orders fitting = not mapped (never guessed).`}
            asOf={snap.snapshotDate}
          >
            {ov && <span className="text-[10px] text-slate-500">{fmtCr(all.mappedSums[ov.letter])}</span>}
          </Tile>
        )}
      </div>

      {meta.headerNotes?.length ? <p className="mt-2 text-xs text-slate-500">Header: {meta.headerNotes.join(' · ')}</p> : null}

      {/* Filters (GET, in the URL). */}
      <form method="get" action={LASER_PURCHASE_HREF} className="mt-3 flex flex-wrap items-end gap-2">
        {snap !== snapshots[0] && <input type="hidden" name="snap" value={snap.id} />}
        <input type="hidden" name="t" value={tab} />
        {filter.f && <input type="hidden" name="f" value={filter.f} />}
        <input name="q" defaultValue={filter.q ?? ''} placeholder="Search any cell" className={`${field} w-48`} />
        {hasPo && <input name="po" defaultValue={filter.po ?? ''} placeholder="PO no. (VRNO)" className={`${field} w-36`} />}
        {(fields.itemCode !== undefined || fields.itemName !== undefined) && <input name="item" defaultValue={filter.item ?? ''} placeholder="Item code / name" className={`${field} w-40`} />}
        {fields.party !== undefined && <input name="party" defaultValue={filter.party ?? ''} placeholder="Party" className={`${field} w-40`} />}
        {isRaw && blocks.length > 0 && (
          <select name="block" defaultValue={filter.block ?? ''} className={`${field} max-w-xs`}>
            <option value="">All blocks ({blocks.length})</option>
            {blocks.map((b) => (
              <option key={b.block} value={b.block}>
                {b.block} ({b.n})
              </option>
            ))}
          </select>
        )}
        <button className="rounded bg-blue-600 px-3 py-1 text-xs font-semibold text-white">Filter</button>
        <Link href={base({}, null)} className="text-xs text-blue-700 underline">
          Clear
        </Link>
      </form>

      <div className="mt-3">
        <FilterHead
          id={ANCHOR}
          back={base({}, null)}
          tile={tileName}
          figure={tileFigure}
          n={list.rows}
          noun={['row', 'rows']}
          filter={filterWords}
          check={check}
          why0={`no row of “${meta.sheet}” in snapshot ${dmy(snap.snapshotDate)} matches${searching ? ' the search' : ''}.`}
        />
      </div>

      <Card title={`${meta.label} – ${meta.sheet}`} style={{ marginTop: 8 }}>
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="bg-slate-50 text-left">
                <th className="px-2 py-1 font-semibold text-slate-600">Row</th>
                {isRaw && <th className="px-2 py-1 font-semibold text-slate-600">Block</th>}
                {cols.map((c) => (
                  <th key={c.letter} className={`whitespace-nowrap px-2 py-1 font-semibold text-slate-700 ${c.value ? 'text-right' : ''}`} title={`Column ${c.letter}`}>
                    {isRaw ? c.letter : colLabel(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const title = isRaw && r.mapBasis === 'Block title';
                const cells = byLetter(r);
                return (
                  <tr key={r.id} className={title ? 'bg-slate-100 font-semibold' : ''}>
                    <td className="px-2 py-1 text-slate-400">{r.rowNo}</td>
                    {isRaw && <td className="max-w-[220px] truncate px-2 py-1 text-slate-500">{r.block ?? '–'}</td>}
                    {cols.map((c) => {
                      const v = cells.get(c.letter);
                      if (!isRaw && c.letter === vrnoLetter && v !== undefined && v !== null)
                        return (
                          <td key={c.letter} className="whitespace-nowrap px-2 py-1">
                            {r.orderId ? (
                              <span className="flex items-center gap-1">
                                <Link className="lnk font-semibold" href={`/orders/${r.orderId}`} title={r.mapBasis ?? ''}>
                                  {String(v)}
                                </Link>
                                <Chip s="green" title={`${r.mapBasis ?? ''} – app PO ${r.orderPo ?? r.orderId}`}>Ceebuild order</Chip>
                              </span>
                            ) : (
                              <span>
                                {String(v)} <span className="text-[10px] text-slate-400" title={r.mapBasis ?? ''}>{r.mapBasis?.startsWith('Not mapped') ? 'not mapped – several orders fit' : 'not a Ceebuild order'}</span>
                              </span>
                            )}
                          </td>
                        );
                      return (
                        <td key={c.letter} className={`whitespace-nowrap px-2 py-1 text-slate-700 ${typeof v === 'number' ? 'text-right tabular-nums' : ''}`} title={c.unit === 'Rs Cr' && typeof v === 'number' ? fmtLakhOfCr(v) : undefined}>
                          {fmtCell(v, c.unit)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
            {!isRaw && meta.cols.some((c) => c.value) && list.rows > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold">
                  <td className="px-2 py-1">Total</td>
                  {cols.map((c) => (
                    <td key={c.letter} className="whitespace-nowrap px-2 py-1 text-right tabular-nums" title={c.unit === 'Rs Cr' ? fmtLakhOfCr(list.sums[c.letter]) : undefined}>
                      {c.value ? fmtCell(list.sums[c.letter] ?? null, c.unit) : c.letter === vrnoLetter ? `${n(list.pos)} POs` : ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {!rows.length && <p className="px-2 py-3 text-xs text-slate-500">No row.</p>}
        {pages > 1 && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-600">
              Rows {n(page * PAGE_ROWS + 1)}–{n(Math.min(list.rows, (page + 1) * PAGE_ROWS))} of {n(list.rows)} (total line = all {n(list.rows)} rows)
            </span>
            {page > 0 && (
              <Link className="lnk" href={base({ ...filter, f: filter.f, p: page - 1 || null })}>
                ← Previous
              </Link>
            )}
            {page + 1 < pages && (
              <Link className="lnk" href={base({ ...filter, f: filter.f, p: page + 1 })}>
                Next →
              </Link>
            )}
          </div>
        )}
      </Card>
      <p className="mt-2 text-xs text-slate-500">
        Columns carry the sheet&apos;s own names (a name used twice – e.g. NET ORD QTY in PO detail – stays apart by its column, hover the heading for the letter). “Ceebuild order” = exactly one app order with that PO no. or a saved order ref alias, mapped when the snapshot was loaded; several orders fitting are left unmapped, never guessed. Rule 63: “Price gap – target items” and “GRN check – Ceebuild POs” above.
      </p>
    </Screen>
  );
}
