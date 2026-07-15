/**
 * `rie report [path] [-o <file>] [--json]` (docs/07-Plugins/ReportPlugin.md):
 * the deterministic repository summary, freshness-ensured.
 */
import { writeFile } from "node:fs/promises";
import { EXIT_CODES } from "@ri-engine/rie-contracts";
import { runPlugins } from "@ri-engine/rie-plugin-host";
import { reportPlugin } from "@ri-engine/rie-plugin-report";
import { parseTargetArgs, takeOption } from "./common.js";
import { printDiagnostics } from "./diagnostics.js";
import { openFreshStore } from "./fresh.js";

export async function runReportCommand(args: string[]): Promise<number> {
  const rest = [...args];
  const outFile = takeOption(rest, "-o", "--out");
  const noScan = rest.includes("--no-scan");
  const debug = rest.includes("--debug");
  const html = rest.includes("--html");
  const { targetPath, asJson } = parseTargetArgs(
    rest.filter((a) => a !== "--no-scan" && a !== "--html"),
  );

  const fresh = await openFreshStore(targetPath, { noScan, debug, command: "report" });
  try {
    const result = await runPlugins({
      store: fresh.store,
      cwd: targetPath,
      plugins: [reportPlugin],
      ...(html ? { pluginArgs: { report: { html: true } } } : {}),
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
    if (html) {
      // --html writes the page (default rie-report.html); markdown still prints
      const htmlContent = String(
        output.artifacts.find((a) => a.path === "report.html")?.content ?? "",
      );
      const htmlPath = outFile ?? "rie-report.html";
      await writeFile(htmlPath, htmlContent, "utf8");
      process.stderr.write(`report written to ${htmlPath}\n`);
      if (outFile === undefined) process.stdout.write(markdown);
    } else if (outFile !== undefined) {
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
