# Alignment Audit — 2026-07-10 (post-M4)

Two independent audits of the V1 implementation (M0–M4, 169 tests): one against
this handbook, one against Graphify platform-level parity. Full findings below;
each item cites its evidence in code/docs.

## Verdicts

- **Handbook alignment: PASS on every load-bearing invariant.** Deterministic
  core (no LLM/clock/network in construction), core→contracts-only dependency,
  plugin write-path unreachable, single ID formula source, schema/DDL fidelity,
  capability enforcement — all mechanically enforced and tested.
- **Graphify parity: architecturally platform-grade — the installer engine
  (declarative registry, byte-identical uninstall, drift detection) exceeds the
  incumbent — but the retention surface has one defining gap: assistant
  PreToolUse/BeforeTool hooks are spec'd and typed, not implemented.**

## Handbook gaps (docs promise it; code lacks it; previously silent)

| # | Gap | Severity |
|---|---|---|
| G1 | `rie plugins <list\|info\|run\|add\|remove>` command absent (V1-scoped in V1.md) | major |
| G2 | `rie config <show\|validate\|init>` absent; contracts' zod `rieConfigSchema` (discovery/languages/graph/cache/log) is defined but never consumed | major |
| G3 | Plugin discovery/loading (config array, local paths, npm `rie-plugin-*` via dynamic import) not implemented — plugins are compile-time CLI imports | major |
| G4 | Output validation is identity-level only; ADR-011's per-schema (zod) output validation does not exist | major |
| G5 | `DEPENDS_ON`, `TYPED_AS`, `OVERRIDES` edge types defined but never emitted; package edges use `IMPORTS` Module→Package instead of the GraphBuilder.md `DEPENDS_ON` model | minor |
| G6 | store `meta` carries only `schema_version` (docs list engine_version/built_with/counts) | minor |
| G7 | `env` capability inert; global flags `--config/-q/-v/--debug/--no-color` and `rie init` absent | minor |

## Handbook drift (silent contradictions — now recorded here)

- **D1 (major, deliberate design):** unresolved references become diagnostics,
  **never** `resolved:false` edges — contradicting `EdgeTypes.md §Resolution`,
  `SemanticAnalysis.md`, and the M2 exit line. Rationale: an unresolved use has
  no honest `dst`; a dangling edge would be fabrication. The docs' "edge still
  recorded" model should be amended or the behavior changed — this audit
  records the deviation as intentional pending that decision.
- **D2:** external `Package.version` is the *declared range* from package.json,
  not the lockfile-resolved version.
- **D3:** the documented `Parser`/`ParseTree` interface doesn't exist; core
  consumes the higher-level `LanguageAnalyzer` (parse+extract collapsed in
  adapters — noted in code, not reconciled in ParserArchitecture.md).
- **D4:** traversal is application-level BFS, not the documented recursive CTE
  (same results, different mechanism).
- **D5:** `SemanticAnalysis.md`'s illustrative FileFacts shape differs from the
  shipped contract (whole-repo linker, no per-file `localEdges`).
- **D6:** content hash is SHA-256, not the suggested BLAKE3/xxhash.

## Recorded descopes (already noted in code/docs — not drift)

Ignore-file precedence; content-sniff classification (`generated`/`vendor`
kinds unused); `tree.edit()` incremental parsing (V4); worker threads
(descoped with 56k files/min evidence); affected-set relinking (O(repo) tail —
the 6.7× vs ≥10× delta); `graph export/path/show`, `scan --include/--exclude/
--concurrency`; JSON-only config; `--llm`; Python references extraction;
`watch`; `docs`/`diagram` (V2). Unverified-by-nature: context win-rate
(blind human eval) and cross-OS `npx` + WASM packaging.

## Graphify parity — highest-impact gaps

1. **[HIGH] Assistant hooks unimplemented.** `AssistantHookSpec` +
   `PlatformDescriptor.hooks?` are dead fields; no descriptor writes a
   PreToolUse/BeforeTool surface. Installed assistants are *told* to prefer
   the graph, never *intercepted* — and `ADR-012` names the always-on nudge
   as what made the incumbent win. Fix is data-shaped (hook wiring + one
   structured-merge path in the engine).
2. **[MED] Codex & Gemini surfaces thinner than our own spec** — no
   `.codex/hooks.json`, no `~/.codex/config.toml` or `.gemini/settings.json`
   MCP registration; the e2e can't catch it because verify probes only assert
   declared files.
3. **[MED] Breadth optics:** 9 platforms vs 20+, 6 MCP tools vs 9 (no
   `get_community`/PR tools). Deliberate (tier model + universal fallbacks),
   but visible at launch.
4. **[LOW-MED] Report plainer than GRAPH_REPORT.md** — no "surprising
   connections"; union-find vs Leiden; no LLM labels (all deliberate per
   ReportPlugin.md).
5. **[LOW] No `rie path`/`rie explain` CLI (MCP-only); no graph exports
   (GraphML/HTML/Cypher — Phase-3/V2 items).**

**Correctly divergent (positioned, not gaps):** multimodal ingestion,
LLM-written edges, interactive HTML viz, single graph.json, HTTP transport,
PR triage/work-memory, LLM backends, 3-vs-36 languages (accuracy-first
anti-metric).

## Recommended fix order

1. Implement the claude-code PreToolUse hook (structured-merge into
   `.claude/settings.json`) + gemini `.gemini/settings.json` MCP entry
   (data-only) — closes the HIGH parity gap.
2. Ship minimal `rie plugins list` and `rie config show`; wire
   `languages.enable` + `discovery.exclude` from the zod schema (G1/G2 start).
3. Amend `EdgeTypes.md`/`SemanticAnalysis.md` for D1 (or implement
   `resolved:false` self-edges to a synthetic unresolved sink — decide once).
4. Plugin npm discovery + per-schema output validation (G3/G4) — the
   "extensible from day one" promise.
5. Codex TOML MCP registration; `rie path`/`explain`; `meta` population.

## Implementation status (2026-07-10 addendum)

The fix order above was implemented the same day; the full verification
gauntlet is green after the batch (build, lint, boundaries, **182 tests
across 10 packages**, property tests, license audit, install verification).

1. **Done** — claude-code ships a fail-open PreToolUse hook via
   structured-merge into `.claude/settings.json`; gemini-cli gets a
   data-only `.gemini/settings.json` MCP entry; codex gets a global
   `.codex/config.toml` marker-block MCP registration (`#`-comment style).
2. **Done** — `rie config <show|validate>` shipped; `rieConfigSchema` is
   actually consumed: `rie scan` fails fast (exit 2) on config errors,
   graph-consuming commands warn and continue, and `languages.enable` +
   `discovery.exclude` are honored (exclude participates in the cache key).
3. **Done** — D1 recorded: `EdgeTypes.md` §Resolution now requires a
   concrete target (no target ⇒ diagnostic, never an edge);
   `SemanticAnalysis.md` carries an implementation note; `Milestones.md`
   M2 exit line reworded.
4. **Done** — config-driven plugin discovery (`extensions`: local paths and
   installed packages, RIE3005 on load failure) behind
   `rie plugins <list|run>`; ADR-011 output validation is enforced in the
   host — every Output must satisfy the envelope schema plus per-schemaId
   refinements (report/v1, ai-context/v1) or the plugin fails with RIE3004.
5. **Partial** — `rie graph path <a> <b>` and `rie graph show <ref>` shipped
   (shared `resolveNodeRef`: node id → symbol qname → bare name → module
   path, ambiguity errors listing candidates); the store `meta` table now
   maintains `node_count`/`edge_count` on every delta. Still open:
   `rie explain` alias, `plugins <info|add|remove>`, TOML handling for
   project-scope codex hooks.

Gap ledger after the batch: G1 partial (`plugins list|run` shipped;
`info|add|remove` open), G2 closed in substance (`config init` still
absent), G3 closed, G4 closed, G5 unchanged (`DEPENDS_ON`/`TYPED_AS`/
`OVERRIDES` still unemitted), G6 partial (counts now maintained;
engine_version/built_with still absent), G7 unchanged.

2026-07-12 addendum: G7 partially closed — per-command `--debug` (verbatim
diagnostic listing) shipped with the dogfooding Issue-6 fix (grouped
diagnostics, `docs/08-CLI/ErrorHandling.md`); `-q/-v/--config/--no-color`
and `rie init` remain open.
