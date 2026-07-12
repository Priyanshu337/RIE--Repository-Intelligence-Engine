# Migration Strategy

How RIE evolves without breaking users — across schema changes, API changes, storage backends, and version transitions. Version semantics: `12-Engineering-Standards/VersioningStrategy.md`. Evolution overview: `EvolutionStrategy.md`.

## The migration safety net: derived data

RIE's biggest migration advantage is that **the Knowledge Graph is derived from source and always rebuildable**. When any migration is risky, the fallback is "rebuild from source" — always correct. This underpins every strategy below.

## What can change, and how it migrates

| Change | Mechanism | User impact |
|---|---|---|
| **Graph schema** (new Kind/Edge/Label) | additive = compatible; breaking = migrate-or-rebuild on `open()` | none (additive) / transparent rebuild (breaking) |
| **Storage backend** (SQLite → embedded-graph/server) | swap behind `GraphStore`; rebuild graph into new store | transparent (composition-root change) |
| **Engine/Plugin API** | semver + compatibility ranges + deprecation window | plugin authors update within window |
| **Output schemas** | new `schemaId` version; old supported a window | consumers migrate within window |
| **CLI flags/behavior** | semver; deprecation warnings before removal | scripts update within window |
| **Config shape** | schema migration + deprecation warnings for old keys | transparent / warned |

## Graph schema migration

```mermaid
flowchart TB
    open[GraphStore.open] --> cmp{stored schema_version vs expected}
    cmp -->|equal| use[use as-is]
    cmp -->|older, additive| fwd[forward-compatible read]
    cmp -->|older, migratable| mig[run ordered migration steps]
    cmp -->|incompatible| rebuild[rebuild from source]
    mig --> use
    rebuild --> use
```

- **Additive (minor):** old graphs are read fine; new fields simply absent until re-scan.
- **Breaking (major):** run migrations if feasible; otherwise **rebuild** (safe, since derived). Never read an incompatible schema silently.
- Migrations are ordered, versioned, and tested on fixture graphs.

## Storage backend migration

Because the core depends only on `GraphStore` (`ADR-007`, `03-Architecture/ModuleBoundaries.md`), moving from SQLite to an embedded property graph or a server store is:
1. Provide the new `GraphStore` implementation.
2. Point the composition root at it.
3. **Rebuild** the graph into it from source (or write a one-time exporter/importer).

No core or plugin changes. This is the payoff of the storage abstraction and the reason the Kùzu-archival risk didn't hurt us.

## Plugin API migration

- New API versions are additive (minor) when possible; breaking changes (major) come with a **migration guide** and a **deprecation window** (≥ one minor cycle, target one major line).
- The host refuses incompatible plugins with a clear, actionable error rather than misbehaving (`07-Plugins/PluginArchitecture.md`).
- `@priyanshu-dev0104/rie-contracts` as a peer dependency ensures one shared API version (`12-Engineering-Standards/DependencyManagement.md`).

## Version-transition migrations (V1→V5)

| Transition | Migration concern | Approach |
|---|---|---|
| V1→V2 | new plugins | additive; no migration |
| V2→V3 | intelligence overlays | additive graph extensions |
| V3→V4 | CLI graph → editor | same graph, WASM store; re-scan in editor |
| V4→V5 | local graph → hosted | ingest repos server-side; **rebuild** graphs in the hosted store; users connect via API |

Every transition is **additive at the architecture level** (new host/backend), so there's no "big-bang rewrite migration" — the core and graph model carry forward.

## User-facing migration principles

1. **No silent breakage** — incompatibilities are detected and reported with guidance.
2. **Deprecation before removal** — warnings + docs + a window.
3. **Rebuild as the ultimate fallback** — derived data means we can always regenerate correctly.
4. **Migrations are tested** — on fixture graphs/configs in CI (`09-Implementation/TestingStrategy.md`).

## Reviewer checklist

1. Additive schema changes are transparent; breaking ones migrate or rebuild, never silently read.
2. Storage backend changes are composition-root swaps + rebuild, no core change.
3. API/output/CLI/config changes follow semver + deprecation windows with actionable errors.
4. Version transitions are additive (new host/backend), not rewrites.
5. Migrations are tested; rebuild-from-source is the always-correct fallback.
