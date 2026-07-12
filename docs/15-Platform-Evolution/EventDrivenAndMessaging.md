# Event-Driven Architecture & Messaging

How RIE uses events and messaging — scoped honestly. **V1 has no message broker** (a single-process CLI doesn't need one — `00-Overview/NonGoals.md`); the "events" are in-process pipeline transitions. Real messaging/queueing arrives at V5. This documents both, and the boundary.

## V1–V4: in-process events (no broker)

The pipeline is a sequence of stage transitions; treating them as **in-process events** gives observability and extensibility without infrastructure:

- **Stage lifecycle events** (`stage:start`, `stage:done`, `file:parsed`, `diagnostic`) drive progress reporting and metrics (`13-Operations/Observability.md`).
- **Plugin hooks** are the extensibility "events" (`analyze`, `generate`) — `07-Plugins/PluginArchitecture.md`.
- **Watch-mode file events** (V4) trigger debounced incremental runs (`05-KnowledgeGraph/IncrementalUpdates.md`).

No queue, no broker, no external system — appropriate for a local tool. This is deliberate: adding messaging infra to V1 would be textbook over-engineering.

## V5: messaging & queueing at scale

When RIE becomes a hosted, multi-tenant service, asynchronous, decoupled processing becomes necessary:

```mermaid
flowchart TB
    trigger["Triggers: API request · git webhook · schedule"] --> enq[Enqueue scan job]
    enq --> q[(Job queue)]
    q --> workers[Worker fleet<br/>= @priyanshu-dev0104/rie-core]
    workers --> done[Emit events: scan.completed, graph.updated]
    done --> bus[(Event bus)]
    bus --> notify[Webhooks / subscriptions]
    bus --> downstream[Downstream: reindex, notify CI, cache warm]
```

### Job queue (commands)
- **Scans/plugin runs are async jobs** (`13-Operations/ConcurrencyAndJobs.md`): enqueue → worker executes → status via API/webhook.
- Managed queue (SQS / Pub/Sub / equivalent); at-least-once delivery with **idempotent** job handlers (safe because scans are deterministic and delta application is idempotent).
- Per-tenant fairness/quotas; retries with backoff; dead-letter for poison jobs.

### Event bus (facts)
- Domain events (`scan.completed`, `graph.updated`, `output.ready`) published for decoupled consumers: webhook delivery, cache warming, notifications, CI callbacks, agent freshness.
- Enables integrations without coupling them to the core service.

### Triggers
- **API request** (user/CI asks for a scan), **git webhook** (push → incremental scan, keeps graphs fresh — `HostedPlatform.md`), **schedule** (periodic full re-scan/verification).

## Design principles (V5 messaging)

1. **Idempotency everywhere.** Determinism + idempotent deltas make at-least-once delivery safe (re-processing yields the same graph).
2. **Commands vs events.** Queues carry *commands* (do this scan); the bus carries *facts* (this happened). Don't conflate.
3. **Backpressure & fairness.** Autoscale workers on queue depth; per-tenant quotas prevent noisy neighbors.
4. **Observability.** Every job/event is traced with a correlation id (`13-Operations/Observability.md`).
5. **Core stays synchronous & pure.** `@priyanshu-dev0104/rie-core` runs a scan synchronously within a worker; async/messaging is entirely a *host* concern — the engine never depends on a broker.

## The boundary (why this is honest scoping)

| | V1–V4 | V5 |
|---|---|---|
| Concurrency | in-process worker pool | + worker fleet across processes |
| "Events" | in-process transitions/hooks | + durable event bus |
| Queue | none | job queue (async scans) |
| Broker | none | managed queue + bus |

The **per-scan** model is identical; V5 wraps it in distribution infrastructure. Nothing in V1 is built for V5's messaging — it's designed here, built then.

## Reviewer checklist

1. V1–V4 use in-process events/hooks only; no broker/queue.
2. V5 scans are async, idempotent jobs; queues carry commands, bus carries facts.
3. Idempotency leverages determinism + idempotent deltas (at-least-once safe).
4. Autoscale on queue depth; per-tenant fairness.
5. `@priyanshu-dev0104/rie-core` never depends on messaging infra (host concern only).
