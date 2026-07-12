# @ri-engine/rie-cli

The `rie` command — the composition root (docs/12-Engineering-Standards/ProjectStructure.md).
This is the only package allowed to import concrete implementations; `@ri-engine/rie-core` itself
depends only on `@ri-engine/rie-contracts`. Here `@ri-engine/rie-graph-store-sqlite` and
`@ri-engine/rie-lang-typescript` are injected into the engine.

**M1 status:** `rie scan [path]` builds and persists the real graph to
`.rie/graph.db`; `rie graph stats [path]` reads it back (counts by label/type, top
hubs). `rie context`, `rie query`, `rie report`, and `rie serve --mcp` land in
Phase 3 (docs/09-Implementation/DevelopmentPlan.md).
