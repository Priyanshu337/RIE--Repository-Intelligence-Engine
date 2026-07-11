# Future Plugins

The platform thesis: most future value is a **new plugin over the same graph**, not new core. This catalogs planned and community-candidate plugins. Inclusion here is directional, not committed (see `11-Roadmap/`).

## Roadmap-aligned first-party plugins

### Repository Intelligence suite *(V3)*

Built on graph queries; each is a plugin, no core change.

| Plugin | What it does | Graph basis |
|---|---|---|
| **dead-code** | Find unreachable/unused symbols & files. | Symbols with no incoming CALLS/REFERENCES and not exported/entrypoints. |
| **impact-analysis** | "If I change X, what's affected?" | Reverse traversal over CALLS/IMPORTS from the target. |
| **api-inventory** | Enumerate public API surface / HTTP routes. | Exported symbols; route-defining patterns → `Endpoint` nodes. |
| **dependency-insights** | Coupling, cycles, layering violations. | IMPORTS/DEPENDS_ON graph metrics (cycles, fan-in/out). |
| **metrics** | Structural metrics (complexity proxies, module size, instability). | Graph statistics per module/package. |

### Agent & tooling integration

| Plugin | What it does |
|---|---|
| ~~**mcp-server**~~ | **Promoted to V1** (`ADR-012`): `rie serve --mcp` ships with the V1 CLI, exposing read-only graph tools. This table keeps only what remains future: richer MCP tools (e.g. `ai-context` as a tool with budgets) can still land post-V1. |
| **ci-gate** | Fail CI on graph-based rules (e.g. "no imports from `internal/` outside its package", "no new cycles"). |
| **export** | Emit the graph as GraphML/JSON/Cypher for external analysis tools. |

## Community-candidate plugins (examples)

The API is designed so these are *possible without core changes* — evidence the extensibility is real:

- **test-coverage overlay** — link tests to tested symbols (`TESTS` edges), overlay coverage (`COVERS`).
- **git-history overlay** — `Commit`/`Author` nodes, `MODIFIED_IN` edges, churn/ownership views.
- **security-facts exporter** — surface graph facts (entrypoints, taint-relevant edges) *to* dedicated SAST tools (RIE itself is not a scanner — NonGoals).
- **language packs** — new `@rie/lang-*` adapters (technically language plugins, extending the frontend).
- **alternate renderers** — Graphviz/D2 diagram outputs; HTML docs themes.

## What makes a good plugin (design guidance)

1. **Reads the graph, doesn't re-analyze source.** If it needs a new fact, propose a graph schema extension (additive), don't parse independently.
2. **Deterministic unless it must not be.** Prefer structural computation; isolate any LLM/network use and label it.
3. **Declares minimal capabilities.** Ask only for what's needed (`ADR-010`).
4. **Versioned output.** Define an output schema so consumers can rely on it (`ADR-011`).
5. **Bounded queries.** Respect depth/budget limits; degrade gracefully on huge graphs.

## Extending the graph for a plugin

When a plugin needs facts the core graph lacks, the path is an **additive schema extension** (new Kind/Edge/Label), proposed against `05-KnowledgeGraph/` and versioned (`12-Engineering-Standards/VersioningStrategy.md`) — so the fact becomes available to *all* consumers, preserving Principle P1 ("if a plugin needs a fact, it belongs in the graph").

## Governance (as an ecosystem forms)

- Naming convention: `rie-plugin-*` / `@scope/rie-plugin-*`.
- A capability + provenance review for any "official"/recommended listing.
- Compatibility declared via `apiVersion` ranges; the registry surfaces compatibility.

Details of the ecosystem/registry and hosted marketplace ideas: `11-Roadmap/FutureIdeas.md`, `15-Platform-Evolution/`.
