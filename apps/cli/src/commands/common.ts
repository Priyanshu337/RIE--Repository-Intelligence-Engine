/**
 * Shared argument helpers for the hand-rolled M1 command surface — replaced
 * wholesale when a real parser lands with the Phase 3 commands.
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { GRAPH_SCHEMA_VERSION } from "@ri-engine/rie-contracts";
import { backupGraph } from "@ri-engine/rie-core";
import { openDatabase } from "@ri-engine/rie-graph-store-sqlite";

export interface TargetArgs {
  targetPath: string;
  asJson: boolean;
}

/** Resolves `[path]` + `-C/--cwd` + `--json` the same way for every command. */
export function parseTargetArgs(args: string[]): TargetArgs {
  const asJson = args.includes("--json");

  let cwdOverride: string | undefined;
  const cwdFlagIndex = args.findIndex((arg) => arg === "-C" || arg === "--cwd");
  if (cwdFlagIndex !== -1) {
    cwdOverride = args[cwdFlagIndex + 1];
  }

  const positional = args.filter((arg, i) => {
    if (arg.startsWith("-")) return false;
    if (i > 0 && (args[i - 1] === "-C" || args[i - 1] === "--cwd")) return false;
    return true;
  });

  return {
    targetPath: resolve(cwdOverride ?? process.cwd(), positional[0] ?? "."),
    asJson,
  };
}

/** The persisted graph location for a repository (docs/08-CLI/Configuration.md §.rie). */
export function graphDbPath(targetPath: string): string {
  return join(targetPath, ".rie", "graph.db");
}

/** removes `--name <value>` from args (mutating) and returns the value */
export function takeOption(args: string[], ...names: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (names.includes(args[i] as string)) {
      const value = args[i + 1];
      args.splice(i, 2);
      return value;
    }
  }
  return undefined;
}

/** removes every `--name <value>` occurrence (mutating), returning all values */
export function takeAllOptions(args: string[], ...names: string[]): string[] {
  const values: string[] = [];
  for (;;) {
    const value = takeOption(args, ...names);
    if (value === undefined) return values;
    values.push(value);
  }
}

/**
 * Back up the graph before a destructive open (field report I15): opening a
 * store whose on-disk schema version differs triggers a drop-and-rebuild, so
 * the old graph.db is copied to .rie/backups/<timestamp>/ first (keep 3).
 * Returns the backup path when one was taken.
 */
export async function backupBeforeDestructiveOpen(targetPath: string): Promise<string | null> {
  const dbPath = graphDbPath(targetPath);
  if (!existsSync(dbPath)) return null;
  let onDisk: string | undefined;
  try {
    const db = openDatabase(dbPath, { readonly: true });
    const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as
      | { value: string }
      | undefined;
    db.close();
    onDisk = row?.value;
  } catch {
    onDisk = undefined; // unreadable db counts as destructive-open territory
  }
  if (onDisk === GRAPH_SCHEMA_VERSION) return null;
  const backup = await backupGraph(join(targetPath, ".rie"));
  if (backup !== null) {
    process.stderr.write(`schema change detected — backed up graph to ${backup}\n`);
  }
  return backup;
}
