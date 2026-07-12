# Node Types

The complete catalog of Node **Labels**, their **Kinds**, and **properties**. This is the storage-facing counterpart to `04-Domain/RepositoryEntities.md`. Property types use TypeScript notation; the versioned schema and SQLite mapping are in `GraphSchema.md`.

## Common node fields (all labels)

| Field | Type | Notes |
|---|---|---|
| `id` | `string` | Stable, content/structure-derived (see identity rules per label). |
| `label` | `NodeLabel` | One of the labels below. |
| `props` | object | Label-specific properties (below). |

Determinism: no `createdAt`/absolute paths in props. All paths are repo-relative, POSIX-normalized.

## Label: `Repository`

The root. Exactly one per graph.

```ts
interface RepositoryProps {
  name: string;
  vcs: "git" | "none";
  commit?: string;        // provenance only; optional
  schemaVersion: string;  // graph schema version stamped at build
  languages: string[];    // languages detected in this repo
}
```
**ID:** `repo:<name>`.

## Label: `Directory`

```ts
interface DirectoryProps {
  path: string;   // repo-relative, POSIX
  name: string;   // basename
}
```
**ID:** `dir:<path>`.

## Label: `File`

The unit of parsing and incremental change.

```ts
interface FileProps {
  path: string;                 // repo-relative, POSIX — identity source
  name: string;
  ext: string;
  kind: "source" | "config" | "doc" | "data" | "binary" | "generated" | "vendor";
  language?: string;            // for source files
  contentHash: string;          // change detection + cache key
  size: number;                 // bytes
  loc?: number;                 // lines of code (source)
  parseStatus?: "ok" | "partial" | "skipped";
}
```
**ID:** `file:<path>`.

## Label: `Module`

The logical import/export unit backing a source File.

```ts
interface ModuleProps {
  moduleId: string;   // language-resolved module specifier
  language: string;
}
```
**ID:** `mod:<moduleId>` (falls back to backing file path).
**Edges:** `File —CONTAINS→ Module` (or File *is* Module via a 1:1 CONTAINS), `Module —DECLARES/EXPORTS→ Symbol`, `Module —IMPORTS→ Module|Package`.

## Label: `Package`

A dependency unit (internal workspace package or external dependency).

```ts
interface PackageProps {
  name: string;
  version?: string;      // external deps
  external: boolean;     // true = third-party (internals not parsed)
  manifestPath?: string; // internal packages
  ecosystem?: string;    // e.g. "npm"
}
```
**ID:** internal → `pkg:<name>`; external → `pkg:<name>@<version>`.

## Label: `Symbol`

The finest-grained core node. One Label, many **Kinds**.

```ts
type SymbolKind =
  | "function" | "method" | "class" | "interface" | "type"
  | "enum" | "enumMember" | "variable" | "constant"
  | "field" | "property" | "parameter" | "namespace" | "module"
  | "typeAlias" | "constructor" | "getter" | "setter"; // extensible

interface SymbolProps {
  name: string;
  qualifiedName: string;
  kind: SymbolKind;
  visibility: "public" | "private" | "protected" | "internal" | "unknown";
  exported: boolean;
  signature?: string;
  docComment?: string;
  language: string;
  span: { startLine: number; startCol: number; endLine: number; endCol: number }; // 1-based
  fileId: string;         // provenance (also a CONTAINS/DECLARES edge)
  deprecated?: boolean;
}
```
**ID:** `sym:<moduleId>#<qualifiedName>:<kind>[:<disambiguator>]`.
The `disambiguator` deterministically separates overloads/shadows (ordinal in declaration order among same-key siblings).

## Kinds vs Labels — the design rule

We keep **six stable Labels** and push variation into `kind`. Adding `SymbolKind` values (e.g. a language introduces `trait`) is **non-breaking**; adding a Label is a schema change requiring a version bump and migration (`GraphSchema.md`). This bias toward Kinds keeps the schema stable and queries uniform.

## Property conventions

- **Spans** are 1-based, inclusive-start; present for all source-derived symbols.
- **Optional** properties are omitted (not `null`) when absent, for compact, deterministic serialization.
- **Enums** (kind, visibility, fileKind) are closed sets defined in `@priyanshu-dev0104/rie-contracts`; unknown maps to an explicit `"unknown"`, never a free string.
- **No language-specific labels**; language nuance lives in `signature`, `visibility` mapping, and language-tagged props.

## Node summary table

| Label | Purpose | Identity | High-volume? |
|---|---|---|---|
| `Repository` | Root aggregate | `repo:<name>` | no (1) |
| `Directory` | Folder structure | `dir:<path>` | low |
| `File` | Parse/change unit | `file:<path>` | medium |
| `Module` | Import/export unit | `mod:<moduleId>` | medium |
| `Package` | Dependency unit | `pkg:<name>[@ver]` | low |
| `Symbol` | Declaration | `sym:<mod>#<qname>:<kind>` | **high** |

`Symbol` nodes dominate counts; indexing and query patterns are optimized around them (`GraphSchema.md`, `QueryModel.md`).

## Extensibility examples (future, additive)

- `Test` (kind of Symbol or new Label) + `TESTS` edges — testing overlay (V3).
- `Endpoint`/`Route` symbols — API inventory (V3).
- `Commit`/`Author` nodes + `MODIFIED_IN` edges — git-history overlay (future).

Each is added without changing existing labels/queries.
