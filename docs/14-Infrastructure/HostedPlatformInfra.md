# Hosted Platform Infrastructure *(V5)*

The infrastructure for RIE-as-a-service. This is **target-state**, deliberately deferred until team-scale need exists (`00-Overview/NonGoals.md`). Product/architecture view: `15-Platform-Evolution/HostedPlatform.md`. Deployment strategy: `DeploymentStrategy.md`.

## Design tenets

1. **Same engine, new host.** The V1 core runs unchanged inside workers; only the host (API/queue) and injected `GraphStore` differ (`03-Architecture/ModuleBoundaries.md`).
2. **Stateless services, stateful stores.** Scale services horizontally; keep state in managed stores.
3. **Async by default.** Scans are jobs, not request-blocking work.
4. **Tenant isolation first.** Every data path is tenant-scoped.
5. **Earn complexity.** Start with managed services; adopt heavier infra only when metrics demand.

## Reference topology

```mermaid
flowchart TB
    cdn[CDN / WAF] --> gw[API gateway / LB]
    gw --> api[Stateless API service<br/>authn/z, validation, rate limit]
    api --> q[(Job queue)]
    q --> workers[Scan worker fleet<br/>runs @priyanshu-dev0104/rie-core]
    api --> gstore[(Graph store<br/>server graph DB or per-project SQLite)]
    workers --> gstore
    api --> obj[(Object storage<br/>outputs, exports, cache)]
    api --> meta[(Metadata DB<br/>tenants, projects, jobs)]
    api --> sec[(Secrets manager)]
    workers --> sec
    api --> otel[(Observability: OTel → metrics/logs/traces)]
    workers --> otel
```

## Components

| Component | Responsibility | Notes |
|---|---|---|
| **API service** | REST/GraphQL surface mirroring `GraphQuery` + job control | stateless, autoscaled (`15-Platform-Evolution/APIDesign.md`) |
| **Job queue** | enqueue/track scan & plugin jobs | managed queue (SQS/PubSub/etc.) |
| **Worker fleet** | run scans/plugins (the engine) | autoscaled by queue depth; sandboxed plugin execution |
| **Graph store** | persist per-project graphs | server graph DB (Neo4j/Memgraph) or per-project SQLite volumes behind `GraphStore` (`ADR-007`) |
| **Metadata DB** | tenants, projects, users, jobs, RBAC | relational (Postgres) |
| **Object storage** | outputs, exports, cache blobs | S3/GCS-class |
| **Secrets manager** | LLM keys, integration tokens, per tenant | never in images/config |
| **Observability** | metrics/logs/traces | OTel → standard backends (`13-Operations/Observability.md`) |

## Multi-tenancy & isolation

- **Data:** every record/graph/output is tenant-scoped; enforced at the data layer, not just the app (`15-Platform-Evolution/AuthAndAuthorization.md`).
- **Compute:** worker jobs carry tenant context; plugin execution is sandboxed (worker/WASM) to prevent cross-tenant leakage (`13-Operations/Security.md`, `ADR-010`).
- **Noisy-neighbor control:** per-tenant quotas/rate limits; large scans isolated to avoid starving others.

## Scaling model

- **API:** horizontal, stateless, autoscaled on request load.
- **Workers:** autoscaled on **queue depth**; scans parallelize internally (per-file) and across the fleet (per-project) — `13-Operations/ConcurrencyAndJobs.md`.
- **Graph store:** the key scaling decision — server graph DB for cross-project/global queries, or sharded per-project SQLite for isolation + simplicity; chosen by measured workload (`15-Platform-Evolution/ScalabilityAndBottlenecks.md`).
- **Caching:** shared object-storage-backed cache keyed by content (same content-addressing as local, `13-Operations/Caching.md`) → cross-run and cross-user reuse for identical inputs.

## Reliability & operations

- **IaC** (Terraform/Pulumi); immutable, containerized services; orchestrated (K8s or managed).
- **Progressive delivery** (canary/blue-green), health checks, autoscaling, automated rollback.
- **Backups & DR:** metadata + graph stores backed up; graphs are also rebuildable from source (derived-data safety net) — a powerful DR property.
- **SLOs:** availability + scan-latency targets with alerting.

## Cost posture

- Async workers scale to zero when idle; content-addressed cache avoids recomputation; per-tenant quotas bound spend. Start on managed services to minimize ops before scale justifies bespoke infra.

## Reviewer checklist

1. The unchanged engine runs inside workers; only host/store differ.
2. API stateless + autoscaled; scans are async jobs scaled by queue depth.
3. Tenant isolation enforced at the data layer; plugin execution sandboxed.
4. Graph-store scaling choice is workload-driven, behind `GraphStore`.
5. IaC + progressive delivery + observability + backups (with rebuild-from-source DR).
