# RIE Architecture & Implementation Handbook

This is the engineering handbook for the **Repository Intelligence Engine (RIE)**. It is written to be implemented: an experienced team should be able to build V1 from these documents with no significant ambiguity, and a senior reviewer (human or agent) should be able to trace **every** architectural decision to explicit reasoning and trade-offs.

## Audience

- **Implementers** building the engine, plugins, and CLI.
- **Reviewers** (including automated senior-engineer agents) auditing decisions.
- **Contributors** writing plugins or extending the pipeline.
- **The project owner / maintainer** steering scope and roadmap.

## How to read this handbook

Read in order for the full story; jump by role using the map below.

| If you want… | Read |
|---|---|
| The product thesis and scope | `00-Overview/` |
| The problem & competitive landscape | `01-Research/` |
| What the system must do | `02-Requirements/` |
| The architecture | `03-Architecture/` |
| The domain vocabulary & entities | `04-Domain/` |
| The knowledge graph (the product) | `05-KnowledgeGraph/` |
| How the graph is built | `06-Pipeline/` |
| How to extend it | `07-Plugins/` |
| The user-facing CLI | `08-CLI/` |
| How we build & ship it | `09-Implementation/`, `12`–`14` |
| Why each big call was made | `10-ArchitectureDecisionRecords/` |
| Where it's going | `11-Roadmap/`, `15-Platform-Evolution/` |

## Document map

```
docs/
├── 00-Overview/                  Product foundation: vision, goals, non-goals, metrics
├── 01-Research/                  Problem, competition, users, market
├── 02-Requirements/             Functional & non-functional requirements, constraints
├── 03-Architecture/             High-level design, principles, data flow, boundaries, C4, sequences
├── 04-Domain/                   Domain model & ubiquitous language
├── 05-KnowledgeGraph/           The graph: nodes, edges, schema, query model, incremental updates
├── 06-Pipeline/                 The compiler pipeline stage-by-stage
├── 07-Plugins/                  Plugin architecture + first-party plugins
├── 08-CLI/                      Commands, config, lifecycle, error handling, assistant integrations
├── 09-Implementation/           Dev plan, milestones, testing, release
├── 10-ArchitectureDecisionRecords/  ADRs (one per load-bearing decision)
├── 11-Roadmap/                  V1–V3 + future ideas
├── 12-Engineering-Standards/    Reusable standards: code, deps, config, versioning, workflow, docs
├── 13-Operations/               Observability, CI/CD, security, performance, caching, concurrency
├── 14-Infrastructure/           Packaging, deployment, environments, hosted infra (V5)
├── 15-Platform-Evolution/       V4 (VS Code) & V5 (hosted): frontend, backend, API, auth, scale, migration
└── diagrams/                    Mermaid diagram sources (mirrors of key in-doc diagrams)
```

## Conventions used throughout

**Decision pattern.** Every non-trivial architectural choice is presented as:
*Recommendation → Why → Trade-offs → Alternatives (and when they apply) → How it evolves as RIE grows → Bottlenecks & mitigations.*

**ADRs.** Load-bearing decisions are captured as Architecture Decision Records in `10-ArchitectureDecisionRecords/`, using the [Nygard format](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions): *Context → Decision → Status → Consequences*, extended with *Alternatives* and *Evolution*. Docs that rely on a decision link to its ADR.

**Diagrams.** All diagrams are authored in **Mermaid**, embedded in the relevant document and mirrored as source in `diagrams/`. (The scaffold originally listed `.drawio` files; we use Mermaid because it is diff-friendly, reviewable, and renders on GitHub. `.drawio` exports can be produced later.)

**Versioning tiers.** RIE has several independently versioned contracts — the CLI, the **Engine/Plugin API**, the **Graph Schema**, and **Output Schemas**. See `12-Engineering-Standards/VersioningStrategy.md`.

**Scope tags.** Sections that describe future capability are tagged with the target version, e.g. *(V4)* or *(V5)*. Anything untagged is in scope for V1.

**Ubiquitous language.** Terms in **bold** on first use (e.g. **Knowledge Graph**, **Node**, **Edge**, **Stage**, **Plugin**, **Output**) are defined in `04-Domain/UbiquitousLanguage.md`. Use them consistently.

## The one-paragraph summary

RIE runs a **deterministic, compiler-inspired pipeline** over a **Repository**: it discovers files, classifies and language-detects them, parses them with **Tree-sitter**, performs **semantic analysis** (symbol and reference resolution, cross-file linking), and emits a **Project Knowledge Graph** — a typed property graph that is the system's **intermediate representation (IR)**. **Plugins** are the compiler's *backends*: they consume a read-only view of the graph and produce **Outputs** (AI context, docs, diagrams, dependency graphs, insights). The core is deterministic and reproducible; **AI appears only in output plugins**, never in graph construction.

## Handbook status

| | |
|---|---|
| Handbook version | 0.1 (initial draft) |
| Product phase | Pre-implementation (design only) |
| Last decision review | See individual ADRs |
