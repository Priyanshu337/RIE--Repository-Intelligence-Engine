# Competitive Analysis

Where RIE sits relative to existing tools, and where the defensible ground actually is. Based on landscape research (July 2026). Deeper per-tool notes: `ExistingSolutions.md`. Deep-dive on the primary competitor: `Graphify-Analysis-and-PreCode-Plan.md`.

> **The category is not empty.** [Graphify](https://github.com/Graphify-Labs/graphify) (YC S26, ~75k stars, ~77 contributors, ~1 release/day as of July 2026) already ships "turn any folder into a queryable knowledge graph for AI assistants." RIE's positioning is therefore not *graph vs flat dump* — Graphify owns that story — but *engine-grade vs good-enough*: typed, deterministic, schema-versioned, SQLite-backed, plugin-extensible.

## The landscape in two axes

- **Structure axis:** does the tool build a *semantic model* of the code, or just move *text*?
- **Footprint axis:** is it a *lightweight local tool* or a *heavyweight/hosted platform*?

```mermaid
quadrantChart
    title Code understanding tools
    x-axis "Text-only" --> "Semantic structure"
    y-axis "Heavyweight / hosted" --> "Lightweight / local"
    quadrant-1 "Structured + local (the gap)"
    quadrant-2 "Text + local"
    quadrant-3 "Text + heavy"
    quadrant-4 "Structured + heavy"
    "repomix": [0.15, 0.85]
    "gitingest": [0.15, 0.8]
    "ctags": [0.45, 0.9]
    "Graphify": [0.6, 0.85]
    "LSP / editor": [0.75, 0.7]
    "Sourcegraph": [0.85, 0.25]
    "CodeQL": [0.9, 0.2]
    "RIE": [0.85, 0.82]
```

RIE targets the **structured + local** quadrant. That quadrant now has a strong incumbent — Graphify — but Graphify sits mid-axis on structure: its graph is untyped (free-form relation strings, no schema version), stored as a single JSON file with a size cap, and partially LLM-constructed (non-deterministic for mixed corpora). RIE targets the far end of the structure axis: a typed, versioned, deterministic semantic model in a queryable embedded store.

## Category comparison

| Tool / category | Builds semantic graph? | Reusable artifact? | Incremental? | Local, zero-infra? | Plugin platform? |
|---|---|---|---|---|---|
| **repomix / gitingest** (AI dump) | ✗ (text blob) | ✗ | ✗ | ✓ | ✗ |
| **Graphify** | partial (untyped, part-LLM) | ✓ (graph.json) | ✓ (hash cache) | ✓ | ✗ (contribute to core, or nothing) |
| **ctags / scip indexers** | partial (symbols) | partial | some | ✓ | ✗ |
| **LSP / editor intelligence** | ✓ (per-file, live) | ✗ (not whole-repo artifact) | ✓ | ✓ | ✗ (editor-bound) |
| **Sourcegraph** | ✓ | ✓ (hosted index) | ✓ | ✗ (platform) | limited |
| **CodeQL** | ✓ (for security queries) | ✓ (DB) | some | partial | ✗ (query-lang bound) |
| **RIE** | ✓ | ✓ (**the product**) | ✓ | ✓ | ✓ |

## The key contrast: RIE vs the AI-dump tools

repomix and gitingest are the closest "adjacent" tools and the ones users reach for today to feed code to LLMs. They **pack a repository into a single AI-friendly text file**. That's useful, but fundamentally:

| | repomix / gitingest | RIE |
|---|---|---|
| What it produces | one big text blob | a semantic **Knowledge Graph** (+ derived bundles) |
| Structure preserved | no | yes (symbols, imports, calls, deps) |
| Context selection | whole repo / globs | relevant subgraph for the intent |
| Token efficiency | pays for noise | ranked/pruned to what matters |
| Reuse | re-dump each time | query a persistent graph; many outputs |
| Incremental | no | yes |
| Determinism | file order | deterministic ranking |

RIE gives the model a **map**, not a **blob**. Recent research on repository-level code context (call-chain-aware / multi-view context) supports that **structure-aware context improves task success** over flat context — validating the thesis, not just asserting it.

## The key contrast: RIE vs Graphify (the incumbent)

Graphify proved the demand and the economics (their public benchmark: ~71.5× fewer tokens per query vs re-reading files). It won distribution by living *inside* 20+ AI assistants as a `/graphify` skill with always-on hooks. RIE competes one tier up:

| | Graphify | RIE |
|---|---|---|
| Graph model | untyped NetworkX dicts; free-form relation strings; no schema versioning | typed property graph; versioned `GraphSchema`; typed edges with `resolved`/`confidence` |
| Construction | tree-sitter AST for code; **LLM writes graph edges** for docs/PDFs/images | fully deterministic core; AI only in output plugins (`ADR-003`) |
| Storage | single `graph.json`, in-memory NetworkX, enforced size cap | SQLite behind a `GraphStore` interface; incremental deltas (`ADR-007`, `ADR-009`) |
| Identity | normalized-label IDs; documented recurring ghost-node bug class | structure-derived IDs `(fileId, qualifiedName, kind)` with contract tests |
| Extensibility | none — features go into core | versioned plugin API + capability model (`ADR-002`, `ADR-010`) |
| Reach | 36 grammars + multimodal (PDF, video, images) | few languages, high accuracy; code-only by design (NonGoals) |
| Distribution | skill in 20+ assistants; MCP server; git hooks | CLI + MCP server + multi-platform `rie install` (Tier 1: Claude Code, Cursor, Codex, Antigravity, universal AGENTS.md — V1, `ADR-012`/`ADR-013`) + git hooks |

**Who outgrows Graphify → RIE's target:** large monorepos hitting the JSON/memory ceiling; teams needing reproducible, auditable graphs (CI gates, diffs); plugin authors who want a stable typed contract rather than forking core; anyone burned by phantom/ghost edges from fuzzy ID matching or LLM-inferred relations.

**What we take seriously:** their distribution model (meet developers inside their assistant — adopted in `ADR-012`), their report layer (god nodes, communities — adopted as the V1 report plugin), their git-hook auto-rescan ergonomics, and their engineering discipline (per-language fixtures, postmortem-grade changelogs, dogfooding releases).

## The key contrast: RIE vs the platforms

Sourcegraph and CodeQL prove that a semantic model of code is powerful — but they are **heavyweight**: server/hosted deployments, or a specialized query language (CodeQL for security). Neither targets "one local command → a reusable graph → many outputs including AI context, extensible by plugins." RIE is the **lightweight, local, plugin-first** take on the same underlying idea.

## Why RIE is defensible (moat)

1. **Correctness as the product.** A typed, versioned, fully deterministic graph is auditable, diffable, CI-gateable, and trustworthy at scale — properties Graphify's LLM-assisted, untyped model structurally cannot offer without a rewrite.
2. **Plugin-first** — the ecosystem grows without core changes; a category, not a feature. Graphify has no extension surface; every capability is a core PR.
3. **Storage that scales** — SQLite behind an interface vs a size-capped JSON file; the same engine runs CLI → editor → hosted (`15-Platform-Evolution/`).
4. **The graph is a reusable asset** — value compounds across outputs and runs (shared with Graphify; table stakes now, not differentiation).

## Where competitors are strong (honest)

- **Graphify:** massive adoption and community; distribution inside 20+ assistants; multimodal reach; shipping velocity (~1 release/day); a beloved report layer. RIE must match its ergonomics (skill install, hooks, report) while exceeding its correctness — and cannot out-breadth it at launch.
- Dump tools: dead-simple, instant, no model to build — RIE must match their "one command" ease (DX goals).
- Platforms: deep, mature, enterprise features — RIE deliberately starts smaller and local (NonGoals), earning scale over time.
- LSP/editors: superb live single-file intelligence — RIE complements, not replaces (V4 integrates with the editor).

## Positioning statement

> **RIE is the engine-grade repository knowledge graph: typed, deterministic, incrementally correct, and queryable at scale — for the developers and teams that good-enough graphs fail: large monorepos, correctness-sensitive workflows, and plugin authors building on a stable contract.**

## Sources
- [Graphify (GitHub)](https://github.com/Graphify-Labs/graphify) · deep-dive: `Graphify-Analysis-and-PreCode-Plan.md`
- [Repomix](https://repomix.com/) · [repomix (GitHub)](https://github.com/yamadashy/repomix)
- Gitingest (repo→text for LLMs)
- [RepoScope: Call Chain-Aware Multi-View Context for Repository-Level Code Generation](https://arxiv.org/pdf/2507.14791)
- Sourcegraph, CodeQL (structured code intelligence platforms) — see `ExistingSolutions.md`
