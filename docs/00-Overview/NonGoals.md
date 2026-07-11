# Non-Goals

Non-goals are as important as goals: they keep the engine small, focused, and deterministic. Each entry states **what we are not building**, **why**, and — where relevant — **who does it instead** or **when it might change**.

> Guiding rule: *RIE builds and serves a knowledge graph. If a capability isn't "build the graph" or "read the graph," it belongs in a plugin, a later version, or another tool.*

## Product non-goals

| Non-goal | Why | Instead / when |
|---|---|---|
| **Not an AI wrapper.** RIE is not "a prompt around an LLM." | The graph is the product; AI is one output. Being an AI wrapper would make us undifferentiated and non-deterministic. | AI lives in output plugins (`07-Plugins/AIContextPlugin.md`). |
| **Not an IDE or language server (LSP).** | LSP is optimized for live, single-file editor feedback; RIE is optimized for whole-repository structural knowledge. Different shape, different guarantees. | Use your editor's LSP for autocomplete/hover. RIE *complements* it; V4 integrates *with* the editor, it does not replace the LSP. |
| **Not a linter, formatter, or style checker.** | Those enforce rules on code; RIE describes code. Overlapping with ESLint/Biome would dilute focus. | Use ESLint/Biome. A plugin *could* surface lint-relevant graph facts, but rule-enforcement is out of scope. |
| **Not a test runner or build tool.** | RIE analyzes statically; it does not build or run projects. | Use your existing build/test tooling. |
| **Not a runtime/dynamic analyzer.** RIE does not execute or instrument the target code. | Determinism and safety (`TG-8`) require static-only analysis. Executing untrusted repos is a security non-starter. | Dynamic analysis is a separate category; not planned. |
| **Not a security vulnerability scanner (SAST/DAST).** | That's a deep, adversarial, regulated domain requiring its own rule engines and threat models. | Use CodeQL/Snyk/Semgrep. A future plugin could expose graph facts to such tools, but RIE won't own vuln detection. |
| **Not a general database or graph server.** | We embed storage; we don't operate a graph DBMS for arbitrary workloads. | For team-scale querying, V5's hosted platform (`15-Platform-Evolution/HostedPlatform.md`). |

## Technical & scope non-goals (V1)

| Non-goal (for V1) | Why | When it may change |
|---|---|---|
| **No perfect, compiler-grade type inference.** | Full type resolution per language is enormous; RIE targets *good-enough structural semantics* (declarations, references, imports, calls). | Deeper per-language semantics can be added incrementally via language adapters (V2+). |
| **No non-deterministic outputs in the core.** | Reproducibility is a core guarantee. | Never for the core. Plugins that call an LLM are explicitly non-deterministic and labeled as such. |
| **No network calls during graph construction.** | The scan must work offline and be reproducible. | Output plugins (e.g. AI context sent to an LLM) may use the network — clearly separated from the core. |
| **No hosted service / accounts / multi-tenancy.** | V1 is a local, single-user CLI. | V5 (`15-Platform-Evolution/`). |
| **No GUI / web frontend.** | V1's interface is the CLI. | V4 = VS Code extension; V5 = web UI. |
| **No auth/authorization system.** | Nothing to authorize in a local CLI. | V5 multi-tenant (`15-Platform-Evolution/AuthAndAuthorization.md`). |
| **No message queues / distributed workers.** | Over-engineering for a single-process CLI. | V5 background processing at scale (`13-Operations/ConcurrencyAndJobs.md`, `15-Platform-Evolution/EventDrivenAndMessaging.md`). |
| **No support for every language on day one.** | Breadth without depth is noise. Ship a focused, high-quality language set first. | Grammar registry makes languages additive (`06-Pipeline/LanguageDetection.md`). |

## Anti-goals (things we will actively resist)

- **Scope creep into "do everything."** Pressure to add linting, running, security scanning, etc. The answer is almost always: *plugin, or no.*
- **Coupling the core to any one output.** The core must never know about "AI context" or "diagrams" specifically — only about the graph and the plugin contract.
- **Hard-coupling to a single storage vendor.** Storage is behind an interface precisely so we're never locked in (a lesson reinforced by an incumbent embedded graph DB being archived — see `10-ADR/ADR-007`).
- **Premature distribution/scaling machinery.** No Kafka, no Kubernetes, no microservices in V1. Complexity is earned by need, not anticipated by fashion.

## Why writing these down matters

Every non-goal here is a decision we won't have to re-litigate mid-implementation, and a "no" a reviewer can point to. When a proposed feature contradicts this list, that contradiction is the discussion — not the feature's merits in isolation.
