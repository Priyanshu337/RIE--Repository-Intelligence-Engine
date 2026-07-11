# Stage ⑧ — Graph Builder

**Input:** `FileFacts` + `ResolvedEdges` (+ manifest data). **Output:** a `GraphDelta` applied to the `GraphStore`. **Purpose:** materialize semantics into the Knowledge Graph, per the schema.

The graph builder is the boundary between analysis and persistence. It is the **only** component that writes to the graph (`03-Architecture/ModuleBoundaries.md`); plugins are strictly read-only.

## Responsibilities

1. Convert `FileFacts` symbols → `Symbol` nodes; files/dirs → `File`/`Directory` nodes; modules → `Module` nodes.
2. Convert manifest data → `Package` nodes + `DEPENDS_ON` edges.
3. Convert `localEdges` + `ResolvedEdges` → typed graph edges.
4. Assemble a `GraphDelta` (upserts + deletes + `fileScope`) and apply it transactionally.
5. Stamp provenance (`file_id`) and schema version.

## From facts to nodes/edges

```mermaid
flowchart LR
    ff[FileFacts] --> nb[Node builder]
    re[ResolvedEdges] --> eb[Edge builder]
    man[Manifest data] --> pk[Package builder]
    nb --> delta[GraphDelta]
    eb --> delta
    pk --> delta
    delta --> store[(GraphStore.applyDelta<br/>single transaction)]
```

### Node construction

- IDs come from the deterministic formulas in `05-KnowledgeGraph/NodeTypes.md` (e.g. `sym:<mod>#<qname>:<kind>`), so the "same" entity is stable across runs.
- Hot fields (label, kind, name, qname, file_id, span) are set as columns; the long tail goes to `props` JSON (`05-KnowledgeGraph/GraphSchema.md`).
- Every node records its owning `file_id` for incremental invalidation.

### Edge construction

- Edge IDs are deterministic (`<TYPE>:<src>->:<dst>[:<ordinal>]`).
- Each edge carries `file_id` = the file whose analysis produced it, enabling delete-by-file on incremental updates.
- Resolution metadata (`resolved`, `confidence`, spans) is preserved from stage ⑦.

## Delta assembly

For a **cold** run, the delta is "insert everything." For an **incremental** run, the builder produces upserts for reprocessed files and deletes for the files leaving scope, keyed by `file_id` (`05-KnowledgeGraph/IncrementalUpdates.md`):

```ts
const delta: GraphDelta = {
  upsertNodes,           // from reprocessed FileFacts
  upsertEdges,           // from re-linked ResolvedEdges
  deleteNodeIds,         // nodes owned by files being replaced/removed
  deleteEdgeIds,         // edges owned by those files
  fileScope,             // authoritative list of files this delta covers
};
await store.applyDelta(delta);   // ACID: all-or-nothing
```

Idempotency: because IDs are deterministic, re-applying the same delta yields the same graph (upserts are safe).

## Transactional guarantees

- The delta applies in **one transaction**; a failure rolls back, leaving the graph at its last consistent state (P3, `ADR-007`).
- After apply, an orphan-prune pass (bounded to `fileScope`) removes nodes that lost all provenance.
- The `meta` table's `schema_version`, `engine_version`, and counts are updated within the same transaction.

## Ordering & determinism

- Nodes/edges are applied in a **stable, sorted order** so that any storage-level ordering effects are reproducible.
- No timestamps, no absolute paths, no machine-specific data enter the graph.
- A run can emit a **graph hash** (a stable digest over sorted node/edge IDs + key props) used by the "incremental == cold" property test and by determinism checks in CI (`09-Implementation/TestingStrategy.md`).

## Manifest integration

Manifest readers (from classification, `FileClassification.md`) contribute:
- Internal `Package` nodes (from `package.json`), linked to their workspace modules.
- External `Package{version}` nodes (from lockfiles) and `DEPENDS_ON` edges.
- Path-alias info used earlier by linking (a read dependency), reconciled here into the package sub-graph.

## Failure handling (P8)

| Case | Behavior |
|---|---|
| A single file's facts are malformed | Skip that file's contribution + Diagnostic; other files still build. |
| Duplicate IDs (bug) | Detected (unique constraint) → Diagnostic; deterministic last-writer or reject per policy; surfaced loudly in CI. |
| Store write error | Transaction rollback; run reports failure; graph unchanged. |

## Output: the RunReport

The builder finalizes the **RunReport** (not part of the graph): node/edge counts, per-stage timings, diagnostics, versions, and the graph hash. This is the observability surface for a scan (`13-Operations/Observability.md`) and what the CLI summarizes to the user (`08-CLI/Lifecycle.md`).

## Reviewer checklist

1. The builder is the sole writer to the graph.
2. Node/edge IDs and application order are deterministic; graph hash is stable.
3. Every node/edge carries `file_id` provenance.
4. Deltas apply in a single transaction; failures roll back.
5. No non-deterministic data (timestamps/abs paths) enters the graph.

**Pipeline complete.** The graph is now queryable by plugins → `07-Plugins/`.
