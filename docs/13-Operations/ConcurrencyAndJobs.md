# Concurrency & Background Jobs

How RIE uses parallelism and handles asynchronous/long-running work — while preserving determinism (P3). This is the "background jobs / async processing" story, scoped honestly: V1 is a single process with a worker pool; distributed queues are a V5 concern (`15-Platform-Evolution/EventDrivenAndMessaging.md`).

## The concurrency model

```mermaid
flowchart TB
    main["Main thread<br/>orchestrator · store · linking (join)"] --> pool[Worker pool]
    pool --> w1[Worker: parse→normalize→semantic]
    pool --> w2[Worker: parse→normalize→semantic]
    pool --> w3[Worker: ...]
    w1 --> merge[Merge FileFacts in sorted order]
    w2 --> merge
    w3 --> merge
    merge --> link[Linking + graph build on main]
```

- **Per-file stages (④–⑥) are embarrassingly parallel** — each file is independent and pure, so they run across a **worker-thread pool** (`node:worker_threads`).
- **Linking + graph build (⑦–⑧) are a join** on the main thread (they need all exports; they operate on compact FileFacts, so they're cheap relative to parsing).
- **Store writes** are serialized through a single transaction (ACID).

## Determinism under parallelism

Parallel execution must yield the **same graph** as serial (a property test, `09-Implementation/TestingStrategy.md`). Guarantees:
- Workers return artifacts keyed by file; results are **merged in sorted (path) order**, not completion order.
- Node/edge IDs are content-derived, so merge order can't affect identity.
- No shared mutable state between workers; each gets inputs, returns outputs.

Thus concurrency changes *speed*, never *results* — determinism is never traded for throughput (`ArchitecturePrinciples.md` conflict-resolution note).

## Sizing & backpressure

- Pool size defaults to a function of CPU cores (`--concurrency` overrides).
- A bounded work queue applies backpressure so memory stays flat (we don't read all files/trees at once — artifacts stream through and release, `06-Pipeline/ParserArchitecture.md`).
- Large files can be routed to dedicated handling to avoid head-of-line blocking.

## Async I/O

- Filesystem reads and store I/O are async and batched; the event loop stays responsive.
- No blocking calls on the main thread during a scan.
- `AbortSignal` threads through long operations for cancellation (SIGINT → graceful shutdown, transaction rollback — `08-CLI/Lifecycle.md`).

## Watch mode (long-running, V4-leaning)

`rie watch` is the V1 form of "background processing": a persistent process reacting to file events.
- Events are **debounced** and coalesced (rapid saves → one incremental run).
- Each run is an incremental delta (`05-KnowledgeGraph/IncrementalUpdates.md`).
- A single-flight guard prevents overlapping runs; queued changes fold into the next run.

## What V1 deliberately does *not* do

- **No external job queue / distributed workers** — over-engineering for a single-process CLI (NonGoals). The worker pool is in-process.
- **No message broker.** The pipeline's "events" are in-process stage transitions, not a bus.

These become relevant only at V5 (hosted, multi-user, large-scale batch), where scans become queued jobs across worker processes — see below.

## Evolution to V5 (background jobs at scale)

```mermaid
flowchart LR
    v1["V1: in-process worker pool<br/>+ watch mode"] --> v5["V5: job queue + worker fleet<br/>(scans as async jobs, per tenant)"]
```

At V5, a scan becomes an **asynchronous job**: enqueued, executed by a worker pool of processes, status reported via the API. The *per-scan* concurrency model (parallel per-file, join for linking) is unchanged; it's simply run inside a worker of a larger fleet. Queue/broker choices and event-driven specifics: `15-Platform-Evolution/EventDrivenAndMessaging.md`, `HostedPlatform.md`.

## Bottlenecks & mitigations

| Bottleneck | Mitigation |
|---|---|
| Linking join (single-threaded) | Operate on compact FileFacts, not source; incremental affected-set only; parallelize sub-steps if measured need |
| Memory under high parallelism | Bounded queue + streaming + AST release; per-file, not whole-repo, residency |
| Worker startup overhead | Reuse a warm pool; batch files per worker task |
| Huge single files | Dedicated lane; size threshold skips/segments |

## Reviewer checklist

1. Per-file stages run in a worker pool; results merged in sorted order.
2. Parallel output equals serial output (property test).
3. No shared mutable state across workers; store writes serialized/transactional.
4. Watch mode debounces + single-flights; cancellation is clean.
5. No distributed-queue machinery in V1 (deferred to V5).
