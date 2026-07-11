# Pipeline — Data Flow (source mirror)

Embedded copies live in `../03-Architecture/DataFlow.md` and the `../06-Pipeline/` stage docs.

## Artifact flow

```mermaid
flowchart TB
    repo[(Repository bytes)]:::io
    repo --> A
    A["① Discovery"] -->|FileSet| B["② Classification"]
    B -->|ClassifiedFileSet| C["③ Language detection"]
    C -->|LanguageAssignment| D["④ Parsing"]
    D -->|ParseTree / CST per file| E["⑤ AST normalization"]
    E -->|Normalized AST per file| F["⑥ Semantic analysis"]
    F -->|FileFacts: symbols + refs + local edges| G["⑦ Cross-file linking"]
    G -->|ResolvedEdges| H["⑧ Graph build"]
    H -->|Nodes + Edges| KG[(Knowledge Graph<br/>in GraphStore)]:::io
    KG -->|Query results| P["⑨ Plugins"]
    P --> OUT[/Outputs/]:::io

    classDef io fill:#eef,stroke:#77a;
```

## Phases & parallelism

```mermaid
flowchart LR
    subgraph PerFile["Per-file · parallelizable (worker pool)"]
      direction TB
      p4[Parse] --> p5[Normalize] --> p6[Semantic analysis]
    end
    subgraph Join["Whole-repo · join step"]
      p7[Cross-file linking] --> p8[Graph build]
    end
    Disc[Discovery + classification + detection] --> PerFile --> Join --> Store[(GraphStore)]
```
