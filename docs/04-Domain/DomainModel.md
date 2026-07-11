# Domain Model

The conceptual model of RIE's problem space, independent of storage or implementation. It answers: *what things exist in "a repository's structure," and how do they relate?* The graph schema (`05-KnowledgeGraph/`) is the concrete, versioned realization of this model; this document is the "why" behind it.

Vocabulary is defined in `UbiquitousLanguage.md`; entities and relationships are enumerated in `RepositoryEntities.md` and `Relationships.md`.

## Two domains, cleanly separated

RIE has a **core analysis domain** (structural facts about code) and, at the edges, **consumer domains** (outputs). The model below is entirely the core domain — it contains no notion of "AI context" or "diagram," because those are consumers, not domain concepts (Principle P1/P2).

```mermaid
flowchart LR
    subgraph Core["Core analysis domain (this model)"]
      repo[Repository] --- struct[Structure: files, modules, symbols, deps]
    end
    subgraph Consumers["Consumer domains (plugins)"]
      ai[AI context]
      docs[Documentation]
      diag[Diagrams]
    end
    struct -->|read-only| Consumers
```

## The conceptual entity map

```mermaid
erDiagram
    REPOSITORY ||--o{ DIRECTORY : contains
    DIRECTORY ||--o{ DIRECTORY : contains
    DIRECTORY ||--o{ FILE : contains
    REPOSITORY ||--o{ PACKAGE : declares
    FILE ||--o| MODULE : "is a"
    MODULE ||--o{ SYMBOL : declares
    MODULE ||--o{ MODULE : imports
    MODULE ||--o{ PACKAGE : "depends on"
    SYMBOL ||--o{ SYMBOL : "references / calls"
    SYMBOL ||--o{ SYMBOL : "extends / implements / member-of"
    PACKAGE ||--o{ PACKAGE : "depends on"
```

## Entities (conceptual)

| Entity | What it represents | Identity |
|---|---|---|
| **Repository** | The whole analyzed codebase; the root aggregate. | Repo root path / configured name |
| **Directory** | A folder; organizational structure. | Repo-relative path |
| **File** | A single file; the unit of parsing and incremental change. | Repo-relative path |
| **Module** | The logical import/export unit a source File represents. | File identity (+ language module semantics) |
| **Package** | A distributable dependency unit (internal workspace pkg or external dep). | Package name (+ version for external) |
| **Symbol** | A named declaration (function/class/interface/…). | `(module, qualifiedName, kind)` |

Details, attributes, and lifecycle in `RepositoryEntities.md`.

## Relationships (conceptual)

| Relationship | Meaning | Example |
|---|---|---|
| **contains** | Structural containment. | Directory contains File; File declares Symbol |
| **declares / defines** | A module introduces a symbol. | `auth.ts` declares `login()` |
| **imports / exports** | Module-to-module visibility. | `api.ts` imports `login` from `auth.ts` |
| **references / calls** | Use of a declared symbol. | `handler()` calls `login()` |
| **extends / implements** | Type hierarchy. | `AdminUser extends User` |
| **depends on** | Package/module dependency. | Module depends on `express` package |

Full edge catalog with directions/cardinalities in `Relationships.md` and `05-KnowledgeGraph/EdgeTypes.md`.

## Aggregates & consistency boundaries

Borrowing DDD framing to reason about identity and update units:

- **Repository** is the aggregate root of a scan.
- **File** is the **unit of change and consistency** for incremental updates: a File and the Symbols it declares are (re)computed together; cross-file edges are reconciled in the linking Stage. This is why incrementality is file-granular (`05-KnowledgeGraph/IncrementalUpdates.md`).
- **Package** dependency data forms a separate sub-aggregate sourced from manifests (e.g. `package.json`), reconciled with import edges.

## Modeling decisions (and why)

**1. Few Labels, many Kinds.** Rather than a Label per symbol variety (`Function`, `Class`, `Interface`, …), we use one `Symbol` Label with a `kind` property.
- *Why:* a stable, small schema; queries like "all symbols in file X" stay simple; new kinds don't break the schema.
- *Trade-off:* label-scoped queries need a `kind` filter. Acceptable; indexed.
- *Alternative:* explicit sub-labels — more "typed," but brittle and explodes the schema. Rejected.

**2. References are Edges, not Nodes.** A call site is a CALLS edge with a span property, not a first-class Reference node.
- *Why:* keeps the graph compact; the common query is "who calls X," which is edge traversal.
- *Trade-off:* representing rich per-call-site data is limited to edge properties. If future needs demand call-site nodes (e.g. dataflow), the schema can add a `CallSite` Label additively.
- *Alternative:* reference nodes everywhere — heavier graph, slower, rarely needed for V1's outputs. Deferred.

**3. Diagnostics are not in the graph.** Parse errors and unresolved references live in the RunReport.
- *Why:* the graph models *the code's structure*, not *the analysis process*. Keeps the graph clean and its schema stable.
- *Trade-off:* consumers wanting quality signals read the RunReport separately. Acceptable.

**4. Language-neutral core, language detail in properties.** The model uses neutral concepts (Module, Symbol) with language-specific nuance in properties (e.g. `Symbol.language`, `Symbol.signature`, visibility semantics).
- *Why:* Principle P5 (language-agnostic core). Adding a language doesn't change the model.
- *Trade-off:* some language-specific relationships (e.g. Rust traits vs TS interfaces) map onto shared edges (IMPLEMENTS) with property nuance. Documented per language adapter.

**5. External packages are modeled, their internals are not.** We record a `Package{external:true}` node and DEPENDS_ON edges, but we do not parse `node_modules`.
- *Why:* scope and performance; the interesting structure is the user's code.
- *Trade-off:* cross-boundary calls into deps resolve to the Package, not to internal dep symbols. Sufficient for V1 outputs; deep dep analysis is a future option.

## How the model evolves

The domain model is intentionally **additive**: new Kinds, new Edge types, and new Properties extend it without breaking existing consumers. Structural changes (new Labels, changed identity rules) are schema-versioned migrations (`05-KnowledgeGraph/GraphSchema.md`, `12-Engineering-Standards/VersioningStrategy.md`). Future domains — e.g. tests-as-first-class, runtime/coverage overlays, git history — attach as new Labels/Edges rather than reshaping the core.
