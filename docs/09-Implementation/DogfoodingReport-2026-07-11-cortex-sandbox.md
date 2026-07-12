# Dogfooding Report — cortex-sandbox scan (2026-07-11)

First real-world run of RIE against a production-grade Next.js monorepo
(`~/Desktop/Cortex/cortex-sandbox`, Turborepo layout, `apps/web` +
`packages/*`). Scans: repo root and `apps/web` (12,504 files discovered,
42,837 nodes / 97,475 edges persisted). The scan **succeeds** — every issue
below is a diagnostic-quality, coverage, or UX defect, not a crash. Ranked by
impact.

Engine version: branch `feature/mcp-live-watch` @ `b449a8b` (V1 + live-watch
+ `.rieignore` v1).

---

## Issue 1 — CRITICAL: `RIE1302 Analyzer failed … Invalid argument` on real source files (~32KB parse limit)

**Symptom.** Hundreds of `error: [RIE1302] Analyzer failed on <file>: Invalid
argument`. Most hit `.next/` build artifacts (see Issue 2), but **~40 hit
real, hand-written source files**, e.g.:

- `app/modules/agents/service.ts`, `app/modules/campaigns/{action,service}.ts`
- `app/modules/chat/service/{chat-room,llm-completion,message}.service.ts`
- `app/modules/contacts/{action,service,utils}.ts`
- `components/views/chat/chat-main-view.tsx`,
  `components/views/conversations/components/UnifiedChatArea.tsx`
- `store/api/conversationsApi.ts`, `store/middleware/websocket.ts`
- `packages/database/drizzle/schema/relations.ts`

**Root-cause hypothesis.** node tree-sitter's `parser.parse(string)` throws
`Invalid argument` for source strings exceeding ~32,767 UTF-16 units. The
failing files are exactly the project's *largest* service/component files.
Fix direction: parse via the buffer/callback input form (or an adequate
`bufferSize`) in `packages/lang-typescript` (and `lang-python`, same adapter
pattern).

**Why it matters most.** These are the hub files of the scanned codebase —
the ones an AI assistant most needs. They are silently absent from the graph:
no symbols, no module node.

**Cascade.** Every `import "./service"`-style edge into a failed file becomes
a bogus **RIE1401 Unresolved import** (~50 in this scan: `./service`,
`./action`, `./microsoft-sender`, `./agent-drawer`, `./relations`, sentry
configs, …). Fixing Issue 1 clears almost all real-source RIE1401 noise for
free.

**Status.** Task chip filed: *"Fix RIE1302 analyzer failure on files larger
than ~32KB"* (task_870e8942). Reproduce first with a >40KB synthetic fixture
file; assert no RIE1302 and that importers get their IMPORTS edge.

---

## Issue 2 — HIGH: `.next` (and friends) not in default `EXCLUDED_DIRS`

**Symptom.** The overwhelming bulk of the diagnostic flood is Next.js build
output: `.next/server/chunks/**`, `.next/static/chunks/**`, `.next/dev/**`,
`.next/build/**`, and the **entire duplicated repo** under
`.next/standalone/**` (which even contains a second nested `.next`).
Thousands of minified chunks are discovered, hashed, and analyzed (all >32KB
→ all also trip Issue 1), plus duplicate copies of every source file under
`.next/standalone/` polluting the graph with phantom modules.

**Current defaults** (`packages/core/src/pipeline/discovery.ts`
`EXCLUDED_DIRS`): `node_modules, .git, .rie, .turbo, dist, coverage` — no
framework output dirs.

**Fix.** Add `.next` to `EXCLUDED_DIRS` (bare-name matching already works at
any depth, like `node_modules`). Consider in the same change: `.nuxt`,
`.svelte-kit`, `out`, `.output`, `.vercel`. One-line change + predicate-table
test rows + doc row in `docs/06-Pipeline/RepositoryDiscovery.md`.

**Interim workaround for users.** `.rieignore` with `.next/` at the scan
root — but see Issue 3 for why this tripped the user twice.

---

## Issue 3 — MEDIUM: `.rieignore` UX gaps in monorepos

Observed failure mode, twice in a row: user created `.rieignore` containing
`.next/` at the **repo root** (`cortex-sandbox/`) but scanned **`apps/web`**
→ file never read (loader only reads `<scanRoot>/.rieignore`), zero effect,
no hint why.

Three concrete gaps:

1. **Root-only loading.** Nested/ancestor `.rieignore` files are not
   consulted. In a monorepo you must place the file in every directory you
   scan from. Options: walk ancestors (gitignore-style), or at minimum
   document loudly.
2. **No any-depth dir pattern.** `**/.next/**` is not a supported v1 form
   (falls through to RIE1003-warn-and-skip), so a root `.rieignore` cannot
   express "ignore `.next` wherever it appears" — you need one
   root-relative line per app. (Default-exclude in Issue 2 sidesteps this
   for known dirs, but the pattern gap remains for user-specific dirs.)
3. **No feedback when patterns match nothing.** A `.rieignore` whose
   patterns exclude zero files is indistinguishable from one that works. A
   one-line info diagnostic ("`.rieignore`: 1 pattern, 0 files excluded")
   would have surfaced the location mistake instantly.

---

## Issue 4 — MEDIUM: nested tsconfig path aliases unresolved (`RIE1402` on `@/…`)

**Symptom.** ~200 `info: [RIE1402] Bare import "@/…" matches no builtin,
workspace package, or declared dependency` — every `@/*` aliased import in
`apps/web`. The alias is defined in `apps/web/tsconfig.json`; `runScan` reads
only the scan-root `tsconfig.json` (`readTsconfigAliases` in
`packages/core/src/orchestrator/scan.ts`, "nested tsconfigs are M3 scope").
Scanning `apps/web` directly *should* resolve them — the flood persisting in
the apps/web scan needs verification once Issues 1–2 stop drowning the
output (the `@/` targets themselves — `service.ts` etc. — currently fail via
Issue 1, so aliases may resolve yet still warn because the target module
node doesn't exist).

**Consequence.** Missing IMPORTS/CALLS edges across the app's primary import
style; context bundles under-connect the very modules that matter.

**Status.** Task chip filed: *"Support nested tsconfig path aliases in RIE
scans"* (task_96151c75) — nearest-ancestor tsconfig with `extends`, aliases
into the facts-cache versionKey.

**Legit finding kept:** `server-only` (a real Next.js package not in
package.json deps) is RIE1402 working as intended.

---

## Issue 5 — LOW: `RIE1301 Partial parse: syntax error` on ~9 real files

`app/[locale]/(app)/settings/users/roles/page.tsx`,
`app/modules/channel/action.ts`, `app/modules/chat/interface.ts`,
`app/modules/users/index.ts`, `app/modules/workspace/index.ts`,
`components/views/agents/config-sections/{behaviour-rules,identity-persona}-section.tsx`.

Files parse partially (in the graph, some constructs skipped). Likely pinned
tree-sitter grammar vs newer TS/JSX syntax — or the same size boundary as
Issue 1 manifesting differently. Triage AFTER Issue 1 lands: re-scan and see
which survive.

---

## Issue 6 — LOW (UX): diagnostic flood is unusable at this volume

- Thousands of near-identical lines; the handful of *real* problems (Issue
  1's source files) are buried in build-artifact noise. Consider: group +
  count per code ("`RIE1302 ×987 (612 under .next/) — rerun with --debug for
  the full list`"), cap default output, keep full list behind `--debug`/
  `--json`.
- **Diagnostics re-emit on every incremental scan.** This run reported
  `12504 files, 0 parsed` (nothing changed) yet still printed the full
  flood — cached/failed files re-report each time. Freshness-ensured
  commands (`report`/`query`/`context`) will print this before every answer.
  Consider only re-emitting diagnostics for re-analyzed files, or
  summarizing on incremental runs. (Serve-watch rescans already filter to
  errors-only — same idea, broader application.)

---

## Fix order proposal

| # | Fix | Effort | Unblocks |
|---|-----|--------|----------|
| 1 | Add `.next` (+`.nuxt`, `.svelte-kit`, `out`, `.output`) to `EXCLUDED_DIRS` | XS | kills ~90% of flood immediately |
| 2 | >32KB parse fix in lang adapters (chip task_870e8942) | S–M | real files enter graph; clears RIE1401 cascade |
| 3 | Diagnostic grouping + no re-emit for unchanged files | S | usable output |
| 4 | Nested tsconfig aliases (chip task_96151c75) | M | `@/` edges; re-verify RIE1402 after #2 |
| 5 | `.rieignore` UX: matched-nothing hint; consider ancestor walk + any-depth patterns | S–M | monorepo ergonomics |
| 6 | Re-triage RIE1301 partial parses after #2 | XS | grammar coverage picture |

## Reproduction

```bash
cd ~/Desktop/Cortex/cortex-sandbox
rie scan apps/web        # flood as captured 2026-07-11
# interim relief:
printf '.next/\n' > apps/web/.rieignore && rie scan apps/web
```

---

## Implementation status (2026-07-12 addendum)

All six issues fixed on `feature/mcp-live-watch`; full gauntlet green
(build/lint/boundaries/test/test:property/license-check/verify:install —
**349 tests passing + 1 expected-fail probe**, up from 205 at this report's
baseline). Verified end-to-end on a synthetic cortex-like monorepo (48KB
service file + `@/*` nested tsconfig with `extends` + `.next` decoys + root
`.rieignore`, scanned from `apps/web`): no RIE1302, the alias IMPORTS edge
lands in the persisted store, 8 files discovered (build noise invisible),
grouped cold output, one-line warm output.

| # | Issue | Outcome |
|---|---|---|
| 1 | RIE1302 >32KB parse | **Fixed** — chunked `Parser.Input` (16K UTF-16 units, surrogate-safe) in both adapters. Root cause: node tree-sitter 0.21's 32,768-unit read buffer truncates at 32,767; oversized parses either threw (RIE1302) or **silently truncated** (caching `"partial"` facts) → `FACTS_STAGE_VERSION` 2→3 so those re-parse once. |
| 2 | `.next` not default-excluded | **Fixed** — `.next .nuxt .svelte-kit .output .vercel __pycache__ .venv venv .pytest_cache .mypy_cache` added; walk unified onto `isExcludedPath` (watcher parity by construction). `out`/`build` deliberately not defaulted (real-source name risk, no un-ignore exists). |
| 3 | `.rieignore` monorepo UX | **Fixed (v1.1, ADR-014)** — gitignore slash-rule anchoring, ancestor loading up to the `.git` boundary with pattern rebasing, `**/dir/**` form, RIE1005 matched-nothing + RIE1006 covers-root feedback, real file provenance in RIE1003, ancestor-dir watching in `serve --mcp`. The exact failure (root `.next/` + `rie scan apps/web`) now works. |
| 4 | nested tsconfig aliases | **Fixed** — nearest-ancestor `tsconfig.json` per importing file, `extends` chains (string/array, cycle-safe, out-of-root targets), pre-rebased tables; the resolved-index hash joins the cache versionKey so alias-only edits invalidate (chip task_96151c75). |
| 5 | RIE1301 partial parses | **Triaged** — 21-probe modern-syntax suites found one real gap: `export type * from` is unsupported by tree-sitter-typescript ≤0.23.2 (the latest release) — pinned as an expected-fail probe; barrel `index.ts` files (2 of the 9 listed) are its typical site. Several others were plausibly Issue 1's silent-truncation shape (now fixed). Per-file verdict needs a re-scan of cortex-sandbox with this build. |
| 6 | diagnostic flood | **Fixed** — grouped-by-code (3 examples + count), new `--debug` on scan/report/context/serve (partially closes audit G7), incremental scans collapse unchanged-file diagnostics into one summary line via the new `RunReport.files.reanalyzed`; `--json`/`--fail-on` provably see the complete set cold vs warm (e2e-pinned invariant). |

Follow-up when cortex-sandbox is at hand: re-run `rie scan apps/web` to
confirm Issue 5's residue. The interim `apps/web/.rieignore` workaround can
be deleted — the root-level file now applies, and `.next` is a default.
