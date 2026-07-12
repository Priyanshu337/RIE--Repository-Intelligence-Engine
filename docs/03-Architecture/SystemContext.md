# System Context (C4)

This document presents RIE using the [C4 model](https://c4model.com/): **Context** (Level 1), **Container** (Level 2), and **Component** (Level 3) views. Diagrams are Mermaid `flowchart` (chosen over Mermaid's experimental `C4Context` syntax for reliable rendering); mirrors live in `../diagrams/`.

## Level 1 — System Context

*Who uses RIE and what it depends on.*

```mermaid
flowchart TB
    dev([Developer<br/>primary user]):::person
    ci([CI / automation]):::person
    author([Plugin author]):::person
    agent([AI coding agent / LLM<br/>consumer of context]):::person

    rie{{Repository Intelligence Engine<br/>builds & serves the Knowledge Graph}}:::system

    fs[(Source repository<br/>filesystem / git working tree)]:::ext
    reg[(Package registry<br/>npm: plugins + grammars)]:::ext
    llm[(LLM API<br/>optional, AI plugin only)]:::ext
    tool[(Assistant platform config<br/>skills · rules · hooks · MCP)]:::ext

    dev -->|runs CLI commands| rie
    ci -->|automated scans / gates| rie
    rie -->|reads source files| fs
    rie -->|outputs: context, docs, diagrams, insights| dev
    rie -->|context bundle · MCP tools| agent
    rie -->|rie install: writes integration files| tool
    author -->|authors & publishes| reg
    rie -->|resolves & loads| reg
    rie -. only when AI output requested .-> llm

    classDef person fill:#dae8fc,stroke:#6c8ebf,color:#000;
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff;
    classDef ext fill:#f5f5f5,stroke:#999,stroke-dasharray:4 3,color:#000;
```

### Actors

| Actor | Goal | Interaction |
|---|---|---|
| **Developer** | Understand a repo; generate context/docs/diagrams. | Runs `rie` commands locally. |
| **CI / automation** | Keep the graph fresh; gate on graph facts (e.g. dependency rules). | Invokes RIE non-interactively. |
| **AI coding agent / LLM** | Receive high-quality, structure-aware context. | Consumes RIE's context bundle (via file, stdout, or the V1 MCP server — `rie serve --mcp`, `ADR-012`; HTTP is V5). Always-on instructions/rules installed by `rie install` steer it to the graph (`ADR-013`, `08-CLI/AssistantIntegrations.md`). |
| **Plugin author** | Extend RIE with new outputs. | Builds against `@priyanshu-dev0104/rie-contracts`, publishes to npm. |

### External dependencies

| System | Why | Coupling |
|---|---|---|
| **Filesystem / git tree** | The input. RIE reads (never writes) source. | Required. |
| **npm registry** | Distributes RIE, plugins, and Tree-sitter grammars. | Required for install; not for a scan. |
| **LLM API** | Only the AI Context plugin, only when the user asks. | Optional, edge. The engine is fully functional offline. |

## Level 2 — Container view

*The major runtime/deployment units inside RIE.* (Detailed responsibilities in `HighLevelDesign.md` §3; boundaries in `ModuleBoundaries.md`.)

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

## Level 3 — Component view (engine core)

*Inside `@priyanshu-dev0104/rie-core`: the pipeline stages.* (Behavior per stage: `06-Pipeline/`.)

```mermaid
flowchart LR
    subgraph core["@priyanshu-dev0104/rie-core"]
      orch[Run orchestrator]
      disc[Discovery]
      clas[Classification]
      det[Language detection]
      parse[Parser gateway]
      norm[AST normalizer]
      sem[Semantic analyzer]
      link[Cross-file linker]
      gb[Graph builder]
    end
    reg[[Language registry<br/>@rie/lang-*]]
    st[[GraphStore]]

    orch --> disc --> clas --> det --> parse --> norm --> sem --> link --> gb --> st
    parse <--> reg
    sem <--> reg
    orch <--> cache[(cache)]
```

## Deployment views by version

| Version | Host | Process model | GraphStore | Parser runtime |
|---|---|---|---|---|
| **V1** | Local CLI | Single Node process + worker threads | SQLite (native `better-sqlite3`) | Native Tree-sitter |
| **V4** | VS Code extension | Extension host / worker | SQLite (WASM `wa-sqlite`) | `web-tree-sitter` (WASM) |
| **V5** | Hosted service | API + background workers | Server graph store (e.g. Neo4j/Memgraph) or scaled SQLite | Native, in workers |

The **core is identical** across rows; only the host application and the injected `GraphStore`/parser backend differ — the payoff of the boundaries in `ModuleBoundaries.md`. Evolution detail: `15-Platform-Evolution/`.

## Trust boundaries

```mermaid
flowchart TB
    subgraph trusted["Trusted: user's machine / core"]
      core[Engine core]
      store[GraphStore]
    end
    subgraph semitrust["Semi-trusted: plugins (capability-gated)"]
      plug[Plugins]
    end
    subgraph untrusted["Untrusted input"]
      repo[(Analyzed repository)]
    end
    repo -->|parsed, never executed| core
    core --> store
    store -->|read-only view| plug
    plug -->|only granted capabilities| out[/Output dir · network if allowed/]
```

- **Analyzed source is untrusted data** — parsed statically, never executed (P9).
- **Plugins are semi-trusted** — gated by declared capabilities; they get a read-only graph view and only the filesystem/network access granted. `13-Operations/Security.md`, `07-Plugins/PluginArchitecture.md`.

## Related diagrams

Sequence (behavioral) views: `SequenceDiagrams.md`. Data artifacts across the pipeline: `DataFlow.md`. Diagram sources: `../diagrams/`.
