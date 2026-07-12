# API Design

RIE has three API surfaces, introduced across the roadmap. This document sets standards for all of them and details the hosted HTTP API (V5). *API standards are reusable; RIE's surfaces are the instantiation.*

## The three API surfaces

| Surface | Audience | When | Shape |
|---|---|---|---|
| **Library / programmatic API** | embedders, `apps/*` | V1 | typed TS (`@priyanshu-dev0104/rie-contracts` + `@priyanshu-dev0104/rie-core`) |
| **Plugin API** | plugin authors | V1 | hooks + read-only `GraphQuery` (`07-Plugins/PluginArchitecture.md`) |
| **HTTP API (REST + optional GraphQL)** | web UI, agents, CI, integrations | V5 | networked, mirrors `GraphQuery` (`HostedPlatform.md`) |

All three expose the *same conceptual operations* (query the graph, run plugins, manage scans) so knowledge transfers across them.

## Cross-cutting API standards

1. **Contract-first & typed.** Shapes defined in `@priyanshu-dev0104/rie-contracts` (zod/JSON-Schema) → reused for validation and types across library and HTTP.
2. **Versioned.** Every surface follows the version streams in `12-Engineering-Standards/VersioningStrategy.md` (API `apiVersion`, output schemas per `ADR-011`). HTTP is versioned via path (`/v1/...`).
3. **Read-only where it should be.** Graph access is read-only for consumers (plugins, query endpoints); only the engine writes (P1/P6).
4. **Bounded.** Every query is depth/budget-limited (`05-KnowledgeGraph/QueryModel.md`) — including remote queries, to protect the service.
5. **Deterministic + labeled.** Deterministic operations are cacheable; AI-backed ones are flagged `deterministic:false`.
6. **Consistent errors.** Coded, structured errors (mapped from the diagnostics model, `12-Engineering-Standards/ErrorHandling.md`).

## Library / programmatic API (V1)

```ts
import { createEngine } from "@priyanshu-dev0104/rie-core";
const engine = createEngine({ store, languages, plugins, config });
const report = await engine.scan(repoRoot);
const q = engine.query();                 // read-only GraphQuery
const ctx = await engine.run("ai-context", { for: "auth flow" });
```

Stable, typed, the foundation the CLI and extension are built on. This is "dogfooding" — apps use the same API third parties can.

## HTTP API (V5)

REST-first (predictable, cacheable), with optional GraphQL for flexible graph queries.

```
POST /v1/projects/{id}/scans            → enqueue a scan (async job)
GET  /v1/projects/{id}/scans/{jobId}    → job status
GET  /v1/projects/{id}/graph/nodes?label=Symbol&kind=function
GET  /v1/projects/{id}/graph/nodes/{nodeId}/neighbors?type=CALLS&direction=in
POST /v1/projects/{id}/graph/subgraph   → { seeds, edgeTypes, maxDepth, budget }
POST /v1/projects/{id}/outputs/ai-context → { for, budget }  (returns bundle)
GET  /v1/projects/{id}/search?q=...
```

Standards:
- **Auth on every request** (`AuthAndAuthorization.md`); tenant scoping in the path/context.
- **Async for expensive work:** scans return a job; results polled or delivered via webhook/subscription (`EventDrivenAndMessaging.md`).
- **Pagination & streaming** for large result sets (cursor-based); mirrors the `AsyncIterable` query model.
- **Rate limiting & quotas** per tenant; bounded queries enforced server-side.
- **Idempotency keys** for mutation endpoints (scan enqueue).
- **Caching:** GET responses are cacheable (ETags on graph state/graph-hash); the graph-hash makes cache validation exact.

## GraphQL (optional)

A GraphQL layer suits the graph's traversal nature (client-specified shape), guarded by depth/complexity limits (same bounded-query principle). Offered where clients need flexible querying; REST remains the stable default.

## Agent / MCP surface

A local **MCP stdio server ships in V1** (`rie serve --mcp`, `ADR-012`), exposing read-only graph queries as agent tools (`mcp/v1` contract) — the same operations, framed for tool-use. This lets agents pull fresh, structure-aware context on demand rather than being handed a stale dump. Richer tools (e.g. `ai-context` with budgets) and additional transports are additive.

## Evolution

- **V1:** library + plugin APIs + local MCP stdio server (`mcp/v1`).
- **V5:** HTTP (REST + optional GraphQL) + MCP over the hosted platform, versioned, authed, rate-limited — wrapping the same operations as the local `mcp/v1` surface.
- The conceptual operation set is stable across surfaces; new surfaces wrap it rather than redefining it.

## Reviewer checklist

1. All surfaces share contract-first, versioned, bounded, read-only-consumer semantics.
2. HTTP: authed, tenant-scoped, async for scans, paginated, rate-limited, idempotent mutations.
3. Errors are coded/structured from the shared diagnostics model.
4. Caching uses the graph-hash/ETags for exact validation.
5. Agent access (MCP) reuses the same operations, not a bespoke path.
