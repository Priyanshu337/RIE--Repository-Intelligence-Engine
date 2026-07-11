# ADR-006: Tree-sitter for Parsing (Native + WASM)

- **Status:** Accepted
- **Date:** 2026-07
- **Related:** ADR-004 (Compiler Pipeline), ADR-005 (TypeScript/Node runtime), `06-Pipeline/ParserArchitecture.md`
- **Principles upheld:** P3 (determinism), P5 (language-agnostic), P7 (incremental), P8 (fail-soft), P10 (portable)

## Context

Parsing is the frontend's foundation. RIE needs to parse **many languages**, on **messy real-world code** (syntax errors present), **incrementally** (for watch mode), **deterministically**, and across **multiple runtimes** (Node now, WASM for VS Code/browser later). Building or integrating a separate parser per language is untenable for a small team.

Research (July 2026) confirmed the Tree-sitter ecosystem is healthy: native Node bindings are fastest; `web-tree-sitter` (WASM) is actively maintained and is the recommended browser/Node-WASM path; incremental parsing via `tree.edit()` is stable.

## Decision

**Use Tree-sitter as the parsing engine for all languages, behind RIE's `Parser` interface, with two runtimes selected by host:** native `node-tree-sitter` in the CLI, `web-tree-sitter` (WASM) in the VS Code extension/browser.

## Rationale

- **Multi-language via grammars.** One integration model; a new language = a grammar + adapter, matching P5.
- **Error tolerance.** Tree-sitter produces usable trees despite syntax errors — required for fail-soft (P8) and editor use.
- **Incremental.** `tree.edit()` reparses only edited regions — the basis for V4 watch-mode sub-file incrementality (P7).
- **Deterministic.** Same bytes + same grammar version → identical tree (P3); grammar version is part of the cache key.
- **Portable.** Native **and** WASM builds cover the entire runtime roadmap (CLI → editor → browser) with one grammar source, satisfying P10 and ADR-005's TS/Node choice.
- **Performance.** C core; native binding parses large repos quickly; WASM used only where native isn't viable.

## Alternatives considered

| Alternative | Pros | Cons | Verdict |
|---|---|---|---|
| **Per-language official parsers** (e.g. TS compiler API, Babel, `ast` module) | Deepest fidelity per language | N integrations, N data models, wildly different APIs, heavy, poor multi-language uniformity | Rejected as the general engine (an adapter *may* use one for extra depth later) |
| **Hand-rolled parsers** | Full control | Enormous effort; a parser per language; reinventing Tree-sitter | Rejected |
| **LSP servers for parsing** | Rich semantics | Heavyweight, per-language processes, not batch-oriented, weak determinism | Rejected (see NonGoals) |
| **Tree-sitter WASM only (no native)** | One runtime everywhere; simplest packaging | Meaningfully slower cold scans on large repos | Rejected as default; WASM is the editor/browser path, not the CLI default |
| **Tree-sitter native only** | Fastest | No editor/browser story | Rejected — the roadmap needs WASM (V4) |

## Consequences

**Positive**
- Uniform, fast, incremental, error-tolerant parsing across languages and runtimes.
- Grammars are reusable community assets; adding languages is tractable.
- Straight path to V4 (WASM) with no parser rearchitecture.

**Negative / costs**
- **Native distribution:** `node-tree-sitter` + grammars need prebuilt binaries per platform (mitigated: prebuilds + WASM fallback; `14-Infrastructure/PackagingAndDistribution.md`).
- **CST, not semantics:** Tree-sitter gives concrete syntax; RIE adds normalization + semantic analysis on top (that's stages ⑤–⑦ by design).
- **Grammar quality varies** by language; depth tier is set per language (`06-Pipeline/LanguageDetection.md`).
- **Two runtimes** to test (mitigated: one `Parser` interface; a conformance test asserts native and WASM produce equivalent normalized ASTs).

**Neutral**
- Grammar versions must be pinned and tracked in cache keys/provenance (already required by determinism).

## Evolution

- **V1:** native Tree-sitter in the CLI; focused high-quality language set.
- **V4:** `web-tree-sitter` (WASM) in VS Code; `tree.edit()` incremental reparse for live editing.
- **Later:** a language adapter may *augment* Tree-sitter with a language-native analyzer for deeper semantics (e.g. richer TS type info) — behind the same interfaces, without changing the pipeline.

## Revisit triggers

Reopen if: a language critical to users has no viable Tree-sitter grammar; native distribution proves unmanageable (pushing toward WASM-only); or a superior multi-language incremental parsing technology emerges with native+WASM support.
