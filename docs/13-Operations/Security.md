# Security

RIE's security model. The defining constraint: **RIE analyzes untrusted code and must never be harmed by it, nor harm the user.** Static-only analysis (P9) is the foundation. Plugin capabilities: `10-ADR/ADR-010`. Privacy/telemetry: `Observability.md`.

## Threat model

| Threat | Vector | Mitigation |
|---|---|---|
| **Malicious analyzed repo** | crafted source triggers code execution | RIE **never executes** analyzed code — parse-only, static (P9). No eval, no import of target modules, no running builds/config. |
| **Malicious/greedy plugin** | plugin exfiltrates code or writes anywhere | Capability model: read-only graph, network off by default, scoped FS (`ADR-010`). |
| **Installer damages user files** | `rie install` writes into repos and tool config dirs | Descriptor-declared targets only; marker blocks / namespaced structured merge; idempotent; `--dry-run` + printed plan + consent; complete uninstall (`ADR-013`, `08-CLI/AssistantIntegrations.md`). |
| **Secret leakage** | keys in config/graph/logs/telemetry | Secrets env-only; redaction in logs; never in graph; telemetry sends no content (`ConfigurationManagement.md`, `Observability.md`). |
| **Supply-chain compromise** | malicious dependency/grammar | Dep hygiene, provenance, lockfile, minimal deps (`12-Engineering-Standards/DependencyManagement.md`). |
| **Path traversal / escape** | symlinks/`..` escape the repo | Symlinks not followed by default; output paths confined; traversal rejected (`06-Pipeline/RepositoryDiscovery.md`). |
| **Resource exhaustion (DoS)** | huge/pathological files | Size thresholds, parse timeouts, bounded queries, backpressure (`Performance.md`). |

## Core principle: never execute analyzed code

The single most important security property. RIE recovers structure by **parsing**, never by running. Consequences that are *features*:
- Analyzing a random untrusted repo is safe.
- Determinism is preserved (running code would be nondeterministic and dangerous).
- This is a NonGoal boundary too (`00-Overview/NonGoals.md`): no dynamic analysis.

Config that other tools *execute* (e.g. `webpack.config.js`) is read **statically** for structure, not evaluated.

## Plugin security (capability model)

Plugins are third-party code. Summary of `ADR-010`:
- **Read-only graph** — no write path exists (types + runtime proxy).
- **Declared capabilities** — `network` denied by default; `writeOutput` path-scoped; `readFiles`/`env` explicit.
- **Failure isolation** — a crashing/misbehaving plugin is contained; run and other plugins continue.
- **Transparency** — `rie plugins list` shows each plugin's capabilities before you run it.
- **Future hardening** — worker/WASM sandboxing for untrusted plugins, especially server-side in V5.

## Secrets & privacy

- **Secrets** (LLM keys, tokens) come from environment / secret manager, referenced by name; never stored in config files, the graph, cache, or logs (redacted).
- **Source privacy:** during graph construction, nothing leaves the machine (offline, P2/P9). The only outbound path is the AI plugin with `--llm` and `network` granted, which sends a *derived, user-invoked bundle* — never the whole repo silently (`07-Plugins/AIContextPlugin.md`).
- **Telemetry** is opt-in, anonymous, content-free (`Observability.md`).

## Supply-chain security

- Committed lockfile; CI `--frozen-lockfile`; vulnerability + license scanning; minimal dependency surface (`DependencyManagement.md`).
- **Grammars** (Tree-sitter) are pinned, versioned, and shipped as vetted assets — a grammar is data + a parser, not arbitrary code execution, but versions are controlled and integrity-checked.
- Releases published with **provenance/attestations** (`09-Implementation/ReleasePlan.md`).

## Input hardening

- **Binary detection** avoids mis-parsing; **size limits** and **parse timeouts** prevent DoS; **symlink** non-following prevents repo escape; **bounded queries** prevent traversal blowups.
- All are fail-soft: a hostile file is skipped with a diagnostic, never a crash (P8).

## Distribution surfaces (`ADR-012` / `ADR-013`)

The installers, hooks, and MCP server are the only places RIE writes or serves outside `.rie/` and the run's output dir:

- **Installer write safety.** `rie install` writes only descriptor-declared target paths; shared files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`) are touched only inside RIE Marker Blocks, structured settings only via RIE-namespaced entries. Every install is consented (printed plan, `--dry-run`, prompt unless `--yes`), idempotent, and fully reversible (`rie uninstall` restores a byte-identical tree). Templates are static assets: no secrets, no network, and they never instruct an assistant to execute analyzed code. Spec: `08-CLI/AssistantIntegrations.md`.
- **Hooks fail open.** Git Hooks and Assistant Hooks are advisory: a failing/timing-out hook never blocks the user's git operation or the assistant's action, makes no network calls, and runs bounded.
- **MCP server.** `rie serve --mcp` is stdio-only by default (no network listener) and read-only by construction — it wraps the same capability-gated `GraphQuery` handed to plugins; no write path exists. HTTP transport stays deferred until a concrete need (`ADR-012`).

## Hosted platform (V5) additions

When RIE becomes multi-tenant, new surface appears (auth, tenant isolation, running third-party plugins server-side):
- AuthN/AuthZ + tenant isolation of graphs/data (`15-Platform-Evolution/AuthAndAuthorization.md`).
- Real sandboxing for any server-side plugin execution.
- Secrets via a managed secret store; per-tenant encryption at rest.
- Standard web hardening (rate limits, input validation, audit logs) — `15-Platform-Evolution/HostedPlatform.md`, `14-Infrastructure/HostedPlatformInfra.md`.

## Responsible disclosure

A `SECURITY.md` will define a private disclosure channel and response process before public release.

## Reviewer checklist

1. No code path executes/evaluates analyzed source or its config.
2. Plugins are read-only + capability-gated; network off by default.
3. Secrets never touch config/graph/cache/logs/telemetry.
4. Symlink/size/timeout/query guards are present (no DoS, no escape).
5. Supply-chain controls (lockfile, scanning, provenance, pinned grammars) enforced in CI.
6. Installers write only descriptor targets; shared files only via marker blocks; uninstall restores a byte-identical tree; MCP stays stdio + read-only.
