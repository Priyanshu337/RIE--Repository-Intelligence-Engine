# User Personas

Who RIE is for. Personas keep design decisions grounded in real needs (they inform Goals, `00-Overview/Goals.md`, and the plugin priorities). Ordered by V1 relevance.

## P1 — "Alex," the AI-assisted developer *(primary, V1)*

- **Context:** ships code daily with an AI agent (Cursor/Claude Code/Copilot-style). Constantly feeds repo context to models.
- **Goals:** give the AI *relevant* context fast; stop pasting files/whole-repo dumps; get better agent results.
- **Frustrations:** flat dumps blow the context window and miss structure; re-explaining the codebase every session.
- **How RIE helps:** `rie context --for "..."` → a structure-aware bundle that beats flat dumps (`07-Plugins/AIContextPlugin.md`).
- **Success:** "the agent got it right the first time because the context was actually relevant."

## P2 — "Sam," the developer onboarding to an unfamiliar/large repo *(V1)*

- **Context:** joined a team, or diving into a big OSS/monorepo.
- **Goals:** quickly learn structure — what calls what, where things live, key modules and dependencies.
- **Frustrations:** days of manual spelunking; stale or missing docs.
- **How RIE helps:** one scan → queryable graph; `rie query`, graph stats, and (V2) auto docs/diagrams.
- **Success:** "productive in hours, not days."

## P3 — "Riley," the plugin/tool author *(V1–V2)*

- **Context:** wants to build code-analysis tooling but doesn't want to write a parser/analyzer.
- **Goals:** read a ready-made semantic graph and produce a custom output.
- **Frustrations:** every tool re-implements parsing/resolution; no shared substrate.
- **How RIE helps:** the plugin API + read-only `GraphQuery` — a working plugin in <50 lines (`07-Plugins/PluginArchitecture.md`).
- **Success:** "shipped my analysis as a plugin in an afternoon."

## P4 — "Jordan," the AI agent / automated consumer *(V1+)*

- **Context:** an autonomous or semi-autonomous coding agent (not a human).
- **Goals:** fetch fresh, structured, relevant context on demand; navigate the graph.
- **Frustrations:** opaque/lossy context; stale dumps; no structural queries.
- **How RIE helps:** deterministic bundles via file/stdout; MCP server in V1 (`rie serve --mcp`, `ADR-012`); HTTP surface at V5 (`15-Platform-Evolution/APIDesign.md`).
- **Success:** "asked for the neighborhood of a symbol and got exactly that."

## P5 — "Dana," the tech lead / maintainer *(V2–V3)*

- **Context:** owns architecture and code health for a team.
- **Goals:** accurate docs/diagrams that don't drift; dependency insight; impact analysis; CI gates on structure.
- **Frustrations:** hand-maintained docs rot; hidden coupling; risky changes.
- **How RIE helps:** docs/diagram plugins (V2), intelligence suite + `ci-gate` (V3) — all from the graph.
- **Success:** "our docs are always current and CI blocks architecture violations."

## P6 — "Morgan," the platform/DevEx engineer at a company *(V5)*

- **Context:** wants org-wide, always-fresh code intelligence for many repos/teams.
- **Goals:** shared graph, cross-repo queries, agent access, governance.
- **Frustrations:** every dev/tool re-scans; no shared, current source of truth.
- **How RIE helps:** the hosted platform — multi-tenant, push-fresh graphs, API/MCP (`15-Platform-Evolution/HostedPlatform.md`).
- **Success:** "one fresh graph powering search, docs, and agents across the org."

## P7 — "Casey," the Graphify graduate *(V1)*

- **Context:** adopted Graphify (or similar) for a growing codebase; it worked great — until it didn't.
- **Goals:** the same one-command graph workflow, but with graphs that are reproducible, typed, diffable, and don't fall over at monorepo scale.
- **Frustrations:** ghost/phantom edges from fuzzy ID matching; LLM-inferred relations that can't be trusted in CI; the `graph.json` size cap; no way to extend without forking core.
- **How RIE helps:** deterministic typed graph in SQLite; honest `resolved`/`confidence` on every edge; incremental correctness guarantees; plugin API for custom outputs. Same ergonomics (skill install, MCP, git hooks — `ADR-012`).
- **Success:** "same workflow, but I can gate CI on the graph and it's never wrong twice the same way."

## Persona → version → capability

```mermaid
flowchart LR
    P1[Alex: AI dev] --> V1
    P2[Sam: onboarding] --> V1
    P3[Riley: plugin author] --> V1
    P4[Jordan: agent] --> V1
    P7[Casey: Graphify graduate] --> V1
    P5[Dana: tech lead] --> V2V3[V2–V3]
    P6[Morgan: platform] --> V5
```

## Design implications

- **V1 must nail P1** (the wedge): context quality + one-command ease + speed. Everything else follows the graph.
- **DX matters for P3** from day one (plugin-first, `<50 LOC` plugins).
- **P4 (agents)** shapes the output being *deterministic and machine-consumable* (`ADR-011`).
- **P5/P6** are served by *plugins and hosts over the same graph* — validating that the core investment compounds.
