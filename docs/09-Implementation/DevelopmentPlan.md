# Development Plan

The sequence for building RIE V1 (and the on-ramp to V2+). It orders work so each step produces something testable and de-risks the next. Milestone gates: `Milestones.md`. Testing approach: `TestingStrategy.md`.

## Guiding sequencing principles

1. **Contracts first.** Define `@priyanshu-dev0104/rie-contracts` (graph schema, interfaces) before implementations — everything depends on it.
2. **Walking skeleton early.** Get an end-to-end thread (scan one language → tiny graph → trivial output) working ASAP, then deepen.
3. **Vertical slices over horizontal layers.** Ship a thin path all the way through, then add languages/features.
4. **Determinism & tests from day one.** The determinism/golden-file harness exists before the pipeline grows.

## Phase 0 — Foundations (repo & contracts)

- Monorepo scaffolding: pnpm + Turborepo + TS project references + Biome (`ADR-008`, `12-Engineering-Standards/ProjectStructure.md`).
- `@priyanshu-dev0104/rie-contracts`: graph schema types, `GraphStore`, `Parser`/`Language`, `Plugin`, `Diagnostic`, config schema.
- `@priyanshu-dev0104/rie-testkit`: fixture loader, golden-file helper, graph-hash + graph assertions, **ID-stability contract tests** (node/edge ID derivation locked by test before any pipeline code exists).
- CI skeleton: lint, typecheck, test, boundary checks (`13-Operations/CICD.md`); frozen-lockfile installs; end-to-end install verification (`npx rie --help` on a clean runner).

**Exit:** contracts compile; empty pipeline runs end-to-end on an empty repo producing an empty, hashable graph.

## Phase 1 — Walking skeleton (one language, thin thread)

- `@priyanshu-dev0104/rie-graph-store-sqlite`: schema DDL, `applyDelta`, basic queries (`05-KnowledgeGraph/GraphSchema.md`).
- `@priyanshu-dev0104/rie-core` pipeline stages ①–⑧, minimal: discovery → classification → detection → parse (Tree-sitter native) → normalize → semantic (symbols + imports) → link → build.
- `@priyanshu-dev0104/rie-lang-typescript`: grammar binding + normalizer + basic semantic extraction.
- `@priyanshu-dev0104/rie-cli`: `rie scan` producing a persisted graph + RunReport.

**Exit:** `rie scan` on a small TS fixture yields a correct, deterministic graph (files, symbols, imports); golden test passes.

## Phase 2 — Semantics depth + incrementality

- Cross-file linking quality: import resolution (relative, workspace, tsconfig paths), CALLS/REFERENCES with honest `resolved`/`confidence` (`06-Pipeline/SemanticAnalysis.md`).
- Class hierarchy edges (EXTENDS/IMPLEMENTS).
- Content-addressed cache + incremental delta (`05-KnowledgeGraph/IncrementalUpdates.md`, `13-Operations/Caching.md`); "incremental == cold" property test.
- Worker-thread parallelism for per-file stages (`13-Operations/ConcurrencyAndJobs.md`).

**Exit:** incremental re-scan ≥10× faster than cold on a medium fixture; determinism + incremental-equivalence tests green.

## Phase 3 — Plugin system + AI Context (the wedge) + Report + MCP

- `@priyanshu-dev0104/rie-plugin-host`: loading, capability gating, read-only `GraphQuery` proxy, failure isolation (`07-Plugins/PluginArchitecture.md`, `ADR-010`).
- `GraphQuery` read API: findNodes/neighbors/traverse/subgraph/search + derived helpers (`05-KnowledgeGraph/QueryModel.md`).
- `@priyanshu-dev0104/rie-plugin-ai-context`: seed → bounded expansion → deterministic rank/prune → bundle; `ai-context/v1` output schema; optional `--llm` (`07-Plugins/AIContextPlugin.md`).
- `@priyanshu-dev0104/rie-plugin-report`: deterministic hubs/clusters/entry-points summary; `report/v1` schema (`07-Plugins/ReportPlugin.md`) — proves PG-3 (≥2 outputs per scan).
- **MCP stdio server** (`rie serve --mcp`): read-only tools over the same `GraphQuery` (`ADR-012`); the **Platform Descriptor contract** (`integration-templates/v1`, `ADR-013`) is defined alongside it so Phase 4's installers are data-driven.
- `rie context`, `rie query`, `rie report` commands.

**Exit:** `rie context --for "..."` beats flat-dump **and** `graphify query` baselines in eval (`00-Overview/SuccessMetrics.md`); `rie report` is golden-file deterministic; an assistant answers a codebase question over MCP.

## Phase 4 — Hardening for V1 release

- Second language (validates language-agnostic core, P5).
- Error/diagnostics polish; `--json`, exit codes, `--fail-on` (`08-CLI/`).
- Performance pass to hit large-repo budgets (`13-Operations/Performance.md`).
- Packaging: prebuilt native + WASM fallback; `npm i -g rie`/`npx` (`14-Infrastructure/PackagingAndDistribution.md`).
- **Distribution surfaces** (`ADR-012`/`ADR-013`): the platform registry + Tier 1 installers (claude-code, cursor, codex, antigravity, agents-md) with idempotent marker-block/structured-merge writes, `rie uninstall`, `rie install --check`; Tier 2 templates (gemini-cli, windsurf, copilot-cli); `rie hook install` (post-commit/post-checkout incremental rescan); CI install→verify→uninstall e2e matrix (`08-CLI/AssistantIntegrations.md`).
- Docs: user quickstart; plugin authoring guide.
- Release discipline: dogfood step (RIE's graph of RIE as a release artifact); security scanners in CI; postmortem-grade changelog.

**Exit:** V1 acceptance criterion met (`00-Overview/SuccessMetrics.md`); skill + hooks work end-to-end; release checklist green (`ReleasePlan.md`).

## Beyond V1 (on-ramp)

- **V2:** docs + diagrams plugins (reuse the graph) — `11-Roadmap/V2.md`.
- **V3:** intelligence suite (dead code, impact, API inventory) — `11-Roadmap/V3.md`.
- **V4:** VS Code extension (WASM parser/store, watch mode) — `15-Platform-Evolution/VSCodeExtension.md`.
- **V5:** hosted platform — `15-Platform-Evolution/HostedPlatform.md`.

## Critical path & risks

```mermaid
flowchart LR
    contracts --> store --> pipeline --> semantics --> incremental --> plugins --> aicontext --> release
```

| Risk | Mitigation |
|---|---|
| Reference-resolution accuracy | Honest `resolved`/`confidence`; accuracy metric on fixtures; iterate per language |
| Performance on huge repos | Parallelism + incrementality + native addons; benchmark gate; Rust-hot-path option (`ADR-005`) |
| Native distribution pain | WASM fallback from the start |
| Scope creep | NonGoals + plugin-or-no rule (`00-Overview/NonGoals.md`) |

## Reviewer checklist

1. Contracts precede implementations.
2. A walking skeleton exists before depth.
3. Determinism/golden/incremental harness exists early, not bolted on.
4. Each phase has a testable exit criterion.
5. V1 stays within scope (NonGoals honored).
