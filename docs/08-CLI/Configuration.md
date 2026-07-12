# CLI Configuration

How RIE is configured. Configuration is **layered, schema-validated, and zero-required** (Principle P12, `03-Architecture/ArchitecturePrinciples.md`). Cross-cutting config philosophy that also applies to the library/hosted forms is in `12-Engineering-Standards/ConfigurationManagement.md`.

## Principles

1. **Zero-config default** — every setting has a sensible default; a config file only overrides.
2. **Layered precedence** — predictable merging from multiple sources.
3. **Schema-validated** — invalid config fails fast with actionable errors (never silently ignored).
4. **Discoverable** — `rie config show` prints the effective config *and where each value came from*.

## Precedence (highest wins)

```mermaid
flowchart LR
    def[Built-in defaults] --> file[Config file] --> env[Environment vars] --> flags[CLI flags]
    flags --> eff[Effective config]
```

1. **Built-in defaults** (in `@priyanshu-dev0104/rie-core`).
2. **Config file** (`rie.config.{ts,js,json,yaml}` at repo root, or `--config`).
3. **Environment variables** (`RIE_*`).
4. **CLI flags** (highest).

Each layer deep-merges over the previous. `rie config show --sources` annotates each resolved value with its origin.

## Config file

Supported formats (first found, or `--config`): `rie.config.ts` → `rie.config.js` → `rie.config.json` → `rie.config.yaml`. TS/JS allow typed config with editor autocomplete (importing types from `@priyanshu-dev0104/rie-contracts`):

```ts
import { defineConfig } from "@priyanshu-dev0104/rie-contracts";

export default defineConfig({
  discovery: {
    respectGitignore: true, // planned — .gitignore is not honored yet (see 06-Pipeline/RepositoryDiscovery.md)
    exclude: ["**/*.min.js", "vendor/**", "**/generated/**"], // exact path | subtree | **/*.ext | **/name/** (any depth)
    maxFileSizeBytes: 5_242_880,
  },
  languages: { enable: ["typescript", "javascript"] },
  graph: { store: "sqlite", path: ".rie/graph.db" },
  cache: { enabled: true, dir: ".rie/cache" },
  plugins: {
    "ai-context": { defaultBudget: 8000, format: "markdown" },
  },
  log: { level: "info" },
});
```

## Schema & validation

- The full config schema is defined once (zod) in `@priyanshu-dev0104/rie-contracts` and reused for validation *and* type inference (`defineConfig` gives editor types).
- On load, config is validated; failures produce coded diagnostics (`RIE2xxx`, exit code `2`) pinpointing the offending key and expected shape (`ErrorHandling.md`).
- Unknown keys are a warning by default (typo protection), strict-error via `--strict-config`.

## Environment variables

- Namespaced `RIE_*`; nested keys via `__` (e.g. `RIE_LOG__LEVEL=debug`).
- **Secrets** (e.g. LLM API keys) come from env only, referenced by name in config — never stored in config files or the graph (`13-Operations/Security.md`).

```bash
RIE_LOG__LEVEL=debug rie scan
export OPENAI_API_KEY=...   # referenced by ai-context llm config; never persisted by RIE
```

## Plugin configuration

Each plugin reads its namespaced block `plugins.<name>`. Plugins declare their own zod schema; the host validates the block before activation, so plugin misconfiguration also fails fast with clear messages.

## Install configuration

`rie install` with no `--platform` reads its targets from config, so a team standardizes its assistant integrations by committing them:

```jsonc
{ "install": { "platforms": ["claude-code", "cursor", "agents-md"], "scope": "project" } }
```

`install.*` affects only integration installs (`AssistantIntegrations.md`) — it is **not** analysis-affecting and is excluded from the cache key (see *Determinism note* below).

## Project vs user config

- **Project config** (repo root) — committed; defines analysis scope, enabled languages/plugins. The team's shared setup.
- **User/local overrides** — `rie.config.local.*` (gitignored) or env, for personal preferences (log level, LLM provider) without touching the shared config.
- Precedence: project file < local file < env < flags.

## `.rie/` workspace directory

Created at the repo root; safe to gitignore:

```
.rie/
├── graph.db        Knowledge Graph (SQLite)
├── cache/          Incremental cache + run manifest
└── runs/           RunReports (JSON), for observability
```

Nothing here must be committed; a fresh scan reconstructs it (the graph is derived data).

## Determinism note

Config is part of the cache key and the determinism contract: the *same repo + same effective config + same engine version* yields the same graph. Changing config that affects analysis (e.g. `languages.enable`) correctly invalidates affected cache entries (`13-Operations/Caching.md`).

## Reviewer checklist

1. Everything works with no config file.
2. Precedence is defaults < file < env < flags, deep-merged.
3. Config is schema-validated; errors are coded and actionable.
4. Secrets are env-only, never persisted.
5. `rie config show --sources` explains every effective value.
