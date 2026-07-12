# MCP Live Watch + `.rieignore` — Design

**Date:** 2026-07-11 · **Status:** Approved for planning · **Owner:** priyanshuc0104@gmail.com

## Problem

The graph today stays fresh through discrete triggers: git hooks (`rie hook install`)
rescan on commit/checkout, and every graph-consuming command runs an incremental scan
first (`openFreshStore`, FR-cli-3). Between those triggers — while a developer edits
files with an MCP server attached — the graph serves stale answers. RIE needs
continuous freshness: the graph updates automatically as files change, without the
user re-running anything.

Separately, users have no file-based way to tell the engine "never graph these paths"
— only `rie.config.json` `discovery.exclude`. A `.rieignore` file (already pencilled
in as deferred work in `packages/core/src/pipeline/discovery.ts`) fills that gap for
both scans and the watcher.

## Decisions (settled with the user)

| Decision | Choice |
|---|---|
| Where the watcher lives | Inside `rie serve --mcp` (no separate daemon) |
| Refresh policy | Debounced batch — quiet window after last event, then one incremental rescan |
| Default | **Watch on by default** when serving; `--no-watch` disables |
| Trigger scope | Any non-excluded file change (not just enabled-language files) |
| Watch library | A: Node built-in `fs.watch(root, { recursive: true })` (zero deps). B: chokidar is the documented fallback if A proves flaky (recursive coverage, inotify limits) — not installed in V1 |
| Ignore file | `.rieignore` at repo root, consumed by scan **and** watcher |

## Architecture

```
rie serve --mcp [--no-watch] [--debounce <ms>]
      │
      ├─ openFreshStore()      → initial incremental scan, opens .rie/graph.db
      ├─ serveMcp(store)       → JSON-RPC stdio loop (UNCHANGED — reads store live)
      └─ startWatcher(store)   → NEW  apps/cli/src/mcp/watcher.ts
             fs.watch(root, { recursive: true })
               → filter: shared discovery excludes + config exclude + .rieignore
               → debounce (default 300ms after last event)
               → refresh lock → runScan({ path, store, cacheDir, exclude, languages })
```

The watcher and the MCP request loop share **one open `SqliteGraphStore`**. A refresh
is just another `runScan` against that store — the existing incremental delta applies
in place (delta ∝ change; incremental == cold is property-tested), and the next MCP
tool call reads the updated rows. No restart, no DB reopen, no notification protocol:
MCP tools are pull-based, so assistants simply see fresh results on their next query.

### Components

**1. `apps/cli/src/mcp/watcher.ts` (new).** Single purpose: watch → filter →
debounce → trigger. Exports `startWatcher(opts): { close(): void }` where opts carry
the target path, debounce ms, the exclude patterns, and a `rescan()` callback
supplied by `serve.ts`. Contains the debounce coalescer and the refresh lock. No
graph or store knowledge — it only calls the callback.

**2. `serve.ts` (modified).** Parses `--no-watch` / `--debounce <ms>` (default 300).
After `openFreshStore`, unless `--no-watch` or `--no-scan` is passed, starts the
watcher with a `rescan` callback that re-runs the same `runScan` invocation
`openFreshStore` used (same config-loaded excludes, languages, cacheDir). `--no-scan`
implies no watching — a user who opted out of freshness opted out of live refresh too.

**3. `.rieignore` loading (in `@priyanshu-dev0104/rie-core`).** A new exported helper
`loadRieignore(root): { patterns: string[]; diagnostics: Diagnostic[] }` reads and
parses `<root>/.rieignore`. `runScan` calls it and merges the patterns into
`options.exclude` before discovery (and before the cache key is computed, so the
key reflects the effective exclude set). `serve.ts` calls the same helper to build
the watcher's event filter, and re-calls it after each rescan so a changed
`.rieignore` updates the filter too. Loading inside `runScan` means **every** scan
path — `rie scan`, git hooks, `openFreshStore`, the watcher — honors it with no
caller changes. Because `exclude` is analysis-affecting and already part of the
facts-cache key, editing `.rieignore` invalidates correctly for free, and the
incremental delta drops newly-ignored files from the graph on the next scan.

**4. Shared filter constants (exported from `@priyanshu-dev0104/rie-core`).** `EXCLUDED_DIRS`,
`EXCLUDED_FILES`, and `matchesExclude` move from module-private to exported so the
watcher reuses discovery's exact filter — one source of truth, no drift. `.rie/` is
already in `EXCLUDED_DIRS`, which is what prevents the graph-write → watch-event →
rescan feedback loop.

## `.rieignore` format (v1)

One pattern per line; blank lines and `#` comments skipped; patterns are
repo-root-relative. Lines are normalized into the three existing `matchesExclude`
forms:

| Line | Normalized | Meaning |
|---|---|---|
| `vendor/` or `vendor/**` | `vendor/**` | exclude subtree |
| `*.gen.ts` or `**/*.gen.ts` | `**/*.gen.ts` | exclude by extension/suffix |
| `src/legacy/big.ts` | exact path | exclude one file |

Anything else (negation `!`, mid-path wildcards, anchoring subtleties) is **out of
scope** — a line that fits none of the forms produces a one-time `warning` diagnostic
naming the line, and is skipped. Full gitignore semantics remain the documented
V1-hardening item (matches the existing note in `discovery.ts`).

Precedence is additive: defaults (`EXCLUDED_DIRS`/`EXCLUDED_FILES`) + config
`discovery.exclude` + `.rieignore` are unioned. No mechanism un-ignores.

## Watcher behavior details

- **Debounce:** every relevant event resets a timer (default 300ms, `--debounce`
  overrides). When it fires, one rescan runs. Bursts (save-all, branch switch,
  `git checkout`) coalesce to a single rescan.
- **Refresh lock:** rescans are serialized by a promise chain. Events arriving
  mid-scan set a dirty flag; at most **one** follow-up rescan is queued regardless
  of how many events arrived. No two `runScan`s ever overlap.
- **Reads vs writes:** `better-sqlite3` is synchronous — `applyDelta`'s transaction
  cannot be interleaved with an MCP query on the JS event loop. Queries between
  scans always see a complete, consistent graph.
- **Event kinds:** both `change` and `rename` mark dirty (editors' atomic saves and
  create/delete surface as `rename`). The debounce absorbs temp-file churn.
- **`.rieignore` self-watching:** a change to `.rieignore` itself is never filtered
  out and triggers a rescan; since `runScan` re-reads it each run, new patterns take
  effect on that rescan.
- **Filtering:** an event's repo-relative path is dropped if any path segment is in
  `EXCLUDED_DIRS`, its basename is in `EXCLUDED_FILES`, or `matchesExclude(rel,
  mergedExcludes)` — the same predicate discovery applies.
- **New subdirectories:** covered by `{ recursive: true }` on macOS/Windows/Node 20+
  Linux. If recursive coverage is flaky on a platform, that is the trigger to adopt
  fallback B (chokidar).

## Error handling (fail-open, mirrors the git-hook contract)

- A rescan that throws logs one line to **stderr** and keeps serving the last-good
  graph. The watcher keeps watching; the MCP loop is never torn down by watch errors.
- `fs.watch` startup failure (e.g. Linux `ENOSPC` inotify limit) logs a one-time
  stderr hint (raise `fs.inotify.max_user_watches`, or `--no-watch`) and the server
  continues **without** watching — behavior degrades to today's serve.
- Unparseable `.rieignore` lines: `warning` diagnostic, line skipped, scan proceeds.
- Shutdown: on `SIGINT`/`SIGTERM` and stdin end (MCP client disconnect), the watcher
  closes, any pending debounce timer is cleared, an in-flight rescan is awaited, and
  the store closes cleanly.

## Out of scope (deferred, recorded)

- `serve.watch` / `serve.debounceMs` keys in `rie.config.json` — flags only for now.
- MCP change-notifications (push) — tools are pull-based; assistants re-query.
- chokidar dependency — documented fallback, not installed.
- Full gitignore pattern semantics and `!` negation in `.rieignore`.
- Watch mode for non-serve commands (`rie scan --watch`) — nothing consumes it yet.

## Testing

1. **Debounce coalescer (unit, fake timers):** N events within the window → exactly
   1 rescan; events spanning two windows → 2; event mid-scan → exactly 1 queued
   follow-up.
2. **Live-refresh integration:** start serve-with-watch against a fixture, drive the
   stdio protocol; touch a file adding a symbol → `query_graph`/`get_node` reflects
   it without restart.
3. **Burst:** 50 rapid file events → 1 rescan (assert via scan-count hook).
4. **Fail-open:** rescan callback throws → server still answers MCP requests from
   the last-good graph; stderr got one line.
5. **`.rieignore` (core, golden-style):** fixture with `.rieignore` → excluded files
   absent from the graph; add a pattern between incremental scans → previously
   graphed file's nodes/edges removed by the delta; bad line → warning diagnostic.
6. **Filter parity:** property/unit test that the watcher's event predicate and
   discovery agree on a table of paths (shared-constant reuse keeps this honest).
7. **Shutdown:** SIGTERM during pending debounce → clean exit, no orphaned timer.

## Documentation updates (same PR)

- `docs/08-CLI/` serve page: watch-by-default, `--no-watch`, `--debounce`,
  `--no-scan` implies no watch.
- ADR-012 addendum (or short new ADR): serve is now live-refreshing by default;
  library choice A-with-B-fallback and its rationale.
- `docs/06-Pipeline/RepositoryDiscovery.md`: `.rieignore` v1 semantics and the
  deferred-full-gitignore note.
