# High-Level Design

This document is the architectural centerpiece. It describes RIE's structure, its major components, how data flows through them, and the key trade-offs. Detailed treatments live in dedicated documents (linked throughout); this is the map that ties them together.

> **Related:** principles (`ArchitecturePrinciples.md`), data flow (`DataFlow.md`), module boundaries (`ModuleBoundaries.md`), C4 views (`SystemContext.md`), sequences (`SequenceDiagrams.md`), and the pipeline stage docs in `06-Pipeline/`.

## 1. Architectural thesis

**RIE is a compiler whose target is *understanding* rather than machine code.** It has a **frontend** (source → syntax trees), a **middle-end** (syntax → resolved semantics), an **intermediate representation** (the **Knowledge Graph**), and **backends** (plugins that lower the IR into outputs).

This framing is not decoration — it drives concrete decisions:

- The graph is a **single, well-specified IR** that all outputs target, so we never build N bespoke analyzers for N outputs. (LLVM's insight: one IR, many backends.)
- The frontend/middle-end are **deterministic and language-pluggable**; backends are **where variability (including AI) is allowed**.
- Stages are **pure transformations over well-defined artifacts**, which makes the system testable, cacheable, and incremental.

See `10-ArchitectureDecisionRecords/ADR-004-CompilerPipeline.md`.

## 2. C4 Level 1 — System context

Who and what RIE interacts with. (Full C4 in `SystemContext.md`.)

```mermaid
flowchart TB
    dev([Developer]):::actor
    ci([CI / automation]):::actor
    agent([AI agent / LLM]):::actor
    author([Plugin author]):::actor

    subgraph RIE[Repository Intelligence Engine]
      engine[["RIE engine + CLI"]]
    end

    repo[(Source repository<br/>filesystem / git)]:::ext
    npm[(npm registry<br/>plugins & grammars)]:::ext
    llm[(LLM API<br/>used only by AI plugin)]:::ext

    dev -->|runs commands| engine
    ci -->|scheduled scans| engine
    engine -->|reads files| repo
    engine -->|produces outputs| dev
    engine -->|context bundle| agent
    author -->|publishes plugin| npm
    engine -->|loads plugins/grammars| npm
    engine -. optional, AI plugin only .-> llm

    classDef actor fill:#dae8fc,stroke:#6c8ebf;
    classDef ext fill:#f5f5f5,stroke:#999,stroke-dasharray:4 3;
```

Key point: the **LLM is an optional, edge dependency** used *only* by the AI Context plugin. The engine itself needs nothing but a filesystem.

## 3. C4 Level 2 — Containers / major components

```mermaid
flowchart TB
    subgraph CLI["apps/cli — CLI & orchestration"]
      cmd[Command layer]
      cfg[Config loader]
      run[Run orchestrator]
    end

    subgraph CORE["packages/core — engine"]
      direction TB
      subgraph FE[Frontend]
        disc[Discovery]
        clas[Classification]
        lang[Language detection]
        parse[Parsing · Tree-sitter]
      end
      subgraph ME[Middle-end]
        ast[AST normalization]
        sem[Semantic analysis]
        link[Cross-file linking]
      end
      gb[Graph builder]
    end

    subgraph STORE["GraphStore (interface)"]
      sqlite[[SQLite backend<br/>default]]
      other[[pluggable backends<br/>embedded-graph / server]]
    end

    subgraph HOST["Plugin host"]
      api[Read-only Graph Query API]
      caps[Capability / permission gate]
    end

    subgraph PLUGINS["Plugins (backends)"]
      ai[AI Context]
      docs[Documentation]
      diag[Diagrams]
      dep[Dependency graph]
    end

    cache[(Incremental cache<br/>content-addressed)]

    cmd --> cfg --> run
    run --> FE --> ME --> gb --> STORE
    run <--> cache
    FE <--> cache
    STORE --> api
    api --> caps --> PLUGINS
    PLUGINS --> out[/Outputs on disk or stdout/]
```

### Component responsibilities (one line each)

| Component | Responsibility | Deep-dive |
|---|---|---|
| **CLI / command layer** | Parse commands & flags, load config, drive a run, format output. | `08-CLI/` |
| **Run orchestrator** | Sequence pipeline stages, manage the incremental cache, coordinate plugins. | `08-CLI/Lifecycle.md` |
| **Discovery** | Walk the repo, honor ignore rules, produce the file set. | `06-Pipeline/RepositoryDiscovery.md` |
| **Classification** | Decide what each file *is* (source, config, doc, binary, generated). | `06-Pipeline/FileClassification.md` |
| **Language detection** | Map source files to a language + grammar. | `06-Pipeline/LanguageDetection.md` |
| **Parsing** | Produce a concrete/abstract syntax tree per file via Tree-sitter. | `06-Pipeline/ParserArchitecture.md`, `ASTGeneration.md` |
| **Semantic analysis** | Extract symbols, resolve references, compute per-file facts. | `06-Pipeline/SemanticAnalysis.md` |
| **Cross-file linking** | Resolve imports/exports and cross-module references. | `06-Pipeline/SemanticAnalysis.md` |
| **Graph builder** | Emit typed nodes & edges into the graph, per the schema. | `06-Pipeline/GraphBuilder.md` |
| **GraphStore** | Persist & query the graph behind a stable interface. | `05-KnowledgeGraph/`, `ADR-007` |
| **Plugin host** | Load plugins, enforce capabilities, expose a read-only query API. | `07-Plugins/PluginArchitecture.md` |
| **Plugins** | Consume the graph, produce outputs. | `07-Plugins/` |
| **Incremental cache** | Skip unchanged work across runs (content-addressed). | `13-Operations/Caching.md` |

## 4. The pipeline (the heart)

Stages run left-to-right; each consumes the previous stage's artifact and every artifact is cacheable by content hash.

```mermaid
flowchart LR
    A[Discovery] --> B[Classification] --> C[Language detection] --> D[Parsing]
    D --> E[AST normalization] --> F[Semantic analysis] --> G[Cross-file linking] --> H[Graph build]
    H --> I[(Knowledge Graph)]
    I --> J[Plugins]
    classDef fe fill:#e1f5e1,stroke:#4a4;
    classDef me fill:#fff3cd,stroke:#c93;
    classDef ir fill:#e7d6ff,stroke:#74c;
    class A,B,C,D fe;
    class E,F,G me;
    class I ir;
```

- **Frontend (green): discovery → classification → language detection → parsing.** Turns a directory of bytes into syntax trees. Language-pluggable via the grammar registry.
- **Middle-end (yellow): AST normalization → semantic analysis → cross-file linking.** Turns syntax into *meaning*: symbols, references, dependency edges.
- **IR (purple): the Knowledge Graph.** The durable, queryable product.
- **Backends: plugins.** Read the graph, emit outputs.

Full artifact-by-artifact treatment: `DataFlow.md`. Determinism, caching, and incrementality: §7 below.

## 5. Module boundaries (dependency direction)

The core depends on **abstractions**, never on concrete plugins or storage engines. Dependencies point inward:

```mermaid
flowchart TB
    cli[apps/cli] --> core[packages/core]
    cli --> host[plugin host]
    host --> contract[[plugin & graph contracts]]
    core --> contract
    core --> storeif[[GraphStore interface]]
    sqlite[graph-store-sqlite] -. implements .-> storeif
    plugins[plugin-*] -. implements .-> contract
    core -.-> parserif[[Parser interface]]
    grammars[grammar adapters] -. implement .-> parserif
```

Concrete backends (SQLite store, Tree-sitter grammars, plugins) are **swappable implementations** of interfaces the core owns. This is dependency inversion, and it's what makes storage, languages, and outputs independently evolvable. Enforced boundaries and allowed-dependency rules: `ModuleBoundaries.md`.

## 6. Runtime & deployment view

- **V1:** a single Node.js process. `npm i -g rie` (or `npx rie`). Native Tree-sitter + `better-sqlite3` for speed; pure-JS/WASM fallbacks for portability. No services, no network required.
- **V4:** the same engine compiled/bundled to run inside a VS Code extension (WASM parser + WASM SQLite), watch-mode incremental updates. `15-Platform-Evolution/VSCodeExtension.md`.
- **V5:** the engine as a service behind an API, graph in a server-grade store, background workers. `15-Platform-Evolution/HostedPlatform.md`.

The *same core* runs in all three; only the host and the GraphStore backend change. That portability is a direct payoff of the interface boundaries.

## 7. Cross-cutting mechanisms

| Concern | Mechanism | Where |
|---|---|---|
| **Determinism** | Pure stage functions; stable ordering; content hashing; no network/clock in core. | `ArchitecturePrinciples.md`, `ADR-003` |
| **Incrementality** | Content-addressed cache keyed on file hash + stage version; only changed files re-flow. | `13-Operations/Caching.md`, `05-KnowledgeGraph/IncrementalUpdates.md` |
| **Concurrency** | Embarrassingly-parallel per-file frontend across worker threads; linking is a join step. | `13-Operations/ConcurrencyAndJobs.md` |
| **Error handling** | Compiler-style diagnostics; per-file isolation; partial graphs are valid. | `12-Engineering-Standards/ErrorHandling.md` |
| **Extensibility** | Versioned plugin API + graph schema + output schemas. | `12-Engineering-Standards/VersioningStrategy.md` |
| **Security** | No execution of analyzed code; plugin capability model; opt-in telemetry. | `13-Operations/Security.md` |
| **Observability** | Structured logs, per-stage timings/metrics, run report. | `13-Operations/Observability.md` |

## 8. Key trade-offs (summary)

| Decision | Chosen | Rejected alternative | Why | Evolves to |
|---|---|---|---|---|
| Analysis paradigm | Deterministic static analysis; AI at the edge | AI-in-the-loop analysis | Reproducibility, trust, testability | Never changes (core invariant) |
| IR | One typed graph, many backends | Per-output bespoke analyzers | Reuse, composability | Schema grows; shape stays |
| Parsing | Tree-sitter (multi-lang, incremental, error-tolerant) | Per-language official parsers / hand-rolled | One integration model for all languages | Native → WASM for editor/browser |
| Storage | GraphStore interface; SQLite default | Hard-code an embedded graph DB | Portability; avoids vendor lock-in (an incumbent got archived) | Pluggable embedded-graph / server (V5) |
| Extensibility | Hook-based plugins over a read-only graph | Monolithic feature flags | Third-party growth; core stays small | API versioned; capabilities added |
| Distribution | Local single-process CLI | Service from day one | No infra; instant value; determinism | Editor (V4) → hosted (V5) |

## 9. What a reviewer should verify here

1. The core has **no dependency** on any specific output type or storage engine (only on interfaces).
2. Every stage is a **pure function** of its input artifact + configuration + stage version.
3. **AI never participates** in graph construction.
4. The graph schema is a **versioned contract**, not an implementation detail.
5. The same engine can, in principle, run under CLI / editor / service hosts without core changes.

If any of these is false in the implementation, it's an architecture regression, not just a bug.
