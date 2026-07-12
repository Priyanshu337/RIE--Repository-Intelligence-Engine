# ADR-008: Monorepo with pnpm Workspaces + Turborepo

- **Status:** Accepted
- **Date:** 2026-07
- **Related:** ADR-005 (TS/Node), `03-Architecture/ModuleBoundaries.md`, `12-Engineering-Standards/ProjectStructure.md`
- **Principles upheld:** P6 (plugin-first), P11 (versioned contracts), P12 (DX)

## Context

RIE is many packages that version and evolve together: a core engine, a contracts package, language adapters, a graph store, a plugin host, first-party plugins, a CLI, and later a VS Code extension and a server. They share types and must maintain strict dependency boundaries (`03-Architecture/ModuleBoundaries.md`). We need a repository and build strategy.

## Decision

**Use a single monorepo managed by pnpm workspaces + Turborepo, with TypeScript project references.** Layout: `apps/` for runnable apps, `packages/` for libraries. Use Biome for lint/format.

## Rationale

- **Shared contracts, atomic changes.** `@priyanshu-dev0104/rie-contracts` is imported by everything; a monorepo lets a contract change + all consumers update in one atomic PR.
- **Enforced boundaries.** Workspace package graph + dependency-cruiser rules enforce the dependency-inversion rules in `ModuleBoundaries.md`.
- **Fast, cached builds.** Turborepo caches task outputs and runs only what changed — matching RIE's own incremental ethos and keeping CI fast.
- **pnpm efficiency & strictness.** Content-addressed store (fast installs, low disk), and strict `node_modules` that prevents accidental phantom dependencies (reinforcing boundaries).
- **TS project references.** Type-checked build ordering across packages; correct incremental `tsc --build`.
- **2026 standard.** This stack (pnpm + Turborepo + project references, `apps/`+`packages/`) is the mainstream, well-supported choice for TS monorepos.

## Alternatives considered

| Alternative | Pros | Cons | Verdict |
|---|---|---|---|
| **Polyrepo (one repo per package)** | Independent lifecycles | Painful cross-package changes; version drift on shared contracts; heavy overhead for a small team | Rejected |
| **npm/yarn workspaces (no Turbo)** | Simpler | Slower installs; no task caching/orchestration; weaker isolation than pnpm | Rejected (pnpm+Turbo strictly better) |
| **Nx** | Powerful, batteries-included | Heavier, more opinionated than needed for V1; steeper learning curve | Reasonable alternative; Turborepo chosen for lower overhead |
| **Single package (no workspaces)** | Simplest | Can't express package boundaries or ship plugins/adapters separately; violates plugin-first | Rejected |
| **Bun/Deno toolchains** | Fast, modern | Ecosystem/native-addon maturity risk for our needs in 2026 | Rejected for now (Node = safest) |

## Consequences

**Positive**
- Atomic cross-package changes; enforced boundaries; fast cached builds; efficient installs.
- Clean separation lets language adapters and plugins publish independently while developed together.

**Negative / costs**
- Monorepo tooling learning curve (pnpm filters, Turbo pipelines) — mitigated by templated scripts and `DevelopmentWorkflow.md`.
- Release coordination across packages — addressed with Changesets (`09-Implementation/ReleasePlan.md`, `VersioningStrategy.md`).
- Native addons (Tree-sitter/SQLite) need per-package build config — documented in `14-Infrastructure/PackagingAndDistribution.md`.

**Neutral**
- Establishes conventions (`@rie/*` naming, `apps/`+`packages/`) codified in `ProjectStructure.md`.

## Evolution

- **V1–V3:** all packages in the monorepo; independent semver via Changesets.
- **V4:** `apps/vscode` joins as a second app consuming the same `packages/*`.
- **V5:** `apps/server` joins; a server-backed graph store is another `packages/graph-store-*`. No structural change — the layout was designed for this.

## Revisit triggers

Reopen if a package develops a genuinely independent lifecycle/community warranting extraction to its own repo, or if build performance at scale outgrows Turborepo (would evaluate Nx or remote caching first).
