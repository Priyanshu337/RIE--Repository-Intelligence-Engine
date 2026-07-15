/**
 * Graph backups before destructive operations (field report I15): cheap
 * insurance — copy graph.db into .rie/backups/<timestamp>/ and keep the
 * last N. Called only when a scan will drop data (schema-version rebuild,
 * explicit full rebuild), never on ordinary incremental rescans.
 */
import { copyFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const DEFAULT_KEEP = 3;

/** ISO-ish stamp safe for directory names; lexicographic == chronological */
function timestamp(now: Date): string {
  return now.toISOString().slice(0, 19).replaceAll(":", "-");
}

export async function backupGraph(
  rieDir: string,
  opts: { keep?: number; now?: Date } = {},
): Promise<string | null> {
  const dbPath = join(rieDir, "graph.db");
  try {
    await stat(dbPath);
  } catch {
    return null; // nothing to back up
  }
  const backupsDir = join(rieDir, "backups");
  const dir = join(backupsDir, timestamp(opts.now ?? new Date()));
  await mkdir(dir, { recursive: true });
  const target = join(dir, "graph.db");
  await copyFile(dbPath, target);

  // prune oldest beyond `keep` (dir names sort chronologically)
  const keep = opts.keep ?? DEFAULT_KEEP;
  const entries = (await readdir(backupsDir, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  for (const name of entries.slice(0, Math.max(0, entries.length - keep))) {
    await rm(join(backupsDir, name), { recursive: true, force: true });
  }
  return target;
}
