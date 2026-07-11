# Release Plan

How RIE ships. Covers versioning mechanics, the release pipeline, and distribution. Version semantics: `12-Engineering-Standards/VersioningStrategy.md`. Packaging details: `14-Infrastructure/PackagingAndDistribution.md`. CI/CD: `13-Operations/CICD.md`.

## Release philosophy

- **Automated & reproducible** — releases are built by CI from a clean, audited tree, not from a laptop.
- **Independent package versions** — the monorepo publishes `@rie/*` packages at their own SemVer via Changesets (`ADR-008`).
- **Provenance** — published with npm provenance/attestations where supported (`DependencyManagement.md`).
- **Green-only** — a release requires the full CI gate (tests, determinism, boundaries, perf, packaging) to pass.

## Versioning mechanics (Changesets)

1. Each user-facing PR adds a **changeset** declaring affected packages + bump type (`pnpm changeset`).
2. A "Version Packages" PR is auto-generated, aggregating changesets into version bumps + changelogs.
3. Merging it triggers the **publish** workflow.

This keeps changelogs accurate and version bumps intentional across the four version streams (`VersioningStrategy.md`).

## Release pipeline

```mermaid
flowchart LR
    merge[Merge Version PR on main] --> ci[CI: full gate]
    ci --> build[Build packages + native prebuilds + WASM assets]
    build --> pub[Publish @rie/* to npm w/ provenance]
    pub --> tag[Git tags + GitHub Release notes]
    tag --> smoke[Post-publish smoke: npx rie on a sample repo, all OS]
```

Stages:
1. **Gate:** lint, typecheck, full test matrix, determinism/incremental, boundaries, perf budget, Mermaid/link checks.
2. **Build:** compile packages; produce native prebuilt binaries per platform + WASM fallback assets (`14-Infrastructure/PackagingAndDistribution.md`).
3. **Publish:** `pnpm publish` for changed packages with provenance.
4. **Tag & notes:** git tags + generated release notes from changesets.
5. **Post-publish smoke:** install via `npx rie` on Linux/macOS/Windows and run a scan — catches packaging/distribution breakage the pre-publish tests can't.

## Distribution channels

| Channel | For |
|---|---|
| **npm** (`rie` CLI + `@rie/*`) | primary install (`npm i -g rie` / `npx rie`) |
| **GitHub Releases** | changelogs, prebuilt binaries, provenance |
| **VS Code Marketplace** *(V4)* | the extension (`15-Platform-Evolution/VSCodeExtension.md`) |
| **Container image** *(optional/CI)* | `rie` for CI pipelines without Node setup |

## Release cadence & channels

- **Pre-1.0:** frequent minor/patch; breaking changes allowed in minors but documented per stream (`VersioningStrategy.md`).
- **Post-1.0:** SemVer discipline; breaking changes only in majors with migration notes + deprecation windows.
- **Dist-tags:** `latest` (stable), `next` (pre-release/canary from `main` for early testers).

## Pre-release checklist (V1 and each major)

- [ ] All milestone exit criteria met (`Milestones.md`).
- [ ] Determinism, incremental-equivalence, boundary tests green.
- [ ] Perf budgets met on the `large` fixture (`13-Operations/Performance.md`).
- [ ] Cross-platform install smoke (native + WASM) green.
- [ ] Docs updated: quickstart, plugin authoring, migration notes (if breaking).
- [ ] Security review of new deps/capabilities (`13-Operations/Security.md`).
- [ ] Changelogs generated; version streams bumped correctly.

## Rollback

- npm packages are immutable; a bad release is fixed by publishing a **patch** (never unpublish). Severe cases: `npm deprecate` the bad version with a pointer to the fix.
- Because the graph is derived, a store/schema regression is recoverable by rebuild; still, schema changes ship behind the migration/rebuild safety net (`VersioningStrategy.md`).

## Reviewer checklist

1. Releases are CI-built from a clean tree, green gate required.
2. Versioning via changesets; changelogs accurate across streams.
3. Native + WASM assets built and smoke-tested on all OSes post-publish.
4. Published with provenance.
5. Breaking changes have migration notes + deprecation windows.
