# Constraints

The fixed boundaries RIE is designed within — technical, resource, legal, and self-imposed. Constraints differ from requirements: they're the *givens* that shape solutions. Assumptions (things believed true but unverified) are in `Assumptions.md`.

## Technical constraints

| ID | Constraint | Implication |
|---|---|---|
| C-tech-1 | **Runtime: TypeScript / Node.js 20+ (ESM)** (`ADR-005`). | All core/tooling in TS; native addons need per-platform builds. |
| C-tech-2 | **Parsing: Tree-sitter** (`ADR-006`). | Language support bounded by grammar availability/quality; CST needs normalization. |
| C-tech-3 | **Storage: embeddable, behind `GraphStore`; SQLite default** (`ADR-007`). | No mandatory server (V1); graph traversal via CTEs, not native Cypher. |
| C-tech-4 | **Deterministic core; no network/clock/random in analysis** (`ADR-003`). | Rules out AI-in-analysis, time-based logic. |
| C-tech-5 | **Static-only; never execute analyzed code** (P9). | No dynamic/runtime analysis; config read statically. |
| C-tech-6 | **Must target native + WASM runtimes** (for V4/browser). | Language adapters/store must work under WASM. |

## Resource constraints

| ID | Constraint | Implication |
|---|---|---|
| C-res-1 | **Small / solo-maintainer team.** | Favor leverage (Tree-sitter, SQLite, existing ecosystems); avoid bespoke infra; scope tightly (NonGoals). |
| C-res-2 | **Runs on commodity developer hardware** (laptop, no GPU). | Performance budgets assume a laptop; no heavy compute assumptions. |
| C-res-3 | **No required cloud budget for V1.** | Local-first; hosted (V5) only when justified. |

## Legal / licensing constraints

| ID | Constraint | Implication |
|---|---|---|
| C-legal-1 | **Apache-2.0 license** (decided 2026-07-04; explicit patent grant suits an infra/platform project expecting corporate adoption and third-party plugin authors). | Add `LICENSE` file at repo root before any code lands (M0). Dependencies must be Apache-2.0-compatible (checked in CI, `12-Engineering-Standards/DependencyManagement.md`). |
| C-legal-2 | **Third-party grammars/deps must have compatible licenses.** | Vet each grammar/dep license; allowlist enforced. |
| C-legal-3 | **User source code is private; RIE must not exfiltrate it.** | No content leaves the machine without explicit opt-in (`13-Operations/Security.md`). |

## Compatibility constraints

| ID | Constraint | Implication |
|---|---|---|
| C-compat-1 | **Cross-platform: Linux/macOS/Windows, x64/arm64.** | POSIX path normalization; native prebuilds + WASM fallback (`14-Infrastructure/PackagingAndDistribution.md`). |
| C-compat-2 | **Install via npm ecosystem.** | Packaging conventions; lean tarballs; `npx` support. |
| C-compat-3 | **Versioned contracts** (API/schema/output). | Changes bound by the versioning policy (`12-Engineering-Standards/VersioningStrategy.md`). |

## Self-imposed constraints (discipline)

These are constraints we *choose* to protect the product's identity:

| ID | Constraint | Why |
|---|---|---|
| C-self-1 | **The graph is the product; AI is an output.** | Prevents drift into an "AI wrapper" (`ADR-001`, NonGoals). |
| C-self-2 | **Small core, plugin-first.** | Keeps the core maintainable; growth via plugins (`ADR-002`). |
| C-self-3 | **Earn complexity — no premature scale infra.** | No queues/auth/multi-tenancy before V5 (`00-Overview/NonGoals.md`). |
| C-self-4 | **Determinism is non-negotiable.** | Enables caching, testing, trust (`ADR-003`). |

## How constraints shape the architecture

Nearly every major decision is a response to a constraint: SQLite default ← C-tech-3 + C-res-3; Tree-sitter native+WASM ← C-tech-2 + C-tech-6; capability model ← C-legal-3 + C-tech-5; plugin-first ← C-res-1 + C-self-2. Tracing decisions to constraints is part of ADR review (`10-ArchitectureDecisionRecords/`).

## Constraint changes

If a constraint changes (e.g. team grows, a hosted budget appears, a better storage engine matures), affected ADRs are revisited via their "Revisit triggers." Constraints are stable but not eternal.
