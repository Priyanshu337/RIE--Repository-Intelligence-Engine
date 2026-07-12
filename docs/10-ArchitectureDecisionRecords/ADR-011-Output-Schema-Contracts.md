# ADR-011: Versioned Output Schema Contracts

- **Status:** Accepted
- **Date:** 2026-07
- **Related:** ADR-002 (Plugin Architecture), `07-Plugins/PluginArchitecture.md`, `12-Engineering-Standards/VersioningStrategy.md`
- **Principles upheld:** P6 (plugin-first), P11 (versioned contracts), P3 (determinism labeling)

## Context

Plugin outputs are consumed by humans, CI gates, other tools, agents (MCP), and the future hosted API. If outputs are ad-hoc blobs, consumers break whenever a plugin changes its shape, and cross-tool integration is fragile. Outputs need to be contracts.

## Decision

**Every plugin Output declares a versioned Output Schema** (`schemaId` + `schemaVersion`) and is validated against it. Outputs are self-describing and carry a `deterministic` flag.

```ts
interface Output {
  pluginName: string;
  schemaId: string;         // "ai-context/v1", "docs/v1", "report/v1", "diagrams/v1"
  schemaVersion: string;    // semver
  deterministic: boolean;   // false when produced with network/LLM
  artifacts: OutputArtifact[];
  meta?: Record<string, unknown>;
}
```

## Rationale

- **Stable integration (P11).** Consumers (CI, agents, hosted API) rely on a declared shape; changes are versioned and detectable.
- **Ecosystem interoperability.** A `report/v1` from any plugin is consumable the same way; tools compose.
- **Determinism transparency (P3).** The `deterministic` flag makes reproducibility a first-class, queryable property of every artifact.
- **Validation catches regressions.** The host validates output against its schema, so a misbehaving plugin fails loudly rather than emitting garbage downstream.

## Alternatives considered

| Alternative | Pros | Cons | Verdict |
|---|---|---|---|
| **Freeform output** | Zero design cost | Fragile; no interop; silent breakage | Rejected |
| **One universal output format** | Uniform | Too rigid for diverse outputs (bundle vs diagram vs report) | Rejected |
| **Per-plugin, unversioned schemas** | Some structure | Breaks consumers on change; no compatibility story | Rejected |
| **Versioned schemas per output type (chosen)** | Interop + stability + evolvability | Requires defining/maintaining schemas | **Accepted** |

## Standard output schema families (initial)

| schemaId | Producer(s) | Shape |
|---|---|---|
| `ai-context/v1` | ai-context | context bundle (structured sections + excerpts) |
| `docs/v1` | docs | markdown doc set + index |
| `diagrams/v1` | diagrams | Mermaid sources (+ optional raster) |
| `report/v1` | intelligence plugins, ci-gate | findings list `{ code, severity, location, message }` |
| `graph-export/v1` | export | serialized graph (json/graphml/cypher) |

Schemas are defined (zod/JSON Schema) in `@priyanshu-dev0104/rie-contracts` and published so external consumers can validate too.

## Versioning policy

Follows the project versioning strategy (`12-Engineering-Standards/VersioningStrategy.md`):
- **Patch:** doc/clarification, no shape change.
- **Minor:** additive optional field; old consumers unaffected.
- **Major:** breaking change → new `schemaId` version (`ai-context/v2`), with `v1` supported through a deprecation window.

## Consequences

**Positive**
- Reliable consumption across CLI, CI, agents, and the hosted API.
- Determinism is explicit per artifact.
- Regressions caught at the output boundary.

**Negative / costs**
- Schema definition/maintenance overhead (mitigated: small, shared, in `@priyanshu-dev0104/rie-contracts`).
- Plugins must conform (mitigated: validation + helpful errors guide authors).

**Neutral**
- Establishes a shared vocabulary of output types that guides new plugins toward interop.

## Evolution

- **V1:** `ai-context/v1` (+ `report/v1`, `graph-export/v1`).
- **V2:** `docs/v1`, `diagrams/v1`.
- **V3+:** `report/v1` reused by the intelligence suite; potential `report/v2` as findings grow.
- **V5:** the hosted API serves these schemas directly; schema registry versioning becomes externally consumed (`15-Platform-Evolution/APIDesign.md`).

## Revisit triggers

Reopen if a dominant external standard (e.g. SARIF for findings, a code-context interchange format) emerges that RIE should adopt/align a schema family with.
