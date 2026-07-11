# Functional Requirements

What RIE must *do*, by area. Each requirement is testable and traces to a product requirement (`ProductRequirements.md`) and the relevant design doc. `MUST`/`SHOULD`/`MAY` per RFC 2119.

## Scanning & pipeline

| ID | Requirement | Trace |
|---|---|---|
| FR-scan-1 | `rie scan [path]` MUST build/update the graph from a repo with zero required config. | `08-CLI/Commands.md` |
| FR-scan-2 | Discovery MUST honor ignore rules (defaults, `.gitignore`, config, `.rieignore`) with defined precedence. | `06-Pipeline/RepositoryDiscovery.md` |
| FR-scan-3 | Classification MUST tag each file (source/config/doc/data/binary/generated/vendor). | `06-Pipeline/FileClassification.md` |
| FR-scan-4 | Language detection MUST map source files to a registered language; unknown → skipped, recorded. | `06-Pipeline/LanguageDetection.md` |
| FR-scan-5 | Parsing MUST use Tree-sitter and tolerate syntax errors (partial trees). | `06-Pipeline/ParserArchitecture.md` |
| FR-scan-6 | Semantic analysis MUST extract symbols, imports/exports, and intra-file references. | `06-Pipeline/SemanticAnalysis.md` |
| FR-scan-7 | Linking MUST resolve imports and cross-file references, marking `resolved`/`confidence`; MUST NOT fabricate edges. | `06-Pipeline/SemanticAnalysis.md` |
| FR-scan-8 | The graph MUST be persisted via the `GraphStore` (default SQLite). | `05-KnowledgeGraph/GraphSchema.md` |

## Knowledge graph

| ID | Requirement | Trace |
|---|---|---|
| FR-graph-1 | The graph MUST implement the versioned schema (labels/kinds/edges/props). | `05-KnowledgeGraph/*` |
| FR-graph-2 | Node/edge IDs MUST be deterministic (content/structure-derived). | `05-KnowledgeGraph/NodeTypes.md` |
| FR-graph-3 | The graph MUST be queryable via the read-only `GraphQuery` API (lookup/filter/adjacency/bounded traversal/subgraph/search). | `05-KnowledgeGraph/QueryModel.md` |
| FR-graph-4 | The graph MUST update incrementally (delta ∝ change) and equal a cold rebuild of the same state. | `05-KnowledgeGraph/IncrementalUpdates.md` |
| FR-graph-5 | The graph MUST be fully rebuildable from source. | `ADR-001`, `ADR-007` |

## Plugins & outputs

| ID | Requirement | Trace |
|---|---|---|
| FR-plugin-1 | Plugins MUST receive read-only graph access; no write path. | `07-Plugins/PluginArchitecture.md` |
| FR-plugin-2 | Plugins MUST declare capabilities; host MUST enforce them (`network` off by default). | `ADR-010` |
| FR-plugin-3 | A plugin failure MUST NOT abort the run or other plugins. | `07-Plugins/PluginArchitecture.md` |
| FR-plugin-4 | Outputs MUST conform to a versioned output schema and carry a `deterministic` flag. | `ADR-011` |
| FR-ctx-1 | `rie context` MUST produce a structure-aware bundle (seed→expand→rank→assemble) within a token budget, deterministic & offline by default. | `07-Plugins/AIContextPlugin.md` |
| FR-ctx-2 | With `--llm` (and `network` granted), it MAY answer via a configured model; MUST label output non-deterministic. | `07-Plugins/AIContextPlugin.md` |
| FR-report-1 | `rie report` MUST produce a deterministic repo summary (hubs, clusters, entry points, unresolved hotspots, suggested queries) with no LLM/network/clock inputs. | `07-Plugins/ReportPlugin.md` |

## Distribution surfaces (V1, `ADR-012` / `ADR-013`)

| ID | Requirement | Trace |
|---|---|---|
| FR-dist-1 | `rie serve --mcp` MUST expose read-only graph tools over MCP stdio, wrapping the same capability-gated `GraphQuery` given to plugins; no write path. | `ADR-012`, `08-CLI/Commands.md` |
| FR-dist-2 | `rie install [--platform <id>...]` MUST install the platform's declared integration surfaces idempotently, be fully reversible (`rie uninstall`), support project/global scoping, and print what it wrote. | `ADR-012`, `08-CLI/AssistantIntegrations.md` |
| FR-dist-3 | `rie hook install` MUST register post-commit/post-checkout incremental rescans; hook execution failures MUST NOT block the user's git operation. | `ADR-012`, `13-Operations/Caching.md` |
| FR-dist-4 | Installable platforms MUST be defined by declarative Platform Descriptors; adding a platform MUST NOT require installer code changes. | `ADR-013` |
| FR-dist-5 | Installers MUST write only descriptor-declared target paths; shared files MUST be modified only inside RIE marker blocks, structured files only via RIE-namespaced entries; `rie uninstall` MUST restore a byte-identical tree. | `08-CLI/AssistantIntegrations.md`, `13-Operations/Security.md` |
| FR-dist-6 | `rie install --check` MUST detect missing/stale/tampered integrations via `RIE4xxx` diagnostics; `--list` MUST enumerate platforms + install status (`--json`-capable). | `08-CLI/Commands.md` |
| FR-dist-7 | Tier 1 platforms MUST pass an install→verify→uninstall e2e in CI; Tier 2 platforms SHOULD ship template-only (golden-tested). | `ADR-013`, `09-Implementation/TestingStrategy.md` |

## CLI

| ID | Requirement | Trace |
|---|---|---|
| FR-cli-1 | Commands MUST support `--json` (results on stdout, logs/diagnostics on stderr). | `08-CLI/Commands.md` |
| FR-cli-2 | Exit codes MUST follow the defined table; `--fail-on` MUST gate on severity. | `08-CLI/ErrorHandling.md` |
| FR-cli-3 | Graph-consuming commands MUST ensure freshness (scan if stale) or fail with guidance. | `08-CLI/Lifecycle.md` |
| FR-cli-4 | Config MUST be layered (defaults<file<env<flags), schema-validated, explainable (`rie config show`). | `08-CLI/Configuration.md` |
| FR-cli-5 | Diagnostics MUST be coded, actionable, and deterministic. | `12-Engineering-Standards/ErrorHandling.md` |

## Extensibility & languages

| ID | Requirement | Trace |
|---|---|---|
| FR-ext-1 | Adding a language MUST be a new `@rie/lang-*` package (grammar + adapter), no core change. | `06-Pipeline/LanguageDetection.md` |
| FR-ext-2 | Adding an output MUST be a plugin, no core change. | `ADR-002` |
| FR-ext-3 | The plugin API MUST be versioned; incompatible plugins rejected with a clear error. | `12-Engineering-Standards/VersioningStrategy.md` |

## Post-V1 (summarized; detailed on the roadmap)

| ID | Requirement | Version |
|---|---|---|
| FR-v2-1 | Generate docs from the graph (`docs/v1`). | V2 |
| FR-v2-2 | Generate Mermaid diagrams from the graph (`diagrams/v1`). | V2 |
| FR-v3-1 | dead-code, impact-analysis, api-inventory plugins. | V3 |
| FR-v4-1 | VS Code extension over the same core (WASM), watch mode. | V4 |
| FR-v5-1 | Hosted API (REST/GraphQL/MCP), multi-tenant, async scans. | V5 |

## Verification

Every `MUST` has a test: golden-file (pipeline/graph), property (determinism/incremental), integration (plugin/CLI), or eval (context quality). See `09-Implementation/TestingStrategy.md`.
