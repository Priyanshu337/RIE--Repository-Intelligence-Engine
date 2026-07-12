# Configuration Management (Cross-cutting)

Config philosophy applied across all forms of RIE (CLI, library, VS Code, hosted). The CLI-specific surface is `08-CLI/Configuration.md`; this defines the **principles and mechanism** that generalize. *Reusable standard.*

## Principles

1. **Zero required config** — every setting has a default; config only overrides (P12).
2. **Layered precedence** — deterministic merge across sources.
3. **Schema-validated** — one schema drives validation *and* types; invalid config fails fast.
4. **Explainable** — the effective config and the origin of each value are inspectable.
5. **Secrets out of config** — credentials come from the environment, referenced by name.
6. **Config is part of determinism** — it's an input to the cache key and the graph contract.

## Single source of truth: the schema

The config schema is defined once (zod) in `@priyanshu-dev0104/rie-contracts` and reused everywhere:

```ts
export const RieConfigSchema = z.object({ /* discovery, languages, graph, cache, plugins, log */ });
export type RieConfig = z.infer<typeof RieConfigSchema>;
export function defineConfig(c: RieConfig): RieConfig { return c; } // typed authoring
```

One schema → validation, TypeScript types, editor autocomplete, and (for the hosted API) request validation. No drift between "what's valid" and "what's typed."

## Layered resolution

```
defaults  →  config file  →  environment (RIE_*)  →  explicit overrides (CLI flags / API params)
```

Deep-merged, later wins. Each host maps its "explicit overrides" appropriately (CLI flags for the CLI; extension settings for VS Code; request params/tenant config for the server). The **resolution engine is shared**; only the top layer differs per host.

## Per-host application

| Host | File | Env | Top override |
|---|---|---|---|
| CLI | `rie.config.*` | `RIE_*` | CLI flags |
| Library | passed object | optional | function args |
| VS Code (V4) | workspace `rie.config.*` | — | extension settings |
| Hosted (V5) | tenant/project config | secrets manager | API request params |

## Plugin configuration

Plugins own a `plugins.<name>` block and declare their **own** zod schema; the host validates that block before activation, so plugin misconfig fails fast with a clear, coded message (`08-CLI/ErrorHandling.md`). This keeps plugin config first-class and safe.

## Secrets management

- **Never** store secrets in config files or the graph.
- Config references a secret by env var **name** (e.g. `llm.apiKeyEnv: "OPENAI_API_KEY"`); the value is read from the environment at use time.
- In the hosted platform, secrets come from a secrets manager, per tenant (`15-Platform-Evolution/AuthAndAuthorization.md`, `14-Infrastructure/HostedPlatformInfra.md`).
- Logs and RunReports redact anything secret-shaped (`13-Operations/Observability.md`, `Security.md`).

## Determinism & caching

- The **effective, analysis-affecting** config is hashed into the cache key. Changing `languages.enable` or discovery scope correctly invalidates affected artifacts; changing `log.level` does not (it doesn't affect the graph). The schema tags which fields are analysis-affecting (`13-Operations/Caching.md`).
- This makes "same repo + same config + same version → same graph" precise.

## Validation & errors

- Invalid config → coded `RIE2xxx` diagnostics that name the key and expected shape; exit `2` (CLI) / 400 (API).
- Unknown keys → warning by default (typo guard), error under `--strict-config`.
- `rie config show --sources` prints the merged config annotated with each value's origin.

## Reviewer checklist

1. One zod schema drives validation + types across hosts.
2. Precedence is defaults < file < env < explicit, deep-merged.
3. Secrets are env/secret-manager only, referenced by name, redacted in logs.
4. Analysis-affecting config participates in the cache key; cosmetic config doesn't.
5. Plugin config is schema-validated before activation.
