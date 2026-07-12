/**
 * `rie config <show|validate>` (docs/08-CLI/Commands.md). M4 slice: shows
 * the effective (defaults ⊕ rie.config.json) values for the consumed keys
 * and validates the file against the contracts zod schema; `init` and
 * env-layer display are V1-hardening follow-ups.
 */
import { EXIT_CODES } from "@priyanshu-dev0104/rie-contracts";
import { ALL_LANGUAGES } from "../languages.js";
import { parseTargetArgs } from "./common.js";
import { loadConfig } from "./config-file.js";
import { formatDiagnostic } from "./diagnostics.js";

export async function runConfigCommand(args: string[]): Promise<number> {
  const [subcommand, ...rest] = args;
  const { targetPath, asJson } = parseTargetArgs(rest);

  const loaded = await loadConfig(targetPath);
  for (const diagnostic of loaded.diagnostics) {
    process.stderr.write(`${formatDiagnostic(diagnostic)}\n`);
  }

  switch (subcommand) {
    case "validate": {
      if (loaded.diagnostics.length > 0) return EXIT_CODES.usageError;
      process.stdout.write(
        loaded.present ? "rie.config.json is valid\n" : "no rie.config.json (defaults apply)\n",
      );
      return EXIT_CODES.success;
    }
    case "show": {
      if (loaded.diagnostics.some((d) => d.severity === "error")) return EXIT_CODES.usageError;
      const enable = loaded.config.languages?.enable;
      const effective = {
        source: loaded.present ? "rie.config.json" : "(defaults)",
        languages: {
          enabled: enable ?? ALL_LANGUAGES.map((l) => l.id),
          available: ALL_LANGUAGES.map((l) => l.id),
        },
        discovery: { exclude: loaded.config.discovery?.exclude ?? [] },
        install: { platforms: loaded.config.install?.platforms ?? [] },
        extensions: loaded.config.extensions ?? [],
        plugins: loaded.config.plugins ?? {},
      };
      if (asJson) process.stdout.write(`${JSON.stringify(effective, null, 2)}\n`);
      else {
        process.stdout.write(`source:     ${effective.source}\n`);
        process.stdout.write(`languages:  ${effective.languages.enabled.join(", ")}\n`);
        process.stdout.write(`exclude:    ${effective.discovery.exclude.join(", ") || "(none)"}\n`);
        process.stdout.write(`install:    ${effective.install.platforms.join(", ") || "(none)"}\n`);
        process.stdout.write(`extensions: ${effective.extensions.join(", ") || "(none)"}\n`);
      }
      return EXIT_CODES.success;
    }
    default:
      process.stderr.write("Usage: rie config <show|validate> [-C dir] [--json]\n");
      return EXIT_CODES.usageError;
  }
}
