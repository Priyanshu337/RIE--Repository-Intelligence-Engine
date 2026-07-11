# ADR-005: TypeScript / Node.js Runtime

- **Status:** Accepted
- **Date:** 2026-07
- **Related:** ADR-006 (Tree-sitter), ADR-008 (Monorepo), `12-Engineering-Standards/ProjectStructure.md`
- **Principles upheld:** P10 (portable), P12 (DX), P5 (language-agnostic via ecosystem)

## Context

RIE needs an implementation language/runtime for a CLI now, a VS Code extension later (V4), and a hosted service eventually (V5). Selection criteria: parser ecosystem, distribution, editor/browser (WASM) path, performance on large repos, contributor pool, and solo-maintainer velocity.

## Decision

**Implement RIE in TypeScript on Node.js (ESM, Node 20+ LTS).** Use native addons where performance-critical (Tree-sitter, SQLite) with WASM fallbacks for portability.

## Rationale

- **VS Code path (V4).** VS Code extensions are TypeScript/Node; a TS core reuses directly in the editor — a major roadmap payoff.
- **Best parser & tooling ecosystem.** Tree-sitter has strong Node bindings *and* WASM (`web-tree-sitter`); npm distributes plugins and grammars; the JS/TS ecosystem for CLIs, config, and testing is deep (`ADR-006`).
- **Portability (P10).** Node runs everywhere; the same code compiles/bundles to WASM contexts (editor/browser) — one language across the entire runtime roadmap.
- **DX & contributor pool (P12).** TypeScript gives strong types for the plugin API and graph schema; the contributor pool for a dev tool skews heavily JS/TS, lowering the barrier to plugins and PRs.
- **Solo-maintainer velocity.** Fast iteration, huge library surface, one language for core + CLI + extension + plugins.

## Alternatives considered

| Alternative | Pros | Cons | Verdict |
|---|---|---|---|
| **Rust (pure)** | Top performance; native Tree-sitter; great for a compiler-style engine; WASM | Slower solo velocity; smaller plugin-author pool for a JS-centric audience; V4 still needs a TS layer | Rejected as primary; revisit for a hot-path core (below) |
| **Rust core + TS CLI (hybrid)** | Perf + TS ergonomics (à la Biome/swc) | Highest complexity/build burden for one maintainer; two toolchains up front | Deferred — a future optimization if perf demands (see Evolution) |
| **Go** | Single static binary; great concurrency; simple ops | Weaker parsing ecosystem; plugin story (dynamic loading) awkward; VS Code still TS | Rejected |
| **Python** | Fast prototyping; rich analysis libs | Weak distribution/perf for scanning huge repos; poor long-term CLI fit | Rejected |

## Consequences

**Positive**
- One language across core, CLI, extension, and plugins; direct V4 reuse.
- Rich ecosystem; strong typing for contracts; large contributor pool.
- WASM path already available for editor/browser.

**Negative / costs**
- **Raw CPU perf below Rust/Go.** Mitigated by: native Tree-sitter + `better-sqlite3`; worker-thread parallelism; incremental caching; and the option to move hot paths to a Rust/WASM module later behind existing interfaces.
- **Native addon distribution** (prebuilds per platform) needs care (`14-Infrastructure/PackagingAndDistribution.md`), with WASM fallback.
- **Memory** management for large graphs requires discipline (streaming, releasing ASTs) — addressed in `13-Operations/Performance.md`.

**Neutral**
- Commit to ESM + Node 20+ LTS; TS project references in a monorepo (`ADR-008`).

## Evolution

- **V1–V4:** TypeScript/Node core; native in CLI, WASM in editor.
- **If perf demands:** extract the hottest stages (e.g. parsing/graph-build inner loops) into a Rust→WASM/native module behind the existing `Parser`/`GraphStore`/stage interfaces — the boundaries (`03-Architecture/ModuleBoundaries.md`) make this a localized change, not a rewrite. This is the "Rust core" option, adopted *only if measured need arises*.
- **V5:** Node service; hot paths optionally native in workers.

## Revisit triggers

Reopen if benchmarks against `13-Operations/Performance.md` budgets show TS/Node cannot meet large-monorepo targets even after native addons + parallelism + incrementality — at which point the hybrid Rust-core path is the pre-planned answer.
