# Market Research

The context and trends that make RIE timely, and how we'll validate demand. Directional (a solo/OSS effort), not a formal market study. Competitors: `CompetitiveAnalysis.md`.

## Trends in RIE's favor (July 2026)

1. **AI coding is mainstream, and context is the bottleneck.** Agentic coding workflows are standard; the limiting factor is feeding models *relevant, structured* context, not model capability. Tooling to package repo context (repomix, gitingest, repo2txt) has proliferated precisely because this need is acute — evidence of demand for something *better* than flat dumps.
2. **Structure-aware context is a research frontier.** Work on repository-level code generation (call-chain-aware / multi-view context, e.g. RepoScope) shows structured context improves outcomes — the academic tailwind behind RIE's thesis.
3. **Enabling tech matured:** Tree-sitter (fast, multi-language, incremental, native+WASM) and embeddable stores (SQLite everywhere) make a deterministic, local, reusable engine practical without infrastructure.
4. **MCP and agent tool-use** create a natural consumption channel: agents that fetch context via tools benefit directly from a queryable graph (`15-Platform-Evolution/APIDesign.md`).
5. **Monorepos & scale** make manual understanding and flat dumps progressively worse — raising the value of a persistent, incremental graph.

## Market shape (qualitative)

- **Adjacent, growing:** AI-context packaging tools (fast-growing, low-moat) — RIE's entry wedge and the segment it upgrades.
- **Established, heavy:** code-intelligence platforms (Sourcegraph, CodeQL) — proof of value at scale; RIE is the lightweight, local, plugin-first complement.
- **Unfilled:** local + reusable-graph + plugin-first + deterministic (`ExistingSolutions.md`).

## Why open-source / developer-tool distribution fits

- The audience lives in npm and the terminal; distribution is `npx rie` (`14-Infrastructure/PackagingAndDistribution.md`).
- Open-source builds trust for a tool that reads your code (auditable, local, no data exfiltration — `13-Operations/Security.md`).
- A plugin ecosystem is a classic OSS flywheel: contributors extend the platform, compounding value (`07-Plugins/FuturePlugins.md`).

## Go-to-market (directional)

1. **Wedge:** the AI Context plugin — solve PP-1 better than flat dumps; demo side-by-side vs repomix.
2. **Land:** developers adopt the CLI for weekly context/onboarding (the "used every week" thesis).
3. **Expand:** docs/diagrams (V2), intelligence (V3), editor (V4) deepen daily use.
4. **Monetize (optional):** hosted, team-scale platform (V5) — the engine stays open; the hosted convenience/scale is the commercial surface (`15-Platform-Evolution/HostedPlatform.md`).

## Risks & assumptions to validate

| Assumption | Risk if wrong | Validation |
|---|---|---|
| Structure-aware context meaningfully beats flat dumps | core thesis fails | win-rate + agent-task eval (`00-Overview/SuccessMetrics.md`) |
| Devs will run a scan step (vs zero-effort dump) | adoption friction | time-to-first-insight ≤60s; auto-scan on `rie context` |
| A plugin ecosystem forms | platform thesis weak | 3+ third-party plugins in 6 months (metric) |
| Deterministic static analysis is "good enough" | quality gap | edge-accuracy ≥95% on fixtures |
| Local-first is enough before hosted | mis-sequenced roadmap | retention telemetry; demand signals for V5 |

## Signals we'll watch

- Weekly active users + repeat-use (retention) — the real "used every week" proof.
- Context win-rate in the wild; agent-task success deltas.
- Third-party plugins published; community contributions.
- Inbound demand for team/hosted features (pull toward V5).

See `00-Overview/SuccessMetrics.md` for exact metrics/targets.

## Sources
- [Repomix](https://repomix.com/) · Gitingest / repo2txt (AI-context tooling proliferation)
- [RepoScope: Call Chain-Aware Multi-View Context (arXiv)](https://arxiv.org/pdf/2507.14791)
- Tree-sitter (multi-language incremental parsing) · SQLite (embeddable storage) · MCP (agent tool-use)
