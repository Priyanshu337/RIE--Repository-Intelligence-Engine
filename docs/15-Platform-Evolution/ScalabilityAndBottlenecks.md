# Scalability & Bottlenecks

How RIE scales from a small app to enterprise/monorepo scale, the bottlenecks along the way, and their mitigations. Single-machine performance: `13-Operations/Performance.md`. Hosted scale: `HostedPlatform.md`, `14-Infrastructure/HostedPlatformInfra.md`.

## Two scaling axes

1. **Repository size** (files, symbols, edges) — matters at every version, on one machine.
2. **Concurrency / users** (many repos, many requests) — matters at V5 (hosted).

RIE addresses (1) with parallelism + incrementality + indexed storage, and (2) with statelessness + async jobs + horizontal scale. The deterministic core is the constant.

## Scaling repository size (single machine)

| Scale | Strategy |
|---|---|
| Small–medium | in-memory-fast; cold scan is trivial |
| Large (monorepo) | worker-thread parallelism (per-file), incremental re-scans, on-disk indexed SQLite, bounded queries, streaming/AST-release |
| Very large | all of the above + native addons; escalate hot paths to Rust/WASM if measured (`ADR-005`); consider embedded graph backend for heavy analytics (`ADR-007`) |

Detailed techniques + budgets: `13-Operations/Performance.md`.

## Scaling concurrency/users (V5)

| Concern | Strategy |
|---|---|
| Many concurrent requests | **stateless API**, horizontally autoscaled |
| Many/large scans | **async job queue** + autoscaled **worker fleet** (`EventDrivenAndMessaging.md`) |
| Shared graph reads | server graph store (or per-project SQLite) behind `GraphStore`; read replicas |
| Repeated work across users/branches | shared **content-addressed cache** (`13-Operations/Caching.md`) |
| Noisy neighbors | per-tenant quotas, fairness, isolation |

## The known bottlenecks (and mitigations)

```mermaid
flowchart TB
    B1[Cross-file linking join<br/>single global step] --> M1[compact FileFacts · incremental affected-set · parallel sub-steps]
    B2[CALLS/REFERENCES edge volume] --> M2[indexed edges · bounded traversal · ranking/pruning]
    B3[Graph store query latency at scale] --> M3[indexes · read replicas · graph backend for analytics · caching]
    B4[Memory on huge repos] --> M4[streaming · AST release · on-disk graph · backpressure]
    B5[TS/Node CPU ceiling] --> M5[native addons · workers · Rust hot-path (ADR-005)]
    B6[Worker fleet saturation V5] --> M6[autoscale on queue depth · quotas · shared cache]
    B7[Storage growth] --> M7[per-project stores · pruning/vacuum · tiered storage]
```

### The linking join (the architectural hotspot)
Cross-file linking is the one inherently global step (`06-Pipeline/SemanticAnalysis.md`). Mitigations, in order of preference:
1. It operates on **compact FileFacts**, not source (already cheap relative to parsing).
2. Incremental runs re-link only the **affected set**, not the repo (`05-KnowledgeGraph/IncrementalUpdates.md`).
3. Sub-steps (import resolution, reference resolution) can parallelize if measured need arises.
4. At V5, linking is per-project within a worker; cross-project queries hit the store, not a re-link.

### Query blowups
Traversals on 10⁷–10⁸-edge graphs are guarded by **mandatory depth + budget limits** and ranking (`05-KnowledgeGraph/QueryModel.md`) — the same guard applies to remote queries to protect the service.

## Capacity planning signals

Use tracked metrics (`13-Operations/Observability.md`) to know *when* to scale, rather than guessing:
- cold throughput & incremental speedup trends,
- peak memory vs budget,
- (V5) queue depth, worker utilization, API latency, store query latency.

Scale the axis the metrics point to; don't pre-scale (earn complexity).

## Graph-store scaling decision (V5)

The pivotal choice: **server graph DB** (Neo4j/Memgraph — great cross-project/global traversal, one system to operate) vs **per-project SQLite** (strong isolation, simple, cheap, scales horizontally by project, weaker cross-project queries). Decide by measured workload; both sit behind `GraphStore`, so it's a backend swap, not a rewrite (`ADR-007`, `14-Infrastructure/HostedPlatformInfra.md`).

## Reviewer checklist

1. Repo-size scaling = parallelism + incrementality + indexed on-disk store + bounded queries.
2. User/concurrency scaling = stateless API + async workers + shared cache + isolation.
3. The linking join is mitigated (compact facts, incremental, parallelizable).
4. All queries (local and remote) are depth/budget-bounded.
5. Scaling decisions are metric-driven; graph-store choice is a backend swap.
