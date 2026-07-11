/**
 * Graph-consuming commands ensure freshness first (FR-cli-3,
 * docs/08-CLI/Lifecycle.md): an incremental scan is cheap (M2), so
 * `rie report`/`query`/`context`/`serve` always answer from the current
 * repository state — even on a fresh checkout with no prior scan.
 */
import { access } from "node:fs/promises";
import { join } from "node:path";
import { runScan } from "@rie/core";
import { SqliteGraphStore } from "@rie/graph-store-sqlite";
import { ALL_LANGUAGES } from "../languages.js";
import { graphDbPath } from "./common.js";
import { loadConfig } from "./config-file.js";

export interface FreshStore {
  store: SqliteGraphStore;
  close(): Promise<void>;
}

export async function openFreshStore(
  targetPath: string,
  opts?: { noScan?: boolean },
): Promise<FreshStore> {
  await access(targetPath); // never create .rie under a nonexistent target
  const store = new SqliteGraphStore();
  await store.open({ path: graphDbPath(targetPath) });
  if (opts?.noScan !== true) {
    // graph-consuming commands warn on config errors and continue with defaults
    const loaded = await loadConfig(targetPath);
    for (const diagnostic of loaded.diagnostics) {
      process.stderr.write(`${diagnostic.severity}: [${diagnostic.code}] ${diagnostic.message}\n`);
    }
    const enable = loaded.config.languages?.enable;
    const exclude = loaded.config.discovery?.exclude;
    const { report } = await runScan({
      path: targetPath,
      languages: enable ? ALL_LANGUAGES.filter((l) => enable.includes(l.id)) : ALL_LANGUAGES,
      ...(exclude !== undefined ? { exclude } : {}),
      store,
      cacheDir: join(targetPath, ".rie", "cache"),
    });
    for (const diagnostic of report.diagnostics) {
      process.stderr.write(`${diagnostic.severity}: [${diagnostic.code}] ${diagnostic.message}\n`);
    }
  }
  return {
    store,
    close: () => store.close(),
  };
}
