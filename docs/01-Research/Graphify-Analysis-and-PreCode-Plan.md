# Graphify Deep-Dive & RIE Pre-Code Readiness Plan

**Date:** 2026-07-04 · **Status:** Review input before Phase 0 (M0)
**Subject:** [Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify) (canonical repo: `safishamsi/graphify`)

> **Why this document exists.** RIE's handbook (103 docs) claims "the category is empty" (`00-Overview/Vision.md`) and its `CompetitiveAnalysis.md` covers repomix, gitingest, ctags/SCIP, LSP, Sourcegraph, and CodeQL — but never mentions Graphify: a YC S26 company with **~75k GitHub stars, ~77 contributors, ~130 releases (≈1/day), v0.9.6 shipped today (2026-07-04)** that turns any folder into a queryable knowledge graph for AI assistants. This is the single largest gap in our research. This document analyzes Graphify end-to-end and converts the findings into concrete pre-coding actions.

---

## 1. What Graphify is

A Python library + AI-assistant **skill**. A user types `/graphify .` inside Claude Code, Codex, Cursor, Gemini CLI, or 20+ other assistants; Graphify maps the project (code, docs, PDFs, images, videos) into a knowledge graph the assistant queries instead of grepping files. Output is three files in `graphify-out/`: `graph.json` (full graph, NetworkX node-link format), `graph.html` (interactive viewer), `GRAPH_REPORT.md` (god nodes, surprising connections, suggested questions).

**Positioning overlap with RIE:** "map the repo into a queryable graph so AI stops re-reading files" — this is RIE's PG-1/PG-2 thesis, already shipped and massively adopted.

## 2. Architecture

- **Shape:** a skill orchestrating a standalone Python library. No monorepo, no plugin system, no storage abstraction.
- **Pipeline (functional, one module per stage):**
  `detect() → extract() → build_graph() → cluster() → analyze() → report() → export()`
  Stages communicate via plain Python dicts and NetworkX graphs; no shared state; side effects confined to `graphify-out/`.
- **Graph model:** untyped property graph in NetworkX. Nodes: `{id, label, file_type, source_file, source_location}`. Edges: `{source, target, relation (free-form verb string), confidence, confidence_score, source_file}`. Hyperedges (3+ node group relations) in `G.graph["hyperedges"]`. No schema versioning; `validate.py` enforces only the extraction dict shape.
- **Node identity:** `ids.py` is the "single source of truth for node-ID normalization" (NFKC → non-word runs → underscore → casefold). The module docstring admits a **recurring ID-drift bug class** (#811 Unicode collapse, #550 same-filename collisions, #1033 AST-vs-LLM mismatch, #1104) because three producers (AST extractor, LLM subagents, graph builder) must agree on IDs.
- **Storage:** a single `graph.json` file. No embedded DB. A graph-size cap is enforced at load (`_enforce_graph_size_cap_or_exit`) — the in-memory/JSON design has a real scale ceiling. SQLite appears only as an optional MCP-toolkit integration, Neo4j/FalkorDB only as push-export targets.

## 3. Pipeline detail (three passes)

1. **Pass 1 — Code (local, free, deterministic-ish):** tree-sitter AST extraction over **36 grammars** (+ regex extractors for Apex; optional Terraform/HCL, DreamMaker). Extracts classes, functions, imports, call graphs, inline rationale comments (`# NOTE:`, `# WHY:`, `# HACK:`), plus a call-graph second pass for `INFERRED` edges. SQL gets deterministic table/view/FK/JOIN extraction; package manifests (`pyproject.toml`, `go.mod`, `pom.xml`) produce canonical package nodes; live PostgreSQL and Cargo workspace introspection are optional. Code is **never** sent to an LLM.
2. **Pass 2 — Video/audio (local):** faster-whisper transcription, prompt-seeded with the graph's current god nodes; transcripts cached.
3. **Pass 3 — Docs/PDFs/images (LLM, costs tokens):** parallel LLM subagents (via the host assistant, or headless backends: Gemini, Claude, OpenAI, DeepSeek, Kimi, Ollama, Bedrock, Azure, claude-cli) emit JSON fragments merged into the graph. **The LLM writes graph nodes/edges** — graph construction is *not* deterministic for mixed corpora.

**Post-processing:** Leiden community detection (no embeddings — LLM-extracted `semantically_similar_to` edges shape communities), god-node ranking, "surprising connections" scoring, LLM community labeling, confidence rubric (`EXTRACTED`=1.0; `INFERRED` 0.55–0.95 discrete scale; `AMBIGUOUS` flagged for review).

**Incrementality:** SHA256 content-hash cache (`graphify-out/cache/`); `--update` re-extracts changed files only; `watch` mode; **git post-commit/post-checkout hooks** auto-rebuild (AST-only, no API cost); a **git merge driver union-merges `graph.json`** so two devs never hit conflict markers; `affected.py` computes blast radius over a fixed relation set (calls, imports, inherits, …).

## 4. Query & serving surface

- CLI: `query` (budgeted subgraph answers, `--dfs --budget`), `path A B`, `explain NODE`, `graph stats`.
- **MCP stdio server** (+ shared HTTP server): tools `query_graph`, `get_node`, `get_neighbors`, `shortest_path`, `god_nodes`, `graph_stats`, `get_community`, `list_prs`, `get_pr_impact`.
- **Always-on integration:** per-platform install writes persistent instructions (`CLAUDE.md`/`AGENTS.md`/`.cursor/rules/`) and — where supported — **PreToolUse hooks that intercept grep/read calls and redirect the assistant to `graphify query`**. This is the key distribution/retention mechanic.
- Exports: Obsidian vault, markdown wiki, SVG, GraphML, Mermaid call-flow HTML, Neo4j/FalkorDB Cypher.
- Adjacent features: PR dashboard with AI triage and merge-conflict-risk via shared communities; cross-project global graph; work-memory (`save-result`/`reflect` → `LESSONS.md` + per-node lesson overlay).

## 5. Engineering standards & operations

| Area | Graphify practice |
|---|---|
| Language/tooling | Python 3.10+, `uv` + committed `uv.lock`, `--frozen` in CI (no lock churn) |
| Tests | pytest, **124 test files**, one per module; per-language fixture files; pure unit tests (no network, no FS outside `tmp_path`) |
| CI | GitHub Actions: test matrix (3.10/3.12), end-to-end install verification, **generated-artifact drift checks** (skill files generated from fragments; CI fails on hand-edits), bandit + pip-audit (non-blocking) |
| Release | ~1 release/day to PyPI (`graphifyy`); release workflow **dogfoods** — builds Graphify's own graph as a release asset |
| Changelog | Exceptional discipline: every fix names the issue, the contributor, the root cause, and the mechanism (reads like a postmortem log) |
| Branching | Skill-version branches `v1..v8`; active dev on `v8`; conventional commits (`fix:`/`feat:`/`docs:`) |
| Security | `SECURITY.md` threat model; all external input through `security.py` (URL validation, no file:// redirects, size caps, path confinement to `graphify-out/`, label sanitization) |
| Privacy/ops | No telemetry; local query log (opt-out); explicit data-residency guidance per LLM backend; Dockerfile; README in **31 languages** |
| Benchmarks | `worked/` folders = real corpora with committed outputs anyone can reproduce; headline claim: **71.5× fewer tokens/query** on a 52-file mixed corpus |

## 6. Infrastructure & roadmap

- **Infra:** none required — local tool, optional MCP/HTTP server, optional Neo4j/FalkorDB push, Docker image. Distribution = PyPI + per-assistant skill installers.
- **Roadmap direction:** **Penpax** (graphifylabs.ai) — an always-on, on-device layer applying the same graph to meetings, browser history, email, files, and code. I.e., their "V5" is a personal memory layer, not a team code-intelligence server. RIE's hosted/team direction (`15-Platform-Evolution/`) is *not* where they are heading.

## 7. Head-to-head: RIE (planned) vs Graphify (shipped)

| Dimension | Graphify (shipped) | RIE (designed) | Verdict for RIE |
|---|---|---|---|
| Graph model | Untyped NetworkX dicts, free-form relation strings, no schema version | Typed property graph, versioned schema, typed edges with `resolved`/`confidence` | **RIE stronger** — real differentiator |
| Determinism | AST pass mostly deterministic; LLM writes graph for docs; ordering bugs fixed reactively (#1632) | Deterministic core is a P0 invariant; AI only in output plugins | **RIE stronger** (and validated — their nondeterminism caused real bugs) |
| Storage | Single `graph.json`, in-memory NetworkX, hard size cap | SQLite behind `GraphStore` interface; incremental deltas | **RIE stronger at scale** |
| Identity | Casefolded label normalization; recurring ghost-node bug class | Structure-derived IDs `(fileId, qualifiedName, kind)` | **RIE stronger** — but needs contract tests from day one (they have `test_id_normalization_contract.py` for a reason) |
| Import/call resolution | Per-language resolvers, long tail of fixes every release | Honest `resolved`/`confidence`; ≥95% accuracy gate | **Even** — their changelog proves this is where all the maintenance cost lives |
| Language breadth | 36 grammars + regex extractors | 1–2 languages at V1 (accuracy-first) | **Graphify wider**; RIE's anti-metric ("don't count languages") is the right posture |
| Incremental | SHA256 cache, git hooks, watch, merge driver | Content-addressed cache + delta + dependents relink | **Even** — RIE more principled; Graphify has shipped ergonomics (hooks, merge driver) RIE's docs lack |
| Understanding layer | Leiden communities, god nodes, surprising connections, LLM labels | Not in V1 scope | **Graphify stronger** — this is what makes their report legible |
| Query surface | CLI + MCP + HTTP; budgeted subgraph answers | CLI + read-only GraphQuery for plugins | **Graphify stronger today** — MCP is table stakes now |
| Extensibility | None (contribute to core, or nothing) | Versioned plugin API + capability model | **RIE stronger** — the genuine platform play |
| Distribution | Skill inside 20+ assistants; PreToolUse hooks make it always-on | `npx rie` standalone CLI | **Graphify decisively stronger** — this is *why* they won |
| Multi-modal | Docs, PDFs, images, video, SQL, live DBs | Code + manifests only | Graphify wider; out of RIE scope (correctly, per NonGoals) |

## 8. What Graphify validates in RIE's plan

Tree-sitter for multi-language parsing (ADR-006). Local-first, zero-infra (ADR-005/007 direction). Content-hash incrementality (ADR-009). Confidence/resolution honesty on edges (EdgeTypes' `resolved`/`confidence` ≈ their EXTRACTED/INFERRED/AMBIGUOUS — independently converged). Fail-soft per-file isolation (their #1631 crash-on-one-bad-chunk fix shows why it's P0). Determinism as a guarantee (their run-to-run ordering bugs are the counterfactual). "Graph as reusable artifact queried many times" — their 71.5× token benchmark is public proof of RIE's core economic argument.

## 9. What Graphify contradicts or exposes

1. **"The category is empty" is false.** Vision.md and CompetitiveAnalysis.md must be rewritten around a 75k-star incumbent. RIE's wedge cannot be "graph instead of flat dump" — Graphify already owns that story. RIE's honest wedge: **correct, typed, deterministic, queryable-at-scale graphs with a real plugin platform** — the "compiler-grade" tier above Graphify's "good-enough + LLM glue" tier.
2. **Distribution is the product.** Graphify won by living *inside* the assistants (skill + hooks), not beside them. RIE V1 as a standalone CLI with no MCP server and no skill is launching where users aren't.
3. **The report layer matters.** RIE V1 produces a graph and context bundles but no human-legible "here's your architecture" summary (communities, hubs). That's Graphify's most-loved surface and RIE defers it to V2/V3.
4. **Resolution long-tail is the real cost center.** ~Every Graphify release is import/call-resolution fixes across languages. RIE's ≥95% accuracy gate on 2 languages is the right scope, but budget most of M2 for it.
5. **Team ergonomics ship early there** (git hooks, merge driver, PR impact). RIE defers all team features to V5 — hooks and a merge story are cheap and should not wait.

## 10. Pre-code readiness plan (do before Phase 0 coding)

> **Status update (2026-07-04): Gate G0 is CLOSED.** All items below were applied to the handbook. Decisions taken: **(a)** MCP server + assistant-skill install + git hooks join V1 (`ADR-012-Distribution-and-MCP.md`); **(b)** license = **Apache-2.0** (`02-Requirements/Constraints.md` C-legal-1); **(c)** deterministic **report plugin** joins M3 (`07-Plugins/ReportPlugin.md`). Milestones/DevPlan/SuccessMetrics/TestingStrategy amended accordingly. **The project is clear to start M0.**

The existing `09-Implementation/DevelopmentPlan.md` (M0–M4) is sound and stays. Add a **Gate G0 — docs corrections** ahead of it, then two scope amendments.

### Gate G0 — handbook corrections (blocking; ~1–2 days of writing)

| # | Action | File(s) |
|---|---|---|
| G0.1 | Add Graphify row + deep-dive link to competitive analysis; delete/replace every "category is empty" claim | `01-Research/CompetitiveAnalysis.md`, `ExistingSolutions.md`, `00-Overview/Vision.md` |
| G0.2 | Rewrite positioning: RIE = *deterministic, typed, schema-versioned, SQLite-backed engine with a plugin platform* vs Graphify's *LLM-assisted, JSON-file, skill-first tool*. Name the target user who outgrows Graphify (monorepos, correctness-sensitive teams, plugin authors) | `01-Research/CompetitiveAnalysis.md`, `ProblemStatement.md`, `UserPersonas.md` |
| G0.3 | Decide distribution posture: add an **MCP server** (as a capability-gated plugin or CLI subcommand) and an **assistant-skill install** (`rie install`) to V1 scope, or explicitly ADR why not | new `ADR-012-Distribution-and-MCP.md`, `11-Roadmap/V1.md`, `08-CLI/Commands.md` |
| G0.4 | Add git-hook auto-rescan (`rie hook install`, post-commit incremental) to V1 or early V2 scope — cheap, high retention | `08-CLI/Commands.md`, `11-Roadmap/V1.md` or `V2.md` |
| G0.5 | Decide whether a minimal **report output** (top hubs, module clusters, suggested queries — deterministic, no LLM needed) joins M3 as a second first-party plugin, proving PG-3 (≥2 outputs per scan) at launch | `07-Plugins/`, `09-Implementation/Milestones.md` |
| G0.6 | Update SuccessMetrics: baseline comparisons must include **Graphify**, not just repomix (win-rate eval vs both) | `00-Overview/SuccessMetrics.md` |
| G0.7 | License decision (currently "TBD") — blocking for any public code | root `README.md`, `02-Requirements/Constraints.md` |

### Scope amendments to M0–M4 (informed by Graphify's failure modes)

- **M0:** add an **ID-stability contract test** to `@priyanshu-dev0104/rie-testkit` from day one (Graphify's ghost-node bug class #811/#550/#1033/#1104 is the cautionary tale). Add generated-artifact drift checks to CI if any files are generated.
- **M1:** golden tests must include **parallel == serial** and **run-to-run ordering** assertions (Graphify shipped completion-order nondeterminism to prod, #1632).
- **M2:** treat import-resolution edge cases as the milestone's main budget; adopt Graphify-style per-language fixture files + one test file per resolver; keep the honest `resolved:false` path exercised.
- **M3:** eval baseline = repomix **and** `graphify query`; add the token-efficiency benchmark (their 71.5× claim sets the public bar; publish a `worked/`-style reproducible corpus).
- **M4:** release checklist adopts: changelog with root-cause entries, security scanners (npm-audit/CodeQL equivalent of their bandit/pip-audit), dogfood step (build RIE's graph of RIE as a release artifact).

### Engineering standards worth importing (into `12-Engineering-Standards/`)

Committed lockfile + frozen installs in CI · one-test-file-per-module convention · `worked/` reproducible example corpora as living benchmarks · postmortem-grade changelog entries · CI job that verifies install end-to-end (`npx rie --help` on a clean runner).

### Explicitly *not* copying

LLM-written graph edges (violates ADR-003) · untyped relation strings (violates ADR-011/GraphSchema) · single-JSON-file storage (violates ADR-007) · 36-language breadth at launch (violates the accuracy-over-breadth anti-metric) · multimodal ingestion (NonGoals).

## 11. Go / no-go

**Go for M0 once Gate G0 closes.** The architecture handbook is unusually complete (contracts, ADRs, milestones, testable exits) — the plan quality is not the risk. The risks are (a) positioning against an incumbent the docs don't acknowledge, and (b) launching without the distribution surfaces (MCP/skill/hooks) that made that incumbent win. Both are fixed by G0, which is documentation work, not code.

---

### Sources

- Graphify repo (cloned & analyzed at v0.9.6, 2026-07-04): [github.com/Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify) — `README.md`, `ARCHITECTURE.md`, `docs/how-it-works.md`, `CHANGELOG.md`, `SECURITY.md`, `pyproject.toml`, `.github/workflows/`, `graphify/` source (`ids.py`, `affected.py`, `serve.py`, `security.py`)
- Traction figures: [Augment Code — Graphify hits 63.2K stars](https://www.augmentcode.com/learn/graphify-63k-stars-knowledge-graphs), [alphamatch.ai overview (~74.8k stars)](https://www.alphamatch.ai/blog/graphify-knowledge-graph-ai-coding-2026), [graphify.net](https://graphify.net/), [graphifylabs.ai (Penpax)](https://graphifylabs.ai/)
- RIE handbook: `docs/00-Overview/`, `01-Research/`, `03-Architecture/`, `05-KnowledgeGraph/`, `06-Pipeline/`, `09-Implementation/`, `10-ArchitectureDecisionRecords/`, `11-Roadmap/`
