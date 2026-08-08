/**
 * `rie scan [path]` (docs/08-CLI/Commands.md). Composes the real pipeline:
 * SQLite store + TypeScript/JavaScript languages injected into @ri-engine/rie-core
 * (the composition-root pattern, ModuleBoundaries.md). Incremental by
 * default via the .rie/cache facts cache (ADR-009); remaining flags
 * (--include/--exclude, --concurrency) land with the Phase 2 polish.
 */
import { access } from "node:fs/promises";
import { join } from "node:path";
import { EXIT_CODES } from "@ri-engine/rie-contracts";
import { acquireRieLock, runScan } from "@ri-engine/rie-core";
import { SqliteGraphStore } from "@ri-engine/rie-graph-store-sqlite";
import { ALL_LANGUAGES } from "../languages.js";
import { backupBeforeDestructiveOpen, graphDbPath, parseTargetArgs, takeOption } from "./common.js";
import { loadConfig } from "./config-file.js";
import { formatDiagnostic, printDiagnostics } from "./diagnostics.js";
import { recordScanMeta } from "./freshness.js";

const SCAN_HELP = `Usage: rie scan [path] [options]

Scans a repository, builds its knowledge graph, and persists it to .rie/graph.db.
Incremental by default: unchanged files reuse cached analysis from .rie/cache.

Options:
  --force          Cold rebuild (ignore the cache, still refresh it)
  --no-cache       Don't read or write the cache
  --json           Print the RunReport as JSON
  --stats          Print graph stats after scanning
  --debug          Print every diagnostic verbatim (no grouping/suppression)
  --fail-on <sev>  Exit 3 when diagnostics at/above <sev> exist (warning|error)
  -C, --cwd <dir>  Run in <dir>
  --help           Print this help
`;

export async function runScanCommand(args: string[]): Promise<number> {
  if (args.includes("--help")) {
    process.stdout.write(SCAN_HELP);
    return EXIT_CODES.success;
  }

  const showStats = args.includes("--stats");
  const rest = [...args];
  const failOn = takeOption(rest, "--fail-on");
  const force = rest.includes("--force");
  const noCache = rest.includes("--no-cache");
  const debug = rest.includes("--debug");
  const { targetPath, asJson } = parseTargetArgs(rest);

  // config file: validated, fail-fast (RIE2xxx → usage error)
  const loaded = await loadConfig(targetPath);
  for (const diagnostic of loaded.diagnostics) {
    process.stderr.write(`${formatDiagnostic(diagnostic)}\n`);
  }
  if (loaded.diagnostics.some((d) => d.severity === "error")) return EXIT_CODES.usageError;
  const enable = loaded.config.languages?.enable;
  const languages = enable ? ALL_LANGUAGES.filter((l) => enable.includes(l.id)) : ALL_LANGUAGES;
  const exclude = loaded.config.discovery?.exclude;
  const respectGitignore = loaded.config.discovery?.respectGitignore;

  // only persist when the target exists — opening the store would otherwise
  // create the missing directory as a side effect
  let store: SqliteGraphStore | undefined;
  let releaseLock: (() => Promise<void>) | undefined;
  let targetExists = true;
  try {
    await access(targetPath);
  } catch {
    targetExists = false; // runScan reports RIE1001
  }
  if (targetExists) {
    // single-writer guard (field report I8) — RieLockError surfaces friendly
    releaseLock = await acquireRieLock(join(targetPath, ".rie"), "scan");
    await backupBeforeDestructiveOpen(targetPath); // I15: schema rebuilds drop data
    store = new SqliteGraphStore();
    await store.open({ path: graphDbPath(targetPath) });
  }

  try {
    const { report } = await runScan({
      path: targetPath,
      languages,
      ...(exclude !== undefined ? { exclude } : {}),
      ...(respectGitignore !== undefined ? { respectGitignore } : {}),
      ...(store !== undefined ? { store } : {}),
      ...(store !== undefined && !noCache ? { cacheDir: join(targetPath, ".rie", "cache") } : {}),
      ...(force ? { force: true } : {}),
    });

    if (store !== undefined && report.ok) {
      await recordScanMeta(store, targetPath); // F9 freshness stamp
    }

    if (asJson) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      const status = report.ok ? "ok" : "failed";
      process.stdout.write(
        `rie scan: ${status} — ${report.graph.nodes} nodes, ${report.graph.edges} edges ` +
          `(${report.files.discovered} files, ${report.files.parsed} parsed) (${targetPath})\n`,
      );
      if (report.prunedFiles > 0) {
        process.stdout.write(
          `  pruned ${report.prunedNodes.toLocaleString("en-US")} nodes across ` +
            `${report.prunedFiles.toLocaleString("en-US")} files (deleted or newly ignored)\n`,
        );
      }
      if (showStats) {
        process.stdout.write(`  hash: ${report.graph.hash}\n`);
        process.stdout.write(`  graph: ${graphDbPath(targetPath)}\n`);
      }
      printDiagnostics(report.diagnostics, {
        debug,
        incremental: report.incremental,
        ...(report.files.reanalyzed !== undefined ? { reanalyzed: report.files.reanalyzed } : {}),
      });
    }

    if (!report.ok) return EXIT_CODES.runtimeFailure;
    if (failOn === "warning" || failOn === "error") {
      const gate = failOn === "warning" ? ["warning", "error"] : ["error"];
      if (report.diagnostics.some((d) => gate.includes(d.severity))) {
        process.stderr.write(`rie scan: failing on ${failOn}-severity diagnostics (--fail-on)
`);
        return EXIT_CODES.failOnDiagnostics;
      }
    }
    return EXIT_CODES.success;
  } finally {
    await store?.close();
    await releaseLock?.();
  }
}
