/**
 * The `rie` config schema — a single zod source of truth validated everywhere
 * (docs/08-CLI/Configuration.md, docs/12-Engineering-Standards/ConfigurationManagement.md).
 *
 * File resolution order: rie.config.ts -> rie.config.js -> rie.config.json -> rie.config.yaml
 * (or an explicit --config path).
 *
 * Precedence when merging: built-in defaults -> config file -> environment
 * (RIE_* with __ for nesting, e.g. RIE_LOG__LEVEL=debug) -> CLI flags (highest).
 *
 * Secrets are never read from config files — only from named environment
 * variables (e.g. `llm.apiKeyEnv: "OPENAI_API_KEY"`).
 */
import { z } from "zod";

const discoveryConfigSchema = z.object({
  respectGitignore: z.boolean().optional(),
  exclude: z.array(z.string()).optional(),
  maxFileSizeBytes: z.number().int().positive().optional(),
});

const languagesConfigSchema = z.object({
  enable: z.array(z.string()).optional(),
});

const graphConfigSchema = z.object({
  store: z.string().optional(),
  path: z.string().optional(),
});

const cacheConfigSchema = z.object({
  enabled: z.boolean().optional(),
  dir: z.string().optional(),
});

const logConfigSchema = z.object({
  level: z.enum(["debug", "info", "warn", "error"]).optional(),
});

const installConfigSchema = z.object({
  platforms: z.array(z.string()).optional(),
  scope: z.enum(["project", "global"]).optional(),
});

export const rieConfigSchema = z.object({
  discovery: discoveryConfigSchema.optional(),
  languages: languagesConfigSchema.optional(),
  graph: graphConfigSchema.optional(),
  cache: cacheConfigSchema.optional(),
  plugins: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  /** third-party plugin modules to load: local paths or package names (ADR-002) */
  extensions: z.array(z.string()).optional(),
  install: installConfigSchema.optional(),
  log: logConfigSchema.optional(),
});

export type RieConfig = z.infer<typeof rieConfigSchema>;

/** Identity helper so `rie.config.ts` authors get type-checking and autocomplete. */
export function defineConfig(config: RieConfig): RieConfig {
  return config;
}
