# Testing Strategy

How RIE proves correctness. Because the graph is derived and deterministic, testing can be unusually rigorous: we can assert exact outputs. *The determinism/golden-file harness is a first-class deliverable (M0/M1), not an afterthought.*

## Testing pyramid (RIE-shaped)

```mermaid
flowchart TB
    e2e["E2E / CLI (few) — real repos, real commands"]
    golden["Golden-file / snapshot (many) — stage & graph outputs on fixtures"]
    prop["Property tests (targeted) — determinism, incremental==cold"]
    integ["Integration (some) — cross-package: pipeline→store→query→plugin"]
    unit["Unit (most) — pure functions, per stage/adapter"]
    e2e --- golden --- prop --- integ --- unit
```

## Test types

### Unit tests (most)
Pure stage functions and adapters, with in-memory fakes of `GraphStore`/`Parser` (`@priyanshu-dev0104/rie-testkit`). Fast, isolated. Every non-trivial function.

### Golden-file / snapshot tests (the backbone)
Because stages are deterministic, each stage's output on a fixture is snapshotted and compared:
- **Per-stage goldens:** `FileFacts` for a fixture file; normalized AST; resolved edges.
- **Whole-graph goldens:** the serialized graph (or its stable **graph-hash** + a canonical JSON dump) for a fixture repo.
- Updating a golden is a deliberate, reviewed act (`--update-goldens`), so unexpected diffs surface real regressions.

### Property tests (targeted, RIE-critical)
- **Determinism:** for any fixture, two cold scans produce identical graph-hashes.
- **Incremental == cold:** apply a random sequence of edits incrementally, then compare the graph-hash to a cold scan of the final tree — must be identical (`05-KnowledgeGraph/IncrementalUpdates.md`).
- **Parallel == serial:** parallel per-file execution yields the same graph as serial.
- **Fail-soft:** injecting syntax errors/unknown files never throws past the file boundary and never aborts the run.

### Integration tests (some)
Cross-package threads: pipeline → store → query → plugin, on real (small) fixture repos. Validates the composition, not just units.

### E2E / CLI tests (few)
Invoke the built `rie` binary against fixture repos; assert stdout/`--json`/exit codes/output files. Includes cross-platform smoke tests (native + WASM paths).

### Accuracy evaluation (quality, not just correctness)
- **Edge accuracy:** a labeled subset of fixture repos with known imports/calls; measure precision/recall of resolved edges (target ≥95%, `00-Overview/SuccessMetrics.md`).
- **AI-context win-rate:** blind eval of `ai-context` bundles vs **both** a flat-dump baseline (repomix) **and** the incumbent (`graphify query`); and an **agent-task harness** measuring task success with RIE context vs both baselines (M3 gate).
- **ID-stability contract tests:** node/edge ID derivation rules (`03-Architecture/DataFlow.md` §Identity) are locked by dedicated contract tests in `@priyanshu-dev0104/rie-testkit` from M0 — before any pipeline code. Rationale: the incumbent's most persistent bug class is ID drift between producers (ghost/duplicate nodes); a single source of truth plus a contract test is the structural fix.

## Fixtures

- `fixtures/` holds curated repos: `small`, `medium`, `large`, plus language-specific and pathological cases (syntax errors, cycles, barrel files, monorepo, mixed languages).
- Fixtures are versioned with the tests; the `large` fixture doubles as the perf benchmark input (`13-Operations/Performance.md`).
- `@priyanshu-dev0104/rie-testkit` provides loaders, graph assertions (`expectEdge`, `expectSymbol`), and golden helpers.
- **Worked-example corpora (public):** a `worked/` directory holds real input corpora with committed RIE outputs (graph stats, report, context bundle) so anyone can reproduce our token-efficiency and quality claims — the benchmark convention proven by Graphify.
- Per-language convention: every language adapter ships fixture files + one test file per resolver (import, call, hierarchy).

## Performance & regression testing

- Benchmarks (cold throughput, incremental speedup, peak memory) run in CI on the `large` fixture; results tracked over time; a regression beyond a threshold fails the build (`13-Operations/Performance.md`).

## Determinism as a test target (not just a hope)

The graph-hash makes determinism *checkable*: it's asserted in golden tests, the determinism property test, and the incremental-equivalence test. A nondeterminism bug (e.g. map-order leak) fails CI immediately — this is why the determinism rules in `12-Engineering-Standards/CodingStandards.md` are enforceable.

## What we don't over-test

- Third-party libraries (trust + pin, don't re-test).
- Exact LLM outputs (non-deterministic by nature; we test the deterministic bundle and mock the model in tests).
- Formatting (the formatter owns it).

## Coverage policy

- Coverage is a **guardrail, not a target**: gate on core packages (`@priyanshu-dev0104/rie-core`, `@priyanshu-dev0104/rie-contracts`, store, host) with a sensible floor; don't chase 100% on glue/CLI.
- Prefer meaningful golden/property tests over line-coverage theater.

## CI integration

All test types run in CI across a Node/OS matrix (`13-Operations/CICD.md`); PRs must be green. Determinism, incremental-equivalence, and boundary checks are required gates.

## Reviewer checklist

1. New pipeline behavior has golden tests on fixtures.
2. Determinism + incremental-equivalence property tests exist and pass.
3. Tests are deterministic (mocked clock/network/random).
4. Edge-accuracy fixtures cover new resolution logic.
5. Perf benchmarks gate large-repo regressions.
