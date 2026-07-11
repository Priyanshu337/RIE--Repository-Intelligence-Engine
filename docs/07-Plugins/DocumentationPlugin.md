# Documentation Plugin *(V2)*

Generates project documentation directly from the Knowledge Graph — module overviews, API references, and structure summaries — so docs are derived from code, not hand-maintained and drifting.

- **Plugin name:** `docs` · **Output schema:** `docs/v1`
- **Capabilities:** `readGraph`, `writeOutput`
- **Determinism:** fully deterministic (no LLM required; an optional LLM pass can enrich prose, opt-in).

## What it produces

| Artifact | Source in graph |
|---|---|
| **Module/package overview** | `Module`/`Package` nodes + CONTAINS/EXPORTS |
| **API reference** | exported `Symbol` nodes + signatures + doc comments |
| **Dependency summary** | IMPORTS/DEPENDS_ON edges |
| **Structure map** | directory/module containment tree |
| **"What calls what" appendices** | CALLS edges (bounded) |

Output is a set of markdown files (with embedded Mermaid where useful), suitable for a docs site or a repo `docs/` folder.

## How it works

```mermaid
flowchart LR
    g[GraphQuery] --> collect["Collect exported symbols per module<br/>+ doc comments + signatures"]
    collect --> org["Organize by package → module → symbol"]
    org --> render["Render markdown (+ Mermaid module maps)"]
    render --> out[/docs artifacts/]
```

1. Enumerate `Package`/`Module` nodes and their exported `Symbol`s (`EXPORTS`).
2. Pull signatures, visibility, and `docComment` (captured during AST normalization, `06-Pipeline/ASTGeneration.md`).
3. Organize hierarchically; generate cross-links from resolved edges (a symbol's page links to its callers/callees/importers).
4. Render templated markdown; embed Mermaid module/dependency diagrams (reusing the Diagram plugin, `DiagramPlugin.md`).

## Why graph-derived docs

- **Always accurate** — regenerated from the current graph; no drift.
- **Cross-linked by real relationships** — links come from resolved edges, not text matching.
- **Incremental** — only changed modules' docs regenerate (the graph already knows what changed via `file_id`).

## Optional LLM enrichment (opt-in)

With `network` granted, the plugin can ask a model to write prose summaries for a module/symbol *using the deterministic structural facts as grounding*. This stays honest: the structure is deterministic; only the narrative is generated, and it's clearly marked (`deterministic:false` when enrichment is on).

## Configuration

```jsonc
{
  "plugins": { "docs": {
    "outDir": "docs/generated",
    "include": ["src/**"],
    "apiReference": true,
    "diagrams": true,
    "enrichWithLlm": false
  }}
}
```

## Reviewer checklist

1. Docs derive entirely from graph facts; regeneration is idempotent.
2. Cross-links use resolved edges, not string matching.
3. LLM enrichment is opt-in, grounded in structure, and labeled.
4. Output conforms to `docs/v1`.

Detailed rollout: `11-Roadmap/V2.md`.
