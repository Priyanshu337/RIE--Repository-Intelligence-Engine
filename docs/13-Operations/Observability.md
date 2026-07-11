# Observability

How RIE makes its own behavior visible: logging, metrics, tracing, and telemetry — privacy-first (source content never leaves the machine). *Reusable standard; the RunReport is the RIE-specific centerpiece.*

## The three signals (+ the RunReport)

| Signal | Purpose | Surface |
|---|---|---|
| **Logs** | human/debug narrative of a run | stderr (structured JSON option) |
| **Metrics** | quantitative run stats (counts, timings, memory) | RunReport + benchmark harness |
| **Traces** | per-stage/per-file spans for deep profiling | opt-in dev tracing |
| **RunReport** | the canonical, structured result of every run | `.rie/runs/*.json`, `--json` |

## The RunReport (RIE's primary observability artifact)

Every run emits a structured `RunReport` (`08-CLI/Lifecycle.md`): command, ok, graph counts + **graph-hash** + schema version, file stats (discovered/parsed/skipped/changed), **per-stage timings**, diagnostics, plugin results, engine version, incremental flag. It powers:
- the human summary and `--json` output,
- performance tracking (`Performance.md`),
- debugging (which stage was slow? what was skipped and why?),
- CI gates (`--fail-on`, benchmark regression).

## Logging

- **Structured, leveled** (`error|warn|info|debug|trace`); level via `--quiet/-v/--debug` or `RIE_LOG__LEVEL`.
- **stderr for logs, stdout for results** — clean piping (`08-CLI/Commands.md`).
- **JSON logs** option for machine consumption (`--log-format json`).
- **Redaction:** anything secret-shaped (tokens, keys, env values) is redacted; source content is never logged at info level.
- Correlation: a `runId` tags all logs/metrics for a run.

## Metrics

Emitted per run (in the RunReport) and aggregated by the benchmark harness:
- **Throughput:** files/sec, nodes/sec.
- **Timings:** per stage (discovery…graph build), total, incremental vs cold.
- **Sizes:** nodes, edges, cache hit-rate, graph bytes.
- **Resources:** peak RSS, worker utilization.
- **Quality:** diagnostic counts by severity/code; resolved-edge ratio.

These are exactly the numbers the performance budgets and success metrics track.

## Tracing (dev/deep profiling)

- Opt-in per-stage / per-file spans (e.g. via `node:perf_hooks` or OpenTelemetry export in dev) to find hot files/stages.
- Off by default; enabled with `--trace` for investigations. In the hosted platform (V5), OTel traces/metrics/logs export to standard backends (`14-Infrastructure/HostedPlatformInfra.md`).

## Telemetry (opt-in, privacy-first)

- **Off by default.** Enabled only with explicit consent (`rie telemetry on` / config), clearly disclosed.
- **Anonymous & minimal:** engine version, OS/arch, command used, coarse repo-size bucket, timings, error codes. **Never** source code, file paths, symbol names, repo identity, or the graph.
- **Transparent:** documented schema; `rie telemetry status` shows what's collected; a single flag/env disables it globally (`RIE_TELEMETRY=0`).
- Purpose: guide performance work and prioritize languages/features (leading indicators in `00-Overview/SuccessMetrics.md`).

Privacy details and threat model: `Security.md`.

## Health & self-diagnostics

- `rie doctor` (planned): checks Node version, native addon/WASM availability, cache health, config validity — actionable output for install issues.
- `rie graph stats` / `rie cache prune` for inspecting/maintaining the workspace.

## What good observability enables

- **Debuggability:** "why is this slow / why is this edge missing?" answerable from RunReport + `--debug` + `rie query`.
- **Regression detection:** timings/graph-hash catch perf and determinism regressions in CI.
- **Trustworthy claims:** performance and accuracy assertions are backed by tracked metrics, not vibes (aligns with verification-before-completion discipline).

## Reviewer checklist

1. Every run emits a structured RunReport with per-stage timings + graph-hash.
2. Logs on stderr, results on stdout; secrets/source redacted.
3. Telemetry is off by default, anonymous, minimal, documented, one-flag-off.
4. No source content or repo identity ever leaves the machine without explicit opt-in.
5. Metrics feed the CI perf/quality gates.
