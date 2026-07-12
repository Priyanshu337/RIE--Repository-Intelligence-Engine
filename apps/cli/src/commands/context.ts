/**
 * `rie context [--for <q>] [--focus <ref>]... [--budget n] [--depth n]
 * [--format markdown|xml|json] [-o file]` (docs/07-Plugins/AIContextPlugin.md):
 * the deterministic, offline, structure-first context bundle.
 */
import { writeFile } from "node:fs/promises";
import { EXIT_CODES } from "@priyanshu-dev0104/rie-contracts";
import { aiContextPlugin } from "@priyanshu-dev0104/rie-plugin-ai-context";
import { runPlugins } from "@priyanshu-dev0104/rie-plugin-host";
import { parseTargetArgs, takeAllOptions, takeOption } from "./common.js";
import { printDiagnostics } from "./diagnostics.js";
import { openFreshStore } from "./fresh.js";

export async function runContextCommand(args: string[]): Promise<number> {
  const rest = [...args];
  const forText = takeOption(rest, "--for");
  const focus = takeAllOptions(rest, "--focus");
  const budget = takeOption(rest, "--budget");
  const depth = takeOption(rest, "--depth");
  const format = takeOption(rest, "--format");
  const outFile = takeOption(rest, "-o", "--out");
  const noScan = rest.includes("--no-scan");
  const debug = rest.includes("--debug");
  const { targetPath, asJson } = parseTargetArgs(rest.filter((a) => a !== "--no-scan"));

  const fresh = await openFreshStore(targetPath, { noScan, debug });
  try {
    const result = await runPlugins({
      store: fresh.store,
      cwd: targetPath,
      plugins: [aiContextPlugin],
      grants: ["readFiles"],
      pluginArgs: {
        "ai-context": {
          ...(forText !== undefined ? { for: forText } : {}),
          ...(focus.length > 0 ? { focus } : {}),
          ...(budget !== undefined ? { budget: Number(budget) } : {}),
          ...(depth !== undefined ? { depth: Number(depth) } : {}),
          ...(format !== undefined ? { format } : {}),
        },
      },
    });
    printDiagnostics(result.diagnostics, { debug });
    const output = result.outputs[0];
    if (!result.results["ai-context"]?.ok || output === undefined) {
      return EXIT_CODES.runtimeFailure;
    }
    if (asJson && format === undefined) {
      process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
      return EXIT_CODES.success;
    }
    const bundle = String(output.artifacts[0]?.content ?? "");
    if (outFile !== undefined) {
      await writeFile(outFile, bundle, "utf8");
      process.stderr.write(`context written to ${outFile}\n`);
    } else {
      process.stdout.write(bundle);
    }
    return EXIT_CODES.success;
  } finally {
    await fresh.close();
  }
}
