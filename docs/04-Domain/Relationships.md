# Relationships

The relationships between entities (`RepositoryEntities.md`), with direction, cardinality, and resolution semantics. These become the graph's Edge types (`05-KnowledgeGraph/EdgeTypes.md`); this document is the domain rationale.

## Reading the tables

- **Direction** is `Source → Target`. Edges are directed; traversal can go either way via the query API.
- **Cardinality** uses `1`, `0..1`, `0..*`, `1..*`.
- **Derived?** = whether the edge is computed by linking (cross-file) vs emitted directly during per-file analysis.

## Structural relationships (containment)

| Relationship | Direction | Cardinality | Derived? | Notes |
|---|---|---|---|---|
| **CONTAINS** | Repository → Directory | 1 → 0..* | no | Top-level structure. |
| **CONTAINS** | Directory → Directory | 1 → 0..* | no | Nested folders. |
| **CONTAINS** | Directory → File | 1 → 0..* | no | Files in a folder. |
| **DECLARES** | Module/File → Symbol | 1 → 0..* | no | A module introduces symbols. |
| **MEMBER_OF** | Symbol → Symbol | 0..* → 0..1 | no | Method/field belongs to a class/interface (alternative to nested CONTAINS for symbols). |

Containment is a tree; it's always resolvable within a single file/run and never "unresolved."

## Dependency relationships (module & package)

| Relationship | Direction | Cardinality | Derived? | Notes |
|---|---|---|---|---|
| **IMPORTS** | Module → Module | 0..* | yes | Internal import resolved to a target Module. |
| **IMPORTS** | Module → Package | 0..* | yes | Import resolved to an external Package. |
| **EXPORTS** | Module → Symbol | 0..* | no | Public surface of a module. |
| **DEPENDS_ON** | Package → Package | 0..* | yes | From manifests/lockfiles. |
| **DEPENDS_ON** | Module → Module | 0..* | yes (aggregate) | Optional roll-up of IMPORTS for module-level dep views. |

**Resolution semantics:** IMPORTS carries a `specifier` (the raw import string) and `resolved: boolean`. If resolution fails (e.g. unknown alias), the edge still exists pointing to a best-effort target or is recorded as unresolved with a Diagnostic — the graph never silently drops information (Principle P8).

## Reference relationships (usage)

| Relationship | Direction | Cardinality | Derived? | Notes |
|---|---|---|---|---|
| **CALLS** | Symbol(function/method) → Symbol(function/method) | 0..* | yes | Call graph. `callSite` span in properties. |
| **REFERENCES** | Symbol → Symbol | 0..* | yes | Generic use (read a variable, name a type) not covered by a more specific edge. |
| **INSTANTIATES** | Symbol → Symbol(class) | 0..* | yes | Object creation (where language makes it clear). Optional/language-dependent. |
| **TYPED_AS** | Symbol(var/param/field) → Symbol(type) | 0..1 | yes | Declared type link, where statically available. Optional. |

Reference edges are the ones most affected by resolution quality. V1 targets high precision on the common cases (same-module and imported-symbol references) and records lower-confidence or unresolved cases explicitly rather than guessing (Principle P3: no fabricated edges).

## Type-hierarchy relationships

| Relationship | Direction | Cardinality | Derived? | Notes |
|---|---|---|---|---|
| **EXTENDS** | Symbol(class) → Symbol(class) | 0..* | yes | Inheritance (multiple where the language allows). |
| **IMPLEMENTS** | Symbol(class) → Symbol(interface) | 0..* | yes | Interface conformance. |
| **OVERRIDES** | Symbol(method) → Symbol(method) | 0..1 | yes | Method override link. Optional/language-dependent. |

## Relationship overview (visual)

```mermaid
flowchart TB
    Repo[Repository] -->|CONTAINS| Dir[Directory]
    Dir -->|CONTAINS| Dir
    Dir -->|CONTAINS| File[File]
    File -.->|is a| Mod[Module]
    Mod -->|DECLARES| Sym[Symbol]
    Mod -->|EXPORTS| Sym
    Mod -->|IMPORTS| Mod
    Mod -->|IMPORTS| Pkg[Package]
    Pkg -->|DEPENDS_ON| Pkg
    Sym -->|CALLS| Sym
    Sym -->|REFERENCES| Sym
    Sym -->|EXTENDS / IMPLEMENTS| Sym
    Sym -->|MEMBER_OF| Sym
```

## Edge properties (common)

| Property | On edges | Meaning |
|---|---|---|
| `specifier` | IMPORTS | Raw import string as written in source. |
| `resolved` | IMPORTS, CALLS, REFERENCES | Whether the target was confidently resolved. |
| `importKind` | IMPORTS | `default \| named \| namespace \| sideEffect \| dynamic`. |
| `callSite` | CALLS | Span of the call expression. |
| `dynamic` | CALLS | True if resolved heuristically / possibly dynamic. |
| `confidence` | resolved edges | Optional score for lower-certainty resolutions. |

## Cardinality & performance notes

- **CALLS** and **REFERENCES** are the highest-volume edges (potentially millions on large repos). Storage and indexing target these specifically (`05-KnowledgeGraph/GraphSchema.md`), and traversals are depth-bounded by default (`QueryModel.md`).
- **IMPORTS** forms the module dependency graph used to compute **dependents** for incremental relinking (`IncrementalUpdates.md`). A reverse index on IMPORTS targets is maintained for this.

## Resolution & determinism rules

1. **No fabricated edges.** An edge exists only when analysis (not AI) establishes it. Uncertain cases are marked (`resolved:false`/`confidence`), never invented.
2. **Deterministic tie-breaking.** When multiple candidates match a reference (overloads, ambiguous re-exports), selection follows a documented, deterministic rule (e.g. nearest scope, then declaration order), and ambiguity is flagged.
3. **Stable ordering.** Edge ordinals (for ordered relationships like parameters) are assigned in source order.

## Evolution

New relationships (e.g. `TESTS` linking test symbols to tested symbols, `COVERS` for coverage overlays, `MODIFIED_IN` for git history) are added as new Edge types without altering existing ones — the additive-schema principle (`04-Domain/DomainModel.md`, `12-Engineering-Standards/VersioningStrategy.md`).
