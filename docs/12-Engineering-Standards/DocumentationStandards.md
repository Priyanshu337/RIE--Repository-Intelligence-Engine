# Documentation Standards

How RIE's documentation is written and kept accurate. *Reusable standard.* Covers this handbook, code docs, and generated docs.

## Documentation types

| Type | Where | Audience | Kept fresh by |
|---|---|---|---|
| **Architecture handbook** | `docs/` (this) | implementers, reviewers | reviewed with related code changes |
| **ADRs** | `docs/10-ArchitectureDecisionRecords/` | reviewers, future maintainers | append-only; superseded, not deleted |
| **Code docs (TSDoc)** | source, on exported symbols | contributors, editor tooling | lives with the code |
| **Package READMEs** | each `packages/*` | consumers of that package | with the package |
| **Generated project docs** | via the docs plugin | end users of a scanned repo | regenerated from the graph |

## Handbook conventions

- **One concern per file**; link rather than duplicate (single source of truth per topic).
- **Decision pattern** for non-trivial choices: *Recommendation → Why → Trade-offs → Alternatives → Evolution → Bottlenecks/mitigations* (`00-Overview/README.md`).
- **Reviewer checklist** at the end of technical docs — the falsifiable "did we uphold this?" list.
- **Scope tags** `(V4)`/`(V5)` for future material; untagged = V1.
- **Ubiquitous language**: use the exact terms from `04-Domain/UbiquitousLanguage.md`; bold on first use.
- **Cross-links** use relative paths so they work on GitHub and locally.

## Diagrams

- **Mermaid**, embedded in the doc + mirrored in `docs/diagrams/` (`diagrams/README.md`).
- `flowchart` for structure, `sequenceDiagram` for behavior, `erDiagram` for schema.
- No binary diagram formats in-repo (diff-unfriendly); Mermaid is the source of truth.
- Diagrams must render (CI validates — `13-Operations/CICD.md`).

## ADR discipline

- One ADR per load-bearing decision; numbered, never renumbered.
- Format: Status, Date, Related, Principles, Context, Decision, Rationale, Alternatives, Consequences, Evolution, Revisit triggers.
- ADRs are **immutable history**: to change a decision, add a new ADR that supersedes the old (mark the old `Superseded by ADR-NNN`), don't rewrite it.

## Code documentation (TSDoc)

- Every exported symbol in `@priyanshu-dev0104/rie-contracts` (and public package APIs) has TSDoc: purpose, params, returns, and an example for non-obvious APIs.
- TSDoc is the source for the docs plugin's API reference and for editor hovers — so it must be accurate.
- Comments explain **why**; the code shows **what**. Match surrounding comment density.

## Keeping docs accurate (the hard part)

Docs rot when decoupled from code. Countermeasures:
- **Docs live in-repo** and are reviewed in the same PRs as related changes ("code change touching architecture → update the doc" is a review expectation).
- **Executable truth where possible:** examples in docs that can be tested (e.g. plugin example) are covered by tests; schema/diagnostic tables are generated or snapshot-checked against `@priyanshu-dev0104/rie-contracts` where feasible.
- **CI checks:** Mermaid render, internal link integrity, and (optionally) markdownlint + Vale for style (`13-Operations/CICD.md`).
- **Terminology check:** cross-doc terms validated against the ubiquitous-language glossary.

## Writing style

- Direct, technical, decision-oriented. State the recommendation, then justify.
- Prefer tables and diagrams over long prose for structure/comparison.
- No marketing tone; a reviewer should be able to *verify* claims.
- Absolute dates, not relative ("2026-07", not "recently").

## Reviewer checklist

1. One concern per file; no duplicated sources of truth.
2. Non-trivial decisions follow the decision pattern; big ones have ADRs.
3. Diagrams are Mermaid, render cleanly, mirrored in `diagrams/`.
4. Terminology matches the glossary; links resolve.
5. Related docs updated in the same PR as the code they describe.
