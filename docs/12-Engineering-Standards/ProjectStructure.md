# Project Structure

The physical layout of the codebase (once implementation begins). Reflects the module boundaries (`03-Architecture/ModuleBoundaries.md`) and the monorepo decision (`10-ADR/ADR-008-Monorepo-pnpm-Turborepo.md`). *These standards are written to be reusable across projects; RIE-specific packages are the instantiation.*

## Top-level layout

```
repository-intelligence-engine/
├── apps/
│   ├── cli/                 @priyanshu-dev0104/rie-cli — the rie command (composition root)
│   └── vscode/              @rie/vscode — VS Code extension (V4)
├── packages/
│   ├── contracts/           @priyanshu-dev0104/rie-contracts — types & interfaces (the stable center)
│   ├── core/                @priyanshu-dev0104/rie-core — engine (pipeline, orchestration, graph builder)
│   ├── graph-store-sqlite/  @priyanshu-dev0104/rie-graph-store-sqlite — default GraphStore
│   ├── lang-typescript/     @priyanshu-dev0104/rie-lang-typescript — language adapter
│   ├── lang-.../            further language adapters
│   ├── plugin-host/         @priyanshu-dev0104/rie-plugin-host — plugin loading + capability gating
│   ├── plugin-ai-context/   @priyanshu-dev0104/rie-plugin-ai-context — first-party plugin
│   ├── plugin-docs/         @rie/plugin-docs (V2)
│   ├── plugin-diagrams/     @rie/plugin-diagrams (V2)
│   └── testkit/             @priyanshu-dev0104/rie-testkit — fixtures, golden helpers, graph assertions
├── docs/                    this handbook
├── fixtures/                sample repos for tests/benchmarks
├── scripts/                 repo automation
├── .changeset/              Changesets (release management)
├── turbo.json               Turborepo pipeline
├── pnpm-workspace.yaml      workspace globs
├── tsconfig.base.json       shared TS config (extended per package)
├── biome.json               lint/format config
└── package.json             root scripts + devDeps
```

`apps/` = runnable; `packages/` = libraries. This split is the 2026 TS-monorepo standard and maps 1:1 to `ModuleBoundaries.md`.

## Per-package layout

Each package is a self-contained unit:

```
packages/<name>/
├── src/
│   ├── index.ts             public entry (the package's API surface)
│   └── ...                  internal modules
├── test/                    unit/integration tests (or *.test.ts co-located)
├── package.json             name, exports, deps, scripts
├── tsconfig.json            extends ../../tsconfig.base.json; references deps
└── README.md                package purpose + usage
```

Rules:
- **`index.ts` is the only public surface.** Deep imports into another package's internals are forbidden (enforced via `exports` map + lint).
- **`@priyanshu-dev0104/rie-contracts` has no runtime deps** — types/interfaces only.
- **`@priyanshu-dev0104/rie-core` depends only on `@priyanshu-dev0104/rie-contracts`** (asserted in CI).

## Internal structure of `@priyanshu-dev0104/rie-core`

Organized by pipeline stage (feature/stage-based, not layer-based) — code is grouped by what it does:

```
core/src/
├── pipeline/
│   ├── discovery/
│   ├── classification/
│   ├── language-detection/
│   ├── parsing/            (Parser gateway; grammars come from lang-* adapters)
│   ├── normalization/
│   ├── semantic/
│   ├── linking/
│   └── graph-build/
├── orchestrator/           run sequencing, cache coordination
├── cache/                  content-addressed cache
├── diagnostics/            Diagnostic collection
└── index.ts
```

Stage-based grouping keeps each stage's logic, types, and tests together and mirrors `06-Pipeline/` — a reviewer can map doc → folder directly.

## Feature-based organization principle

Prefer **grouping by feature/domain** over grouping by technical layer. Within a package, colocate the things that change together (a stage's parser gateway, its types, its tests) rather than splitting into `types/`, `utils/`, `services/` mega-folders. This keeps changes local and boundaries obvious. (Applies to apps too — e.g. `apps/cli/src/commands/<command>/`.)

## Naming conventions

| Thing | Convention | Example |
|---|---|---|
| Package | `@rie/<kebab>` | `@priyanshu-dev0104/rie-plugin-ai-context` |
| Third-party plugin | `rie-plugin-*` / `@scope/rie-plugin-*` | `rie-plugin-coverage` |
| Files | `kebab-case.ts` | `graph-builder.ts` |
| Types/interfaces | `PascalCase` | `GraphStore`, `FileFacts` |
| Functions/vars | `camelCase` | `buildDelta` |
| Constants | `UPPER_SNAKE` | `DEFAULT_BUDGET` |
| Graph labels/edges | per `04-Domain/UbiquitousLanguage.md` | `File`, `IMPORTS` |
| Test files | `*.test.ts` (unit), `*.spec.ts` (integration) | |

## Shared configuration

- `tsconfig.base.json` — strict TS defaults; each package extends and adds `references`.
- `biome.json` — one lint/format config, root-level.
- `turbo.json` — task pipeline (`build`, `test`, `lint`, `typecheck`) with dependency-aware caching.
- Path aliases avoided in favor of workspace package imports (`@rie/*`), keeping module resolution consistent (`ADR-008`).

## Where things live (quick reference)

| Need to… | Go to |
|---|---|
| Add a pipeline behavior | `packages/core/src/pipeline/<stage>/` |
| Add a language | new `packages/lang-<lang>/` |
| Add an output | new `packages/plugin-<name>/` |
| Change a shared type/interface | `packages/contracts/` (then update consumers) |
| Add a CLI command | `apps/cli/src/commands/` |
| Add a test fixture repo | `fixtures/` |

## Reviewer checklist

1. `apps/` vs `packages/` split respected; only apps are composition roots.
2. Public surface is `index.ts`; no deep cross-package imports.
3. `@priyanshu-dev0104/rie-core` production deps = `@priyanshu-dev0104/rie-contracts` only.
4. Code grouped by feature/stage, not technical layer.
5. Naming conventions followed consistently.
