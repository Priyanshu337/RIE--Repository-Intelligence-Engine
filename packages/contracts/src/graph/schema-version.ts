/**
 * The Graph Schema version stream (docs/12-Engineering-Standards/VersioningStrategy.md,
 * docs/05-KnowledgeGraph/GraphSchema.md). Stamped into the store's `meta`
 * table on open and into every RunReport; consumers compare against it
 * before reading. Pre-1.0: minor bumps may include breaking changes.
 */
export const GRAPH_SCHEMA_VERSION = "0.1.0";
