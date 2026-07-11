# Problem Statement

## The problem

Understanding a codebase — and keeping that understanding current — is a recurring, expensive, manual tax paid by every developer and every AI tool, because the **structural knowledge inside a repository is never captured in a reusable form**.

Concretely:
- A developer joining a project spends days spelunking to learn "what calls what, what depends on what, where things live."
- An AI agent asked to work in a repo is handed a **flat text dump** (or globbed files), losing all structure and wasting context on irrelevant code.
- Documentation and architecture diagrams are written by hand, then drift out of date immediately.
- Every tool that needs to "understand the repo" re-derives that understanding from scratch; nothing is shared or reused.

## Why it matters now

- **AI coding is context-bound.** Model capability has outrun our ability to feed it *relevant, structured* context. The bottleneck is no longer the model — it's the map of the code we give it.
- **Repos are bigger and more interconnected** (monorepos, microservices), making manual understanding and flat dumps both worse.
- **The enabling tech is ready:** fast multi-language incremental parsing (Tree-sitter) and mature embeddable storage (SQLite) make a deterministic, local, reusable "understanding engine" practical.

## Who has this problem

Developers onboarding to code, engineers navigating large/unfamiliar repos, AI agents and the tools that feed them, and teams maintaining docs/diagrams. Detailed in `UserPersonas.md`; the specific frictions in `PainPoints.md`.

## Root cause

The understanding is **recomputed and thrown away** every time, in an unstructured form. There is no durable, queryable, reusable model of the repository that many consumers can share.

## What a solution must do

1. **Capture structure deterministically** — files, modules, symbols, imports, calls, dependencies — from a scan, reproducibly.
2. **Persist it as a reusable, queryable artifact** — not a one-shot output.
3. **Serve many consumers** from that one artifact — AI context, docs, diagrams, insights.
4. **Stay current cheaply** — incremental updates, not full re-derivation.
5. **Run locally with zero setup** — instant value, offline, safe on untrusted code.

This is precisely RIE's design: a deterministic pipeline building a **Knowledge Graph** that plugins consume (`00-Overview/Vision.md`, `03-Architecture/HighLevelDesign.md`).

## What existing tools miss

- **Flat-dump tools** (repomix, gitingest) capture *text*, not *structure* — no reuse, no incrementality, no queryability (`CompetitiveAnalysis.md`).
- **Heavyweight platforms** (Sourcegraph, CodeQL) capture structure but are large, often server-based or query-language-specific, and not aimed at "one command, local, reusable engine + plugins" (`ExistingSolutions.md`).

The gap: **a lightweight, local, deterministic, plugin-first engine whose product is a reusable knowledge graph.** That gap is the opportunity.

## Non-problems (scope guard)

RIE does **not** aim to be an IDE, a linter, a runtime analyzer, or a security scanner (`00-Overview/NonGoals.md`). The problem is *capturing and serving structural understanding*, not enforcing rules or executing code.
