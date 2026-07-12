# CLI Lifecycle & Run Orchestration

What happens from `rie <command>` to exit. The **run orchestrator** (in `@priyanshu-dev0104/rie-cli` + `@priyanshu-dev0104/rie-core`) sequences config loading, the pipeline, plugin execution, and reporting. Pipeline internals: `06-Pipeline/`. Commands: `Commands.md`.

## End-to-end lifecycle

```mermaid
flowchart TB
    start([rie command]) --> parse[Parse args + global flags]
    parse --> cfg[Load + validate config layers]
    cfg --> resolve[Resolve: store, languages, plugins]
    resolve --> route{command}
    route -->|scan| scan[Run pipeline → graph]
    route -->|context/docs/diagram| ensure[Ensure graph current] --> plug[Run plugin/backends]
    route -->|query/graph| read[Read-only graph op]
    scan --> report
    plug --> report
    read --> report
    report[Assemble RunReport + format output] --> code[Set exit code]
    code --> done([exit])
```

## Phases

### 1. Bootstrap
Parse args, resolve `--cwd`, set up logging (level from flags/env). Fast-path `--help`/`--version`.

### 2. Configuration
Load and validate the layered config (`Configuration.md`). On invalid config → exit `2` with coded diagnostics before doing any work.

### 3. Composition (wiring)
The **composition root** (`03-Architecture/ModuleBoundaries.md`) instantiates concrete implementations from config: the `GraphStore` backend, the language registry (enabled `@rie/lang-*`), and the plugin host with resolved plugins. The core receives these via interfaces.

### 4. Freshness (for graph-consuming commands)
Commands that read the graph (`context`, `docs`, `query`) check whether the graph is **current**:
- Compare the stored graph's input manifest to the current files.
- If stale/missing → run an (incremental) scan first, unless `--no-scan` (then error with guidance).
This makes `rie context` "just work" without a manual scan step.

### 5. Execution
- **Scan:** run the pipeline (`06-Pipeline/`), applying the graph delta transactionally.
- **Plugins:** the host runs requested plugins under capability gating (`07-Plugins/PluginArchitecture.md`), each isolated so one failure doesn't abort others.
- **Read ops:** execute bounded queries.

### 6. Reporting & exit
Assemble the **RunReport**, format per `--json`/human mode, persist it to `.rie/runs/`, and set the exit code (`ErrorHandling.md`).

## The RunReport

The canonical result object for a run (JSON-serializable, the `--json` payload):

```ts
interface RunReport {
  command: string;
  ok: boolean;
  graph: { nodes: number; edges: number; hash: string; schemaVersion: string };
  files: { discovered: number; parsed: number; skipped: number; changed?: number };
  timingsMs: Record<string, number>;   // per-stage
  diagnostics: Diagnostic[];            // errors/warnings (see ErrorHandling.md)
  plugins?: Record<string, { ok: boolean; outputs?: string[]; error?: string }>;
  engineVersion: string;
  incremental: boolean;
}
```

It powers the human summary, scripting/CI (`--json`), and observability (`13-Operations/Observability.md`).

## Resource management

- **Worker pool** for per-file stages, sized from `--concurrency`/CPU; torn down at end (`13-Operations/ConcurrencyAndJobs.md`).
- **GraphStore** opened once, closed on exit (WAL checkpoint on close).
- **Memory:** ASTs stream per-file and release; large trees aren't all held at once (`06-Pipeline/ParserArchitecture.md`).
- **Cancellation:** SIGINT triggers graceful shutdown — abort workers, roll back any open transaction (graph left consistent), flush partial RunReport with a clear "interrupted" status.

## Watch mode (V4-leaning)

`rie watch` keeps the process alive, subscribes to file events, debounces, and runs incremental updates (`05-KnowledgeGraph/IncrementalUpdates.md`), keeping the graph continuously current for editor integration. The same orchestrator, driven by events instead of a single invocation (`15-Platform-Evolution/VSCodeExtension.md`).

## Idempotency & determinism

- Re-running the same command on an unchanged repo is a near-no-op (cache hits) and yields the same RunReport graph hash.
- The lifecycle introduces no nondeterminism (timings vary but are excluded from the graph/graph-hash).

## Reviewer checklist

1. Invalid config fails before any analysis (exit `2`).
2. Graph-consuming commands ensure freshness automatically.
3. Concrete impls are wired only at the composition root.
4. SIGINT leaves the graph consistent (transactional rollback).
5. The RunReport is the single source of truth for output + exit code.
