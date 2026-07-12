/**
 * rie.config.json loading, validated against the contracts zod schema
 * (docs/08-CLI/Configuration.md). M4 slice: JSON file only; ts/js/yaml
 * variants and RIE_* env layering are V1-hardening follow-ups. Consumed
 * keys: languages.enable, discovery.exclude, plugins.<name>, extensions,
 * install.platforms.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Diagnostic, type RieConfig, rieConfigSchema } from "@priyanshu-dev0104/rie-contracts";

export interface LoadedConfig {
  config: RieConfig;
  diagnostics: Diagnostic[];
  /** true when a rie.config.json existed */
  present: boolean;
}

export async function loadConfig(targetPath: string): Promise<LoadedConfig> {
  const path = join(targetPath, "rie.config.json");
  if (!existsSync(path)) return { config: {}, diagnostics: [], present: false };

  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    return {
      config: {},
      present: true,
      diagnostics: [
        {
          code: "RIE2001",
          severity: "error",
          message: `rie.config.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
          file: "rie.config.json",
          hint: "Fix the JSON syntax; run `rie config validate`.",
        },
      ],
    };
  }

  const parsed = rieConfigSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      config: {},
      present: true,
      diagnostics: parsed.error.issues.map((issue) => ({
        code: "RIE2002",
        severity: "error" as const,
        message: `rie.config.json: ${issue.path.join(".")} — ${issue.message}`,
        file: "rie.config.json",
        hint: "See docs/08-CLI/Configuration.md for the schema.",
      })),
    };
  }
  return { config: parsed.data, diagnostics: [], present: true };
}

/** legacy shape kept for the installer’s defaults */
export interface RieConfigFile {
  install?: { platforms?: string[]; scope?: "project" | "global" };
  plugins?: Record<string, Record<string, unknown>>;
}

export async function readConfigFile(targetPath: string): Promise<RieConfigFile> {
  const { config } = await loadConfig(targetPath);
  return config as RieConfigFile;
}
