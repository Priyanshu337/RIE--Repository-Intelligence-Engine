# ADR-012 — Distribution: MCP Server + Assistant Skill in V1

**Status:** Accepted (2026-07-04) · Amended by `ADR-013` (2026-07-09): the assistant-skill installer is generalized to a multi-platform declarative registry; platform scope is now tiered (Tier 1 verified in V1) rather than "Claude Code first, others post-V1"

## Context

The original V1 plan shipped RIE as a standalone CLI only (`npx rie`), with MCP/HTTP surfaces deferred to V5 (`15-Platform-Evolution/APIDesign.md`). Competitive analysis of Graphify (`01-Research/Graphify-Analysis-and-PreCode-Plan.md`) showed that its dominant adoption driver was not graph quality but **distribution**: it lives *inside* 20+ AI assistants as a `/graphify` skill, exposes the graph over an MCP server, and uses always-on instruction files/hooks that redirect assistants from grepping files to querying the graph. RIE's primary personas (P1 Alex, P4 Jordan, P7 Casey) all consume context *inside* an assistant. A CLI-only launch puts RIE where those users aren't.

Meanwhile, RIE already commits to a read-only, capability-gated `GraphQuery` API for plugins (`ADR-002`, `ADR-010`, `05-KnowledgeGraph/QueryModel.md`) — an MCP server is a thin transport over that existing contract.

## Decision

**V1 ships three distribution surfaces beyond the bare CLI:**

1. **MCP stdio server** — `rie serve --mcp`, exposing read-only tools (`query_graph`, `get_node`, `get_neighbors`, `shortest_path`, `graph_stats`, `top_hubs`) that wrap the same `GraphQuery` interface plugins receive. No write access, no capability escalation; the server is a host over the graph, architecturally identical to a plugin with `readGraph` only.
2. **Assistant skill installer** — `rie install [--platform <p>] [--project]`, writing a skill/instruction file so `/rie` works in-assistant and the assistant prefers `rie query`/`rie context` over raw file reads. Claude Code first; additional platforms additive (each is a small template, following Graphify's proven per-platform install pattern).
3. **Git hooks** — `rie hook install`, post-commit/post-checkout incremental rescan so the graph is always fresh with zero user effort (incremental cost is bounded by `ADR-009`).

## Rationale

- **Distribution is where the incumbent won.** Matching the surface is table stakes; differentiation happens in graph quality once users arrive.
- **Near-zero architectural cost.** All three surfaces are edge/composition-root concerns (`03-Architecture/ModuleBoundaries.md`): the MCP server and installers live in `@priyanshu-dev0104/rie-cli` (or a small `@rie/mcp` package implementing the host side); the core is untouched. No new dependencies enter `@priyanshu-dev0104/rie-core`.
- **Determinism unaffected.** Serving and installing are outside graph construction; `ADR-003` invariants hold.
- **Hooks make incrementality visible.** `ADR-009`'s value is abstract until users see the graph stay fresh for free.

## Consequences

- V1 scope grows: MCP server + Claude Code installer + hooks land in **M3/M4** (`09-Implementation/Milestones.md`); additional platforms can trail post-V1 without blocking release.
- The MCP tool surface becomes a **versioned public contract** (like Output Schemas, `ADR-011`) — document and version it as `mcp/v1`.
- `rie install` writes to user/project config directories → needs the same care as Graphify's installers (idempotent, uninstallable, `--project` scoping, printed diff of what was written).
- Security posture unchanged: MCP server is read-only over local data; no network listener by default (stdio); HTTP transport deferred until a concrete need (`13-Operations/Security.md` gains a short MCP section).

## Alternatives

- **CLI-only V1 (status quo ante):** cleanest scope, but launches into an ecosystem where the incumbent is always-on inside the assistant. Rejected: adoption risk outweighs the ~1 milestone of added work.
- **MCP only, no skill:** MCP requires per-assistant configuration by the user; a skill installer is what makes it one-command. Rejected as incomplete — but MCP alone is the fallback if skill-installer scope slips (it degrades gracefully).
- **Defer to V2:** by then a "RIE is CLI-era tooling" perception may set in. Rejected.

## Evolution

- V4 (VS Code): the extension consumes the same MCP/GraphQuery surface — this ADR's server becomes the editor's data plane.
- V5 (hosted): the HTTP/multi-tenant API (`15-Platform-Evolution/APIDesign.md`) versions independently; `mcp/v1` remains the local contract.

## Addendum (2026-07-11): live-refresh by default

`rie serve --mcp` now watches the repository by default instead of serving a graph that only refreshes when the process restarts. Design: `docs/superpowers/specs/2026-07-11-mcp-live-watch-design.md`.

**Decision:** the watcher is built on Node's built-in `fs.watch(root, { recursive: true })` — zero new dependencies, and Node 20+ supports recursive watching on macOS, Windows, and Linux. File events are debounced (default 300ms, `--debounce`) into a single incremental rescan against the already-open `SqliteGraphStore`, so MCP tool calls always read current repository state without a restart or reconnect.

**Fallback (documented, not adopted):** chokidar is the fallback if `fs.watch`'s recursive coverage proves flaky in practice, or if Linux inotify watch limits (`ENOSPC`) bite — both are the specific trigger conditions for switching, not a hedge taken now. Chokidar is not installed in V1.

**Fail-open contract mirrors `rie hook`:** a rescan that throws logs one line to stderr and keeps serving the last-good graph; the watcher and MCP loop are never torn down by a scan error. If starting the watcher fails (e.g. `ENOSPC`), `serve` logs a one-time hint and continues without live refresh — degrading to prior behavior rather than failing to start.

**Scope unchanged:** watching only feeds `runScan` against the existing store; it grants no new capability and adds no write surface. `--no-watch` disables it; `--no-scan` implies `--no-watch` (opting out of the initial freshness scan opts out of live refresh too).
