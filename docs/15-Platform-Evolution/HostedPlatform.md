# Hosted Platform *(V5)* — the "Backend"

RIE as a multi-tenant, team-scale service. This is where the full "backend architecture" lands. Infrastructure specifics: `14-Infrastructure/HostedPlatformInfra.md`. API: `APIDesign.md`. Auth: `AuthAndAuthorization.md`. Scaling: `ScalabilityAndBottlenecks.md`.

## Why hosted, and why last

Teams want a **shared, always-fresh** graph of their repos — for org-wide search, cross-repo intelligence, CI integration, and agent access — without each developer scanning locally. That's real value, but it introduces auth, multi-tenancy, scaling, and ops. Per "earn complexity," this is V5, after the engine and outputs are proven (`EvolutionStrategy.md`).

## Architecture (backend)

```mermaid
flowchart TB
    web[Web UI / agents / CI] --> api[Stateless API service]
    api --> authz[AuthN/AuthZ + tenancy]
    api --> jobs[(Job queue)]
    jobs --> workers[Scan/plugin worker fleet<br/>= same @priyanshu-dev0104/rie-core]
    api --> gstore[(Graph store: server graph DB<br/>or per-project SQLite)]
    workers --> gstore
    api --> meta[(Metadata DB: tenants, repos, jobs)]
    api --> obj[(Object storage: outputs, shared cache)]
    workers --> obj
```

- **Stateless API** (horizontal scale) fronts everything (`APIDesign.md`).
- **Scans are async jobs** on a worker fleet running the unchanged engine (`13-Operations/ConcurrencyAndJobs.md`, `EventDrivenAndMessaging.md`).
- **Graph store** becomes a server-grade backend behind the same `GraphStore` interface (`ADR-007`).
- **Repo ingestion:** clone/pull from git providers (webhooks keep graphs fresh on push).

## Frontend (web)

- A web UI over the same `GraphQuery` (served via the API): org search, graph explorer, diagrams, intelligence dashboards, team settings.
- Built as a standard SPA/SSR frontend; it is a **client of the API**, holding no analysis logic — the deterministic core stays server-side. Frontend state = view/session state only.

## Multi-tenancy

- Every repo/graph/output/job is **tenant-scoped**; isolation enforced at the data layer (`AuthAndAuthorization.md`, `14-Infrastructure/HostedPlatformInfra.md`).
- Plugin execution server-side is **sandboxed** (worker/WASM) to prevent cross-tenant leakage (`13-Operations/Security.md`, `ADR-010`).

## Freshness at team scale

- **Push-driven updates:** git webhooks trigger incremental scans (the same delta pipeline, `05-KnowledgeGraph/IncrementalUpdates.md`), so the hosted graph stays current without manual scans.
- **Shared content-addressed cache** (object-storage-backed) reuses results for identical inputs across runs/branches (`13-Operations/Caching.md`).

## What stays the same (the payoff)

- The **engine is unchanged** — hosted results equal CLI/editor results for the same repo/version (determinism, P3).
- Outputs use the **same versioned schemas** (`ADR-011`), so CLI, editor, and hosted all speak the same output language.
- New capabilities are still **plugins** (`ADR-002`).

## Business/product surface (directional)

- Team accounts, org-wide code intelligence, agent/MCP access to fresh context, CI policy gates, cross-repo impact analysis.
- Monetization (if pursued) is the hosted convenience/scale, not the engine (which stays open-source) — see `11-Roadmap/FutureIdeas.md`.

## Reviewer checklist

1. Engine runs unchanged inside workers; hosted results match local (determinism).
2. Stateless API + async scan jobs + server `GraphStore` behind the same interface.
3. Strict per-tenant isolation; server-side plugins sandboxed.
4. Freshness via git webhooks + incremental pipeline + shared cache.
5. Web frontend is an API client with no analysis logic.
