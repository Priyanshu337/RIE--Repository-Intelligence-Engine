# Assistant Integrations

The normative spec behind `rie install` / `rie uninstall` (`ADR-013`) and the platform-facing side of `rie serve --mcp` (`ADR-012`). It defines how RIE installs itself into AI coding assistants — **Assistant Platforms** — so that, once installed, the assistant prefers `rie query`/`rie context` over grepping and whole-file reads. Command surface: `Commands.md`. Threat model for installer writes: `13-Operations/Security.md`. Vocabulary: `04-Domain/UbiquitousLanguage.md` §Distribution & assistant integration.

## Design principles

1. **Always-on.** The integration's job is to be present when the assistant works: instruction/rule files the platform auto-loads, hooks that nudge before file-reading tools, and MCP tools for direct graph access.
2. **Platforms are additive data.** Every platform is a declarative **Platform Descriptor** + template files. Adding one never changes installer code (`ADR-013`) — the same move as languages (`@rie/lang-*`) and plugins.
3. **Safe writes.** RIE writes only descriptor-declared targets, never overwrites non-RIE content, is idempotent, and is fully reversible. Every install can be previewed (`--dry-run`).
4. **Verifiable.** `rie install --check` detects missing/stale/tampered integrations; Tier 1 platforms run an install→verify→uninstall e2e in CI.
5. **Offline & deterministic.** Descriptors and templates are static assets bundled with the CLI (`14-Infrastructure/PackagingAndDistribution.md`) — no network, no LLM, rendered the same way every time (`ADR-003` untouched).

## The Platform Descriptor contract

Descriptors and their rendered template content version together as **`integration-templates/v1`** (`ADR-011` pattern; sibling of `mcp/v1`). Illustrative shape:

```ts
interface PlatformDescriptor {
  id: string;                       // kebab-case: "claude-code", "gemini-cli"
  displayName: string;              // "Claude Code"
  tier: 1 | 2;                      // ADR-013 tier model
  scopes: InstallScope[];           // "project" | "global"
  files: PlatformFile[];            // what an install writes
  hooks?: AssistantHookSpec;        // platform-side nudge (PreToolUse etc.)
  mcp?: McpRegistrationSpec;        // where to register `rie serve --mcp`
  verify: VerifyProbe[];            // used by `--check` and the CI e2e
  verifiedAgainst: string;          // "Claude Code 2.x (2026-07)" — drift stamp
}

interface PlatformFile {
  templateId: string;               // which canonical template renders here
  target: Record<InstallScope, string>; // path per supported scope
  ownership: "rie-file" | "marker-block" | "structured-merge";
}
```

### Ownership modes

| Mode | Applies to | Write rule | Uninstall rule |
|---|---|---|---|
| **rie-file** | Files RIE fully owns (`.cursor/rules/rie.mdc`, `.agents/rules/rie.md`) | Create/replace the whole file | Delete the file (confirm if user-modified) |
| **marker-block** | Shared instruction files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`) | Insert/replace content **only** between RIE markers; never touch anything outside them | Remove exactly the marker block |
| **structured-merge** | Structured settings (`.claude/settings.json`, `.codex/hooks.json`, `~/.codex/config.toml`, `.cursor/mcp.json`) | Merge **only** RIE-namespaced entries; foreign keys (including other tools' hooks) are never read, reordered, or removed | Remove exactly the RIE-namespaced entries |

Marker syntax is comment-appropriate for the file type and carries the platform id + template version, e.g. in markdown:

```markdown
<!-- rie:begin integration-templates/v1 platform=codex -->
…rendered template content…
<!-- rie:end -->
```

## Install semantics

- **Idempotent.** Re-running `rie install` over a current install is a no-op (reported as such). Over a stale install it updates in place.
- **Scope resolution.** `--project` is the default inside a repository; `--global` where the platform supports it. Requesting an unsupported scope is a usage error (exit `2`).
- **Consent.** The installer prints its write plan (paths + ownership mode + create/patch/merge) and prompts before writing; `--yes` skips the prompt, `--dry-run` prints a unified diff and writes nothing. Non-interactive runs without `--yes` fail with guidance (exit `2`).
- **Drift & staleness.** `rie install --check` compares each installed surface against the current rendered template: **missing**, **stale** (older template version), or **tampered** (content differs from any known rendering) → `RIE4xxx` warning diagnostics (`ErrorHandling.md`). Exit `0` unless `--fail-on warning` (CI gating). `--force` rewrites drifted surfaces.
- **Uninstall.** `rie uninstall` is descriptor-driven: it removes exactly the RIE-owned files, marker blocks, and namespaced entries, restoring a byte-identical tree relative to pre-install (modulo user edits outside RIE surfaces). A user-modified rie-file prompts before deletion.
- **No install manifest.** Installs are self-describing (markers carry id + version; rie-file targets are known from descriptors) — nothing is recorded in `.rie/`, which stays fully rebuildable derived data (`Configuration.md`).

## Template content (one canonical core)

All platforms render the **same canonical instruction core** (single source of truth; per-platform renderings are drift-checked against it in CI). The core instructs the assistant to:

1. **Prefer the graph:** run `rie query`/`rie context --for "…"`/`rie report` (or the MCP tools when connected) before grepping or reading whole files — the graph answers "who calls/imports/depends on X" in one bounded query.
2. **Trust freshness:** the graph auto-updates via `rie hook install` (post-commit/post-checkout); if stale, run `rie scan`.
3. **Stay budget-conscious:** always-on rules are paid on every turn — the rendered core stays under a small token budget and links out for detail.
4. **Expose the entry point:** platforms with skills/commands get `/rie` (skill file); rules-only platforms get the same guidance inline.

## Platform matrix

| id | Tier | Scopes | Files written (project scope) | Hook | MCP registration |
|---|---|---|---|---|---|
| `claude-code` | 1 | project, global | `.claude/skills/rie/SKILL.md` *(rie-file)* · `CLAUDE.md` *(marker-block)* · `.claude/settings.json` *(structured-merge)* | PreToolUse | `.mcp.json` *(structured-merge)* |
| `cursor` | 1 | project | `.cursor/rules/rie.mdc` *(rie-file, `alwaysApply: true`)* | — (rules-only) | `.cursor/mcp.json` *(structured-merge)* |
| `codex` | 1 | project, global | `AGENTS.md` *(marker-block)* · `.codex/hooks.json` *(structured-merge)* | PreToolUse | `~/.codex/config.toml` *(structured-merge, global)* |
| `antigravity` | 1 | project | `.agents/rules/rie.md` · `.agents/workflows/rie.md` *(rie-files)* | — (rules + workflow) | — |
| `agents-md` | 1 | project | `AGENTS.md` *(marker-block)* — covers OpenCode, Aider, Factory, Kilo, Trae, and any `AGENTS.md`-reading tool | — | — |
| `mcp` | 1 | — | writes nothing by default; prints a per-client registration snippet for `rie serve --mcp` | — | printed / on request |
| `gemini-cli` | 2 | project | `GEMINI.md` *(marker-block)* | BeforeTool | `.gemini/settings.json` *(structured-merge)* |
| `windsurf` | 2 | project | `.windsurf/rules/rie.md` *(rie-file)* | — | — |
| `copilot-cli` | 2 | project, global | skill file registration | — | — |

Target paths are normative but **owned by each descriptor**, stamped `verifiedAgainst` a concrete tool version; the CI e2e matrix is the tripwire when a third-party format moves (`ADR-013` §Consequences). Every other assistant rides `agents-md` and/or `mcp`.

## Per-platform notes (Tier 1)

- **`claude-code`** — the skill makes `/rie` work in-assistant; the `CLAUDE.md` block carries the canonical core; the PreToolUse hook (merged into `.claude/settings.json`) nudges toward `rie query` before Grep/Read tool calls; `.mcp.json` registers `rie serve --mcp` as a stdio server. Global scope targets `~/.claude/…`.
- **`cursor`** — a single always-applied rule file; Cursor has no hook mechanism, so the rule text carries the full nudge. MCP registration gives Cursor's agent direct graph tools.
- **`codex`** — `AGENTS.md` block + PreToolUse hook in `.codex/hooks.json`; MCP is registered globally in `~/.codex/config.toml` (TOML structured-merge).
- **`antigravity`** — rules file (always-on guidance) + workflows file (a `/rie`-style graph-query workflow) under `.agents/`.
- **`agents-md`** — the universal fallback for instruction-file readers: exactly one marker block in `AGENTS.md`, nothing else.
- **`mcp`** — the universal fallback for MCP clients: `rie install --platform mcp` prints the client-appropriate registration config (writes a file only when the target platform's descriptor declares one).

## Assistant-hook semantics

Assistant Hooks (PreToolUse/BeforeTool nudges) are **advisory and fail-open**: a hook that errors or times out never blocks the assistant's action — the same posture as git hooks (`FR-dist-3`). Hooks make no network calls, run bounded, and only *suggest* graph queries; they never rewrite the assistant's behavior beyond the nudge.

## Install flow

```mermaid
flowchart TB
    cmd["rie install --platform &lt;id&gt;"] --> desc["resolve Platform Descriptors<br/>(registry, integration-templates/v1)"]
    desc --> scope["resolve Install Scope<br/>(project default in a repo)"]
    scope --> render["render templates<br/>(offline, deterministic)"]
    render --> plan["compute write plan<br/>create · marker patch · namespaced merge"]
    plan --> consent{"--dry-run / confirm?"}
    consent -->|dry-run| print[/print diff, write nothing/]
    consent -->|confirmed| write["apply writes (idempotent)"]
    write --> verify["run verify probes"]
    verify --> report[/summary + RIE4xxx diagnostics if any/]
```

Mirror: `../diagrams/assistant-integrations.md`.

## Security

Installer writes are the one place RIE touches files outside `.rie/` — the full rules (declared targets only, marker/namespace confinement, consent, reversibility) live in `13-Operations/Security.md` §Distribution surfaces. Templates contain no secrets and never instruct the assistant to execute analyzed code.

## Testing

Per Tier 1 platform, an e2e runs in the CI OS matrix (`13-Operations/CICD.md`):

1. Clean fixture dir → `rie install --platform <id> --yes` → assert files/blocks/entries exist with expected content.
2. `rie install --check` → green; re-install → reported no-op (idempotency).
3. Tamper with an installed surface → `--check` flags it (`RIE4xxx`).
4. `rie uninstall --platform <id> --yes` → byte-identical tree vs pre-install.

Rendered templates are golden-file tested (`09-Implementation/TestingStrategy.md`); Tier 2 platforms get golden tests only (template-only bar, `FR-dist-7`).

## Reviewer checklist

1. Adding a platform touched only descriptors/templates — no installer code.
2. Shared files are patched only inside marker blocks; structured files only via RIE-namespaced entries.
3. Install→uninstall round-trips byte-identically; re-install is a no-op.
4. `--check` catches missing, stale, and tampered installs with `RIE4xxx` codes.
5. Template content prefers graph queries, respects the token budget, and renders deterministically from the canonical core.
6. The Tier 1 matrix e2e is green in CI; every descriptor carries a current `verifiedAgainst` stamp.
