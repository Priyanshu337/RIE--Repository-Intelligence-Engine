# @ri-engine/rie-graph-store-sqlite

The default `GraphStore` (ADR-007): SQLite via Node's built-in `node:sqlite`
module — **no native dependency, no build step** — implementing the physical
schema in docs/05-KnowledgeGraph/GraphSchema.md: hybrid columns + JSON props,
FTS5 full-text search (over symbol names, qualified names, and doc comments),
bounded BFS traversal, transactional `applyDelta`, and a schema-version stamp
checked on open (incompatible on-disk schema → rebuild, since the graph is
derived data). Depends only on `@ri-engine/rie-contracts`; composed at the edge
(`apps/cli`).

Only nodes with searchable text (Symbol, File, Module, Package) are indexed in
FTS — Directory/Repository rows are excluded so they don't dilute search ranking.

Beyond the `GraphStore` contract it exports `stats()` (counts by label/type + top
hubs) for `rie graph stats`, and `getMeta`/`setMeta` for freshness metadata
(scan time + git HEAD) that lives outside the graph content.
