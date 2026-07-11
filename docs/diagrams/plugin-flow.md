# Plugin — Hook Flow (source mirror)

Embedded copy lives in `../07-Plugins/PluginArchitecture.md`.

## Lifecycle & capability gating

```mermaid
sequenceDiagram
    autonumber
    participant Host as Plugin host
    participant Cap as Capability gate
    participant Plugin
    participant Q as GraphQuery (read-only)
    Host->>Plugin: read manifest (name, apiVersion, capabilities)
    Host->>Cap: verify apiVersion compat + grant capabilities
    Cap-->>Host: ok / denied
    Host->>Plugin: setup(ctx)
    Host->>Plugin: analyze(Q, ctx)
    Plugin->>Q: query graph (bounded)
    Host->>Plugin: generate(Q, ctx) → Output
    Host->>Host: validate Output vs schema (schemaId/version)
    Host->>Plugin: teardown(ctx)
    Host-->>Host: collect Output / isolate failures
```

## Trust & data-access boundary

```mermaid
flowchart TB
    subgraph core[Core: writes graph]
      builder[Graph builder] --> store[(GraphStore)]
    end
    subgraph host[Plugin host]
      ro[Read-only proxy → GraphQuery]
      gate[Capability gate]
    end
    store --> ro
    ro --> gate
    gate -->|readGraph| plugin[Plugin]
    plugin -->|writeOutput scoped| outdir[/output dir/]
    plugin -. network only if granted .-> net[(LLM / external)]
```
