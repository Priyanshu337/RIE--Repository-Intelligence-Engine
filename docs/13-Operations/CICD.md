# CI/CD

The continuous integration and delivery pipeline that enforces every standard in this handbook. *Reusable pattern.* Release specifics: `09-Implementation/ReleasePlan.md`. Packaging: `14-Infrastructure/PackagingAndDistribution.md`.

## Philosophy

- **The gate is the guarantee.** Standards that aren't CI-enforced rot; everything checkable is checked automatically.
- **Fast feedback via caching.** Turborepo + remote cache run only what changed.
- **Green `main` always.** No merge without a passing gate.
- **Reproducible builds.** Clean tree, frozen lockfile, deterministic outputs.

## PR pipeline (the gate)

```mermaid
flowchart LR
    pr[PR opened/updated] --> install[pnpm install --frozen-lockfile]
    install --> affected[turbo run affected tasks]
    affected --> lint[biome check]
    affected --> types[tsc --build strict]
    affected --> unit[unit + integration tests]
    affected --> golden[golden-file tests]
    affected --> det[determinism + incremental==cold property tests]
    affected --> bound[boundary + cycle + core-dep allowlist]
    affected --> docs[mermaid render + link check]
    lint & types & unit & golden & det & bound & docs --> gate{all green?}
    gate -->|yes| ok[mergeable]
    gate -->|no| fail[blocked]
```

### Required checks

| Check | Enforces | Doc |
|---|---|---|
| `biome check` | style, lint | `12-Engineering-Standards/CodingStandards.md` |
| `tsc --build` (strict) | types | CodingStandards |
| unit + integration tests | correctness | `09-Implementation/TestingStrategy.md` |
| golden-file tests | stage/graph outputs | TestingStrategy |
| **determinism + incremental==cold** | P3/P7 | `05-KnowledgeGraph/IncrementalUpdates.md` |
| boundary/cycle/core-dep checks | module boundaries | `03-Architecture/ModuleBoundaries.md` |
| coverage gate (core packages) | test depth | TestingStrategy |
| mermaid render + link check | doc integrity | `12-Engineering-Standards/DocumentationStandards.md` |
| dep audit + license check | supply chain | `12-Engineering-Standards/DependencyManagement.md` |

## Matrix

- **Node:** active LTS lines (20, 22, …).
- **OS:** Linux, macOS, Windows — critical because of native addons (`better-sqlite3`, Tree-sitter) and path handling.
- **Runtime path:** native **and** WASM parser/store paths tested (conformance: same normalized AST/graph).

## Performance job

- Runs the benchmark harness on the `large` fixture (throughput, incremental speedup, peak RSS, query latency).
- Compares to a tracked baseline; **fails on regression beyond threshold** (`Performance.md`). Runs on a consistent runner class for comparability.

## Nightly / scheduled

- Full matrix + perf + `next` canary publish from `main`.
- Dependency update PRs (Renovate/Dependabot), grouped and gated.
- Optional: scan a set of real OSS repos to catch real-world regressions (accuracy/robustness).

## Release pipeline (CD)

On merging the Changesets "Version Packages" PR (`ReleasePlan.md`):

```mermaid
flowchart LR
    verpr[Version PR merged] --> gate[full gate + perf]
    gate --> build[build pkgs + native prebuilds + WASM]
    build --> publish[pnpm publish w/ provenance]
    publish --> release[git tags + GitHub release]
    release --> smoke[cross-OS npx smoke test]
```

- Publishes changed `@rie/*` at their SemVer with **npm provenance**.
- Builds native prebuilt binaries per platform + WASM fallback assets.
- Post-publish **smoke test** installs via `npx` on all OSes and runs a scan.

## Secrets & security in CI

- CI secrets (npm token, signing) via the platform's encrypted secret store, least-privilege, never echoed.
- Publish uses short-lived/OIDC tokens where possible.
- Security scans (dep audit, optionally CodeQL on RIE's own code) run in the gate.

## Caching strategy

- Turborepo task cache (local + remote) keyed by inputs; PRs reuse `main`'s cache for untouched packages → fast CI.
- Cache is an accelerator only; a cache miss never changes results (same principle as RIE's own cache, `Caching.md`).

## Reviewer checklist

1. All standards that can be checked are required CI gates.
2. Matrix covers Node LTS × 3 OSes × native/WASM.
3. Determinism, incremental-equivalence, boundaries, and doc integrity are enforced, not optional.
4. Perf regressions fail the build against a tracked baseline.
5. Releases are provenance-signed and cross-OS smoke-tested.
