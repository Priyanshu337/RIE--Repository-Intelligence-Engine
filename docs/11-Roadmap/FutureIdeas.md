# Roadmap — Future Ideas (V4, V5, and beyond)

Directional ideas beyond V3. **Not commitments** — a backlog of where the platform can go once the graph + plugin foundation is proven. V4/V5 architecture is designed in `15-Platform-Evolution/`.

## V4 — Editor integration (VS Code)

The graph, live, in the editor: graph explorer, callers/callees CodeLens, "copy RIE context," impact preview, in-editor diagrams — via the **same core** running on WASM with watch-mode incrementality. Full design: `15-Platform-Evolution/VSCodeExtension.md`.

**Why:** brings RIE into the daily inner loop; validates runtime portability (WASM) and incrementality investments.

## V5 — Hosted platform

Multi-tenant, team-scale: shared always-fresh graphs (git-webhook-driven), org-wide search, agent/MCP access, CI policy, cross-repo intelligence — stateless API + async workers + server graph store, same engine inside. Design: `15-Platform-Evolution/HostedPlatform.md`, `14-Infrastructure/HostedPlatformInfra.md`.

**Why:** the natural monetization surface (engine stays OSS; hosted convenience/scale is the product) and the answer to "org-wide understanding" (persona P6).

## Ecosystem & platform

- **Plugin registry / marketplace** — discover, install, and trust third-party plugins (signed, capability-reviewed) — `07-Plugins/FuturePlugins.md`.
- **More language packs** (`@rie/lang-*`) — community-contributed, additive.
- **Output interchange standards** — align schemas with emerging standards (e.g. SARIF for findings, a code-context interchange format) — `ADR-011`.
- ~~**MCP server** as a first-class distribution~~ — **shipped in V1** (`ADR-012`); future work here is richer MCP tools. Additional assistant platforms are additive Tier 2 descriptors — data PRs, not installer code (`ADR-013`).

## Deeper analysis (graph overlays, additive)

- **Test overlay** — `TESTS`/`COVERS` edges; "which tests cover this symbol?"; coverage-aware context.
- **Git-history overlay** — `Commit`/`Author` nodes, `MODIFIED_IN` edges; churn, ownership, hotspots.
- **Runtime/telemetry overlay** — fold in profiling/coverage data to weight "hot" code (kept separate from the deterministic core; a labeled overlay).
- **Embeddings overlay** — semantic search *over* the graph (structure + similarity), complementing exact traversal — as a plugin, not core.
- **Cross-repo graph** — link multiple repos (service graphs, shared libs) at org scale (V5).

## Smarter context (AI-adjacent, still graph-grounded)

- **Task-aware context** — tailor bundles to a task type (bugfix vs feature vs review).
- **Diff/PR context** — context scoped to a change set + its impact (great for review agents).
- **Conversation-persistent context** — incremental context updates across an agent session.

All remain **graph-grounded and deterministic in construction**; AI stays at the edge (`ADR-003`).

## Guardrails for the future

Every idea here must respect the invariants, or it doesn't ship:
- **Graph is the product; AI is an output** (`ADR-001/003`).
- **New value = plugin or additive schema**, not core bloat (`ADR-002`).
- **Determinism, safety, portability** preserved.
- **Earn complexity** — pulled by evidence/demand (telemetry, `01-Research/MarketResearch.md`), not pushed by fashion.

## Prioritization signal

The roadmap after V1 is **demand-driven**: retention/usage telemetry, context win-rates, plugin-ecosystem traction, and inbound team/hosted interest decide what's built next (`00-Overview/SuccessMetrics.md`). This document is the menu; the metrics choose the order.
