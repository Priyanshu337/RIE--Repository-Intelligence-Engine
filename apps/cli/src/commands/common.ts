/**
 * Shared argument helpers for the hand-rolled M1 command surface — replaced
 * wholesale when a real parser lands with the Phase 3 commands.
 */
import { join, resolve } from "node:path";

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
