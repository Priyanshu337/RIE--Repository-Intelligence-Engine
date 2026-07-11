# Edge Types

The complete catalog of Edge **types**, their endpoints, properties, and resolution semantics. Domain rationale is in `04-Domain/Relationships.md`; physical storage/indexing is in `GraphSchema.md`.

## Common edge fields

| Field | Type | Notes |
|---|---|---|
| `id` | `string` | `<TYPE>:<srcId>->:<dstId>[:<ordinal>]` — deterministic. |
| `type` | `EdgeType` | One of the types below. |
| `src` | `string` | Source node ID. |
| `dst` | `string` | Target node ID. |
| `props` | object | Type-specific (below). |

Edges are directed. The query API traverses either direction (`QueryModel.md`).

## Structural edges

| Type | Endpoints | Props | Notes |
|---|---|---|---|
| `CONTAINS` | Repository→Directory, Directory→Directory, Directory→File, File→Module | — | The containment tree. |
| `DECLARES` | Module→Symbol | — | Module introduces a symbol. |
| `MEMBER_OF` | Symbol→Symbol | `{ ordinal? }` | Method/field belongs to class/interface. |

## Dependency edges

| Type | Endpoints | Props | Resolution |
|---|---|---|---|
| `IMPORTS` | Module→Module, Module→Package | `{ specifier, importKind, resolved }` | Derived by linking. `resolved:false` when target unknown (Diagnostic emitted). |
| `EXPORTS` | Module→Symbol | `{ exportName?, reExportFrom? }` | Direct from per-file analysis. |
| `DEPENDS_ON` | Package→Package, Module→Module | `{ scope?, aggregate? }` | From manifests/lockfiles; module roll-up optional. |

```ts
type ImportKind = "default" | "named" | "namespace" | "sideEffect" | "dynamic" | "typeOnly";
```

## Reference edges (usage)

| Type | Endpoints | Props | Resolution |
|---|---|---|---|
| `CALLS` | Symbol→Symbol | `{ callSite: Span, dynamic?, resolved, confidence? }` | Call graph; highest-volume. |
| `REFERENCES` | Symbol→Symbol | `{ site: Span, resolved, confidence? }` | Generic use not covered by a specific edge. |
| `INSTANTIATES` | Symbol→Symbol(class) | `{ site: Span, resolved }` | Optional/language-dependent. |
| `TYPED_AS` | Symbol→Symbol(type) | `{ resolved }` | Declared-type link where statically available. |

## Type-hierarchy edges

| Type | Endpoints | Props | Notes |
|---|---|---|---|
| `EXTENDS` | Symbol(class)→Symbol(class) | `{ ordinal? }` | Inheritance. |
| `IMPLEMENTS` | Symbol(class)→Symbol(interface) | `{ ordinal? }` | Conformance. |
| `OVERRIDES` | Symbol(method)→Symbol(method) | — | Optional. |

## Edge type summary

```mermaid
flowchart LR
    subgraph Structural
      CONTAINS
      DECLARES
      MEMBER_OF
    end
    subgraph Dependency
      IMPORTS
      EXPORTS
      DEPENDS_ON
    end
    subgraph Reference
      CALLS
      REFERENCES
      INSTANTIATES
      TYPED_AS
    end
    subgraph Hierarchy
      EXTENDS
      IMPLEMENTS
      OVERRIDES
    end
```

## Resolution semantics (the important contract)

Every derived edge carries `resolved: boolean` and, when relevant, `confidence`:

- **`resolved: true`** — analysis confidently identified the target (e.g. an imported symbol used in the same module).
- **`resolved: false`** — a use was detected but the resolution is uncertain. **V1 policy (amended 2026-07, `09-Implementation/AlignmentAudit-2026-07.md` D1):** an edge is recorded only when a concrete target node exists — when *no* target can be pinned at all (unknown alias, missing module, unresolvable receiver), the use becomes a Diagnostic in the RunReport and **no edge is recorded**, because an edge without an honest `dst` would be fabrication. `resolved: false`/`confidence < 1` are reserved for edges whose target IS identified but by heuristic (e.g. unique-method fallback). Information is never dropped silently — it moves to diagnostics (P8).
- **No fabrication** — RIE never invents an edge to look complete (Principle P3). Absence of an edge means "not established," not "does not exist."

### Deterministic tie-breaking

When multiple targets match (overloads, ambiguous re-exports):
1. Prefer the nearest lexical scope.
2. Then same-module over imported.
3. Then declaration order (lowest ordinal).
The chosen edge gets `confidence < 1` and the ambiguity is noted. The rule is fixed so results are reproducible.

## Volume & indexing implications

| Edge type | Typical volume | Index priority |
|---|---|---|
| `CALLS` | very high | `(type, src)`, `(type, dst)` — both directions hot (callees & callers) |
| `REFERENCES` | high | `(type, dst)` — "find all uses" |
| `IMPORTS` | medium | `(type, dst)` — reverse index drives **dependents** for incremental relinking |
| `CONTAINS`/`DECLARES` | medium | `(type, src)` — subtree/decl listing |
| hierarchy | low | either direction |

Concrete indexes: `GraphSchema.md`. Traversal cost controls (depth/edge-type filters, budgets): `QueryModel.md`.

## Edge properties reference

```ts
interface Span { startLine: number; startCol: number; endLine: number; endCol: number } // 1-based

interface CallsProps { callSite: Span; dynamic?: boolean; resolved: boolean; confidence?: number }
interface ImportsProps { specifier: string; importKind: ImportKind; resolved: boolean }
interface ReferencesProps { site: Span; resolved: boolean; confidence?: number }
```

## Evolution

New edge types are additive and must declare endpoints, props, and resolution semantics here, plus a schema version note. Candidates: `TESTS` (test→tested), `COVERS` (coverage), `ROUTES_TO` (API route→handler, V3), `MODIFIED_IN` (git history). Existing edges are never repurposed — new meaning ⇒ new type (`12-Engineering-Standards/VersioningStrategy.md`).
