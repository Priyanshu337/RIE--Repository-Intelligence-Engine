/**
 * `rie report [path] [-o <file>] [--json]` (docs/07-Plugins/ReportPlugin.md):
 * the deterministic repository summary, freshness-ensured.
 */
import { writeFile } from "node:fs/promises";
import { EXIT_CODES } from "@priyanshu-dev0104/rie-contracts";
import { runPlugins } from "@priyanshu-dev0104/rie-plugin-host";
import { reportPlugin } from "@priyanshu-dev0104/rie-plugin-report";
import { parseTargetArgs, takeOption } from "./common.js";
import { printDiagnostics } from "./diagnostics.js";
import { openFreshStore } from "./fresh.js";

export async function runReportCommand(args: string[]): Promise<number> {
  const rest = [...args];
  const outFile = takeOption(rest, "-o", "--out");
  const noScan = rest.includes("--no-scan");
  const debug = rest.includes("--debug");
  const { targetPath, asJson } = parseTargetArgs(rest.filter((a) => a !== "--no-scan"));

  const fresh = await openFreshStore(targetPath, { noScan, debug });
  try {
    const result = await runPlugins({
      store: fresh.store,
      cwd: targetPath,
      plugins: [reportPlugin],
    });
    printDiagnostics(result.diagnostics, { debug });
    const output = result.outputs[0];
    if (!result.results.report?.ok || output === undefined) {
      return EXIT_CODES.runtimeFailure;
    }
    if (asJson) {
      process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
      return EXIT_CODES.success;
    }
    const markdown = String(output.artifacts[0]?.content ?? "");
    if (outFile !== undefined) {
      await writeFile(outFile, markdown, "utf8");
      process.stderr.write(`report written to ${outFile}\n`);
    } else {
      process.stdout.write(markdown);
    }
    return EXIT_CODES.success;
  } finally {
    await fresh.close();
  }
}
