/**
 * Graph-consuming commands ensure freshness first (FR-cli-3,
 * docs/08-CLI/Lifecycle.md): an incremental scan is cheap (M2), so
 * `rie report`/`query`/`context`/`serve` always answer from the current
 * repository state — even on a fresh checkout with no prior scan.
 */
import { access } from "node:fs/promises";
import { join } from "node:path";
import { loadRieignore, runScan } from "@priyanshu-dev0104/rie-core";
import { SqliteGraphStore } from "@priyanshu-dev0104/rie-graph-store-sqlite";
import { ALL_LANGUAGES } from "../languages.js";
import { graphDbPath } from "./common.js";
import { loadConfig } from "./config-file.js";
import { formatDiagnostic, printDiagnostics } from "./diagnostics.js";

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
  opts?: { noScan?: boolean; debug?: boolean },
): Promise<FreshStore> {
  await access(targetPath); // never create .rie under a nonexistent target
  const store = new SqliteGraphStore();
  await store.open({ path: graphDbPath(targetPath) });

  let enable: string[] | undefined;
  let configExclude: string[] | undefined;
  let effectiveExclude: readonly string[] = [];

  const scan = async (errorsOnly: boolean): Promise<void> => {
    // runScan re-reads .rieignore itself; this read only refreshes the
    // watcher's event filter (spec: re-call after each rescan)
    const rieignore = await loadRieignore(targetPath);
    effectiveExclude = [...(configExclude ?? []), ...rieignore.patterns];
    const enabledLanguages = enable;
    const { report } = await runScan({
      path: targetPath,
      languages: enabledLanguages
        ? ALL_LANGUAGES.filter((l) => enabledLanguages.includes(l.id))
        : ALL_LANGUAGES,
      ...(configExclude !== undefined ? { exclude: configExclude } : {}),
      store,
      cacheDir: join(targetPath, ".rie", "cache"),
    });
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
    close: () => store.close(),
  };
}
