# Existing Solutions

Per-tool notes behind the `CompetitiveAnalysis.md` summary — what each does well, its limits, and what RIE borrows or avoids.

## Knowledge-graph tools (the direct competitor)

### Graphify ([Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify))
- **What:** YC S26; ~75k stars, ~77 contributors, ~1 release/day (July 2026). A Python library + `/graphify` skill for 20+ AI assistants that maps code, docs, PDFs, images, and video into a knowledge graph (`graph.json` + `graph.html` + `GRAPH_REPORT.md`). Tree-sitter AST extraction for code (local, free); LLM subagents extract docs/media; Leiden community detection; god nodes; confidence tags (EXTRACTED/INFERRED/AMBIGUOUS); MCP + HTTP servers; git hooks; PR-impact dashboard.
- **Strengths:** distribution (lives inside the assistants, always-on via hooks); multimodal breadth (36 grammars + PDFs/video/SQL/live DBs); team ergonomics (merge driver for graph.json, hooks); legible report layer; proven economics (~71.5× fewer tokens/query on their public benchmark); exceptional shipping velocity and changelog discipline.
- **Limits:** untyped graph (free-form relation strings, no schema versioning); LLM writes graph edges for non-code content (non-deterministic, non-reproducible); single JSON file + in-memory NetworkX with an enforced size cap (scale ceiling); normalized-label node IDs with a documented recurring ghost-node bug class; no plugin/extension API — every feature is a core change; import/call-resolution long tail dominates their maintenance.
- **RIE borrows:** skill + MCP distribution (`ADR-012`), git-hook auto-rescan, deterministic report output (hubs/clusters), per-language fixture testing, worked-example benchmarks, dogfooding releases. **RIE avoids:** LLM-in-the-loop graph construction, untyped edges, JSON-file storage, breadth-over-accuracy language support.
- **Full analysis:** `Graphify-Analysis-and-PreCode-Plan.md`.

## AI-context / repo-packing tools

### Repomix
- **What:** packs an entire repository into a single AI-friendly file; token counting; formatting for LLMs; broad adoption; MCP integration.
- **Strengths:** dead-simple, instant, one command, no model to build; great for "give an LLM my repo."
- **Limits:** it's a **text blob** — no semantic structure, no queryability, no incremental reuse; context is whole-repo/globbed, so token spend includes noise.
- **RIE borrows:** the "one command, LLM-ready output" ease and token-awareness. **RIE avoids:** treating the repo as unstructured text — RIE selects a relevant *subgraph*.

### Gitingest / repo2txt / similar
- **What:** dump relevant parts of a repo to text for LLM ingestion.
- **Strengths:** trivial, scriptable.
- **Limits:** same as repomix — no structure, no reuse, no incrementality.
- **RIE contrast:** the AI Context plugin is the *structured* successor to this pattern (`07-Plugins/AIContextPlugin.md`).

## Code-intelligence indexers

### ctags / SCIP / LSIF indexers
- **What:** produce symbol indexes / code-nav data (definitions, references).
- **Strengths:** lightweight, established, editor-friendly; SCIP/LSIF are real structured formats.
- **Limits:** focused on nav indexing, not a general reusable *graph* with a plugin platform and multiple output types; often per-language tooling.
- **RIE borrows:** the value of symbol/reference indexing (it's a subset of RIE's graph). **RIE extends:** into a general, queryable, plugin-served graph — and can *export* SCIP-like data as a plugin.

### LSP / editor intelligence
- **What:** live, per-file semantic features (hover, go-to-def, rename) via language servers.
- **Strengths:** deep per-language semantics, real-time, in-editor.
- **Limits:** editor-bound, per-file/session (not a persisted whole-repo artifact), per-language servers; not designed for batch whole-repo understanding or as a reusable data source.
- **RIE contrast:** different shape (whole-repo artifact vs live single-file). RIE **complements** LSP; V4 integrates *with* the editor rather than replacing the LSP (`00-Overview/NonGoals.md`).

## Code-intelligence platforms

### Sourcegraph
- **What:** code search + navigation + intelligence at org scale (hosted/self-hosted).
- **Strengths:** powerful, mature, cross-repo, enterprise features.
- **Limits:** heavyweight platform (deploy/operate), not a "local one-command engine + plugins"; different target (org search) than RIE's reusable-local-graph + AI-context wedge.
- **RIE borrows:** the proof that a semantic code model is valuable at scale. **RIE avoids:** the heavy footprint for V1 — starts local; hosted is V5 (`15-Platform-Evolution/HostedPlatform.md`).

### CodeQL
- **What:** treats code as data queryable in a specialized language, primarily for security/quality.
- **Strengths:** deep semantic model; extremely powerful queries; strong for vulnerability hunting.
- **Limits:** security-oriented; a specialized query language; DB build can be heavy; not aimed at general reusable context/docs/diagrams or a plugin ecosystem.
- **RIE borrows:** "code as queryable data." **RIE avoids:** coupling to a security query DSL — RIE is general-purpose with a friendly query API; security is explicitly a NonGoal (a plugin could *export* facts to such tools).

## AI IDEs / agents (Cursor, Copilot, Claude Code, etc.)
- **What:** LLM-powered coding assistants with their own (often proprietary, opaque) context retrieval.
- **Strengths:** integrated UX; increasingly good retrieval.
- **Limits:** context building is internal/opaque and per-tool; not a reusable, deterministic, inspectable artifact you control.
- **RIE contrast:** RIE produces an **open, deterministic, reusable** graph + context bundle any agent can consume (via file/stdout/MCP) — a shared substrate rather than a walled garden (`15-Platform-Evolution/APIDesign.md`).

## Summary: the actual niche

| Property | Dump tools | Graphify | Indexers | LSP | Platforms | **RIE** |
|---|---|---|---|---|---|---|
| Reusable semantic graph | ✗ | ✓ (untyped) | partial | ✗ | ✓ | ✓ (typed, versioned) |
| Local, one-command, zero-infra | ✓ | ✓ | ✓ | ✓ | ✗ | ✓ |
| Plugin platform (many outputs) | ✗ | ✗ | ✗ | ✗ | limited | ✓ |
| Deterministic & inspectable | ✗ | partial (LLM edges) | partial | n/a | partial | ✓ |
| Scales past memory/JSON limits | n/a | ✗ (size cap) | partial | n/a | ✓ | ✓ (SQLite) |

"Local reusable graph" is taken — Graphify owns it. The open ground is **typed + deterministic + plugin-first + scalable storage**, in the same local, one-command form factor. That's RIE.

## Sources
- [Graphify (GitHub)](https://github.com/Graphify-Labs/graphify) · `Graphify-Analysis-and-PreCode-Plan.md`
- [Repomix](https://repomix.com/), [GitHub](https://github.com/yamadashy/repomix) · Gitingest · SCIP/LSIF indexers · LSP · Sourcegraph · CodeQL · [RepoScope (arXiv)](https://arxiv.org/pdf/2507.14791)
