# Deployment Strategy

Where and how RIE runs across its lifecycle. V1–V4 have **no server to deploy** (local/editor); "deployment" there means *distribution* (`PackagingAndDistribution.md`). Real infrastructure deployment begins at V5 (hosted), covered here at a strategy level and in depth in `HostedPlatformInfra.md`.

## Deployment models by version

| Version | Model | "Deployment" means | Infra |
|---|---|---|---|
| **V1–V3** | Local CLI | `npm`/`npx` install; CI usage | none (user's machine / CI runner) |
| **V4** | VS Code extension | Marketplace publish; runs in extension host | none (user's editor) |
| **V5** | Hosted service | deploy an API + worker fleet + graph store | cloud (`HostedPlatformInfra.md`) |

The **same engine** runs in all models (P10); only the host and injected backends change (`03-Architecture/SystemContext.md`).

## V1–V3: local & CI

- **Local:** `npx rie` or global install; zero setup, offline, no account (`00-Overview/NonGoals.md`).
- **CI:** run `rie scan` + `rie query`/`ci-gate` in pipelines; cache `.rie/` between runs for speed; use `--json` for machine consumption. A container image is offered for CI without Node setup (`PackagingAndDistribution.md`).
- **Nothing to deploy or operate** — this is a feature (instant value, no ops burden).

## V4: editor

- Published to the VS Code Marketplace as a VSIX; runs in the extension host using the WASM runtime + WASM SQLite (`15-Platform-Evolution/VSCodeExtension.md`).
- "Deployment" = extension release + update channel; still no server.

## V5: hosted platform (where infra begins)

At team scale, RIE becomes a service. Strategy:

```mermaid
flowchart TB
    lb[API gateway / LB] --> api[Stateless API service]
    api --> queue[(Job queue)]
    queue --> workers[Scan worker fleet<br/>runs the same engine]
    workers --> store[(Graph store: server graph DB<br/>or scaled SQLite per project)]
    api --> store
    api --> objstore[(Object storage: outputs, caches)]
    api --> secrets[(Secrets manager)]
```

Principles:
- **Stateless API**, horizontally scalable behind a load balancer.
- **Scans are async jobs** on a worker fleet (`13-Operations/ConcurrencyAndJobs.md`).
- **Per-tenant isolation** of graphs/data (`15-Platform-Evolution/AuthAndAuthorization.md`).
- **12-factor config** (env + secrets manager), immutable images.
- Full topology, scaling, and IaC in `HostedPlatformInfra.md`.

## Deployment practices (V5)

- **IaC** (Terraform/Pulumi) — reproducible environments (`EnvironmentManagement.md`).
- **Containerized** services + workers; orchestrated (Kubernetes or managed equivalent).
- **Progressive delivery** — canary/blue-green; health checks; automated rollback.
- **Observability** — OTel metrics/traces/logs to standard backends (`13-Operations/Observability.md`).
- **Zero-downtime migrations** — schema changes shipped with the migrate-or-rebuild safety net (`12-Engineering-Standards/VersioningStrategy.md`).

## Why not deploy infra sooner

Building V5 infra for a V1 CLI would violate "complexity is earned by need" (`00-Overview/NonGoals.md`). The architecture *supports* the hosted model (interfaces, statelessness of the engine), but we don't operate servers until there's a team-scale need. This keeps V1 free, offline, and ops-free.

## Reviewer checklist

1. V1–V4 require no server; distribution is the deployment concern.
2. The same engine runs local/editor/hosted via injected backends.
3. V5 is stateless API + async job workers + isolated per-tenant storage.
4. V5 uses IaC, containers, progressive delivery, and observability.
5. No hosted infra is introduced before the roadmap needs it.
