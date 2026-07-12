# Coding Standards

Conventions for RIE's TypeScript codebase. *Reusable across TS projects; RIE specifics noted.* The goal is a codebase that reads uniformly, fails loudly, and is easy for contributors (and review agents) to reason about.

## Language & compiler

- **TypeScript strict mode**, everywhere. `tsconfig.base.json` enables `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`.
- **ESM only** (`"type": "module"`); Node 20+ (`ADR-005`).
- **No `any`.** Use `unknown` + narrowing. `any` requires an inline justification comment and is flagged in review.
- **No non-null `!`** except with a comment proving safety; prefer explicit checks.

## Types as the contract

- **Public APIs are fully typed** and exported from `@priyanshu-dev0104/rie-contracts`. The plugin API, graph schema, and config schema are types first.
- **Prefer `interface` for object contracts**, `type` for unions/utility types.
- **Discriminated unions** for variant data (e.g. `AstKind`, `Diagnostic.severity`) with exhaustive `switch` (`never` default) so adding a case is a compile error until handled.
- **Branded types** for IDs where useful (`NodeId`, `EdgeId`) to prevent mixing.
- **Validate at boundaries** with zod (config, plugin manifests, output schemas); inside trusted code, rely on types.

## Functional core, imperative shell

- Pipeline stages are **pure functions** (Principle P3/P4): input artifact + config + version → output. No hidden state, no I/O in the middle of a transform.
- Side effects (filesystem, store writes, network) live at the edges (orchestrator, store, plugins), not in analysis logic.
- **Immutability by default**: `readonly` fields, avoid in-place mutation of shared artifacts.

## Determinism rules (RIE-critical)

- **No `Date.now()`/`Math.random()`/env reads inside the core.** Determinism is a correctness property (`ADR-003`).
- **No reliance on object key or filesystem enumeration order**; sort explicitly where order matters.
- **Stable IDs** via the documented formulas (`05-KnowledgeGraph/NodeTypes.md`), never counters/UUIDs.
- A lint rule bans `Date`/`Math.random`/`process.env` in `packages/core/src/**` (allowed only in orchestrator/adapters with justification).

## Errors & diagnostics

- **Repo/config problems → `Diagnostic`** (collected, non-fatal). **Programmer errors → throw** typed errors caught at the orchestrator boundary. See `ErrorHandling.md`.
- Never swallow errors silently; never `throw` raw strings; no bare `catch {}`.
- User-facing errors carry a **stable code + hint** (`08-CLI/ErrorHandling.md`).

## Async & concurrency

- `async/await` only; no floating promises (lint-enforced). Always handle rejections.
- CPU-bound per-file work goes to the **worker pool**, not the event loop (`13-Operations/ConcurrencyAndJobs.md`).
- Respect cancellation (`AbortSignal`) in long operations.
- Stream/iterate large result sets (`AsyncIterable`) rather than materializing (`05-KnowledgeGraph/QueryModel.md`).

## Dependencies in code

- **Depend on interfaces, not implementations** (`ModuleBoundaries.md`); inject via the composition root.
- Minimal third-party deps; justify additions (`DependencyManagement.md`).
- No deep imports into other packages' internals — public `index.ts` only.

## Style & formatting

- **Biome** for format + lint (single config, fast). Formatting is not debated — the formatter decides.
- Naming per `ProjectStructure.md`.
- Small functions; one responsibility; early returns over deep nesting.
- Comments explain **why**, not **what**; keep density matching surrounding code.

## Testing expectations (summary)

- New behavior ships with tests; pipeline stages get golden-file tests; determinism has property tests (`09-Implementation/TestingStrategy.md`).
- Tests are deterministic (no real clock/network/random).

## Documentation in code

- Exported symbols in `@priyanshu-dev0104/rie-contracts` have TSDoc (feeds the docs plugin and editor tooling).
- Each package `README.md` states purpose + minimal usage.

## Enforcement

All of the above is enforced in CI (`13-Operations/CICD.md`): `biome check`, `tsc --build` (strict), determinism lint rule, dependency-boundary rules, no-floating-promises, and test/coverage gates. Review agents check the RIE-critical items (determinism, boundaries, read-only graph) explicitly.

## Reviewer checklist

1. Strict TS; no unjustified `any`/`!`.
2. Core stages pure; no clock/random/env/network in core.
3. Boundaries respected (interfaces, public entry points).
4. Errors are typed diagnostics/exceptions with codes; nothing swallowed.
5. New behavior has deterministic tests.
