# ADR-013: Multi-Platform Assistant Integration via Declarative Platform Templates

- **Status:** Accepted
- **Date:** 2026-07-09
- **Related:** ADR-012 (amends its installer scope), ADR-002/ADR-010 (why integrations are *not* plugins), ADR-011 (versioned-contract precedent), `08-CLI/AssistantIntegrations.md` (normative spec), `13-Operations/Security.md`
- **Principles upheld:** P6 (extensibility by addition, mirroring `@rie/lang-*`), P9 (safe by construction), P11 (contracts are versioned), P12 (DX)

## Context

`ADR-012` committed V1 to an MCP stdio server, an assistant-skill installer, and git hooks — with "Claude Code first; additional platforms additive" and platforms allowed to "trail post-V1 without blocking release." That scoping is no longer enough: RIE's primary personas (P1 Alex, P4 Jordan, P7 Casey — `01-Research/UserPersonas.md`) work across **Cursor, Claude Code, Codex, Antigravity, Gemini CLI**, and more, and the incumbent ships integrations for 20+ assistants where each platform is a small instruction/rule template plus an optional hook (`01-Research/Graphify-Analysis-and-PreCode-Plan.md` §4). Launching with a single named platform concedes the incumbent's strongest surface. But hand-writing an imperative installer per platform would rot at the pace third-party config formats change.

## Decision

**V1 ships a multi-platform assistant installer driven by a declarative platform registry.** Five clauses:

1. **Platform Registry.** Every supported assistant is described by a **Platform Descriptor** — declarative data, not code: `id` (kebab-case, e.g. `claude-code`), display name, **Platform Tier**, supported **Install Scopes** (`project`/`global`), template files with target paths and an **ownership mode** (below), assistant-hook wiring, MCP registration, and verification probes. **Adding a platform = adding a descriptor + template files; installer code does not change** — the same additive move as languages (`@rie/lang-*`) and plugins.
2. **Tier model.** **Tier 1** (V1-blocking; CI runs an install→verify→uninstall e2e per platform): `claude-code`, `cursor`, `codex`, `antigravity`, `agents-md` (universal instruction file), `mcp` (universal fallback). **Tier 2** (template-only, best-effort): `gemini-cli`, `windsurf`, `copilot-cli`. A Tier 1 platform may be demoted only by explicit recorded decision — never by silent slippage.
3. **Write safety.** Shared files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`) are modified only inside RIE **Marker Blocks**; structured files (JSON/TOML settings) only via RIE-namespaced entries (**structured merge**); platform-specific files RIE fully owns (e.g. `.cursor/rules/rie.mdc`) are **rie-files**. Installs are idempotent; `rie uninstall` restores a byte-identical tree; `--dry-run` prints the write plan before anything is touched.
4. **Not plugins.** Integration templates run outside the scan lifecycle and write into the user's repo and tool config directories — a surface the plugin capability model deliberately forbids (`ADR-010`: `writeOutput` is confined to the run's output dir). Descriptors and templates are static assets in `@priyanshu-dev0104/rie-cli` at the composition root (`ADR-012`, `03-Architecture/ModuleBoundaries.md`); `@priyanshu-dev0104/rie-core` is untouched.
5. **Versioned contract.** The descriptor shape and rendered template content version together as **`integration-templates/v1`** (the `ADR-011` pattern; sibling of `mcp/v1`). `rie install --check` compares installed content against the current templates and reports drift/staleness as `RIE4xxx` diagnostics.

## Rationale

- **Distribution is where the incumbent won** (`ADR-012`); named-platform parity at launch is the adoption bar, and the marginal cost per platform under this model is one descriptor + a few small template files.
- **Registry-as-data bounds the risk** that `11-Roadmap/V1.md` already tracks (scope growth from ADR-012 surfaces): platform breadth grows as data, and third-party format churn is absorbed by descriptor patch releases, not installer rewrites.
- **Safety rules derive from the existing threat model** (`13-Operations/Security.md`): RIE never overwrites user content, writes only declared targets, and every write is consented, reversible, and inspectable.
- **Determinism is unaffected** (`ADR-003`): templates are static, rendered offline, no network, no LLM; installing is outside graph construction.

## Alternatives considered

| Alternative | Pros | Cons | Verdict |
|---|---|---|---|
| **Per-platform imperative installers** | Maximum flexibility per tool | Code churn every time a third-party format moves; N platforms = N code paths to test | Rejected |
| **Platforms as plugins** | Reuses an existing extension surface | Wrong lifecycle (install ≠ scan) and requires a repo-write capability `ADR-010` deliberately forbids | Rejected |
| **MCP-only** | One integration covers every MCP client | Per-user manual configuration; no always-on nudge steering assistants to the graph | Rejected as primary; **retained as the universal fallback** (`mcp` descriptor) |
| **Status quo (`ADR-012` as written)** | Smallest V1 scope | Claude Code-only launch concedes the incumbent's strongest surface; "additive later" tends to mean never | Rejected |

## Consequences

- **M4 scope widens** — from one installer to the Tier 1 matrix — but the growth is data-bounded and each platform's cost is a descriptor (`09-Implementation/Milestones.md`).
- **New CLI surface:** `rie install` gains `--platform <id>...`, `--all`, `--list`, `--check`, `--global`, `--dry-run`, `--yes`, `--force`; `rie uninstall` becomes a first-class command (`08-CLI/Commands.md`).
- **New diagnostic range:** `RIE4xxx` — distribution / assistant integration (`08-CLI/ErrorHandling.md`).
- **`08-CLI/AssistantIntegrations.md`** becomes the normative spec for descriptors, ownership modes, per-platform targets, and install semantics.
- **`13-Operations/Security.md`** gains installer write-safety and MCP sections (also paying down the "short MCP section" `ADR-012` promised).
- **Ongoing maintenance stream:** third-party paths/formats drift; mitigated by per-descriptor "verified against \<tool\> \<version\>" stamps and the CI e2e matrix as the tripwire.

## Evolution

```mermaid
flowchart LR
    v1["V1: Tier 1 matrix<br/>+ Tier 2 templates"] --> v2["V2+: community-contributed<br/>descriptors (data PRs)"]
    v2 --> v4["V4: VS Code consumes<br/>the same MCP surface"]
    v4 --> v5["V5: hosted reuses templates<br/>for team-wide rollout"]
```

## Revisit triggers

Reopen if a Tier 1 platform stops fitting the declarative model (needs imperative install logic); if the ecosystem converges on `AGENTS.md` hard enough that the per-platform matrix collapses into the universal descriptor; or if descriptor count grows to where an out-of-tree registry (fetched, signed) beats shipping them in the CLI package.
