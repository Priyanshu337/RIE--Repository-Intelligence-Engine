# Handoff — Alignment-Audit Fix List (2026-07-10, session ended at context limit)

> **COMPLETED 2026-07-10 (follow-up session).** Every item below is done: fix 4
> wired/built/tested (plugins e2e 3/3, RIE3004 envelope host test added), fix 5b
> (`rie graph path|show` + shared `resolveNodeRef`, unit + e2e tested), fix 5c
> (store meta `node_count`/`edge_count`, asserted in the persistence test), full
> gauntlet green (**182 tests / 10 packages**), audit addendum + README truthed.
> Nothing left to resume here — remaining open follow-ups are listed in
> `AlignmentAudit-2026-07.md` §Implementation status.

Resume point for a fresh session. Project state: **V1 (M0–M4) complete, 169+ tests
green before this fix batch.** We were implementing the fix list from
`AlignmentAudit-2026-07.md` §Recommended fix order. Items 1–3 are DONE and tested;
item 4 is written but **not wired/built/tested**; items 5b/c and final verification
remain.

## DONE this batch (do not redo)

**Fix 1 + 5a — assistant hooks + MCP surfaces (install tests 9/9 green):**
- `apps/cli/src/install/engine.ts`: generalized — comment-style markers per file
  type (`markerStyleFor`: `#`-comments for .toml/.sh/.cfg, HTML comments otherwise);
  structured-merge now driven by `mergeSpecFor(templateId)` with object-path set/remove
  AND array leaves (append-if-absent / remove-deep-equal / prune empty parents);
  `mergeStatus()` powers `--check`.
- `apps/cli/src/install/templates.ts`: `CLAUDE_HOOK_ENTRY` (PreToolUse echo nudge,
  fail-open), `MergeSpec`/`mergeSpecFor` ("mcp-registration" → mcpServers.rie;
  "claude-hook" → hooks.PreToolUse array), `codex-mcp-toml` template.
- `apps/cli/src/install/registry.ts`: claude-code += `.claude/settings.json`
  claude-hook file + `hooks` metadata + verify probe; gemini-cli += `.gemini/settings.json`
  mcp-registration; codex += scopes "global" + `.codex/config.toml` TOML marker-block.
- `apps/cli/test/install.test.ts`: +2 tests (hook alongside foreign entries w/
  byte-identical uninstall; gemini JSON + codex TOML via engine-level planInstall
  with fake global dir).

**Fix 3 — D1 recorded:** `docs/05-KnowledgeGraph/EdgeTypes.md` §Resolution amended
(edges require a concrete target; no-target ⇒ diagnostic, never an edge; heuristic
targets carry confidence < 1); `docs/06-Pipeline/SemanticAnalysis.md` got an
implementation-note header; `docs/09-Implementation/Milestones.md` M2 exit line reworded.

**Fix 2 — config (config-failon tests 4/4 green):**
- `packages/contracts/src/config/config.ts`: schema += `install{platforms,scope}`,
  `extensions: string[]`.
- `apps/cli/src/commands/config-file.ts`: rewritten — `loadConfig()` validates with
  `rieConfigSchema` (RIE2001 bad JSON / RIE2002 schema issues); legacy `readConfigFile`
  kept for installer defaults.
- `packages/core/src/pipeline/discovery.ts`: `matchesExclude()` (dir/** prefix,
  **/*.ext suffix, exact) + `discoverFiles(root, exclude)`.
- `packages/core/src/orchestrator/scan.ts`: `ScanOptions.exclude` + exclude in cache
  `versionKey`.
- `apps/cli/src/commands/scan.ts`: loads config, fail-fast exit 2 on config errors,
  filters `ALL_LANGUAGES` by `languages.enable`, passes `exclude`.
- `apps/cli/src/commands/fresh.ts`: same consumption, warn-and-continue policy.
- NEW `apps/cli/src/commands/config.ts`: `rie config <show|validate>`; dispatch +
  help wired in `apps/cli/src/index.ts`.

## IN FLIGHT — Fix 4 (files written, NOT wired/built/tested)

Written and present on disk:
- `packages/contracts/src/plugin/output-schemas.ts` — `outputEnvelopeSchema`,
  `OUTPUT_SCHEMAS` (report/v1, ai-context/v1), `validateOutput()`; exported from
  contracts `index.ts` ✓.
- `packages/plugin-host/src/host.ts` — `validateOutput` import + enforcement
  injected before the declared-schemaId check (RIE3004 on violations) via script;
  **verify the injection landed** (grep for `validateOutput(output)` in host.ts).
- `apps/cli/src/plugins-loader.ts` — `FIRST_PARTY_PLUGINS` + `loadExtensions()`
  (local paths via pathToFileURL; package names via createRequire from target;
  RIE3005 on failure).
- `apps/cli/src/commands/plugins.ts` — `rie plugins <list|run <name>>`.
- `apps/cli/test/plugins.test.ts` — 3 e2e tests incl. a 24-line third-party plugin
  loaded from `rie.config.json` extensions (expects `files: 19` on ts-small +
  plugin file + config file).

**Next actions (the exact step that was interrupted):**
1. Wire dispatch in `apps/cli/src/index.ts`: import `runPluginsCommand` from
   `./commands/plugins.js`; add `case "plugins": return runPluginsCommand(rest);`
   (before the `config` case); add help line
   `plugins <sub>       List or run plugins incl. config extensions (list|run <name>)`.
2. `pnpm build` — **expect possible zod v4 API issues** in output-schemas.ts:
   if `.passthrough()` doesn't exist in zod 4, switch those objects to
   `z.looseObject({...})` (or drop the passthrough). Fix until clean.
3. `cd apps/cli && npx vitest run --config ../../vitest.config.ts plugins.test` → 3/3.
4. Optional hardening: add one host test asserting an envelope violation
   (e.g. missing `deterministic`) → plugin fails with RIE3004.

## REMAINING — Fix 5b/c

1. **`rie graph path <a> <b>` + `rie graph show <ref>`** in
   `apps/cli/src/commands/graph.ts`:
   - Export a shared `resolveNodeRef(query, ref)` from
     `packages/plugin-host/src/dsl.ts` (+ index re-export): try `getNode(ref)` →
     symbol by `qname` → by `name` (ambiguity ⇒ error listing candidates) →
     `getNode("mod:"+ref)`.
   - `path`: `shortestPath(query, a, b)` (already exported from plugin-host) →
     print `id (type)` chain or "no path".
   - `show`: node fields + neighbors grouped by edge type/direction (limit ~30).
   - e2e in `apps/cli/test/plugin-commands.test.ts`: on ts-small,
     `graph path boot App` reaches `sym:src/app.ts#App:class`;
     `graph show AuthService` mentions CALLS and `AuthService.login`.
2. **Store meta counts**: in `packages/graph-store-sqlite/src/sqlite-store.ts`
   `applyDelta`, after the transaction, upsert meta `node_count`/`edge_count`
   (SELECT count(*) via `#prepare`). Extend one store test to assert the meta rows.

## FINAL — verification + docs truthing

1. `npx biome check --write .` then `pnpm lint` (expect clean; re-read files before
   editing after format).
2. `pnpm build`, `pnpm boundaries`, `pnpm test` (expect ~185+ across 10 packages),
   `pnpm test:property`, `pnpm license-check`, `pnpm verify:install`.
3. `docs/09-Implementation/AlignmentAudit-2026-07.md`: append an
   "Implementation status (2026-07-10 addendum)" — items 1–5 of the fix order:
   1 done (hooks live, gemini/codex MCP), 2 done (config+plugins/config commands),
   3 done (docs amended), 4 done (discovery + validation), 5 partial
   (graph path/show + meta done; `rie explain` alias, `info/add/remove`, TOML for
   project-scope codex hooks.json still open). G-numbers to update: G1 partial
   (list/run shipped; info/add/remove open), G2 largely closed, G3 closed,
   G4 closed, G5/G6 partially (meta counts done; DEPENDS_ON still unemitted),
   G7 unchanged.
4. `README.md` Status: add one sentence noting the audit fix batch (hooks +
   config + plugin discovery + output validation + graph path/show).

## Session gotchas (avoid repeating)

- **`*/` inside JSDoc**: writing glob examples like `**/*.ext` in a `/** */`
  comment terminates it (hit twice — scan.ts, discovery.ts). Use `//` comments
  or reworded text.
- **node -e multi-line string replaces fail silently** — after any scripted edit,
  grep to confirm it landed (the install.ts config-fallback replace failed once).
- **pnpm strict layout**: requiring a workspace dep from repo root fails; run
  node from inside the consuming package dir.
- **Biome `--write` reformats** files (system notes you must Read before Edit after).
- **Goldens**: `rm fixtures/goldens/<name>.golden` then re-run to re-baseline;
  ALWAYS review the regenerated golden's content before accepting.
- Fixture ts-small currently: 17 files, 13 parsed, graph 77 nodes / 143 edges
  (CLI + integration tests assert these — they change if the fixture changes).
- Engine API version `0.3.0` (contracts `ENGINE_API_VERSION`); plugins declare `^0.3.0`.

## Verify-from-scratch command block

```bash
cd /Users/cloudmate-pc-17/Downloads/Repository-Intelligence-Engine
pnpm build && pnpm lint && pnpm boundaries && pnpm test && pnpm test:property \
  && pnpm license-check && pnpm verify:install
```
