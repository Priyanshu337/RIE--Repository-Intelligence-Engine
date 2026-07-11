# Success Metrics

Metrics make the goals in `Goals.md` falsifiable. Each metric names **what we measure**, a **target**, and **how we'd measure it**. Targets are initial hypotheses to be calibrated once real usage data exists — they are directional commitments, not contractual SLAs.

## The V1 acceptance criterion (the one that matters most)

> **By the end of V1, a developer can run a single CLI command to understand a repository and generate high-quality project context without writing any documentation by hand.**

Operationalized: on a medium repository (~50k LOC) the developer runs `rie scan` then `rie context`, and the produced context bundle is judged (by the developer) as *"good enough to hand to an AI agent or a new teammate"* in a blind comparison against **both** a flat file-dump baseline (repomix) **and** the incumbent graph tool (`graphify query`), **winning ≥ 70% of the time against each**.

## Product metrics

| Metric | What it tells us | Target (V1) | Measured by |
|---|---|---|---|
| **Context quality win-rate** vs flat-dump AND Graphify baselines | Are structure-aware bundles actually better than both the naive and incumbent approaches? | ≥ 70% preference vs each | Blind human eval on a fixture-repo suite |
| **Task success with RIE context** | Does RIE context help AI agents complete tasks? | Higher pass-rate than both baselines on a fixed task set | Agent eval harness (`09-Implementation/TestingStrategy.md`) |
| **Token efficiency** | Querying the graph vs re-reading raw files | Published tokens-per-query reduction on a reproducible public corpus (incumbent's public bar: ~71.5× on a 52-file corpus) | Benchmark harness + published `worked/`-style corpus |
| **Time-to-first-insight** | Is one command genuinely enough? | ≤ 60s from install to first useful output (medium repo) | Timed onboarding script |
| **Outputs per scan** | Is the graph actually reusable? | ≥ 2 distinct plugins run on one scan in typical use (ai-context + report ship in V1) | Telemetry (opt-in) / usage surveys |

## Adoption metrics (post-launch)

| Metric | Target (first 6 months) | Notes |
|---|---|---|
| GitHub stars | Directional traction signal | Vanity, but a proxy for reach |
| Weekly active CLI users (opt-in telemetry) | Growing week-over-week | The real signal — "used every week" is the product thesis |
| Repeat-use rate (ran RIE ≥ 3 weeks) | ≥ 30% of installers | Retention > raw installs |
| Third-party plugins published | ≥ 3 | Validates the platform/extensibility thesis (PG-4) |

## Technical / quality metrics

| Metric | Target | Ties to |
|---|---|---|
| **Determinism** — identical input → identical graph | 100% on fixture suite (stable hash) | TG-1 |
| **Incremental speedup** — re-scan after 1-file change vs cold scan | ≥ 10× faster on large repos | TG-3 |
| **Cold-scan throughput** | ≥ 10k files/min on commodity laptop (baseline; refine with benchmarks) | TG-7 |
| **Fail-soft rate** — scans that abort due to a single bad file | 0 | TG-4 |
| **Graph accuracy** — sampled edges (imports/calls) that are correct | ≥ 95% on the supported-language fixture suite | PG-2, PG-3 |
| **Memory ceiling** — peak RSS on the large fixture repo | Within a documented, bounded budget | TG-7 |
| **Assistant-platform matrix** — Tier 1 install→verify→uninstall e2e | 100% green in CI (claude-code, cursor, codex, antigravity, agents-md, mcp) | PR-15, `ADR-013` |

## Developer-experience metrics

| Metric | Target | Ties to |
|---|---|---|
| Minimal plugin size (lines to a working plugin) | < 50 LOC, fully typed | DX-4 |
| Errors that are coded + actionable (vs raw stack traces) | 100% of user-facing errors | DX-3 |
| Required configuration to first run | 0 files | DX-2 |

## Leading vs lagging indicators

- **Leading** (predict future success, watch weekly): time-to-first-insight, incremental speedup, fail-soft rate, plugin ergonomics. These are in our control and move first.
- **Lagging** (confirm success, watch monthly): adoption, retention, third-party plugins, context win-rate in the wild. These follow if the leading indicators are healthy.

## Measurement infrastructure

- **Fixture-repo suite** — a curated set of small/medium/large repositories across supported languages, used for determinism, accuracy, and performance benchmarks in CI. See `09-Implementation/TestingStrategy.md`.
- **Benchmark harness** — throughput, incremental speedup, and memory tracked over time to catch regressions (`13-Operations/Performance.md`).
- **Opt-in, privacy-respecting telemetry** — anonymous, off by default, never sends source content. See `13-Operations/Observability.md` and `13-Operations/Security.md`.

## Anti-metrics (things we deliberately do *not* optimize)

- **Number of languages supported** — breadth is easy to fake and easy to game; we optimize accuracy per supported language instead.
- **Raw output size** — bigger context bundles are usually *worse*; we optimize relevance-per-token, not volume.
- **Feature count** — the platform thesis rewards a small core with many plugins, not a bloated core.
