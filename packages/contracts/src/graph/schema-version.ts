/**
 * The Graph Schema version stream (docs/12-Engineering-Standards/VersioningStrategy.md,
 * docs/05-KnowledgeGraph/GraphSchema.md). Stamped into the store's `meta`
 * table on open and into every RunReport; consumers compare against it
 * before reading. Pre-1.0: minor bumps may include breaking changes.
 */
// 0.2.0: FTS now carries symbol doc comments (nodes_fts.doc) and excludes
// non-searchable Directory/Repository rows — a version bump forces existing
// graphs to rebuild and repopulate the index (F1/F2 field report).
export const GRAPH_SCHEMA_VERSION = "0.2.0";
