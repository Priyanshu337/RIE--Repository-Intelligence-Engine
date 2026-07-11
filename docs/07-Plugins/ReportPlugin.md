# Report Plugin (`report/v1`) — V1

A first-party plugin producing a **deterministic, human-legible summary of the repository** from the graph — the "here's your codebase at a glance" page. Added to V1 scope after competitive analysis (`01-Research/Graphify-Analysis-and-PreCode-Plan.md`): a report layer is the most-loved surface of the incumbent, and shipping a second first-party plugin at launch proves PG-3 (one scan → many outputs).

**Fully deterministic. No LLM, no network, no clock.** Everything below is a pure derivation from the graph (`ADR-003` holds end to end). Capabilities: `readGraph`, `writeOutput` only (`ADR-010`).

## Output (markdown, `report/v1` schema)

| Section | Derivation |
|---|---|
| **Overview** | Node/edge counts by type, languages, package count — `graph stats`. |
| **Top hubs** | Highest-degree `Symbol`/`Module` nodes (in/out split: most-called vs most-calling), stable-sorted by `(degree, id)`. The "everything flows through these" list. |
| **Module clusters** | Connected-component / community grouping over `IMPORTS`/`DEPENDS_ON` edges with a deterministic algorithm and stable tie-breaking. Clusters named by their highest-degree member (no LLM naming in V1). |
| **Entry points** | Modules with high out-degree and zero/low in-degree; `main`/`bin`/manifest-declared entries. |
| **Unresolved hotspots** | Files/modules with the most `resolved:false` edges — honest signal of where the graph is weakest (`05-KnowledgeGraph/EdgeTypes.md`). |
| **Suggested next steps** | 4–6 concrete `rie query` / `rie context --for` invocations templated from the top hubs and clusters (e.g. `rie query 'callers of <top-hub> depth 2'`). Deterministic templates, not generated prose. |

## Command

`rie report [-o <file>]` — markdown to stdout by default; `--json` emits the structured `report/v1` document (`ADR-011`: `schemaId: "report/v1"`, `deterministic: true`).

## Design constraints

- **Determinism gate:** golden-file tested on fixtures; identical graph → byte-identical report.
- **Bounded cost:** degree/component computations only — no all-pairs paths; must run in seconds on the large fixture (`13-Operations/Performance.md`).
- **No new core surface:** consumes public `GraphQuery` only; if it needs a query the API lacks, that's a `QueryModel` proposal, not a core hack.

## Evolution

- V2: docs/diagrams plugins deepen each section (report links out to them).
- V2+: optional LLM naming of clusters as an explicitly non-deterministic enhancement flag (mirrors `--llm` on ai-context; off by default).
- V3: intelligence findings (dead code, API inventory) append as report sections.

## Reviewer checklist

1. Zero LLM/network/clock inputs; `deterministic: true` is honest.
2. All orderings stable under parallel scan (`ADR-003`).
3. Runs as a normal plugin — no privileged access; capability set is minimal.
4. Golden tests cover: empty repo, single-file repo, medium fixture, ties in degree ranking.
