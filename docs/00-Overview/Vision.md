# Vision

## The problem, in one sentence

Understanding an unfamiliar or large codebase — and keeping that understanding fresh — is slow, manual, and constantly re-done by every developer and every AI tool, because the structural knowledge locked inside a repository is never captured in a reusable form.

## Vision statement

> **RIE turns any repository into a queryable Project Knowledge Graph, and makes that graph the foundation for AI context, documentation, diagrams, and repository insight — all from a single, deterministic scan.**

A developer runs one command. RIE produces a structured, semantic model of the codebase. From that model, high-quality project context flows automatically — no hand-written documentation, no copy-pasting files into a chat window, no stale architecture diagrams.

## The core insight

Most tools that "help AI understand code" treat a repository as **text**: they concatenate files into a blob and hope the model figures out the structure. That is lossy and it doesn't compose — every tool redoes the work, and none of them build anything reusable.

RIE treats a repository as a **structured artifact with recoverable semantics**. Source code has grammar; declarations have references; modules have dependencies; functions call each other. That structure can be extracted **deterministically** and stored **once** as a graph. Then any number of consumers — an LLM prompt builder, a docs generator, a diagram renderer, a dead-code analyzer — read from the same graph.

This is the difference between *"paste the repo into the model"* and *"give the model a map of the repo."*

## The mental model: a compiler for understanding

RIE is architected like a **compiler**, but instead of producing machine code it produces **understanding**:

```mermaid
flowchart LR
    R[Repository] --> FE["Frontend<br/>discover · classify · detect · parse"]
    FE --> ME["Middle-end<br/>semantic analysis · resolution · linking"]
    ME --> IR[["Knowledge Graph<br/>(the IR)"]]
    IR --> BE["Backends = Plugins"]
    BE --> O1[AI Context]
    BE --> O2[Documentation]
    BE --> O3[Diagrams]
    BE --> O4[Dependency Graph]
    BE --> O5[Insights]
```

- The **frontend** turns source files into syntax trees (via Tree-sitter).
- The **middle-end** resolves meaning: what a name refers to, what depends on what.
- The **Knowledge Graph is the intermediate representation** — like LLVM IR, it's a single, well-defined structure that many *backends* target.
- **Plugins are the backends.** The AI Context Builder is simply the first one.

Because the IR is the valuable, reusable asset, the graph — not any single output — is the product.

## What "good" looks like (the north star)

A developer clones an unfamiliar 200k-line repository and runs:

```bash
rie scan .
rie context --for "how does authentication work?"
```

…and within seconds gets a precise, structure-aware context bundle — the relevant modules, the call chains, the key symbols, the dependency edges — ready to hand to an AI agent or to read directly. No manual spelunking. No stale docs. And the same scan can just as easily emit an architecture diagram or a dependency report.

## Why now

- **AI coding is context-bound.** Models are capable; their bottleneck is *relevant* context. Flat file-dumps waste tokens and miss structure. Structure-aware context is the unlock.
- **Parsing is a solved-enough problem.** Tree-sitter provides fast, incremental, error-tolerant, multi-language parsing — the hard part of a language-agnostic engine is now off-the-shelf.
- **Embedded storage is mature.** Local-first graph/relational storage (SQLite and friends) makes a zero-infrastructure CLI genuinely practical.
- **The category is proven — and its incumbent is beatable on correctness.** Graphify (~75k stars) validated the demand for local repository knowledge graphs and the token economics of querying a graph instead of re-reading files. But it's built on an untyped, partially LLM-constructed, single-JSON-file graph with a documented ghost-node bug class and no extension API. The open ground is the *engine-grade* tier: typed, deterministic, schema-versioned, SQLite-backed, plugin-first. See `01-Research/CompetitiveAnalysis.md`.

## Core philosophy

These principles are non-negotiable and shape every downstream decision (formalized in `03-Architecture/ArchitecturePrinciples.md`):

1. **The Knowledge Graph is the product.** Everything else is a consumer of it.
2. **AI is an output, not the engine.** Graph construction is deterministic; AI lives only in output plugins.
3. **Deterministic analysis before AI.** Same input → same graph, always.
4. **Compiler-inspired architecture.** Clear frontend / middle-end / backend separation with the graph as IR.
5. **Plugin-first design.** New value = new plugin, not a fork of the core.
6. **Extensible from day one.** The plugin API and graph schema are first-class, versioned contracts.

## What this enables over time

The graph is a platform. Once it exists, each roadmap version is mostly "a new way to read the graph":

- **V1** — AI context from the graph (the wedge).
- **V2** — documentation & diagrams from the graph.
- **V3** — intelligence *about* the graph: dead code, impact analysis, API inventory.
- **V4** — the graph, live, inside the editor (VS Code).
- **V5** — the graph as a shared, team-scale, hosted service.

See `11-Roadmap/` and `15-Platform-Evolution/`.

## Related

- Goals: `Goals.md` · Non-goals: `NonGoals.md` · Success metrics: `SuccessMetrics.md`
- Problem depth: `01-Research/ProblemStatement.md`
- Architecture: `03-Architecture/HighLevelDesign.md`
