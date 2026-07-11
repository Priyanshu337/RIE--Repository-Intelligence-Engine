# Incremental Updates

How RIE updates the Knowledge Graph after the repository changes, doing work **proportional to the change**, not the repo (Principle P7). This is what makes large repos and editor integration (V4 watch mode) viable. Caching mechanics: `13-Operations/Caching.md`.

## The core idea

The graph is **derived data** built from per-file artifacts. If a file's content hash is unchanged, its parse tree, AST, and `FileFacts` are unchanged, so its graph contribution is unchanged. We therefore:

1. Detect which files changed (by content hash).
2. Re-run per-file stages **only** for changed files.
3. Recompute cross-file edges for the changed files **and their dependents**.
4. Apply a **delta** to the graph (upsert changed, delete gone, prune orphans).

## Change detection

```mermaid
flowchart LR
    A[Discover + hash all files] --> B{Compare to last<br/>run manifest}
    B -->|hash differs| C[changed]
    B -->|missing now| D[removed]
    B -->|new path| E[added]
    B -->|hash same| F[unchanged → reuse cache]
```

The **run manifest** (`.rie/cache/manifest.json`) records each file's `path → contentHash → artifactKeys` from the last run. Comparing manifests yields `changed`, `added`, `removed`, `unchanged` sets deterministically.

## The affected set (why dependents matter)

Re-parsing changed files is not enough: a change to a file's **exports** can invalidate the *resolution* of edges in files that import it. So the set needing **relinking** is:

```
affected = changed ∪ added ∪ dependents(changed ∪ added ∪ removed)
```

where `dependents(F)` = files that IMPORT from `F` (reverse of the IMPORTS edge).

- **Per-file stages (parse → normalize → semantic)** run for `changed ∪ added` only.
- **Cross-file linking** runs for `affected` (it needs importers re-resolved against new exports).
- **Removed** files contribute nothing new but force their importers into `affected` (their imports may now be unresolved).

### Dependents lookup

The reverse import index is exactly `edges WHERE type='IMPORTS' AND dst = <module of F>` — an indexed query (`idx_edges_dst`). No separate structure needed; the graph *is* the dependency index.

```mermaid
flowchart TB
    changed["changed/added/removed files"] --> perfile["Re-run parse→semantic<br/>(changed ∪ added only)"]
    changed --> deps["dependents = importers(changed ∪ added ∪ removed)"]
    perfile --> facts[Fresh FileFacts]
    deps --> affected["affected = changed ∪ added ∪ dependents"]
    facts --> relink
    affected --> relink["Re-run cross-file linking for affected"]
    relink --> delta["Compute GraphDelta"]
    delta --> apply["Apply to GraphStore"]
```

## Building the delta

For each file in scope, its graph contribution is fully identified by `file_id` (on both nodes and edges — `GraphSchema.md`). The delta is:

```ts
const delta: GraphDelta = {
  // remove old contributions of files being reprocessed or removed
  deleteNodeIds: nodesOwnedBy([...changed, ...added, ...removed, ...affected]),
  deleteEdgeIds: edgesOwnedBy([...changed, ...added, ...removed, ...affected]),
  // add fresh contributions
  upsertNodes: freshNodes,   // from re-analysis of changed ∪ added
  upsertEdges: freshEdges,   // from re-linking affected
  fileScope: [...changed, ...added, ...removed, ...affected],
};
await store.applyDelta(delta); // single transaction
```

Because node IDs are **content/structure-derived** (`04-Domain/RepositoryEntities.md`), unchanged symbols keep the same ID across the delete+reinsert of an *affected* file, so:
- outgoing edges from *unaffected* files pointing at them remain valid, and
- consumers see stable identities (important for stable diffs and editor decorations).

### Orphan pruning

After applying the delta, nodes that lost all provenance (their owning file was removed and nothing else references them) are pruned. Pruning is a bounded pass over the delta's `fileScope`, not a global sweep.

## Determinism under incrementality

A subtle requirement: **an incremental run must produce the same graph as a cold run** of the final state. Guarantees:

- Per-file stages are pure ⇒ reprocessing yields identical FileFacts.
- Linking for `affected` uses the *current* full set of exports (from the store), not stale data.
- IDs are deterministic ⇒ upserts are idempotent.

This is verified in CI by a **"incremental == cold" property test**: apply a sequence of edits incrementally, then compare the resulting graph hash to a cold scan of the same final tree; they must be identical (`09-Implementation/TestingStrategy.md`).

## Cost model

| Scenario | Per-file work | Linking work |
|---|---|---|
| 1 file edited (no export change) | 1 file | 1 file |
| 1 file edited (exports changed) | 1 file | 1 + importers |
| 1 file added | 1 file | 1 + resolvers of its exports |
| 1 file removed | 0 | importers (now unresolved) |
| Rename symbol used widely | 1 file | importers of that module |
| Change a widely-imported "barrel"/index file | 1 file | **many** importers (worst case) |

The worst case is editing a hub imported by much of the repo (a barrel file). Even then, work is bounded by the hub's dependent set, not the whole repo. Mitigations (batching, debounce in watch mode) are in `13-Operations/Caching.md` and `ConcurrencyAndJobs.md`.

## Watch mode (V4 preview)

In the editor, changes stream in. Incremental updates run on a **debounced** queue; within a single file being actively edited, Tree-sitter's `tree.edit()` enables sub-file incremental *reparsing* (`06-Pipeline/ParserArchitecture.md`), and the delta pipeline above handles cross-file effects. The graph stays continuously current with millisecond-scale updates for local edits. Details: `15-Platform-Evolution/VSCodeExtension.md`.

## Failure & recovery

- If the cache/manifest is missing or its version mismatches, RIE falls back to a **cold scan** (always correct — the graph is derived).
- If a delta application fails mid-transaction, the store rolls back (ACID); the run reports the error and the graph remains at its last consistent state.
- Cache corruption is never fatal: `rie scan --no-cache` or deleting `.rie/cache` forces a clean rebuild.

## Reviewer checklist

1. `affected` includes dependents of changed **and removed** files.
2. Deletes are keyed by `file_id`; no global scans.
3. Incremental result graph-hash equals the cold result (property test exists).
4. Delta application is a single transaction.
5. A missing/invalid cache degrades to a correct cold scan, never to a wrong graph.
