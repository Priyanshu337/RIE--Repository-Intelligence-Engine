# C4 Level 2 — Container View (source mirror)

Embedded copy lives in `../03-Architecture/SystemContext.md`.

```mermaid
flowchart TB
    dev([Developer]):::person

    subgraph rie[Repository Intelligence Engine]
      cli["CLI application<br/>(@priyanshu-dev0104/rie-cli)"]:::cont
      core["Engine core<br/>(@priyanshu-dev0104/rie-core)"]:::cont
      host["Plugin host<br/>(@priyanshu-dev0104/rie-plugin-host)"]:::cont
      store["GraphStore<br/>(@priyanshu-dev0104/rie-graph-store-sqlite)"]:::cont
      plugins["Plugins<br/>(@rie/plugin-*)"]:::cont
      cache[("Incremental cache<br/>.rie/cache")]:::store
      db[("Knowledge Graph<br/>.rie/graph.db")]:::store
    end

    fs[(Repository)]:::ext
    llm[(LLM API)]:::ext

    dev --> cli
    cli --> core
    cli --> host
    core --> fs
    core <--> cache
    core --> store
    store --> db
    host --> store
    host --> plugins
    plugins -. AI plugin only .-> llm
    plugins --> out[/Outputs/]:::ext

    classDef person fill:#dae8fc,stroke:#6c8ebf;
    classDef cont fill:#438dd5,stroke:#2e6295,color:#fff;
    classDef store fill:#f5f5f5,stroke:#777;
    classDef ext fill:#fff,stroke:#999,stroke-dasharray:4 3;
```
