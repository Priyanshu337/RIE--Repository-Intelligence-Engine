# Architecture Principles

These are the invariants. Every design choice in this handbook is downstream of them, and any change that violates one is an architectural regression — not a matter of taste. Each principle states the rule, why it exists, what it implies, and what it rules out.

Principles are ordered by precedence: when two conflict, the higher one wins.

---

## P1 — The Knowledge Graph is the product

**Rule.** The system's core deliverable is a well-specified, queryable graph of the repository. Everything else consumes it.

**Why.** A single reusable IR is what makes RIE a platform instead of a one-off tool. It's the difference between "N tools each re-analyzing the repo" and "one analysis, N consumers."

**Implies.** The graph schema is a first-class, versioned contract (`05-KnowledgeGraph/GraphSchema.md`). Investment goes into graph quality and query ergonomics before any single output.

**Rules out.** Outputs that bypass the graph and analyze source directly. If a plugin needs a fact, that fact belongs *in the graph*, available to everyone.

---

## P2 — AI is an output, not the engine

**Rule.** Graph construction contains **no AI/LLM calls**. AI appears only in output plugins, clearly labeled as non-deterministic.

**Why.** Determinism, reproducibility, offline operation, cost control, and trust. If the graph depended on a model, the same repo could yield different structure on different days.

**Implies.** A hard boundary between the deterministic core and probabilistic backends. The AI Context plugin *reads* a deterministic graph and *shapes* a prompt/bundle; it never decides what the graph contains.

**Rules out.** "Ask the LLM what this file imports." Imports are recovered deterministically by the parser + linker.

See `10-ADR/ADR-003-DeterministicAnalysis.md`.

---

## P3 — Determinism and reproducibility

**Rule.** Same inputs (repo content + config + engine/stage versions) → same graph. Outputs of the core are reproducible; where feasible, byte-for-byte.

**Why.** Reproducibility enables caching, golden-file testing, trustworthy diffs ("what changed in the graph between commits?"), and debuggability.

**Implies.**
- Stages are **pure functions** of their input artifact + config + version.
- **No wall-clock, no randomness, no network, no environment leakage** in the core.
- Deterministic ordering everywhere (sorted file walks, stable node/edge IDs).
- Node/edge identity is derived from **content-stable keys**, not insertion order.

**Rules out.** Hash-map iteration order leaking into output; timestamps in the graph; parallelism that changes results.

---

## P4 — Compiler-inspired architecture

**Rule.** Structure the system as frontend → middle-end → IR → backends, with clean phase separation.

**Why.** Compilers are the most battle-tested model for "turn structured input into structured output through staged transformations." It gives us testability, cacheability, and language-pluggability for free.

**Implies.** Each stage has a defined input artifact, output artifact, and contract. Stages don't reach across phases. The graph is the IR boundary between analysis and generation.

**Rules out.** A tangled analyzer where parsing, resolution, and output generation are interleaved.

See `10-ADR/ADR-004-CompilerPipeline.md`.

---

## P5 — Language-agnostic core, pluggable language support

**Rule.** The engine core knows nothing language-specific. A language is added as a **grammar + a semantic adapter** registered with the core.

**Why.** Scaling to many languages must not scale core complexity. Depth per language should be additive.

**Implies.** A `Language` capability interface (detect → parse → extract symbols/refs). Tree-sitter grammars behind a uniform parser interface (`06-Pipeline/ParserArchitecture.md`). The graph schema uses language-neutral node/edge types with language-specific detail in properties.

**Rules out.** `if (language === 'typescript')` branches scattered through the core.

---

## P6 — Plugin-first & extensible from day one

**Rule.** New capabilities are plugins, not core changes. The plugin API exists in V1, is documented, and is versioned.

**Why.** The platform thesis: a small, stable core with a rich plugin ecosystem. Even first-party outputs (AI context, docs, diagrams) are plugins, which keeps the contract honest — we eat our own dog food.

**Implies.** Read-only graph access for plugins, a capability/permission model, semver on the engine API. `07-Plugins/PluginArchitecture.md`.

**Rules out.** First-party outputs having privileged, undocumented access the core special-cases.

---

## P7 — Incremental by design

**Rule.** Re-analysis after a change costs work proportional to the change, not the repository size.

**Why.** Large repos and editor integration (V4) make full re-scans untenable. Incrementality must be architectural, not bolted on.

**Implies.** Content-addressed caching of stage artifacts; stable node identity so unchanged subgraphs persist; targeted invalidation of only the affected files and their dependents. `05-KnowledgeGraph/IncrementalUpdates.md`, `13-Operations/Caching.md`.

**Rules out.** Designs where a one-character edit forces a full re-parse and re-link of the repo.

---

## P8 — Fail-soft, partial results are valid

**Rule.** A malformed, unsupported, or unparseable file degrades gracefully. The scan continues and produces the best graph it can, with diagnostics.

**Why.** Real repositories are messy — vendored code, generated files, syntax errors mid-refactor, exotic languages. Aborting is user-hostile.

**Implies.** Per-file error isolation; typed diagnostics (codes, severity, spans); a partial graph is a valid graph. `12-Engineering-Standards/ErrorHandling.md`.

**Rules out.** A single bad file throwing an unhandled exception that kills the run.

---

## P9 — Safe by construction

**Rule.** RIE never executes the code it analyzes. Plugins run under an explicit capability model.

**Why.** Analyzing untrusted repositories must be safe. Static-only analysis is the security foundation.

**Implies.** No `eval`, no importing target modules, no build/run of the analyzed project. Plugins declare capabilities (read graph, write output dir, network) and are gated. `13-Operations/Security.md`.

**Rules out.** "Run the project's config to learn its structure." We parse config statically instead.

---

## P10 — Portable, no required infrastructure

**Rule.** V1 runs anywhere Node runs, with zero external services. Storage is embeddable. The core is host-agnostic.

**Why.** Instant value, offline use, and a straight path to editor/browser (WASM) and later a service — without rewriting the core.

**Implies.** GraphStore is an interface with a self-contained default (SQLite). No mandatory daemon, DB server, or account. `10-ADR/ADR-007-GraphStorage-SQLite-Default.md`.

**Rules out.** "First, stand up a graph database server."

---

## P11 — Contracts are versioned

**Rule.** The Engine/Plugin API, the Graph Schema, and Output Schemas each evolve under an explicit versioning policy.

**Why.** Extensibility is only real if consumers can rely on stability and reason about change.

**Implies.** Semver + compatibility ranges; schema migrations; deprecation windows. `12-Engineering-Standards/VersioningStrategy.md`.

**Rules out.** Silent breaking changes to the graph shape or plugin API.

---

## P12 — Developer experience is a feature

**Rule.** Zero-config defaults, actionable errors, fast first result, trivial plugin authoring.

**Why.** A tool "used every week" must be frictionless. DX is adoption.

**Implies.** Sensible defaults, coded diagnostics, `< 60s` to first output, `< 50 LOC` minimal plugin. `00-Overview/Goals.md` (DX goals).

**Rules out.** Mandatory config files, cryptic stack traces, heavyweight plugin boilerplate.

---

## Applying the principles

- **In design reviews:** a proposal is checked against P1–P12. A conflict with a higher-precedence principle is a blocking objection.
- **In ADRs:** each ADR names the principles it upholds or trades against.
- **In code review:** the checklist in `HighLevelDesign.md` §9 operationalizes P1–P4 and P10.

When principles genuinely conflict (e.g. P7 incrementality vs P3 determinism around parallelism), resolve by precedence and document the resolution in an ADR — determinism (P3) is never sacrificed for speed (P7); instead we make the parallel path deterministic.
