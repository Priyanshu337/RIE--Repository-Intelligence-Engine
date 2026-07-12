# Ubiquitous Language

A single, shared vocabulary used consistently across code, docs, CLI output, and the graph schema. When these terms appear in this handbook, they mean exactly what's defined here. (Term consistency is a verification item — see `00-Overview/README.md`.)

> Rule: if a concept has a name here, use *that* name everywhere — in `@priyanshu-dev0104/rie-contracts` types, CLI help text, log messages, and prose. Divergent synonyms are bugs.

## Core process terms

| Term | Definition |
|---|---|
| **Repository** | The input codebase RIE analyzes (a filesystem tree, usually a git working tree). RIE reads it; it never writes to or executes it. |
| **Scan** / **Run** | One execution of the pipeline over a Repository, producing or updating the Knowledge Graph. A **cold** run has an empty cache; an **incremental** run reuses cached artifacts. |
| **Pipeline** | The ordered set of Stages that transform a Repository into the Knowledge Graph. |
| **Stage** | One step of the pipeline (Discovery, Classification, Language Detection, Parsing, AST Normalization, Semantic Analysis, Cross-file Linking, Graph Build). A pure function of its input Artifact + config + version. |
| **Artifact** | The typed, serializable data passed between Stages (e.g. FileSet, ParseTree, FileFacts). |
| **Frontend / Middle-end / Backend** | Compiler phases: Frontend = source→syntax; Middle-end = syntax→semantics; Backend = a Plugin lowering the IR to an Output. |

## The graph (the product)

| Term | Definition |
|---|---|
| **Knowledge Graph** (KG) | The typed property graph of the Repository — the system's intermediate representation (IR) and its core product. |
| **Node** | A vertex in the KG representing an entity (Repository, Directory, File, Module, Package, Symbol). Has a stable **ID**, a **label**, and **properties**. |
| **Edge** | A directed, typed relationship between two Nodes (e.g. IMPORTS, CALLS, DECLARES). Has a **type**, endpoints, and optional properties. |
| **Label** | A Node's primary type (e.g. `File`, `Symbol`). A small, stable set; finer distinctions use the `kind` property. |
| **Kind** | A property refining a Node within its Label (e.g. a `Symbol` with `kind: "function"`). Extensible without schema-breaking new labels. |
| **Property** | A typed key/value on a Node or Edge (e.g. `File.language`, `Symbol.signature`). |
| **Symbol** | A named declaration in source (function, class, interface, method, variable, type, enum, field, namespace, …). |
| **Reference** | A use of a Symbol. Modeled as an Edge (e.g. CALLS, REFERENCES) from the using site's Symbol/File to the declared Symbol. |
| **Binding / Resolution** | Determining which declared Symbol a Reference refers to. **Resolved** = target found; **Unresolved** = not found (recorded, not fatal). |
| **Module** | A logical unit of code, typically one File, that can import/export Symbols. |
| **Package** | A distributable dependency unit with a manifest (e.g. an npm package). `external: true` for third-party deps not in the Repository. |
| **Subgraph** | A connected subset of the KG returned by a query (e.g. the neighborhood around a Symbol). |

## Storage & query

| Term | Definition |
|---|---|
| **GraphStore** | The interface for persisting and querying the KG. The default implementation is SQLite. See `05-KnowledgeGraph/`, `10-ADR/ADR-007-GraphStorage-SQLite-Default.md`. |
| **Graph Schema** | The versioned contract defining allowed Labels, Kinds, Edge types, and Properties. `05-KnowledgeGraph/GraphSchema.md`. |
| **GraphQuery** | The read-only query API handed to Plugins (getNode, findNodes, neighbors, traverse, subgraph, search). |
| **Delta** | The set of Node/Edge upserts and deletions applied to the KG during an incremental run. |

## Extension & output

| Term | Definition |
|---|---|
| **Plugin** | An extension that consumes a read-only view of the KG and produces an Output. First-party Plugins (AI Context, Docs, Diagrams, Dependency Graph) use the same API as third-party ones. |
| **Hook** | A named point in a Plugin's lifecycle the host invokes (e.g. `analyze`, `generate`). `07-Plugins/PluginArchitecture.md`. |
| **Capability** | A permission a Plugin declares and the host must grant (e.g. `readGraph`, `writeOutput`, `network`). |
| **Output** / **Artifact (output)** | A Plugin's product (a context bundle, a markdown doc, a Mermaid diagram, a JSON report). Governed by an **Output Schema**. |
| **Engine / Plugin API version** | The semver contract Plugins compile against. `12-Engineering-Standards/VersioningStrategy.md`. |

## Distribution & assistant integration

| Term | Definition |
|---|---|
| **Assistant Platform** | An AI coding tool RIE installs its integration into (Claude Code, Cursor, Codex, Antigravity, …), identified by a kebab-case id. `08-CLI/AssistantIntegrations.md`. |
| **Platform Descriptor** | The declarative data describing one Assistant Platform: id, tier, scopes, template files with target paths and ownership modes, hook wiring, MCP registration, verify probes (`ADR-013`). |
| **Platform Template** | A static file bundled with the CLI, rendered from the canonical instruction core and written by `rie install`. Versioned as `integration-templates/v1`. |
| **Integration Surface** | One installed artifact on a platform: an instruction/rule file, a skill, an Assistant Hook, or an MCP registration. |
| **Marker Block** | The delimited region (`rie:begin` … `rie:end`, carrying the template version) that is the *only* part of a shared file (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`) RIE may modify. |
| **Install Scope** | Where an integration lands: `project` (repo-local files) or `global` (user-level config). |
| **Platform Tier** | Verification level: **Tier 1** = V1-blocking, CI-verified install→verify→uninstall e2e; **Tier 2** = template-only, best-effort (`ADR-013`). |

## Operational

| Term | Definition |
|---|---|
| **Incremental cache** | The content-addressed store of Stage Artifacts enabling work-skipping across runs (`13-Operations/Caching.md`). |
| **Content hash** | A deterministic hash of a file's bytes (and/or an artifact's inputs) used for cache keys and change detection. |
| **Diagnostic** | A structured message about a problem (parse error, unresolved reference, unsupported language) with a stable **code**, **severity**, and source **span**. Lives in the **RunReport**, not the graph. |
| **RunReport** | The per-run summary: counts, timings, versions, and Diagnostics. |
| **Dependents** | The set of Files that import from a given File — recomputed during incremental linking. |

## Deliberately avoided / disambiguated terms

- **"Index"** — avoid as a noun for the graph; say **Knowledge Graph**. ("Index" is fine for a DB index or a full-text index.)
- **"Parse the meaning"** — parsing yields *syntax*; recovering *meaning* is **semantic analysis**. Keep them distinct.
- **"AI understands the repo"** — RIE builds the understanding (the graph); AI *consumes* it. Phrase accordingly.
- **"Dependency"** — qualify it: a **Package dependency** (external) vs a **module dependency** (internal import edge).
- **"Token"** — reserve for LLM tokens (context budgeting), not lexer tokens; say **lexeme**/**syntax node** for parsing.
- **"Hook"** — always qualify: a **Plugin Hook** (plugin lifecycle, `07-Plugins/`), a **Git Hook** (`rie hook`), or an **Assistant Hook** (platform-side PreToolUse/BeforeTool nudge, `08-CLI/AssistantIntegrations.md`).
- **"Platform"** — always qualify: an **Assistant Platform** (`rie install` target), an **OS platform** (packaging), or the **Hosted Platform** (V5).

## Naming conventions derived from this vocabulary

- Graph Labels: `PascalCase` singular — `File`, `Symbol`, `Package`.
- Edge types: `SCREAMING_SNAKE_CASE` verbs — `IMPORTS`, `CALLS`, `DECLARES`.
- Kinds & property keys: `camelCase` — `qualifiedName`, `kind: "interface"`.
- Diagnostic codes: `RIE####` (e.g. `RIE1001`). See `12-Engineering-Standards/ErrorHandling.md`.
- Assistant Platform ids: `kebab-case` — `claude-code`, `gemini-cli`.
