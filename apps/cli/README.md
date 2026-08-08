# @ri-engine/rie-cli

The `rie` command — the composition root (docs/12-Engineering-Standards/ProjectStructure.md).
This is the only package allowed to import concrete implementations; `@ri-engine/rie-core` itself
depends only on `@ri-engine/rie-contracts`. Here `@ri-engine/rie-graph-store-sqlite` and
`@ri-engine/rie-lang-typescript` are injected into the engine.

Installing the CLI? Install **`@ri-engine/rie-cli` only** — it pulls in everything it needs.
`@ri-engine/rie-core` is a library for programmatic embedding, not a second thing to install.

## Commands

All of these are implemented and shipping today:

- `rie scan [path]` — build and persist the graph to `.rie/graph.db` (incremental by default).
- `rie query '<expr>'` — the bounded query DSL (see below); `--json` for machine output.
- `rie context [--for <q>] [--focus <ref>]…` — a deterministic, offline, token-budgeted context bundle.
- `rie report [path]` — a structural report (`--html` for a self-contained page).
- `rie graph <stats|path|show>` — counts/hubs, shortest path, and single-node detail.
- `rie serve --mcp [path]` — the MCP stdio server for assistants (below); watches and re-scans by default.
- `rie install` / `rie uninstall` — wire RIE into an assistant (Claude Code, etc.), marker-owned and reversible.
- `rie plugins`, `rie config`, `rie doctor`, `rie hook`, `rie benchmark` — supporting commands.

`rie --help` lists the current set; `context`, `query`, `report`, and `serve --mcp` ensure freshness
(an incremental scan) before answering unless `--no-scan` is passed.

## Read-only by design

RIE is **offline and read-only** — there is no HTTP client anywhere in the dependency tree, and the
MCP server exposes no write or exec path by construction. It reads your code and answers questions
about it; it never edits, runs, or phones home.

## Query DSL (`rie query` / MCP `query_graph`)

A small, safe set of forms over the graph — never raw SQL:

```
callers of <symbol> [depth <n>]        callees of <symbol> [depth <n>]
importers of <module-path>             dependencies of <module-path>
search <text>                          unused exports
<files|symbols|modules|packages> where <field>=<value> [and …]
    fields: kind, name, lang, qname, path (supports * globs), exported=true|false
```

Results are capped at 100 (search at 50) and the envelope reports `total` and `truncated` so a
truncated answer is never mistaken for a complete one. Ambiguous names resolve to the best-scored
candidate and report the choice via a `warning` field rather than failing.

`search` matches symbol **doc comments** as well as identifiers — a search for "escalate to a human"
finds a `requestHumanFollowup` whose JSDoc says exactly that.

## MCP tools (`rie serve --mcp`)

Newline-delimited JSON-RPC 2.0 over stdio; every payload is compact JSON. Tools:

- `query_graph` — run the DSL above.
- `get_context` — assemble a curated, token-budgeted bundle (symbols + relationships + source
  excerpts) in **one** call, from a natural-language question and/or focus refs — instead of chaining
  `search` → `get_node` → `get_neighbors` and reading files.
- `get_node` — one node as a compact detail view (id, label, kind, name, qname, span, signature, doc).
- `get_neighbors` — projected edges + neighbors around a node, with a `truncated` flag.
- `shortest_path`, `graph_stats` (also reports when the graph was built + HEAD), `top_hubs`.
