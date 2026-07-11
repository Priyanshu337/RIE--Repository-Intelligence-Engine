# Diagram Plugin *(V2)*

Generates architecture and dependency diagrams from the Knowledge Graph as **Mermaid** (and optionally other formats). Diagrams reflect reality because they're rendered from the graph, not drawn by hand.

- **Plugin name:** `diagrams` · **Output schema:** `diagrams/v1`
- **Capabilities:** `readGraph`, `writeOutput`
- **Determinism:** fully deterministic (stable node ordering → stable diagrams).

## Diagram types

| Type | Built from | Use |
|---|---|---|
| **Module dependency graph** | IMPORTS between modules | see coupling & layering |
| **Package dependency graph** | DEPENDS_ON between packages | external/internal deps |
| **Call graph (scoped)** | CALLS, bounded around a seed | understand a flow |
| **Class hierarchy** | EXTENDS/IMPLEMENTS | type relationships |
| **Containment / structure** | CONTAINS tree | repo layout |
| **Neighborhood** | subgraph around a symbol/file | focused exploration |

## How it works

```mermaid
flowchart LR
    args["scope: repo / module / symbol<br/>type: deps / calls / hierarchy"] --> q[GraphQuery: bounded subgraph]
    q --> layout["Map nodes/edges → Mermaid<br/>(deterministic ordering)"]
    layout --> simplify["Simplify: collapse clusters,<br/>cap nodes, group by package"]
    simplify --> out[/Mermaid .md/.mmd (+ optional SVG)/]
```

1. Query the relevant subgraph with a **budget** (diagrams must stay legible — `05-KnowledgeGraph/QueryModel.md`).
2. Map to Mermaid (`flowchart` for deps/calls, `classDiagram` for hierarchy, `erDiagram` for schema-like views).
3. **Simplify for readability:** cap node count, cluster by package/directory, collapse large fan-in/out into group nodes, and offer a "focus + depth" mode. An unreadable diagram is a failed diagram.
4. Emit Mermaid source (renders on GitHub / in docs); optionally rasterize to SVG/PNG via the mermaid CLI if that tooling is available.

## Readability strategy (the hard part)

Real graphs are huge; naive rendering is spaghetti. The plugin:
- enforces a **node budget** and ranks by centrality to keep the most important nodes;
- **clusters** by package/directory (subgraphs);
- supports **focus mode** (a seed + bounded depth) for "explain this area";
- offers **layering hints** (e.g. group by directory depth) to reveal architecture.

## Why Mermaid first

Text-based, diff-friendly, renders on GitHub and in editors, and is exactly what the handbook itself uses. It aligns with the project-wide decision to prefer Mermaid over binary diagram formats (`diagrams/README.md`). Other renderers (Graphviz/DOT, D2) can be added as output options behind the same plugin.

## Configuration

```jsonc
{
  "plugins": { "diagrams": {
    "outDir": "docs/diagrams/generated",
    "types": ["module-deps", "package-deps"],
    "maxNodes": 60,
    "clusterBy": "directory",
    "rasterize": false
  }}
}
```

## Reviewer checklist

1. Diagrams are deterministic (stable ordering).
2. Node budgets + clustering keep output legible.
3. Mermaid is the default; other formats are optional.
4. Output conforms to `diagrams/v1`.

Detailed rollout: `11-Roadmap/V2.md`.
