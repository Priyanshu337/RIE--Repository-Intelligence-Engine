# CI/CD Pipeline (source mirror)

Embedded copies live in `../13-Operations/CICD.md` and `../09-Implementation/ReleasePlan.md`.

## PR gate

```mermaid
flowchart LR
    pr[PR] --> install["pnpm install --frozen-lockfile"]
    install --> affected["turbo run (affected)"]
    affected --> lint[biome check]
    affected --> types[tsc --build strict]
    affected --> tests[unit + integration]
    affected --> golden[golden-file]
    affected --> det[determinism + incremental==cold]
    affected --> bound[boundaries + cycles + core-dep allowlist]
    affected --> docs[mermaid + link check]
    affected --> sec[dep audit + license]
    lint & types & tests & golden & det & bound & docs & sec --> gate{green?}
    gate -->|yes| mergeable
    gate -->|no| blocked
```

## Release (CD)

```mermaid
flowchart LR
    verpr[Changesets Version PR merged] --> fullgate[full gate + perf benchmark]
    fullgate --> build[build pkgs + native prebuilds + WASM]
    build --> publish[pnpm publish w/ provenance]
    publish --> release[git tags + release notes]
    release --> smoke[cross-OS npx smoke scan]
```
