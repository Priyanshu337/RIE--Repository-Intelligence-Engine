# Packaging & Distribution

How RIE is built into installable artifacts and delivered. The tricky parts are **native addons** (Tree-sitter, `better-sqlite3`) and shipping a **WASM fallback** so installs never hard-fail. Release process: `09-Implementation/ReleasePlan.md`.

## Artifacts

| Artifact | Contents | Channel |
|---|---|---|
| `rie` CLI package | the `@priyanshu-dev0104/rie-cli` bin + runtime deps | npm (`npm i -g rie`, `npx rie`) |
| `@rie/*` libraries | core, contracts, store, host, lang-*, plugins | npm |
| Native prebuilds | `better-sqlite3` + Tree-sitter `.node` per platform | bundled/resolved on install |
| WASM assets | `wa-sqlite`, `web-tree-sitter` + grammar `.wasm` | bundled | 
| Integration templates | platform descriptors + template sources (`integration-templates/v1`, `ADR-013`) | bundled in the `rie` CLI package — offline, no runtime fetch |
| VS Code extension *(V4)* | `@rie/vscode` VSIX (WASM runtime) | VS Code Marketplace |
| Container image *(optional)* | `rie` + Node | registry, for CI |

## The native addon problem (and solution)

Native modules must match the user's OS/arch/Node ABI. Strategy:

```mermaid
flowchart TB
    install[install rie] --> pre{prebuilt binary for<br/>this OS/arch/ABI?}
    pre -->|yes| use[use native — fastest]
    pre -->|no| wasm{WASM fallback available?}
    wasm -->|yes| usewasm[use WASM — portable, slower]
    wasm -->|no| fail[clear error + guidance]
```

1. **Prebuilt binaries** for common platforms (Linux/macOS/Windows × x64/arm64), fetched at install (e.g. via `prebuild`/`node-gyp-build` conventions) — no compiler needed for most users.
2. **WASM fallback** (`wa-sqlite`, `web-tree-sitter`): if no prebuild matches, RIE runs the WASM path — slower but functional everywhere (this is also the V4/browser runtime, so it's first-class, not a hack).
3. **Never a hard fail:** the worst case degrades to WASM with an informational diagnostic, not a broken install.

Runtime selection is transparent; `rie doctor` reports which path is active (`13-Operations/Observability.md`).

## Grammar distribution

- Each `@rie/lang-*` ships its grammar in **both** native (`.node`) and WASM (`.wasm`) forms, version-pinned.
- Grammars load lazily (once per present language, `06-Pipeline/ParserArchitecture.md`).
- Grammar version is part of cache keys and provenance (determinism).

## Build & bundling

- Packages built with `tsc --build` (types + JS) via Turborepo; the CLI may be additionally bundled (e.g. esbuild/tsup) for fast startup and a smaller install.
- ESM output (`ADR-005`); Node 20+ engines field enforced.
- `package.json` `exports` maps define the public surface (no deep imports).
- `files`/`.npmignore` keep published tarballs lean (no tests/fixtures).

## Versioning & provenance

- Independent SemVer per package via Changesets (`12-Engineering-Standards/VersioningStrategy.md`).
- Published with **npm provenance/attestations** from CI (`13-Operations/CICD.md`).
- `latest` (stable) and `next` (canary) dist-tags.

## Install footprint

- Keep the default install lean: core + one or two languages by default; additional languages are add-on packages (`rie plugins add` / config `languages.enable`).
- WASM assets are sizeable; lazy-load per language and consider on-demand fetch for rarely-used grammars in constrained environments.

## Cross-platform correctness

- Paths POSIX-normalized internally (`06-Pipeline/RepositoryDiscovery.md`) so behavior/graphs are identical across OSes (determinism).
- CI matrix + post-publish `npx` smoke tests on all three OSes catch packaging breakage (`CICD.md`).

## Reviewer checklist

1. Prebuilt native binaries for common platforms; WASM fallback always available.
2. No install hard-fails; worst case = WASM + diagnostic.
3. Grammars shipped native+WASM, pinned, lazy-loaded.
4. Published ESM with `exports` map, provenance, lean tarballs.
5. Cross-OS smoke tests pass post-publish.
