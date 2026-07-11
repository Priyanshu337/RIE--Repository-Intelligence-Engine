# Non-Functional Requirements

Quality attributes RIE must satisfy — the "how well," not the "what." Each is measurable and traces to metrics (`00-Overview/SuccessMetrics.md`) and design docs.

## Correctness & determinism

| ID | Requirement | Target / verification |
|---|---|---|
| NFR-det-1 | Same input (repo+config+versions) → identical graph. | 100% on fixtures (graph-hash); determinism property test (`ADR-003`) |
| NFR-det-2 | Incremental result == cold result for the same final state. | property test (`05-KnowledgeGraph/IncrementalUpdates.md`) |
| NFR-det-3 | Parallel result == serial result. | property test (`13-Operations/ConcurrencyAndJobs.md`) |
| NFR-acc-1 | Resolved edges (imports/calls) accurate. | ≥95% on labeled fixtures (`09-Implementation/TestingStrategy.md`) |

## Performance

| ID | Requirement | Target |
|---|---|---|
| NFR-perf-1 | Cold-scan throughput. | ≥10k files/min (baseline) on a laptop (`13-Operations/Performance.md`) |
| NFR-perf-2 | Incremental speedup vs cold. | ≥10× for small changes |
| NFR-perf-3 | Large monorepo (≤500k files). | minutes cold, seconds incremental |
| NFR-perf-4 | `rie context` latency on warm graph. | seconds (bounded query) |
| NFR-perf-5 | Peak memory. | bounded/documented; flat via streaming |

## Reliability & robustness

| ID | Requirement | Target |
|---|---|---|
| NFR-rel-1 | Fail-soft: single bad file/plugin never aborts the run. | 0 aborts on the pathological fixture (`12-Engineering-Standards/ErrorHandling.md`) |
| NFR-rel-2 | Store writes are transactional; interruption leaves a consistent graph. | tested (SIGINT/rollback) |
| NFR-rel-3 | Corrupt/missing cache degrades to a correct cold scan. | tested (`13-Operations/Caching.md`) |

## Security & privacy

| ID | Requirement | Trace |
|---|---|---|
| NFR-sec-1 | Never execute/evaluate analyzed code. | `13-Operations/Security.md` (P9) |
| NFR-sec-2 | Plugins read-only + capability-gated; `network` off by default. | `ADR-010` |
| NFR-sec-3 | Source content never leaves the machine during graph construction. | `13-Operations/Security.md` (P2) |
| NFR-sec-4 | Secrets env-only; never in config/graph/cache/logs. | `12-Engineering-Standards/ConfigurationManagement.md` |
| NFR-sec-5 | Supply-chain controls (lockfile, audit, provenance, pinned grammars). | `12-Engineering-Standards/DependencyManagement.md` |

## Portability & compatibility

| ID | Requirement | Target |
|---|---|---|
| NFR-port-1 | Runs on Linux/macOS/Windows, x64/arm64. | CI matrix (`13-Operations/CICD.md`) |
| NFR-port-2 | No external service required for V1. | local-only (P10) |
| NFR-port-3 | Native path + WASM fallback; install never hard-fails. | `14-Infrastructure/PackagingAndDistribution.md` |
| NFR-port-4 | Same core runs CLI/editor/hosted. | `15-Platform-Evolution/EvolutionStrategy.md` |

## Usability (DX)

| ID | Requirement | Target |
|---|---|---|
| NFR-dx-1 | Time-to-first-insight. | ≤60s install→first output (medium repo) |
| NFR-dx-2 | Zero required configuration. | 0 files to first run |
| NFR-dx-3 | Errors coded + actionable. | 100% of user-facing errors |
| NFR-dx-4 | Minimal plugin size. | <50 LOC, fully typed |

## Maintainability & extensibility

| ID | Requirement | Trace |
|---|---|---|
| NFR-maint-1 | Module boundaries enforced (core depends only on contracts). | `03-Architecture/ModuleBoundaries.md` (CI) |
| NFR-maint-2 | Contracts versioned (API/schema/output). | `12-Engineering-Standards/VersioningStrategy.md` |
| NFR-maint-3 | Languages/outputs additive without core change. | `06-Pipeline/`, `07-Plugins/` |
| NFR-maint-4 | Test coverage gate on core packages. | `09-Implementation/TestingStrategy.md` |

## Observability

| ID | Requirement | Trace |
|---|---|---|
| NFR-obs-1 | Every run emits a structured RunReport (counts, timings, graph-hash, diagnostics). | `13-Operations/Observability.md` |
| NFR-obs-2 | Telemetry opt-in, anonymous, content-free, one-flag-off. | `13-Operations/Observability.md` |

## Priority & conflict resolution

When NFRs conflict, precedence follows `00-Overview/Goals.md`: **determinism/correctness > graph quality > performance > convenience**. E.g. we accept a slower scan (NFR-perf) before a non-deterministic one (NFR-det). Parallelism must preserve determinism, not trade it.

## Verification

NFRs are enforced by CI gates (determinism, incremental-equivalence, boundaries, perf regression, security scans) and tracked metrics — not asserted. See `13-Operations/CICD.md`.
