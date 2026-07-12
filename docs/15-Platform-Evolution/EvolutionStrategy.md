# Evolution Strategy

How RIE grows from a local CLI (V1) to an editor integration (V4) to a hosted, team-scale platform (V5) — **without rewriting the core**. This section is the home for the "enterprise" concerns (frontend, backend, API, auth, queues, caching-at-scale, multi-tenancy) that the mega-scope requires, scoped honestly to *when they're actually needed*.

> Guiding principle: **the architecture supports enterprise scale; V1 doesn't pay for it.** Complexity is earned by need (`00-Overview/NonGoals.md`). The interfaces (`03-Architecture/ModuleBoundaries.md`) are what make the enterprise future a *configuration/host* change, not a rewrite.

## The invariant that makes evolution cheap

```mermaid
flowchart TB
    subgraph const["Constant across all versions"]
      core["@priyanshu-dev0104/rie-core (deterministic engine)"]
      contracts["@priyanshu-dev0104/rie-contracts (interfaces)"]
    end
    subgraph varies["Varies by version (the host + injected backends)"]
      v1[V1: CLI host + SQLite]
      v4[V4: VS Code host + WASM SQLite]
      v5[V5: API/worker host + server graph store]
    end
    contracts --- core
    core --> v1
    core --> v4
    core --> v5
```

The core depends only on interfaces (`GraphStore`, `Parser`, `Plugin`). Each version swaps the **host** and **injected implementations** at the composition root. That's the entire trick.

## Version-by-version

| Version | Adds | New surface | Enterprise concern introduced |
|---|---|---|---|
| **V1** | CLI, graph, AI context | terminal | none (local, single-user) |
| **V2** | docs + diagrams plugins | files | none new |
| **V3** | intelligence suite | CI gates | CI integration |
| **V4** | VS Code extension | editor UI ("frontend") | interactive frontend, watch-mode state (`VSCodeExtension.md`) |
| **V5** | hosted platform | web UI + API ("backend") | auth, multi-tenancy, API, queues, caching-at-scale, scaling (`HostedPlatform.md`) |

## Where each mega-scope concern lands

The classic "enterprise architecture" checklist maps onto the roadmap like this — each is designed here, built when its version arrives:

| Concern | When | Doc |
|---|---|---|
| Frontend architecture | V4 (editor), V5 (web) | `VSCodeExtension.md`, `HostedPlatform.md` |
| Backend architecture | V5 | `HostedPlatform.md` |
| API design (REST/GraphQL) | V5 (plugin/library API now) | `APIDesign.md` |
| Auth & authorization | V5 | `AuthAndAuthorization.md` |
| State management | V1 (cache), V4 (editor state), V5 (session) | `13-Operations/Caching.md`, `VSCodeExtension.md` |
| Caching at scale | V5 (shared cache) | `HostedPlatform.md`, `13-Operations/Caching.md` |
| Background jobs / async | V1 (workers), V5 (queue) | `13-Operations/ConcurrencyAndJobs.md`, `EventDrivenAndMessaging.md` |
| Event-driven & messaging | V5 | `EventDrivenAndMessaging.md` |
| Scalability & bottlenecks | all; acute at V5 | `ScalabilityAndBottlenecks.md` |
| Migration for growth | ongoing | `MigrationStrategy.md` |

## Evolution principles

1. **Interface stability over host stability.** Hosts change; the `@priyanshu-dev0104/rie-contracts` interfaces are the durable spine.
2. **Additive, not disruptive.** New versions add packages/hosts (`apps/vscode`, `apps/server`) and backends (`graph-store-*`); they don't reshape the core (`ADR-008`).
3. **Determinism travels.** The deterministic core runs identically in CLI, editor, and server — so results are consistent everywhere (P3).
4. **Earn complexity.** No queues/auth/multi-tenancy until V5 needs them; designing them now (here) is cheap, building them now is waste.

## Reviewer checklist

1. Each version is a host/backend addition, not a core rewrite.
2. Enterprise concerns are designed here and scheduled to their version, not built into V1.
3. The core stays deterministic and host-agnostic across all versions.
4. Every mega-scope concern has a designated home + timing.
