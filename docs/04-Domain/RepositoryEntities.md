# Repository Entities

The concrete entities RIE models, with their attributes, identity rules, and lifecycle. This is the conceptual source for the graph's Node types (`05-KnowledgeGraph/NodeTypes.md`) — that document is the storage-facing schema; this one is the domain-facing definition.

## Identity principle

Every entity has a **stable, content/structure-derived identity** so that the same real-world thing gets the same Node ID across runs (Principle P3). Identity is *never* insertion order or a random UUID.

## Repository

The root aggregate representing the analyzed codebase.

| Attribute | Notes |
|---|---|
| `name` | Configured or derived from root directory / git remote. |
| `root` | Absolute path (not stored in the portable graph; used at scan time). |
| `vcs` | `git` or `none`; optionally the resolved commit SHA for provenance. |
| `scannedAt` | In the RunReport, **not** the graph (determinism: no timestamps in graph). |

**Identity:** configured repository name (fallback: root directory name). One Repository node per graph.
**Lifecycle:** created on first scan; persists across incremental runs.

## Directory

A folder, capturing organizational structure.

| Attribute | Notes |
|---|---|
| `path` | Repo-relative, POSIX-normalized (`/` separators) for cross-platform determinism. |
| `name` | Basename. |

**Identity:** repo-relative path. **Lifecycle:** created/removed as folders appear/disappear; pruned when empty and gone.

## File

A single file — the **unit of parsing and incremental change**.

| Attribute | Notes |
|---|---|
| `path` | Repo-relative, POSIX-normalized. **Identity source.** |
| `kind` | `source \| config \| doc \| data \| binary \| generated \| vendor` (from Classification). |
| `language` | For source files (from Language Detection); else null. |
| `contentHash` | Deterministic hash of bytes; drives change detection & caching. |
| `size` | Bytes. |
| `loc` | Lines of code (for source). |
| `parseStatus` | `ok \| partial \| skipped` (fail-soft; details in RunReport). |

**Identity:** repo-relative path. A move is modeled as delete + add (git rename detection is a possible future enhancement).
**Lifecycle:** re-hashed each run; re-parsed only when `contentHash` changes.

## Module

The logical import/export unit a source File represents. For most languages 1 File ⇒ 1 Module; some languages/tools differ (e.g. multiple modules per file), handled by the language adapter.

| Attribute | Notes |
|---|---|
| `moduleId` | Language-resolved module specifier (e.g. resolved import path). |
| `file` | Backing File (edge). |
| `exports` | Set of exported Symbols (via EXPORTS edges). |

**Identity:** backing File identity (+ language module discriminator when needed).
**Lifecycle:** tied to its File.

## Package

A distributable dependency unit.

| Attribute | Notes |
|---|---|
| `name` | Package name. **Identity (with scope).** |
| `version` | For external packages (from lockfile/manifest). |
| `external` | `true` for third-party deps; `false` for internal workspace packages. |
| `manifestFile` | Backing manifest File for internal packages (e.g. `package.json`). |

**Identity:** `(name)` for internal; `(name, version)` (or name with version property) for external.
**Lifecycle:** internal packages track their manifest File; external packages appear from manifests/lockfiles and DEPENDS_ON edges.
**Note:** external package *internals* are not parsed (see `DomainModel.md` decision 5).

## Symbol

A named declaration — the finest-grained core entity.

| Attribute | Notes |
|---|---|
| `name` | Simple name (e.g. `login`). |
| `qualifiedName` | Fully-qualified within its module (e.g. `AuthService.login`). |
| `kind` | `function \| method \| class \| interface \| type \| enum \| enumMember \| variable \| constant \| field \| property \| parameter \| namespace \| module \| ...` (extensible). |
| `visibility` | `public \| private \| protected \| internal \| unknown` (language-mapped). |
| `exported` | Whether visible outside its module. |
| `signature` | Language-specific signature string (params/returns where available). |
| `span` | `{ startLine, startCol, endLine, endCol }` — 1-based, for navigation. |
| `docComment` | Leading doc comment text, if present. |
| `language` | Owning language (from its File). |

**Identity:** `(moduleId, qualifiedName, kind, disambiguator)`. The `disambiguator` handles overloads/shadowing deterministically (e.g. an ordinal among same-named siblings in declaration order).
**Lifecycle:** recomputed with its File; stable ID means unchanged symbols keep their identity across runs (crucial for incremental diffs and stable outputs).

## Cross-cutting attributes

- **Spans** are 1-based line/column, always present for source-derived entities, enabling "jump to definition" style outputs and editor integration (V4).
- **Provenance:** every Node records the `File` it came from (a CONTAINS/DECLARES edge), so any graph fact is traceable to source.
- **Determinism guardrails:** paths POSIX-normalized; ordering stable; no timestamps/absolute paths persisted in the portable graph.

## Entity → Node mapping (preview)

| Domain entity | Graph Label | Key kinds |
|---|---|---|
| Repository | `Repository` | — |
| Directory | `Directory` | — |
| File | `File` | via `kind` property |
| Module | `Module` | — |
| Package | `Package` | `external: true/false` |
| Symbol | `Symbol` | `kind: function/class/interface/...` |

Full schema, properties, and indexes: `05-KnowledgeGraph/NodeTypes.md` and `GraphSchema.md`.
