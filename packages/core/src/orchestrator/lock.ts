/**
 * Single-writer lock on the .rie directory (field report I8): two concurrent
 * writers on one graph.db double machine load and can interleave deltas.
 * A pid-stamped lockfile turns that into a friendly one-line refusal.
 * Creation is atomic (`wx`); a lock whose pid is gone (or unreadable) is
 * stale and stolen. `rie doctor` reads the same file format.
 */
import { mkdirSync, rmSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export class RieLockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RieLockError";
  }
}

interface LockRecord {
  pid: number;
  command: string;
  startedAt: string;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function ageSeconds(startedAt: string): number {
  const started = Date.parse(startedAt);
  return Number.isFinite(started) ? Math.max(0, Math.round((Date.now() - started) / 1000)) : 0;
}

/**
 * Acquire `<rieDir>/lock`; returns an async release. Throws RieLockError
 * with a human-readable message when a live process holds it.
 */
export async function acquireRieLock(
  rieDir: string,
  command: string,
): Promise<() => Promise<void>> {
  mkdirSync(rieDir, { recursive: true });
  const lockPath = join(rieDir, "lock");
  const record: LockRecord = {
    pid: process.pid,
    command,
    startedAt: new Date().toISOString(),
  };

  const tryWrite = async (steal: boolean): Promise<boolean> => {
    try {
      await writeFile(lockPath, JSON.stringify(record), { flag: steal ? "w" : "wx" });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    }
  };

  if (!(await tryWrite(false))) {
    let holder: Partial<LockRecord> = {};
    try {
      holder = JSON.parse(await readFile(lockPath, "utf8")) as Partial<LockRecord>;
    } catch {
      // unreadable → stale
    }
    if (typeof holder.pid === "number" && pidAlive(holder.pid)) {
      const age = holder.startedAt !== undefined ? `, started ${ageSeconds(holder.startedAt)}s ago` : "";
      throw new RieLockError(
        `another rie process (pid ${holder.pid}, ${holder.command ?? "unknown"}${age}) is using this graph`,
      );
    }
    await tryWrite(true); // stale or unreadable — steal
  }

  let released = false;
  const release = async (): Promise<void> => {
    if (released) return;
    released = true;
    await rm(lockPath, { force: true });
  };
  // best-effort cleanup if the process dies without releasing
  process.once("exit", () => {
    if (!released) {
      released = true;
      try {
        rmSync(lockPath, { force: true });
      } catch {
        // exit handler must never throw
      }
    }
  });
  return release;
}
