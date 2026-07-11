# Incremental Cache — Flow (source mirror)

Embedded copies live in `../13-Operations/Caching.md` and `../05-KnowledgeGraph/IncrementalUpdates.md`.

## Per-file cache decision

```mermaid
flowchart TB
    file["file + contentHash"] --> key["compute key =<br/>H(kind, contentHash, configSubset, stageVer, grammarVer)"]
    key --> lookup{cache hit?}
    lookup -->|yes| reuse[reuse artifact — skip stage]
    lookup -->|no| run[run stage] --> store[store under key]
    reuse --> next[next stage]
    store --> next
```

## Incremental re-scan

```mermaid
flowchart TB
    A[Discover + hash files] --> B{diff vs run manifest}
    B -->|changed/added| C[re-run parse→semantic]
    B -->|removed| D[mark removed]
    B -->|unchanged| E[reuse cached FileFacts]
    C --> F["affected = changed ∪ added ∪ dependents(changed∪added∪removed)"]
    D --> F
    E --> G[re-link affected only]
    F --> G
    G --> H[GraphDelta: upsert changed, delete gone, prune orphans]
    H --> I[(apply to GraphStore — single tx)]
```
