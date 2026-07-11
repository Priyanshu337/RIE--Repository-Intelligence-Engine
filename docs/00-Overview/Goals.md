# Goals

Goals define what RIE is trying to achieve and in what priority order. Each goal is phrased to be **verifiable** — success metrics in `SuccessMetrics.md` reference these directly. Goals are tagged with the version by which they are expected to hold.

## Product goals

| ID | Goal | Priority | Target |
|---|---|---|---|
| PG-1 | A developer can understand an unfamiliar repository from **one CLI command**, without reading the whole codebase. | P0 | V1 |
| PG-2 | Generate **high-quality, structure-aware AI context** for a repo or a question, better than flat file-dump tools. | P0 | V1 |
| PG-3 | The **knowledge graph is reusable**: multiple outputs derive from a single scan. | P0 | V1 |
| PG-4 | RIE is **extensible by third parties** via a documented, stable plugin API. | P1 | V1–V2 |
| PG-5 | Generate **documentation and architecture diagrams** directly from the graph. | P1 | V2 |
| PG-6 | Provide **repository intelligence**: dead-code detection, impact analysis, API inventory. | P2 | V3 |
| PG-7 | Bring the graph **into the editor** (live, incremental) via a VS Code extension. | P2 | V4 |
| PG-8 | Offer a **hosted, team-scale** platform over the same engine. | P3 | V5 |

## Technical goals

| ID | Goal | Priority | Rationale / link |
|---|---|---|---|
| TG-1 | **Deterministic core** — identical input produces an identical graph, byte-for-byte where feasible. | P0 | `10-ADR/ADR-003-DeterministicAnalysis.md` |
| TG-2 | **Language-agnostic engine** — adding a language is adding a grammar + a small semantic adapter, not touching the core. | P0 | `06-Pipeline/ParserArchitecture.md` |
| TG-3 | **Incremental** — re-scanning after a small change re-does work proportional to the change, not the repo. | P0 | `05-KnowledgeGraph/IncrementalUpdates.md`, `13-Operations/Caching.md` |
| TG-4 | **Fail-soft** — a malformed or unsupported file degrades gracefully; it never aborts the scan. | P0 | `12-Engineering-Standards/ErrorHandling.md` |
| TG-5 | **Portable storage** — the graph persists in an embeddable store with no external service required. | P0 | `10-ADR/ADR-007-GraphStorage-SQLite-Default.md` |
| TG-6 | **Stable contracts** — Engine/Plugin API, Graph Schema, and Output Schemas are versioned and evolvable. | P0 | `12-Engineering-Standards/VersioningStrategy.md` |
| TG-7 | **Performance at scale** — usable on large monorepos (target: hundreds of thousands of files) on a laptop. | P1 | `13-Operations/Performance.md` |
| TG-8 | **Safe by construction** — RIE never executes the code it analyzes; plugins run under a capability model. | P0 | `13-Operations/Security.md`, `07-Plugins/PluginArchitecture.md` |
| TG-9 | **Runtime portability** — the engine runs as a Node CLI now and compiles to WASM for editor/browser later. | P1 | `10-ADR/ADR-006-TreeSitter-Parsing.md`, `15-Platform-Evolution/VSCodeExtension.md` |

## Developer-experience goals

| ID | Goal | Priority |
|---|---|---|
| DX-1 | First useful output in **< 60 seconds** from `npm install` to first `rie scan` on a medium repo. | P1 |
| DX-2 | **Zero required configuration** — sensible defaults; config only to override. | P1 |
| DX-3 | **Great errors** — actionable, coded diagnostics (compiler-style), never a bare stack trace. | P1 |
| DX-4 | **Writing a plugin is easy** — a minimal plugin is < 50 lines and fully typed. | P1 |

## Prioritization framework

- **P0** — foundational; the product is not viable without it. Must hold at its target version.
- **P1** — strongly differentiating; scheduled, not deferred indefinitely.
- **P2** — planned expansion; sequenced on the roadmap.
- **P3** — directional; validates the platform thesis but not committed in detail.

When goals conflict, the ordering is: **correctness/determinism (TG-1, TG-4) > graph quality (PG-2, PG-3) > performance (TG-7) > convenience (DX-*)**. We will accept a slower scan before we accept a non-deterministic or wrong graph.

## Explicit non-goals

See `NonGoals.md` — equally important for keeping scope honest.

## How goals map to metrics

Each P0/P1 goal has at least one metric in `SuccessMetrics.md`. A goal with no measurable signal is treated as a vision statement, not a goal.
