/**
 * `rie serve --mcp [path]` (ADR-012): freshness-ensured MCP stdio server
 * over the persisted graph. Watch mode is ON by default (spec 2026-07-11):
 * debounced incremental rescans keep the shared store live; --no-watch
 * disables, --no-scan implies it (opting out of freshness opts out of
 * live refresh too).
 */
import { EXIT_CODES } from "@priyanshu-dev0104/rie-contracts";
import { rieignoreSearchDirs } from "@priyanshu-dev0104/rie-core";
import { serveMcp } from "../mcp/server.js";
import { startWatcher } from "../mcp/watcher.js";
import { parseTargetArgs, takeOption } from "./common.js";
import { openFreshStore } from "./fresh.js";

const DEFAULT_DEBOUNCE_MS = 300;

export async function runServeCommand(args: string[], engineVersion: string): Promise<number> {
  const argv = [...args]; // takeOption mutates
  if (!argv.includes("--mcp")) {
    process.stderr.write("rie serve: only --mcp is supported (ADR-012; HTTP is deferred)\n");
    return EXIT_CODES.usageError;
  }
  const noScan = argv.includes("--no-scan");
  const noWatch = argv.includes("--no-watch");
  const debug = argv.includes("--debug");
  const debounceRaw = takeOption(argv, "--debounce");
  const debounceMs = debounceRaw === undefined ? DEFAULT_DEBOUNCE_MS : Number(debounceRaw);
  if (!Number.isFinite(debounceMs) || debounceMs < 0) {
    process.stderr.write("rie serve: --debounce expects a non-negative number of milliseconds\n");
    return EXIT_CODES.usageError;
  }
  const { targetPath } = parseTargetArgs(
    argv.filter((a) => a !== "--mcp" && a !== "--no-scan" && a !== "--no-watch"),
  );

  const fresh = await openFreshStore(targetPath, { noScan, debug });
  const watcher =
    noScan || noWatch
      ? undefined
      : startWatcher({
          root: targetPath,
          debounceMs,
          getExclude: () => fresh.exclude(),
          rescan: () => fresh.rescan(),
          // index 0 is the root itself — already covered by the recursive watch
          ancestorRieignoreDirs: (await rieignoreSearchDirs(targetPath)).slice(1),
        });

  const shutdown = (): void => {
    void (async () => {
      await watcher?.close();
      await fresh.close();
      process.exit(0);
    })();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  try {
    await serveMcp(fresh.store, engineVersion);
    return EXIT_CODES.success;
  } finally {
    await watcher?.close();
    await fresh.close();
  }
}
