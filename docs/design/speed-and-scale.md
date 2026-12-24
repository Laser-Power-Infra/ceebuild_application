# Ceebuild speed & scale design (24-12-2026)

## 1. Requirements
- Every page shows something within 1 s and is usable within 3 s; a save finishes within 2 s.
- Works the same at 10x-100x today's data (up to ~1M rows in the big tables) without crash or slowdown.
- Constraints: Next.js 16 + Prisma 7 + PostgreSQL stay; no data ever deleted (Puja's rule); additive migrations only; push to main = live.

## 2. Measured today
- DB 256 MB, 562 tables; biggest: user_activity 85k, lg_row 77k, edit-logs 49k, freight_history 40k rows. Data size is NOT the problem yet.
- Neon (Singapore) round trip ~85 ms from the office; live server 190 -> Neon is much worse (same code: 1.3 s on this PC, 82 s on the server; /api/health without DB 0.2 s).
- Pages fire 200-1,500 queries one after another (N+1 loops): /inspection 1,516, /factory/drawing-validation 1,220, /accounts 791.
- 237 pages, 0 loading.tsx, 2 use Suspense: the user sees nothing until the slowest query ends.
- 2,146 findMany calls, only 144 with a row limit: at 1M rows a full read (~1 KB/row = ~1 GB in Node) runs the server out of memory -> crash.
- 419 interactive transactions: each statement is one round trip, so a save of 20 statements = 20 x latency.
- Users: ~20-40, peak ~2-3 requests/s. Load is small; per-request query count x latency is the cost.

## 3. Target architecture
```
Browser --Cloudflare--> Next.js on 190 --(LAN, ~1 ms)--> PostgreSQL on 190 (or LAN)
                            |                                   ^
                            +-- SWR cache (tiles, 2 min) -------+
                            +-- scheduler jobs -> summary tables (heavy reports precomputed)
Neon = nightly backup / read copy, not on the request path
```

## 4. Rules for all code (enforced)
1. **No query inside a loop.** Load with one `findMany({ where: { id: { in } } })` / one SQL, match in memory (pattern: `vendorResolver`).
2. **Every list is paginated server-side**: default 50 rows, max 500, filter / search / sort in SQL, URL `?page=&q=`.
3. **Every findMany has a `take`** or a WHERE that is bounded by an id / order; totals with SQL `count` / `sum`, never by loading rows.
4. **Every page streams**: a shared `loading.tsx` skeleton; slow sections inside `<Suspense>` so the shell shows at once.
5. **Saves are short**: batch writes (`createMany`, one UPDATE … FROM), no reads inside a transaction that can be done before it; revalidate only the changed page.
6. **Indexes** for every WHERE / ORDER BY column on tables > 10k rows (additive migration, `CREATE INDEX IF NOT EXISTS`).
7. **Guard**: per-request query counter (AsyncLocalStorage around pg); > 50 queries or > 2 s logs `[slow-page] <route> <n> queries <ms>`; a test fails on new `await` + prisma inside `for`.

## 5. Failure / growth
- 1M rows: paginated + indexed queries stay ~ms; memory bounded by page size.
- Append-only logs (user_activity, edit-logs, scheduled_job_runs): indexed by date; screens read only a date window; older rows stay (never deleted) and can move to monthly archive tables later.
- DB down: pages show "data not reachable" with the source, never 0 (existing rule).

## 6. Trade-offs
- DB on 190 vs Neon: 190 = ~1 ms queries, no internet dependency; needs our own backups (nightly pg_dump to Drive/MinIO + Neon copy). Neon = managed, but every query crosses the factory internet link (current pain).
- Caching everything instead of fixing queries: rejected as main fix (stale data, hides N+1); kept only for Home tiles.

## 7. Phases (each shippable)
0. **DB location** (decision: Puja) - move live DB back to 190, Neon as backup. Biggest single win for pages and saves.
1. **Loading UX** - shared loading.tsx + Suspense on the 15 slowest pages.
2. **Query guard** - per-request counter + log; list of worst routes from real traffic.
3. **N+1 removal** - worst routes first (inspection, drawing-validation, bill-match, action-plans, followups, scrap, management, pending-orders, accounts/*).
4. **Pagination + take limits** - list pages and the 2,000 unbounded findMany, biggest tables first.
5. **Indexes** - from pg_stat_statements / slow-page log.
6. **Saves** - batch the slowest server actions (from the guard log).
