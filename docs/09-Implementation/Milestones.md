# Milestones

Concrete, verifiable gates for the development plan (`DevelopmentPlan.md`). Each milestone is **demoable** and has an **exit criterion** tied to a metric or test. Milestones are sequence markers, not calendar dates (a solo/OSS cadence).

## V1 milestones

### M0 — Foundations
**Deliverable:** monorepo + `@priyanshu-dev0104/rie-contracts` + `@priyanshu-dev0104/rie-testkit` + CI skeleton.
**Exit:** contracts compile; CI green (lint/typecheck/test/boundaries); empty pipeline yields an empty hashable graph; **ID-stability contract test exists in `@priyanshu-dev0104/rie-testkit`** (node/edge ID derivation is locked by test from day one — the incumbent's recurring ghost-node bug class is the cautionary tale); CI includes generated-artifact drift checks if any files are generated.
**Demo:** `rie scan` on an empty dir → RunReport with zero nodes.

### M1 — Walking skeleton (TypeScript)
**Deliverable:** SQLite store + minimal pipeline + `@priyanshu-dev0104/rie-lang-typescript` + `rie scan`.
**Exit:** small TS fixture → deterministic graph with `File`/`Module`/`Symbol` nodes + `IMPORTS`/`DECLARES` edges; golden test passes; graph-hash stable across runs; **parallel == serial** and **run-to-run ordering** assertions green (completion-order nondeterminism shipped to prod at the incumbent — Graphify #1632).
**Demo:** scan a 20-file TS project; `rie graph stats`.

### M2 — Semantics + incrementality
**Deliverable:** call/reference resolution, hierarchy edges, incremental cache + delta, parallelism.
**Exit:** edge accuracy ≥95% on the TS fixture suite; **incremental == cold** property test passes; incremental re-scan ≥10× faster than cold on the medium fixture; the unresolvable-reference path exercised by fixtures — diagnostics, never fabricated edges (see EdgeTypes.md §Resolution, amended: edges require a concrete target; heuristic targets carry confidence < 1).
**Budget note:** import/call-resolution edge cases are this milestone's main cost — plan most of M2's time here (resolution fixes dominate the incumbent's entire changelog). Convention: per-language fixture files + one test file per resolver.
**Demo:** edit one file; watch only affected subgraph update, fast.

### M3 — Plugins + AI Context + Report + MCP
**Deliverable:** plugin host (capabilities, read-only query, isolation) + `ai-context` plugin + **`report` plugin** (`07-Plugins/ReportPlugin.md`) + `rie context`/`rie query`/`rie report` + **MCP stdio server** (`rie serve --mcp`, `ADR-012`) + the **Platform Descriptor contract** (`integration-templates/v1`, `ADR-013`) defined here so M4's installers are data-driven.
**Exit:** `ai-context/v1` bundle is deterministic & offline; wins ≥70% vs flat-dump **and** `graphify query` baselines in blind eval (`00-Overview/SuccessMetrics.md`); `report/v1` is golden-file deterministic; ≥2 plugins run on one scan (PG-3 proven); MCP tools answer queries from an assistant; a failing plugin doesn't break the run.
**Demo:** `rie context --for "how does X work?"` side-by-side vs repomix and Graphify; `rie report`; Claude Code querying the graph over MCP.

### M4 — V1 release
**Deliverable:** second language, error/UX polish, perf pass, packaging (native + WASM), user docs, **`rie install` across the Tier 1 platform matrix (claude-code, cursor, codex, antigravity, agents-md) + Tier 2 templates + `rie hook install`** (`ADR-012`/`ADR-013`, `08-CLI/AssistantIntegrations.md`).
**Exit:** V1 acceptance criterion met; large-repo perf budget met; `npx rie` works cross-platform; install→verify→uninstall e2e green for every Tier 1 platform in the CI OS matrix; git-hook rescan works end-to-end; release checklist green (`ReleasePlan.md`) — including dogfood step (build RIE's graph of RIE as a release artifact), security scanners in CI, and a postmortem-grade changelog entry.
**Demo:** `npx rie scan` + `rie context` on a real open-source repo, end to end; `/rie` inside Claude Code **and** Cursor answering from the graph via rules + MCP.

```mermaid
flowchart LR
    M0[M0 Foundations] --> M1[M1 Skeleton] --> M2[M2 Semantics+Incremental] --> M3[M3 Plugins+AI Context] --> M4[M4 V1 Release]
```

## Post-V1 milestones

| Milestone | Theme | Exit (headline) |
|---|---|---|
| **M5** | V2 docs plugin | Accurate, regenerable docs from the graph (`11-Roadmap/V2.md`) |
| **M6** | V2 diagrams plugin | Legible, deterministic Mermaid diagrams from the graph |
| **M7** | V3 intelligence | dead-code + impact-analysis + api-inventory over the graph (`11-Roadmap/V3.md`) |
| **M8** | V4 VS Code | Live graph in the editor via WASM + watch mode (`15-Platform-Evolution/VSCodeExtension.md`) |
| **M9** | V5 hosted (alpha) | Multi-tenant graph service over the same engine (`15-Platform-Evolution/HostedPlatform.md`) |

## Milestone exit gate (applies to all)

A milestone is "done" only when:
1. Its exit criterion's **test/metric passes** (evidence, not assertion — `superpowers:verification-before-completion` ethos).
2. Docs for the delivered scope are updated in-repo.
3. CI is green including determinism, boundaries, and (from M2) incremental-equivalence.
4. It is **demoable** end-to-end.

## Reviewer checklist

1. Each milestone is demoable and has a measurable exit.
2. Determinism/incremental gates are enforced from M1/M2 onward.
3. The AI-context win-rate gate (M3) is a real eval, not a vibe.
4. V1 (M4) stays within NonGoals.
