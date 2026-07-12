# Repository Intelligence Engine (RIE)

> Turn any repository into a queryable **Project Knowledge Graph** — then generate AI context, documentation, diagrams, and insights from it.

RIE is an open-source developer tool that reads a codebase and builds a **semantic knowledge graph** of it (files, modules, symbols, imports, calls, dependencies) using a **deterministic, compiler-inspired pipeline**. Everything else — AI context bundles, documentation, architecture diagrams, dependency graphs — is a **plugin** that reads from that graph.

The knowledge graph is the product. **AI is an output, not the engine.**

```
Repository → RIE → Project Knowledge Graph → { AI Context · Docs · Diagrams · Dependency Graph · Insights · … }
```

## Why RIE is different

Tools like `repomix` and `gitingest` flatten a repository into one big text blob for an LLM. That throws away structure. RIE instead builds a real semantic model — what calls what, what imports what, where a symbol is declared and used — and then generates *structure-aware* outputs from it. The same graph powers many outputs, and new outputs are just new plugins.

## Status

**V1 feature-complete (M0–M4 delivered), 2026-07-10.** All five milestones implemented and tested — **169 tests across 10 packages**. Remaining V1-release items are external by nature: the ≥70% context win-rate needs blind *human* eval; cross-OS `npx` verification needs the CI matrix to run; per-platform installer stamps need verification against live assistant versions; the WASM packaging fallback is V4-prep. Honest deltas: incremental re-scan measures 6.7× vs the ≥10× target (design recorded); worker threads descoped with evidence (56k files/min single-threaded vs the 10k budget). See `docs/11-Roadmap/V1.md` for the truthed exit-criteria checklist. A post-V1 alignment-audit fix batch (2026-07-10, [`docs/09-Implementation/AlignmentAudit-2026-07.md`](docs/09-Implementation/AlignmentAudit-2026-07.md)) added assistant hooks + gemini/codex MCP install surfaces, real `rie.config.json` consumption (`rie config`), config-driven plugin discovery with enforced output schemas (`rie plugins`, RIE3004), and `rie graph path`/`show` — now **182 tests**.

**M4 (V1 release engineering):** third language (**Python** — a second grammar family through the unchanged `LanguageDescriptor` contract: relative imports, inheritance, cross-file calls, `self.`→`this.` receiver normalization), the **ADR-013 installer matrix** — `rie install` over nine declarative platform descriptors (Tier 1: claude-code, cursor, codex, antigravity, agents-md, mcp; Tier 2: gemini-cli, windsurf, copilot-cli) with three ownership modes (rie-file / marker-block / structured-merge), idempotent installs, `--check` drift detection (`RIE4xxx`), `--list`, `--dry-run`, consent-first `--yes`, and **byte-identical uninstalls** (user content and foreign settings entries untouched, e2e-tested) — plus **`rie hook install/uninstall/status`** (fail-open git post-commit/post-checkout incremental rescans, user hooks preserved), `--fail-on` CI gating (exit 3), and minimal `rie.config.json` support (`install.platforms`).

**M3 (Plugins + AI Context + Report + MCP) delivered.** The graph now serves outputs: a **plugin host** (`@priyanshu-dev0104/rie-plugin-host`) with apiVersion compatibility checks, capability gating (network/repo-reads off by default, ADR-010), failure isolation (`RIE3xxx`, a crashing plugin never breaks the run), path-confined artifact writes, the read-only **`GraphQuery`** implementation (budgeted `subgraph` with deterministic bfs/degree/proximity/pathWeight ranking, callers/callees, shortest path), and the bounded **query DSL**. Two first-party plugins prove one-scan→many-outputs (PG-3): **`report/v1`** (golden-tested deterministic summary: hubs, union-find module clusters, entry points, runnable suggested queries) and **`ai-context/v1`** (seed → bounded expansion → rank/prune to token budget → structure-first bundle with signatures, relationships, and span-scoped excerpts via the gated `readFiles` capability; byte-deterministic; markdown/xml/json). CLI: **`rie context` / `rie query` / `rie report`** — all freshness-ensured (incremental scan first, `--no-scan` to skip) — plus **`rie serve --mcp`**: the ADR-012 stdio server exposing `query_graph`, `get_node`, `get_neighbors`, `shortest_path`, `graph_stats`, `top_hubs`, protocol-e2e-tested. The `integration-templates/v1` Platform Descriptor contract (ADR-013) is defined in contracts, ready for M4's installers. **150 tests green** across 9 packages. Remaining M3 exits pending by nature: the ≥70% context win-rate vs repomix/graphify requires blind **human** eval (harness-ready — `rie context` emits comparable bundles); `--llm` answering stays gated off. Next: **M4 — second-language polish, packaging, `rie install` Tier 1 matrix + `rie hook`, release.**

### Previous milestones

**M1 + M2 complete** (one perf target partially met, see below), per [`docs/09-Implementation/Milestones.md`](docs/09-Implementation/Milestones.md). The pipeline resolves **symbol-level semantics** across TypeScript **and** JavaScript — `CALLS` (local, imported, re-export chains, **tsconfig paths/baseUrl aliases**, `this.`-members, conservative unique-method fallback with `confidence`), `INSTANTIATES`, `EXTENDS`/`IMPLEMENTS`, `REFERENCES`, plus `Package` nodes for bare imports (node builtins, workspace manifests, declared externals) — with a hard no-fabrication policy. **Edge accuracy is formally gated**: 100% precision + recall against hand-labeled ground truth (`fixtures/goldens/ts-small.expected-edges.json`), exceeding the ≥95% M2 exit bar. Scans are **incremental by default** (content-addressed facts cache, ADR-009): a 1-file edit re-parses exactly 1 file (structurally asserted), the store receives a determinism-backed two-tier delta (delta ∝ change; no content diffing), and **incremental == cold** is property-tested at graph and store level. Perf work fixed store-scale bugs found by the gate itself (unindexed fts5 deletes: incremental persist **92.7s → 42ms**; statement caching; batched fts maintenance) and landed parallel discovery + streaming graph-hash; measured incremental speedup on the ~50k-LOC medium fixture: **6.7×** (CI floor 5×; the docs' ≥10× needs a per-file serialized-line cache + lazy graph materialization — recorded follow-up, the remaining floor is the O(repo) hash/build/report tail). **Worker threads descoped with evidence**: single-threaded cold throughput measures **56k files/min**, 5.6× the documented ≥10k budget (`13-Operations/Performance.md`); the worker design (`ConcurrencyAndJobs.md`) stays on the shelf until a budget demands it. All gates green: determinism, golden, labeled accuracy, boundaries, install verification, license audit — **107 tests**. Next: **M3 — plugin host, `rie context`/`query`/`report`, MCP server**.

## Where to start

- **New here?** Read [`docs/00-Overview/README.md`](docs/00-Overview/README.md) — the handbook index and reading guide.
- **Want the "why"?** [`docs/00-Overview/Vision.md`](docs/00-Overview/Vision.md).
- **Want the architecture?** [`docs/03-Architecture/HighLevelDesign.md`](docs/03-Architecture/HighLevelDesign.md).
- **Want the decisions & rationale?** [`docs/10-ArchitectureDecisionRecords/`](docs/10-ArchitectureDecisionRecords/).
- **Want to run it?** See [Development Workflow](docs/12-Engineering-Standards/DevelopmentWorkflow.md) — `pnpm install && pnpm build && pnpm rie -- scan .`

## Roadmap at a glance

| Version | Theme | Highlights |
|---|---|---|
| **V1** | CLI foundation | Repo scan · Knowledge Graph · AI Context · Report · MCP server · assistant skill |
| **V2** | Documentation & diagrams | Auto docs · architecture diagrams · dependency visualization |
| **V3** | Repository intelligence | Dead-code detection · impact analysis · API inventory |
| **V4** | Editor integration | VS Code extension |
| **V5** | Hosted platform | Multi-tenant, team-scale intelligence |

See [`docs/11-Roadmap/`](docs/11-Roadmap/).

## License

Apache-2.0. See [`docs/02-Requirements/Constraints.md`](docs/02-Requirements/Constraints.md) (C-legal-1). `LICENSE` file lands with M0.
