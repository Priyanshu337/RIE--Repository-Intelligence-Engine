# Versioning Strategy

RIE has **several independently versioned contracts**. Treating them as one number would either over-break consumers or hide real breakage. This document defines each version stream and its policy. *Reusable pattern; RIE's streams are the instantiation.*

## The version streams

| Stream | Applies to | Consumers | Source of truth |
|---|---|---|---|
| **CLI / package version** | each `@rie/*` package + the `rie` CLI | end users | package.json (SemVer) |
| **Engine / Plugin API** | the `@priyanshu-dev0104/rie-contracts` plugin surface | plugin authors | `apiVersion` (SemVer) |
| **Graph Schema** | node/edge/property shape | graph consumers, storage | `schema_version` in `meta` (SemVer) |
| **Output Schemas** | each plugin output shape | CI, agents, tools | `schemaId` + `schemaVersion` (`ADR-011`) |
| **Distribution contracts** | the MCP tool surface (`mcp/v1`) + platform descriptors/templates (`integration-templates/v1`) | assistant platforms, installers | `ADR-012` / `ADR-013` |

All use **Semantic Versioning**. They evolve on their own cadence; a CLI patch need not touch the graph schema, and vice versa.

## SemVer semantics per stream

### Package version
Standard SemVer for installable packages. Breaking CLI flags/behavior or library API = major.

### Engine / Plugin API (`apiVersion`)
- **Patch:** internal fixes, no surface change.
- **Minor:** additive (new hook, new optional field, new query method). Existing plugins keep working.
- **Major:** removed/changed hook or type. Plugins must update.
- Plugins declare a **compatible range**; the host refuses incompatible plugins with a clear diagnostic (`07-Plugins/PluginArchitecture.md`). `@priyanshu-dev0104/rie-contracts` is a **peerDependency** so one contract version is shared (`DependencyManagement.md`).

### Graph Schema (`schema_version`)
- **Patch:** new index / doc only.
- **Minor:** new Kind, new Edge type, new optional property/column — old consumers ignore new data (`05-KnowledgeGraph/GraphSchema.md`).
- **Major:** new Label, changed identity rule, removed/renamed field.
- **Migration:** on open, the store compares stored vs expected `schema_version`. Minor/patch → forward-compatible read; major → run ordered migrations, or **rebuild from source** (always safe — the graph is derived data). Never silently read an incompatible schema.

### Output Schemas
Versioned via `schemaId`/`schemaVersion` per `ADR-011`. Breaking change → new `schemaId` (e.g. `ai-context/v2`), old supported through a deprecation window.

## Compatibility matrix (what must agree)

```mermaid
flowchart LR
    plugin["Plugin (apiVersion range)"] -->|must satisfy| engine["Engine apiVersion"]
    engine -->|produces| schema["Graph schema_version"]
    schema -->|read by| consumer["Graph consumers"]
    plugin -->|emits| out["Output schemaId/version"]
    out -->|consumed by| tools["CI / agents / hosted API"]
```

The host validates plugin↔engine at load; the store validates schema↔engine at open; the host validates output↔schema at emit. Each mismatch is a clear, actionable error — never a silent break.

## Deprecation policy

- Deprecations are announced in release notes + `@deprecated` TSDoc + a runtime `info` diagnostic when used.
- **Window:** a deprecated API/output/schema field is supported for at least one minor cycle (target: one major line) before removal.
- Removal only in a major bump of the relevant stream, documented in a migration note.

## Release mechanics

- **Changesets** track per-package version intents and generate changelogs (`09-Implementation/ReleasePlan.md`).
- The monorepo publishes packages independently at their own SemVer; a change to `@priyanshu-dev0104/rie-contracts` that bumps `apiVersion` cascades to dependents via changesets.
- Pre-1.0: minor may include breaking changes (documented) per SemVer's 0.x allowance; the streams above still apply so consumers can reason about scope.

## Handling the derived-data advantage

Because the graph is **always rebuildable from source**, schema evolution has a safety net others lack: when in doubt, rebuild. This lets us favor correctness over risky in-place migrations for major schema changes.

## Reviewer checklist

1. The right stream is bumped for the change (package vs API vs graph vs output).
2. Additive changes are minor; breaking changes are major with a migration/deprecation note.
3. Plugin↔engine, schema↔engine, output↔schema are validated with actionable errors.
4. `@priyanshu-dev0104/rie-contracts` is a peer dep with a declared range.
5. Changeset + changelog accompany the change.
