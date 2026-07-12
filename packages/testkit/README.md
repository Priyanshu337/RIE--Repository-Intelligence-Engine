# @priyanshu-dev0104/rie-testkit

Dev-only testing infrastructure shared across the workspace (docs/09-Implementation/TestingStrategy.md):

- `loadFixture` — loads a versioned fixture repo from `fixtures/` into a temp dir
- `expectGoldenMatch` — golden-file comparison, with `--update-goldens` to re-baseline
- `graphHash` — re-exports the canonical hash from `@priyanshu-dev0104/rie-contracts` for determinism assertions
- `expectNode` / `expectEdge` / `expectSymbol` — graph assertions
- ID-stability contract tests (`test/id-stability.test.ts`) — lock the node/edge ID formulas
  from `@priyanshu-dev0104/rie-contracts` before any pipeline code exists, per M0's exit criteria
  (docs/09-Implementation/Milestones.md).
