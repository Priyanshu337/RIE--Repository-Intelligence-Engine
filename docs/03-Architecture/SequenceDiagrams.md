# Sequence Diagrams

Behavioral views of the key flows. These complement the structural views (`SystemContext.md`) and the data views (`DataFlow.md`). All diagrams are Mermaid `sequenceDiagram`; mirrors in `../diagrams/`.

## 1. Cold scan (`rie scan`)

The full pipeline on a first run (empty cache).

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Developer
    participant CLI as @priyanshu-dev0104/rie-cli
    participant Orch as Run orchestrator
    participant FE as Frontend (discover/classify/detect/parse)
    participant ME as Middle-end (semantic/link)
    participant GB as Graph builder
    participant Store as GraphStore (SQLite)

    Dev->>CLI: rie scan .
    CLI->>CLI: load + validate config
    CLI->>Orch: startRun(repoRoot, config)
    Orch->>FE: discover files
    FE-->>Orch: FileSet (hashed, sorted)
    Orch->>FE: classify + detect language
    par per-file (worker pool)
        FE->>FE: parse → CST
        FE->>ME: normalize → AST
        ME->>ME: semantic analysis → FileFacts
    end
    ME-->>Orch: FileFacts[]
    Orch->>ME: cross-file linking
    ME-->>Orch: ResolvedEdges
    Orch->>GB: build graph delta
    GB->>Store: begin tx → upsert nodes/edges → commit
    Store-->>GB: ok
    GB-->>Orch: graph stats + diagnostics
    Orch-->>CLI: RunReport
    CLI-->>Dev: summary (files, nodes, edges, timings, diagnostics)
```

## 2. Incremental re-scan (watch or re-run after edits)

Only changed files and their dependents are reprocessed. See `05-KnowledgeGraph/IncrementalUpdates.md`.

```mermaid
sequenceDiagram
    autonumber
    actor Dev
    participant CLI
    participant Orch
    participant Cache as Incremental cache
    participant FE
    participant ME
    participant Store

    Dev->>CLI: rie scan (again) / file change event
    CLI->>Orch: startRun (incremental)
    Orch->>FE: discover + hash files
    FE-->>Orch: FileSet with hashes
    Orch->>Cache: diff hashes vs last run
    Cache-->>Orch: changed[], removed[]
    alt no changes
        Orch-->>CLI: no-op (graph current)
    else changes present
        loop changed files
            Orch->>FE: re-parse
            FE->>ME: re-analyze → FileFacts
            ME->>Cache: store FileFacts
        end
        Orch->>Orch: compute dependents(changed)
        Orch->>ME: re-link (changed ∪ dependents)
        ME-->>Orch: ResolvedEdges delta
        Orch->>Store: apply delta (upsert changed, prune removed/orphans)
        Store-->>Orch: ok
        Orch-->>CLI: RunReport (incremental)
    end
    CLI-->>Dev: updated summary
```

## 3. Plugin execution (`rie context`, `rie docs`, …)

Plugins consume a read-only graph view under capability enforcement. See `07-Plugins/PluginArchitecture.md`.

```mermaid
sequenceDiagram
    autonumber
    actor Dev
    participant CLI
    participant Host as Plugin host
    participant Cap as Capability gate
    participant Store as GraphStore
    participant Plugin

    Dev->>CLI: rie context --for "auth flow"
    CLI->>CLI: ensure graph is current (scan if stale)
    CLI->>Host: run(plugin="ai-context", args)
    Host->>Host: resolve plugin + read manifest (declared capabilities)
    Host->>Cap: check requested capabilities (readGraph, writeOutput, network?)
    Cap-->>Host: granted / denied
    alt denied
        Host-->>CLI: CapabilityError (actionable)
    else granted
        Host->>Plugin: activate(readOnlyQuery, ctx)
        Plugin->>Store: query graph (via read-only API)
        Store-->>Plugin: nodes/edges/subgraph
        Plugin->>Plugin: shape output
        Plugin-->>Host: Output artifact
        Host-->>CLI: Output
    end
    CLI-->>Dev: write file / print to stdout
```

## 4. AI context generation (end to end)

The AI plugin is the only flow that may touch the network — and only with a *derived bundle*, never raw repo bytes indiscriminately (P2, P9).

```mermaid
sequenceDiagram
    autonumber
    actor Dev
    participant CLI
    participant AIPlugin as plugin-ai-context
    participant Store as GraphStore
    participant LLM as LLM API (user-configured)

    Dev->>CLI: rie context --for "how does auth work?" [--llm]
    CLI->>AIPlugin: activate(readOnlyQuery, args)
    AIPlugin->>Store: seed query (symbols/files matching intent)
    Store-->>AIPlugin: seed nodes
    AIPlugin->>Store: expand along edges (imports, calls, defines) with budget
    Store-->>AIPlugin: relevant subgraph
    AIPlugin->>AIPlugin: rank + prune to token budget → build context bundle
    alt --llm provided (network capability granted)
        AIPlugin->>LLM: prompt + context bundle
        LLM-->>AIPlugin: answer
        AIPlugin-->>CLI: answer + bundle
    else default (deterministic, offline)
        AIPlugin-->>CLI: context bundle (ready for any agent)
    end
    CLI-->>Dev: output
```

Note the default is **offline and deterministic**: RIE produces the *bundle*; sending it to a model is an explicit, opt-in step.

## 5. Failure isolation (fail-soft)

A bad file produces a diagnostic and is skipped; the run continues (P8). See `12-Engineering-Standards/ErrorHandling.md`.

```mermaid
sequenceDiagram
    autonumber
    participant Orch
    participant FE as Parser
    participant Diag as Diagnostics collector
    participant Store

    Orch->>FE: parse file X
    alt parse error / unsupported
        FE->>Diag: record Diagnostic(code, severity=warn, span)
        FE-->>Orch: partial or empty FileFacts for X
    else success
        FE-->>Orch: FileFacts for X
    end
    Note over Orch: run continues for all other files
    Orch->>Store: build graph from all successful FileFacts
    Orch-->>Orch: attach diagnostics to RunReport
```

## 6. Plugin failure isolation

One failing plugin never breaks the run or other plugins.

```mermaid
sequenceDiagram
    autonumber
    participant CLI
    participant Host
    participant P1 as Plugin A
    participant P2 as Plugin B

    CLI->>Host: run([A, B])
    Host->>P1: activate
    P1--xHost: throws
    Host->>Host: capture error → Diagnostic; mark A failed
    Host->>P2: activate
    P2-->>Host: Output
    Host-->>CLI: results { A: error, B: ok }
```

## Reviewer checklist for these flows

1. The scan flow never executes analyzed code (only parses).
2. Incremental flow reprocesses exactly `changed ∪ dependents`.
3. Plugins reach the graph only through the read-only API, after capability checks.
4. The AI flow is offline/deterministic by default; network is opt-in and gated.
5. A single file or plugin failure degrades gracefully.
