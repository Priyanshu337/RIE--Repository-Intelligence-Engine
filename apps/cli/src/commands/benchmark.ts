/**
 * `rie benchmark [--for <q>] [path] [--json]` (field report I12): the
 * self-demonstrating pitch — measure the context bundle rie hands an AI
 * tool against naively dumping every parsed source file. Token counts are
 * the usual bytes/4 estimate and say so.
 */
import { EXIT_CODES } from "@ri-engine/rie-contracts";
import { aiContextPlugin } from "@ri-engine/rie-plugin-ai-context";
import { runPlugins } from "@ri-engine/rie-plugin-host";
import { parseTargetArgs, takeOption } from "./common.js";
import { printDiagnostics } from "./diagnostics.js";
import { openFreshStore } from "./fresh.js";

const estimateTokens = (bytes: number): number => Math.ceil(bytes / 4);
const nf = new Intl.NumberFormat("en-US");

export async function runBenchmarkCommand(args: string[]): Promise<number> {
  const rest = [...args];
  const forText = takeOption(rest, "--for");
  const noScan = rest.includes("--no-scan");
  const debug = rest.includes("--debug");
  const { targetPath, asJson } = parseTargetArgs(rest.filter((a) => a !== "--no-scan"));

  const fresh = await openFreshStore(targetPath, { noScan, debug, command: "benchmark" });
  try {
    // naive side: every source file an AI would otherwise be handed whole
    let naiveBytes = 0;
    let sourceFiles = 0;
    for await (const node of fresh.store.findNodes({ label: "File" })) {
      if (node.kind !== "source") continue;
      const size = node.props?.size;
      if (typeof size === "number") {
        naiveBytes += size;
        sourceFiles++;
      }
    }
    if (naiveBytes === 0) {
      process.stderr.write("rie benchmark: no parsed source files in the graph — run `rie scan` first.\n");
      return EXIT_CODES.runtimeFailure;
    }

    // default question: the graph's busiest symbol (deterministic)
    let question = forText;
    if (question === undefined) {
      const stats = fresh.store.stats();
      question = stats.topHubs[0]?.name ?? stats.topHubs[0]?.id ?? "main";
    }

    const result = await runPlugins({
      store: fresh.store,
      cwd: targetPath,
      plugins: [aiContextPlugin],
      grants: ["readFiles"],
      pluginArgs: { "ai-context": { for: question } },
    });
    printDiagnostics(result.diagnostics, { debug });
    const output = result.outputs[0];
    if (!result.results["ai-context"]?.ok || output === undefined) {
      return EXIT_CODES.runtimeFailure;
    }
    const bundleBytes = Buffer.byteLength(String(output.artifacts[0]?.content ?? ""), "utf8");

    const naiveTokens = estimateTokens(naiveBytes);
    const bundleTokens = estimateTokens(bundleBytes);
    const reductionPct = Math.round((1 - bundleTokens / naiveTokens) * 1000) / 10;

    if (asJson) {
      process.stdout.write(
        `${JSON.stringify({ question, sourceFiles, naiveTokens, bundleTokens, reductionPct }, null, 2)}\n`,
      );
      return EXIT_CODES.success;
    }
    process.stdout.write(
      `question: "${question}"\n` +
        `naive context (${nf.format(sourceFiles)} parsed files, est.):  ${nf.format(naiveTokens)} tokens\n` +
        `rie context bundle (est.):                    ${nf.format(bundleTokens)} tokens\n` +
        `reduction:                                    ${reductionPct}%\n`,
    );
    return EXIT_CODES.success;
  } finally {
    await fresh.close();
  }
}
