# Product Requirements

The product-level requirements for RIE, bridging vision/research to the functional/non-functional specs. Derived from `00-Overview/` and `01-Research/`. Detailed specs: `FunctionalRequirements.md`, `NonFunctionalRequirements.md`.

## Product summary

RIE is a local-first CLI that scans a repository, builds a reusable **Knowledge Graph**, and serves outputs (starting with AI context) via plugins. The graph is the product; AI is an output.

## Target users (V1)

Primary: the AI-assisted developer (P1) and the developer onboarding to a repo (P2); plus plugin authors (P3) and AI agents (P4). Full personas: `01-Research/UserPersonas.md`.

## Product requirements (PR)

| ID | Requirement | Priority | Version |
|---|---|---|---|
| PR-1 | Build a repository Knowledge Graph from **one command**, zero config. | P0 | V1 |
| PR-2 | Generate **structure-aware AI context** for a repo/question that beats flat-dump tools. | P0 | V1 |
| PR-3 | The graph is **reusable**: multiple outputs from a single scan. | P0 | V1 |
| PR-4 | **Deterministic** graph: same input → same graph. | P0 | V1 |
| PR-5 | **Incremental** updates: re-scan cost ∝ change. | P0 | V1 |
| PR-6 | **Extensible** via a documented, versioned plugin API. | P0 | V1 |
| PR-7 | **Fail-soft** on messy/unsupported input; never abort a scan. | P0 | V1 |
| PR-8 | **Safe**: never executes analyzed code; plugins capability-gated. | P0 | V1 |
| PR-9 | **Local & offline** for graph construction; no account/service. | P0 | V1 |
| PR-10 | **Language-agnostic** engine; languages are additive. | P1 | V1 |
| PR-11 | Generate **docs & diagrams** from the graph. | P1 | V2 |
| PR-12 | **Repository intelligence** (dead code, impact, API inventory). | P2 | V3 |
| PR-13 | **Editor integration** (VS Code), live/incremental. | P2 | V4 |
| PR-14 | **Hosted, team-scale** platform. | P3 | V5 |
| PR-15 | Meet developers **inside their AI assistants**: RIE installs its integration (rules/skills/hooks) + MCP across major platforms. | P0 | V1 |

## Scope boundaries

In scope: capturing and serving structural understanding. Out of scope: IDE/LSP replacement, linting, running/building, runtime analysis, security scanning, DBMS (`00-Overview/NonGoals.md`).

## Acceptance (V1)

The V1 acceptance criterion (`00-Overview/SuccessMetrics.md`): a developer runs one command to understand a repo and generate high-quality context without hand-written docs — with the AI-context bundle beating a flat-dump baseline ≥70% in blind eval.

## Requirement traceability

Each PR maps to functional requirements (`FunctionalRequirements.md`), NFRs (`NonFunctionalRequirements.md`), and success metrics (`00-Overview/SuccessMetrics.md`). Example: PR-2 → FR-context-* → NFR-quality (edge accuracy, win-rate) → metric "context win-rate ≥70%".

## Prioritization

P0 = V1 cannot ship without it. P1 = strongly differentiating, scheduled. P2/P3 = roadmap expansion. Conflicts resolve toward correctness/determinism > graph quality > performance > convenience (`00-Overview/Goals.md`).
