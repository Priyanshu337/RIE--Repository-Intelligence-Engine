# Error Handling (Cross-cutting)

The engine-wide error model. The CLI-facing rendering of these is in `08-CLI/ErrorHandling.md`; this document defines the underlying **types, taxonomy, and rules** used everywhere (core, adapters, plugins). *Reusable pattern; RIE codes are the instantiation.*

## The two-track model

RIE distinguishes **expected problems in the data** from **defects in the program**:

| Track | Examples | Mechanism | Fatal? |
|---|---|---|---|
| **Diagnostics** | parse error, unresolved import, unknown language, deprecated config key, plugin misconfig | `Diagnostic` values collected into the RunReport | No (fail-soft, P8) |
| **Exceptions** | can't open store, bug/invariant violation, OOM, plugin crash | thrown typed errors caught at the orchestrator boundary | Maybe (isolated where possible) |

This separation is the backbone of fail-soft: messy input yields diagnostics and a partial graph; only true failures throw, and even those are isolated (per-file, per-plugin) wherever feasible.

## `Diagnostic`

```ts
interface Diagnostic {
  code: string;                 // stable, e.g. "RIE1302"
  severity: "error" | "warning" | "info";
  message: string;              // actionable, plain language
  file?: string;                // repo-relative
  span?: Span;                  // 1-based
  hint?: string;                // suggested fix
  docsUrl?: string;             // canonical explanation
  data?: Record<string, unknown>; // structured extras for tooling
}
```

- **Codes are stable & namespaced by area** (`RIE10xx` discovery … `RIE9xxx` internal — full table in `08-CLI/ErrorHandling.md`).
- Diagnostics are **values, not thrown** — a stage returns them alongside its artifact, so one file's problem never interrupts others.
- Aggregated in the `RunReport.diagnostics`; consumed by CLI, CI (`--fail-on`), and observability.

## Typed exceptions

For defects/environment failures, a small error hierarchy (never raw strings):

```ts
class RieError extends Error { code: string; hint?: string; cause?: unknown; }
class ConfigError extends RieError {}     // RIE2xxx — invalid config
class StoreError extends RieError {}      // RIE15xx — persistence failures
class PluginError extends RieError {}     // RIE3xxx — plugin failures
class InternalError extends RieError {}   // RIE9xxx — invariant violations (bugs)
```

Rules:
- Throw the most specific type; always set `code` and (where actionable) `hint`.
- Preserve `cause` (error chaining) for debuggability.
- Catch **only** at meaningful boundaries (orchestrator, per-file worker, per-plugin host); never blanket-swallow.

## Isolation boundaries (fail-soft in practice)

```mermaid
flowchart TB
    run[Run] --> perfile{per-file worker}
    perfile -->|throws| diagf[→ Diagnostic RIE13xx; skip file] --> run
    run --> perplugin{per-plugin host}
    perplugin -->|throws| diagp[→ Diagnostic RIE3xxx; mark failed] --> run
    run --> store{store write}
    store -->|throws| rollback[rollback tx → StoreError → fail command cleanly]
```

- **Per file:** an exception in parse/analyze/normalize is converted to a `Diagnostic`, the file is skipped, the run continues (`06-Pipeline/*`).
- **Per plugin:** an exception is caught, recorded, other plugins proceed (`07-Plugins/PluginArchitecture.md`).
- **Store:** an exception rolls back the transaction (graph stays consistent) and fails the command with a clean `StoreError` (`08-CLI/Lifecycle.md`).

## Partial results are valid

A run with diagnostics still produces the best-effort graph and exits `0` by default (configurable via `--fail-on`). Absence of a fact means "not established," not "error" — consumers read `resolved`/`confidence` on edges and the RunReport for quality signals (`05-KnowledgeGraph/EdgeTypes.md`).

## Determinism of diagnostics

Diagnostics are deterministic (same input → same diagnostics, same order after stable sort), so they can be snapshot-tested in golden files (`09-Implementation/TestingStrategy.md`).

## Adding a new diagnostic (process)

1. Pick the next code in the correct range; never reuse/renumber a code.
2. Write an actionable message + hint; add a docs entry (`docsUrl`).
3. Emit it as a value from the relevant stage.
4. Add a golden-file test asserting it fires on a fixture.

## Reviewer checklist

1. Data problems are diagnostics (values), defects are typed exceptions.
2. Codes are stable, namespaced, actionable, documented.
3. Per-file and per-plugin failures are isolated; store failures roll back.
4. No blanket `catch`/swallowing; `cause` preserved.
5. Diagnostics are deterministic and testable.
