# Development Workflow

Day-to-day contributor workflow. *Reusable standard.* Build orchestration: `10-ADR/ADR-008`. CI: `13-Operations/CICD.md`. Releases: `09-Implementation/ReleasePlan.md`.

## Prerequisites

- Node 20+ LTS, pnpm (via Corepack). That's it — no external services (P10).

## First-time setup

```bash
git clone <repo> && cd repository-intelligence-engine
corepack enable
pnpm install                 # frozen in CI; normal locally
pnpm build                   # turbo build across packages
pnpm test                    # run the suite
```

## Common tasks (Turborepo)

```bash
pnpm dev            # watch-build all packages
pnpm build          # build (cached; only changed packages rebuild)
pnpm test           # all tests
pnpm --filter @priyanshu-dev0104/rie-core test        # scope to one package
pnpm lint           # biome check
pnpm typecheck      # tsc --build (strict)
pnpm rie -- scan ./fixtures/small   # run the CLI against a fixture
```

Turborepo caches task outputs, so re-running `build`/`test` after touching one package is near-instant for the rest.

## Branching & commits

- **Trunk-based**: short-lived feature branches off `main`; small, frequent PRs.
- `main` is always releasable and green.
- **Conventional Commits** (`feat:`, `fix:`, `docs:`, `refactor:`, `perf:`, `test:`, `chore:`) — feeds changelogs and signals change scope.
- Each user-facing change includes a **Changeset** (`pnpm changeset`) declaring which packages bump and how (`VersioningStrategy.md`).
- **Postmortem-grade changelog entries** for fixes: name the issue, the root cause, and the mechanism of the fix — not just "fixed X". (Standard adopted from Graphify's changelog discipline, which doubles as a public correctness record; see `01-Research/Graphify-Analysis-and-PreCode-Plan.md`.)
- **Frozen lockfile in CI** (`pnpm install --frozen-lockfile`) — CI never re-resolves or churns the lock.
- **End-to-end install verification in CI** — a job runs `npx rie --help` (packed tarball) on a clean runner, so "installs and runs" is tested, not assumed.

## TDD as the default (RIE)

Per the project's testing discipline (`09-Implementation/TestingStrategy.md`):
1. Write a failing test (unit for logic; golden-file for a pipeline stage; property test for determinism/incrementality).
2. Implement minimally to pass.
3. Refactor with tests green.

Pipeline changes especially: add a fixture + expected graph snapshot *first*.

## Local quality gate (pre-PR)

Before opening a PR, these must pass (mirrored in CI):

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

A pre-commit hook (lint-staged + Biome) formats/lints staged files; a pre-push hook can run affected tests. Hooks are fast by design (only touched scope).

## Pull request expectations

- **Scope:** one logical change; keep diffs reviewable.
- **Description:** what/why, linked issue, and — if architecture is touched — the affected doc/ADR updated in the same PR (`DocumentationStandards.md`).
- **Checks green:** lint, typecheck, test, build, boundary/cycle checks, Mermaid/link checks, coverage gate.
- **Boundaries:** respects `03-Architecture/ModuleBoundaries.md` (CI enforces; reviewers double-check core purity/determinism).
- **Review:** at least one maintainer; automated review agents may run (`code-review`).

## Working on specific areas

| Task | Start at | Remember |
|---|---|---|
| New pipeline behavior | `packages/core/src/pipeline/<stage>/` | pure stage; golden test; determinism |
| New language | `packages/lang-<lang>/` | grammar pin; adapter + normalizer; conformance test native/WASM |
| New plugin | `packages/plugin-<name>/` | read-only graph; declare capabilities; output schema |
| Contract change | `packages/contracts/` | bump the right version stream; update all consumers in-PR |
| CLI command | `apps/cli/src/commands/` | `--json` output; stable exit code |

## Debugging

- `rie --debug` surfaces stack traces + verbose logs; `RIE_LOG__LEVEL=debug` for structured logs.
- `rie graph stats` / `rie query` to inspect the produced graph.
- Golden-file diffs pinpoint pipeline regressions; the graph-hash flags determinism breaks.

## Reviewer checklist

1. Branches short-lived; commits conventional; changeset included.
2. Local gate (lint/typecheck/test/build) green before PR.
3. Architecture-affecting changes update the relevant doc/ADR in the same PR.
4. Tests added (TDD), including golden/property tests for pipeline/determinism.
5. Module boundaries and determinism upheld.
