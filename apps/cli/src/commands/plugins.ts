/**
 * `rie plugins <list|run>` (docs/08-CLI/Commands.md): first-party plugins +
 * config-discovered extensions. `run` executes any of them through the host
 * (default grants only — extensions get no network/repo reads unless a
 * future grant flag says so). `info/add/remove` are V1-hardening follow-ups.
 */
import { writeFile } from "node:fs/promises";
import { EXIT_CODES } from "@rie/contracts";
import { runPlugins } from "@rie/plugin-host";
import { FIRST_PARTY_PLUGINS, loadExtensions } from "../plugins-loader.js";
import { parseTargetArgs, takeOption } from "./common.js";
import { loadConfig } from "./config-file.js";
import { openFreshStore } from "./fresh.js";

export async function runPluginsCommand(args: string[]): Promise<number> {
  const [subcommand, ...restRaw] = args;
  const rest = [...restRaw];
  const outFile = takeOption(rest, "-o", "--out");
  const noScan = rest.includes("--no-scan");
  const positional = rest.filter((a) => a !== "--no-scan");
  const { targetPath, asJson } = parseTargetArgs(
    subcommand === "run" ? positional.slice(1) : positional,
  );

  const { config, diagnostics: configDiagnostics } = await loadConfig(targetPath);
  const extensions = await loadExtensions(targetPath, config.extensions ?? []);
  for (const diagnostic of [...configDiagnostics, ...extensions.diagnostics]) {
    process.stderr.write(`${diagnostic.severity}: [${diagnostic.code}] ${diagnostic.message}\n`);
  }
  const all = [...FIRST_PARTY_PLUGINS, ...extensions.plugins];

  switch (subcommand) {
    case "list": {
      const rows = all.map((p) => ({
        name: p.name,
        apiVersion: p.apiVersion,
        capabilities: p.capabilities,
        schemas: p.outputs?.map((o) => o.schemaId) ?? [],
        source: FIRST_PARTY_PLUGINS.includes(p) ? "first-party" : "extension",
      }));
      if (asJson) process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
      else
        for (const row of rows) {
          process.stdout.write(
            `${row.name.padEnd(14)} ${row.apiVersion.padEnd(8)} [${row.capabilities.join(", ")}]  ${row.schemas.join(", ")}  (${row.source})\n`,
          );
        }
      return EXIT_CODES.success;
    }
    case "run": {
      const name = positional[0];
      const plugin = all.find((p) => p.name === name);
      if (name === undefined || plugin === undefined) {
        process.stderr.write(
          `rie plugins run: unknown plugin "${name ?? ""}" (available: ${all.map((p) => p.name).join(", ")})\n`,
        );
        return EXIT_CODES.usageError;
      }
      const fresh = await openFreshStore(targetPath, { noScan });
      try {
        const result = await runPlugins({
          store: fresh.store,
          cwd: targetPath,
          plugins: [plugin],
          config: (config.plugins ?? {}) as Record<string, Record<string, unknown>>,
        });
        for (const diagnostic of result.diagnostics) {
          process.stderr.write(
            `${diagnostic.severity}: [${diagnostic.code}] ${diagnostic.message}\n`,
          );
        }
        const output = result.outputs[0];
        if (!result.results[plugin.name]?.ok) return EXIT_CODES.runtimeFailure;
        if (output !== undefined) {
          const content = String(output.artifacts[0]?.content ?? "");
          if (asJson) process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
          else if (outFile !== undefined) {
            await writeFile(outFile, content, "utf8");
            process.stderr.write(`output written to ${outFile}\n`);
          } else process.stdout.write(content);
        }
        return EXIT_CODES.success;
      } finally {
        await fresh.close();
      }
    }
    default:
      process.stderr.write("Usage: rie plugins <list|run <name>> [-C dir] [--json]\n");
      return EXIT_CODES.usageError;
  }
}
