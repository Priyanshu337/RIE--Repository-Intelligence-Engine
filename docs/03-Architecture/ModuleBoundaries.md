# Module Boundaries

This document defines RIE's modules (packages), their responsibilities, and — most importantly — the **allowed dependency directions** between them. Boundaries are what keep the core clean, the storage swappable, and the plugin ecosystem safe. They are enforced, not aspirational (see §Enforcement).

> Physical layout of these packages on disk: `12-Engineering-Standards/ProjectStructure.md`. Runtime relationships: `HighLevelDesign.md`.

## Packages (monorepo)

RIE is a **pnpm + Turborepo monorepo** (`10-ADR/ADR-008-Monorepo-pnpm-Turborepo.md`).

| Package | Kind | Responsibility |
|---|---|---|
| `@priyanshu-dev0104/rie-contracts` | library | Pure type & interface definitions: graph schema types, `GraphStore`, `Parser`/`Language`, `Plugin` API, diagnostics. **No runtime logic.** |
| `@priyanshu-dev0104/rie-core` | library | The engine: pipeline stages, graph builder, run orchestration. Depends only on contracts + interfaces. |
| `@priyanshu-dev0104/rie-graph-store-sqlite` | library | Default `GraphStore` implementation (SQLite). |
| `@rie/graph-store-*` | library | Alternate stores (embedded-graph, server) — pluggable, later. |
| `@rie/lang-*` | library | Per-language adapters (grammar binding + semantic extraction), e.g. `@priyanshu-dev0104/rie-lang-typescript`. |
| `@priyanshu-dev0104/rie-plugin-host` | library | Loads plugins, enforces capabilities, exposes the read-only Graph Query API. |
| `@rie/plugin-*` | library | First-party plugins: `plugin-ai-context`, `plugin-docs`, `plugin-diagrams`, `plugin-depgraph`. |
| `@priyanshu-dev0104/rie-cli` (`apps/cli`) | app | Command parsing, config loading, run orchestration, output formatting. |
| `@rie/vscode` (`apps/vscode`) | app | *(V4)* VS Code extension host over the same core. |
| `@priyanshu-dev0104/rie-testkit` | library (dev) | Fixture repos, golden-file helpers, graph assertions. |

## Dependency rules (the important part)

Dependencies point **inward toward contracts**. Concrete implementations depend on interfaces; the core never depends on a concrete implementation.

```mermaid
flowchart TB
    contracts[["@priyanshu-dev0104/rie-contracts<br/>(pure interfaces & types)"]]:::core

    core["@priyanshu-dev0104/rie-core"] --> contracts
    host["@priyanshu-dev0104/rie-plugin-host"] --> contracts
    cli["@priyanshu-dev0104/rie-cli"] --> core
    cli --> host
    cli --> contracts

    sqlite["@priyanshu-dev0104/rie-graph-store-sqlite"] -. implements .-> contracts
    langs["@rie/lang-*"] -. implements .-> contracts
    plugins["@rie/plugin-*"] -. implements .-> contracts

    cli -->|wires concrete impls| sqlite
    cli -->|registers| langs
    host -->|loads| plugins

    classDef core fill:#e7d6ff,stroke:#74c,stroke-width:2px;
```

### The rules, explicitly

1. **`@priyanshu-dev0104/rie-contracts` depends on nothing** (except types). It is the stable center.
2. **`@priyanshu-dev0104/rie-core` depends only on `@priyanshu-dev0104/rie-contracts`.** It must not import any concrete store, language adapter, or plugin. It receives them via interfaces (dependency injection).
3. **Concrete implementations** (`graph-store-*`, `lang-*`, `plugin-*`) depend on `@priyanshu-dev0104/rie-contracts` and *implement* its interfaces. They do **not** depend on `@priyanshu-dev0104/rie-core`'s internals.
4. **Composition happens at the edge.** Only the app layer (`@priyanshu-dev0104/rie-cli`, `@rie/vscode`) is allowed to import concrete implementations and wire them together. This is the [Composition Root](https://blog.ploeh.dk/2011/07/28/CompositionRoot/) pattern.
5. **Plugins never import `@priyanshu-dev0104/rie-core`.** They see only the plugin API surface from `@priyanshu-dev0104/rie-contracts` and the read-only query API handed to them by the host.
6. **No cycles.** Enforced in CI.

### Why this shape

- **Swappable storage.** Because `@priyanshu-dev0104/rie-core` knows only `GraphStore`, replacing SQLite with an embedded graph engine or a server store (V5) touches only the composition root. This directly de-risks the storage decision (an incumbent embedded graph DB was archived — see `ADR-007`).
- **Additive languages.** A new language is a new `@rie/lang-*` package implementing `Language`; the core doesn't change (P5).
- **Safe plugins.** Plugins can't reach into engine internals or the raw store — only the capability-gated read API (P6, P9).
- **Testability.** The core is testable with in-memory fakes of every interface.

## Interface seams (the contracts that matter)

These live in `@priyanshu-dev0104/rie-contracts` and are the true API boundaries of the system. Full signatures in the linked docs.

| Interface | Purpose | Defined/detailed in |
|---|---|---|
| `GraphStore` | Persist & query nodes/edges/properties; transactions; delta apply. | `05-KnowledgeGraph/QueryModel.md`, `ADR-007` |
| `Parser` / `Language` | Detect, parse, and extract symbols/refs for one language. | `06-Pipeline/ParserArchitecture.md` |
| `Plugin` (+ hooks) | Register a backend that consumes the graph and emits output. | `07-Plugins/PluginArchitecture.md` |
| `GraphQuery` (read-only) | The safe, read-only view handed to plugins. | `05-KnowledgeGraph/QueryModel.md`, `07-Plugins/PluginArchitecture.md` |
| `Diagnostic` | Compiler-style error/warning with code, severity, span. | `12-Engineering-Standards/ErrorHandling.md` |
| `Cache` | Content-addressed artifact cache. | `13-Operations/Caching.md` |

## Module responsibilities & anti-responsibilities

For each module, what it owns and — to prevent boundary erosion — what it must **not** do:

- **`@priyanshu-dev0104/rie-core`** owns pipeline logic and orchestration. It must **not** know about specific output types, specific storage engines, or specific languages.
- **`@rie/graph-store-*`** owns persistence/query mechanics. It must **not** contain analysis logic or plugin awareness.
- **`@rie/lang-*`** owns language specifics. It must **not** write to the graph directly (it emits `FileFacts`; the graph builder in core persists them).
- **`@priyanshu-dev0104/rie-plugin-host`** owns plugin lifecycle & capability enforcement. It must **not** grant write access to the graph.
- **`@rie/plugin-*`** owns output generation. It must **not** mutate the graph or touch the filesystem outside its granted output directory.
- **`@priyanshu-dev0104/rie-cli`** owns UX and wiring. It should contain **minimal logic** — it composes and formats, it doesn't analyze.

## Enforcement

Boundaries that aren't enforced rot. We enforce them mechanically:

- **Package graph** — pnpm workspace boundaries; a package can only import what it declares as a dependency.
- **Dependency-cruiser / eslint-plugin-boundaries** (or Biome equivalent) — CI rule set encoding rules 1–6 above; violations fail the build.
- **`@priyanshu-dev0104/rie-core` dependency allow-list** — CI asserts `@priyanshu-dev0104/rie-core`'s production dependencies are exactly `@priyanshu-dev0104/rie-contracts` (+ stdlib/utilities), never a concrete impl.
- **No-cycles check** — `madge`/dependency-cruiser cycle detection in CI.
- **API extractor** — the public surface of `@priyanshu-dev0104/rie-contracts` is snapshotted; changes require an intentional version bump (`12-Engineering-Standards/VersioningStrategy.md`).

Details and exact tooling: `13-Operations/CICD.md` and `12-Engineering-Standards/DependencyManagement.md`.

## How boundaries evolve

- **V1–V3:** all packages in one monorepo, versioned together or independently per changesets.
- **V4:** `@rie/vscode` joins as a second app over the unchanged core; a WASM `graph-store` variant may appear — still just another `GraphStore` impl.
- **V5:** a `@rie/server` app and a server-backed `GraphStore` appear at the composition root; `@priyanshu-dev0104/rie-core` is untouched. Multi-tenancy, auth, and API concerns live entirely in the server app, never in core (`15-Platform-Evolution/`).

The invariant across all versions: **the core depends only on contracts; concretions are wired at the edge.**
