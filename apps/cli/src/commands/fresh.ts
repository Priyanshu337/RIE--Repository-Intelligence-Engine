/**
 * Graph-consuming commands ensure freshness first (FR-cli-3,
 * docs/08-CLI/Lifecycle.md): an incremental scan is cheap (M2), so
 * `rie report`/`query`/`context`/`serve` always answer from the current
 * repository state — even on a fresh checkout with no prior scan.
 */
import { access } from "node:fs/promises";
import { join } from "node:path";
import { acquireRieLock, runScan } from "@ri-engine/rie-core";
import { SqliteGraphStore } from "@ri-engine/rie-graph-store-sqlite";
import { ALL_LANGUAGES } from "../languages.js";
import { backupBeforeDestructiveOpen, graphDbPath } from "./common.js";
import { loadConfig } from "./config-file.js";
import { formatDiagnostic, printDiagnostics } from "./diagnostics.js";
import { recordScanMeta } from "./freshness.js";

export interface FreshStore {
  store: SqliteGraphStore;
  /** current merged excludes (config ∪ .rieignore) for the watch filter */
  exclude(): readonly string[];
  /** re-run the same incremental scan (watch mode); errors-only diagnostics */
  rescan(): Promise<void>;
  close(): Promise<void>;
}

export async function openFreshStore(
  targetPath: string,
  opts?: { noScan?: boolean; debug?: boolean; command?: string },
): Promise<FreshStore> {
  await access(targetPath); // never create .rie under a nonexistent target
  // single-writer guard (field report I8): freshness scans write the graph,
  // so the whole store session holds the lock; --no-scan reads don't write
  const release =
    opts?.noScan === true
      ? undefined
      : await acquireRieLock(join(targetPath, ".rie"), opts?.command ?? "rie");
  if (opts?.noScan !== true) {
    await backupBeforeDestructiveOpen(targetPath); // I15: schema rebuilds drop data
  }
  const store = new SqliteGraphStore();
  await store.open({ path: graphDbPath(targetPath) });

  let enable: string[] | undefined;
  let configExclude: string[] | undefined;
  let effectiveExclude: readonly string[] = [];

  const scan = async (errorsOnly: boolean): Promise<void> => {
    const enabledLanguages = enable;
    const { report, effectiveExclude: applied } = await runScan({
      path: targetPath,
      languages: enabledLanguages
        ? ALL_LANGUAGES.filter((l) => enabledLanguages.includes(l.id))
        : ALL_LANGUAGES,
      ...(configExclude !== undefined ? { exclude: configExclude } : {}),
      store,
      cacheDir: join(targetPath, ".rie", "cache"),
    });
    // the scan's own merged excludes (.rieignore ∪ config ∪ .gitignore)
    // refresh the watcher's event filter (spec: re-call after each rescan)
    effectiveExclude = applied;
    await recordScanMeta(store, targetPath); // F9 freshness stamp
    printDiagnostics(report.diagnostics, {
      errorsOnly,
      debug: opts?.debug ?? false,
      incremental: report.incremental,
      ...(report.files.reanalyzed !== undefined ? { reanalyzed: report.files.reanalyzed } : {}),
    });
  };

  if (opts?.noScan !== true) {
    // graph-consuming commands warn on config errors and continue with defaults
    const loaded = await loadConfig(targetPath);
    for (const diagnostic of loaded.diagnostics) {
      process.stderr.write(`${formatDiagnostic(diagnostic)}\n`);
    }
    enable = loaded.config.languages?.enable;
    configExclude = loaded.config.discovery?.exclude;
    await scan(false);
  }

  return {
    store,
    exclude: () => effectiveExclude,
    rescan: () => scan(true),
    close: async () => {
      await store.close();
      await release?.();
    },
  };
}
