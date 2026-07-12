# CLI Commands

The command surface. RIE's V1 interface is the CLI; it must be predictable, scriptable, and pleasant. Lifecycle/orchestration: `Lifecycle.md`. Config: `Configuration.md`. Errors: `ErrorHandling.md`.

## Design principles

- **Verb-first, noun-scoped:** `rie <command> [target] [flags]`.
- **Zero-config default:** `rie scan` works with no setup (DX goal).
- **Composable:** machine-readable output (`--json`) for scripting/CI; human output by default.
- **Consistent global flags** across commands.
- **Plugins can register commands** (a plugin output becomes `rie <plugin>`), so the surface grows without core changes.

## Command overview

```
rie scan [path]              Build/update the Knowledge Graph
rie context [--for <q>]      Generate AI context (plugin: ai-context)
rie docs                     Generate documentation (plugin: docs, V2)
rie diagram [--type <t>]     Generate diagrams (plugin: diagrams, V2)
rie query <expr>             Run a graph query, print results
rie graph <subcommand>       Inspect the graph (stats, export, path)
rie report                   Deterministic repo summary: hubs, clusters, suggested queries (plugin: report)
rie plugins <subcommand>     List/inspect/manage plugins
rie config <subcommand>      Show/validate/init configuration
rie serve --mcp              Serve the graph over MCP stdio (ADR-012)
rie install [--platform <id>...]     Install RIE into AI assistant platforms (ADR-012/013)
rie uninstall [--platform <id>...]   Remove installed assistant integrations
rie hook <install|uninstall|status>   Git post-commit/post-checkout incremental rescan
rie watch [path]             Continuous incremental scanning (V4-leaning)
rie init                     Scaffold a rie.config in the repo
```

## Core commands

### `rie scan [path]`
Runs the pipeline and persists the graph to `.rie/graph.db`. Incremental by default (reuses cache); `--force`/`--no-cache` for a cold rebuild.

| Flag | Effect |
|---|---|
| `--force` | Cold rebuild (ignore cache). |
| `--no-cache` | Don't read or write the cache. |
| `--include/--exclude <glob>` | Override discovery scope. |
| `--concurrency <n>` | Worker threads (default: CPU-based). |
| `--json` | Emit the RunReport as JSON. |
| `--stats` | Print graph statistics after scan. |
| `--debug` | Print every diagnostic verbatim — disables grouping and unchanged-file suppression (`ErrorHandling.md`). |

### `rie context [--for <query>]`
Runs the `ai-context` plugin (`07-Plugins/AIContextPlugin.md`). Ensures the graph is current first (scans if stale).

| Flag | Effect |
|---|---|
| `--for <text>` | Natural-language intent. |
| `--focus <path/symbol>` | Explicit seed(s); repeatable. |
| `--budget <tokens>` | Token budget. |
| `--depth <n>` | Traversal depth. |
| `--format markdown\|xml\|json` | Bundle format. |
| `--llm` | Also answer via configured model (opt-in `network`). |
| `-o, --out <file>` | Write bundle to file (default stdout). |
| `--debug` | Verbatim diagnostics for the freshness scan and plugin run. |

### `rie query <expr>`
Runs a bounded graph query and prints nodes/edges. Powers scripting and exploration.

```bash
rie query 'callers of AuthService.login depth 2'
rie query --json 'files where kind=source and language=typescript'
```

A small, safe query DSL over the `GraphQuery` primitives (`05-KnowledgeGraph/QueryModel.md`); never raw SQL.

### `rie graph <subcommand>`
`stats` (counts, top hubs), `export --format json|graphml|cypher`, `path <a> <b>` (shortest path between two symbols), `show <id>`.

### `rie plugins <subcommand>`
`list` (installed + capabilities + apiVersion compat), `info <name>`, `run <name>`, `add <pkg>` / `remove <pkg>`.

### `rie report`
Runs the `report` plugin: a deterministic, human-legible summary of the graph — top hubs (most-connected symbols/modules), module clusters, entry points, and suggested `rie query`/`rie context` invocations. No LLM, no network; pure graph derivation. Output: markdown to stdout or `-o <file>`.

### `rie config <subcommand>`
`show` (effective merged config + sources), `validate`, `init`.

### `rie serve --mcp` *(ADR-012)*
Starts an MCP stdio server exposing read-only graph tools (`query_graph`, `get_node`, `get_neighbors`, `shortest_path`, `graph_stats`, `top_hubs`) so AI assistants query the graph directly. Read-only by construction — the server wraps the same capability-gated `GraphQuery` handed to plugins.

Watching is **on by default**: alongside the initial freshness scan, `serve` starts a watcher on the target path and debounces file-change events into incremental rescans against the same open store, so MCP queries always answer from current repository state without a restart. `--no-scan` opts out of the initial freshness scan and, with it, live refresh — freshness and watching are opted in or out together.

| Flag | Effect |
|---|---|
| `--no-watch` | Disable the watcher; graph freshness relies on the initial scan only. |
| `--debounce <ms>` | Quiet window after the last file event before rescanning (default `300`). |
| `--no-scan` | Skip the initial freshness scan; implies `--no-watch`. |
| `--debug` | Verbatim diagnostics on the startup scan and watch rescans. |

### `rie install [--platform <id>...]` *(ADR-012 / ADR-013)*
Installs RIE's integration into AI coding assistants from the declarative platform registry, so `/rie` works in-assistant (where the platform has skills/commands) and the assistant prefers `rie query`/`rie context` over grepping files. Normative platform spec — descriptors, target paths, ownership modes, write safety: `AssistantIntegrations.md`.

Platform ids — **Tier 1:** `claude-code`, `cursor`, `codex`, `antigravity`, `agents-md`, `mcp` · **Tier 2:** `gemini-cli`, `windsurf`, `copilot-cli` (`ADR-013`).

| Flag | Effect |
|---|---|
| `--platform <id>` | Platform(s) to install; repeatable. Unknown id → exit `2`. |
| `--all` | Install all Tier 1 platforms. |
| `--list` | List platforms + install status (`--json`-capable); writes nothing. |
| `--check` | Report missing/stale/tampered installs as `RIE4xxx` diagnostics; gate in CI via `--fail-on warning`. |
| `--project` / `--global` | Install scope (project is the default inside a repo; unsupported scope → exit `2`). |
| `--dry-run` | Print the write plan (unified diff); write nothing. |
| `--yes` | Skip the confirmation prompt (required for non-interactive installs). |
| `--force` | Rewrite drifted/tampered surfaces to the current template. |

With no `--platform`, targets come from `install.platforms` in config (`Configuration.md`); otherwise detected platforms are offered with confirmation.

### `rie uninstall [--platform <id>...]`
Descriptor-driven reversal of `rie install`: removes exactly the RIE-owned files, marker blocks, and namespaced entries, restoring a byte-identical tree. Same platform/scope flags as `install`; a user-modified RIE-owned file prompts before deletion (`AssistantIntegrations.md`).

### `rie hook <install|uninstall|status>`
Installs a git post-commit + post-checkout hook that runs an incremental `rie scan` (cache-backed, cheap) so the graph never goes stale. `status` reports hook presence and graph freshness.

## Global flags (all commands)

| Flag | Effect |
|---|---|
| `-C, --cwd <dir>` | Run as if in `<dir>`. |
| `--config <file>` | Explicit config path. |
| `--json` | Machine-readable output. |
| `-q, --quiet` / `-v, --verbose` / `--debug` | Log verbosity (`13-Operations/Observability.md`). |
| `--no-color` | Disable ANSI color (auto-off when not a TTY). |
| `--version` / `--help` | Standard. |

## Output conventions

- **Human mode (TTY):** concise, colorized summaries; progress for long scans; a final report (files, nodes, edges, timings, diagnostics).
- **`--json` mode:** a single JSON document (the RunReport or command result) to stdout; logs/diagnostics to stderr — clean piping.
- **Exit codes:** `0` success; `1` runtime error; `2` usage/config error; `3` completed with warnings (configurable whether warnings fail). Full table in `ErrorHandling.md`.
- **stdout vs stderr:** results on stdout, logs/progress/diagnostics on stderr — so `rie context ... > bundle.md` is clean.

## Scriptability & CI

- Deterministic output + stable exit codes make RIE CI-friendly (`rie query --json ... | jq`, `rie scan --json`).
- A `ci-gate` plugin (V3) turns graph rules into pass/fail gates (`07-Plugins/FuturePlugins.md`).

## Plugin-contributed commands

A plugin declaring an output can expose a command (`rie <name>`). The host registers these after resolving plugins, so `rie plugins list` and `rie --help` reflect installed plugins. Naming collisions are rejected with a clear error.

## Reviewer checklist

1. `rie scan` works with zero config.
2. `--json` produces clean, single-document output; logs go to stderr.
3. Exit codes are stable and documented.
4. Commands that need a graph ensure freshness first (or fail with guidance).
5. Plugin commands integrate into help/listing.
6. `rie install`/`rie uninstall` round-trip cleanly; `--check` detects drift (`AssistantIntegrations.md`).
