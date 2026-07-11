# ADR-002: Plugin-First Architecture

- **Status:** Accepted
- **Date:** 2026-07
- **Related:** ADR-001 (Knowledge Graph), ADR-010 (Capability Model), ADR-011 (Output Schemas), `07-Plugins/PluginArchitecture.md`
- **Principles upheld:** P1 (graph is the product), P6 (plugin-first), P11 (versioned contracts)

## Context

RIE's thesis is a small, stable core with many outputs (AI context, docs, diagrams, intelligence). We must decide how outputs are built and how third parties extend the system. The choice determines whether RIE is a *platform* or a *bundle of features*.

## Decision

**All outputs are plugins over a read-only Knowledge Graph, using a hook-based, versioned plugin API — including first-party outputs.** The core knows nothing about specific output types; it exposes the graph and a plugin contract.

## Rationale

- **Platform, not features (P1/P6).** New value = new plugin, not core surgery. The ecosystem can grow independently of the core.
- **Dogfooding keeps the contract honest.** First-party plugins (ai-context, docs, diagrams) use the exact API third parties use — if it's insufficient, we feel it first.
- **Separation of concerns.** The deterministic core produces the graph; probabilistic/opinionated logic lives in backends. AI is confined to plugins (P2).
- **Safety.** Read-only graph access + a capability model (`ADR-010`) contains what plugins can do.
- **Stability.** A versioned API (`P11`, `12-Engineering-Standards/VersioningStrategy.md`) lets plugin authors rely on it.

## Alternatives considered

| Alternative | Pros | Cons | Verdict |
|---|---|---|---|
| **Monolith with built-in outputs** | Simplest short-term; no API to design | Every new output touches core; no third-party growth; core bloats; violates P1/P6 | Rejected |
| **First-party built-in, plugins second-class** | Fast first-party dev | Two code paths; hidden privileged APIs; contract rots; unfair ecosystem | Rejected (first-party must use the same API) |
| **Config/flags instead of plugins** | No dynamic loading | Doesn't scale to arbitrary outputs; not extensible by others | Rejected |
| **Scripting hooks only (no typed API)** | Flexible | Untyped, unsafe, unversioned; poor DX | Rejected |
| **Full process/WASM sandbox from day one** | Strongest isolation | Heavy for V1; premature | Deferred (in-process + capabilities now; sandbox later — `ADR-010`) |

## Consequences

**Positive**
- Extensible from day one; ecosystem-ready.
- Core stays small and focused on the graph.
- Uniform, versioned, typed contract; good plugin DX.

**Negative / costs**
- Must design and version a real API (up-front cost; paid down by stability).
- In-process V1 plugins are only capability-gated, not fully sandboxed (mitigated: read-only graph, scoped FS, network-off-by-default; sandbox path defined in `ADR-010`).
- Plugin failures must be isolated (handled: caught, diagnosed, non-fatal).

**Neutral**
- A plugin discovery/naming convention and (eventually) governance are needed (`07-Plugins/FuturePlugins.md`).

## Evolution

- **V1:** hook-based in-process plugins; first-party ai-context (+ scaffolds for docs/diagrams).
- **V2–V3:** more first-party plugins (docs, diagrams, intelligence) — all via the same API, proving extensibility.
- **V4/V5:** plugins run in the editor/host and the hosted platform; stronger isolation (worker/WASM) for untrusted third-party plugins; a plugin registry/marketplace (`15-Platform-Evolution/`).

## Revisit triggers

Reopen if the read-only-graph contract proves too limiting for a major class of plugin (would prompt an *additive* graph/API extension, not abandoning the model), or if security needs force sandboxing earlier than planned.
