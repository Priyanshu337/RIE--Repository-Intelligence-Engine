# Dependency Management

How RIE manages third-party and internal dependencies. *Reusable standard.* Package/workspace decisions: `10-ADR/ADR-008-Monorepo-pnpm-Turborepo.md`.

## Package manager

- **pnpm** with workspaces (`ADR-008`): content-addressed store (fast, low disk), strict `node_modules` (no phantom deps), `workspace:` protocol for internal links.
- **Locked & committed:** `pnpm-lock.yaml` is committed; CI installs with `--frozen-lockfile`.
- **Single version policy:** shared deps are aligned to one version across packages (pnpm `overrides` / catalog) to avoid duplication and drift.

## Internal dependencies

- Internal packages reference each other via `workspace:*`.
- Dependency **direction is enforced** (`03-Architecture/ModuleBoundaries.md`): `@priyanshu-dev0104/rie-core` → `@priyanshu-dev0104/rie-contracts` only; concretions depend on contracts; apps compose. CI runs dependency-cruiser + a `@priyanshu-dev0104/rie-core` allow-list check + cycle detection.

## Adding a third-party dependency (the bar)

RIE analyzes untrusted repos and ships to many machines; supply-chain risk is real. A new runtime dependency must clear:

1. **Necessity** — can we do this with the stdlib or existing deps? Prefer not adding.
2. **Fit** — actively maintained, sane license (permissive; see `02-Requirements/Constraints.md`), reasonable size, few transitive deps.
3. **Security** — no known critical advisories; trustworthy maintainer/provenance.
4. **Runtime vs dev** — dev-only deps (build/test) are lower-bar than runtime deps (shipped to users).

Additions are justified in the PR. Heavy or risky deps are challenged in review.

## Native dependencies (special care)

`better-sqlite3` and Tree-sitter bindings are **native addons**:
- Ship **prebuilt binaries** for supported platforms; provide a **WASM fallback** (`wa-sqlite`, `web-tree-sitter`) so install never hard-fails (`14-Infrastructure/PackagingAndDistribution.md`).
- Pin native dep + grammar versions; grammar version participates in cache keys (`06-Pipeline/ParserArchitecture.md`).

## Dependency hygiene

| Practice | Tooling |
|---|---|
| Vulnerability scanning | `pnpm audit` + CI advisory check (e.g. osv-scanner) |
| Update cadence | Renovate/Dependabot; grouped, reviewed PRs; not auto-merged for runtime deps |
| License compliance | automated license check in CI (allowlist) |
| Unused deps | `knip`/depcheck in CI |
| Provenance | prefer packages with npm provenance/attestations |

## Version pinning strategy

- **Runtime deps:** caret ranges (`^`) for libraries, but the committed lockfile pins exact resolved versions — reproducible installs, controlled updates.
- **Native/security-sensitive deps:** exact pins, updated deliberately.
- **peerDependencies** for the plugin API: plugins declare `@priyanshu-dev0104/rie-contracts` as a peer within a compatible range so the host's version is used (avoids duplicate/incompatible contract copies) — see `VersioningStrategy.md`.

## Supply-chain posture

- CI installs with `--frozen-lockfile`; releases are built from a clean, audited tree.
- Publishing uses npm provenance where possible (`09-Implementation/ReleasePlan.md`).
- Minimizing dependency count is itself a security control (smaller attack surface) — reflected in the "necessity" bar above.

## Reviewer checklist

1. Lockfile committed; CI uses `--frozen-lockfile`.
2. New runtime deps justified (necessity/fit/security/license).
3. Native deps have prebuilds + WASM fallback and pinned versions.
4. Boundary/cycle checks pass; `@priyanshu-dev0104/rie-core` deps = contracts only.
5. Plugin API delivered via peerDependency ranges, not bundled copies.
