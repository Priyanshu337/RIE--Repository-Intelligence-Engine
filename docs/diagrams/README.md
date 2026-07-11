# Diagrams

All RIE diagrams are authored in **Mermaid**. Each diagram is embedded in the document where it's discussed; this folder holds **standalone source mirrors** of the key diagrams so they can be rendered, exported, or edited independently.

> **On `.drawio`:** the original scaffold listed `.drawio` files. We use Mermaid instead because it is text-based, diff-friendly, reviewable in pull requests, and renders natively on GitHub and in most editors. If editable `.drawio`/SVG/PNG exports are needed, they can be generated from these sources (see *Rendering* below).

## Catalog

| Diagram | Source mirror | Primary location (embedded) |
|---|---|---|
| C4 L1 — System context | `system-context.md` | `../03-Architecture/SystemContext.md` |
| C4 L2 — Container view | `container-view.md` | `../03-Architecture/SystemContext.md` |
| Pipeline — data flow | `pipeline-dataflow.md` | `../03-Architecture/DataFlow.md`, `../06-Pipeline/` |
| Knowledge graph — schema (ER) | `graph-schema.md` *(added in Batch 2)* | `../05-KnowledgeGraph/GraphSchema.md` |
| Plugin — hook flow | `plugin-flow.md` *(added in Batch 4)* | `../07-Plugins/PluginArchitecture.md` |
| Incremental cache — flow | `incremental-cache.md` *(added in Batch 6)* | `../13-Operations/Caching.md` |
| CI/CD pipeline | `cicd.md` *(added in Batch 6)* | `../13-Operations/CICD.md` |
| Evolution — V4→V5 topology | `evolution.md` *(added in Batch 7)* | `../15-Platform-Evolution/` |
| Assistant integrations — install flow | `assistant-integrations.md` | `../08-CLI/AssistantIntegrations.md` |

*(Mirrors are added as their batches are authored; see the plan's execution order.)*

## Conventions

- **Structural** views use `flowchart`; **behavioral** views use `sequenceDiagram`; **schema** views use `erDiagram`.
- We prefer `flowchart` styled as C4 over Mermaid's experimental `C4Context` syntax, for reliable rendering across tools.
- Node color legend (where used): blue = actor/person, filled = RIE system/container, dashed grey = external system, purple = the Knowledge Graph (IR).

## Rendering

These render automatically on GitHub. To export locally:

```bash
# one-off, requires network + a headless browser
npx -y @mermaid-js/mermaid-cli -i diagrams/system-context.md -o system-context.svg
```

To validate all diagrams (used in CI, see `../13-Operations/CICD.md`):

```bash
# fails if any mermaid block has a syntax error
find docs -name '*.md' -exec npx -y @mermaid-js/mermaid-cli -i {} -o /dev/null \;
```
