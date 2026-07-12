# Evolution — V1 → V5 Topology (source mirror)

Embedded copies live in `../15-Platform-Evolution/EvolutionStrategy.md` and related docs.

## The invariant: same core, different host

```mermaid
flowchart TB
    subgraph const["Constant across all versions"]
      contracts["@priyanshu-dev0104/rie-contracts (interfaces)"]
      core["@priyanshu-dev0104/rie-core (deterministic engine)"]
    end
    contracts --- core

    core --> v1["V1–V3 · CLI host<br/>SQLite (native)"]
    core --> v4["V4 · VS Code host<br/>SQLite + Tree-sitter (WASM)"]
    core --> v5["V5 · API/worker host<br/>server graph store"]
```

## V5 hosted topology

```mermaid
flowchart TB
    web[Web UI / agents / CI] --> api[Stateless API]
    api --> authz[AuthN/Z + tenancy]
    api --> q[(Job queue)]
    q --> workers[Worker fleet = @priyanshu-dev0104/rie-core]
    api --> store[(Graph store: server or per-project SQLite)]
    workers --> store
    api --> obj[(Object storage: outputs + shared cache)]
    api --> meta[(Metadata DB)]
    api --> sec[(Secrets manager)]
```

## Capability growth by version

```mermaid
timeline
    title RIE roadmap
    V1 : CLI : Knowledge Graph : AI Context
    V2 : Documentation : Diagrams
    V3 : Dead code : Impact analysis : API inventory
    V4 : VS Code extension (live graph)
    V5 : Hosted multi-tenant platform
```
