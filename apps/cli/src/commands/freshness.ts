/**
 * Freshness metadata (field report F9): a graph read should never be
 * indistinguishable from a fresh one. After each scan we stamp the store's
 * `meta` table with when it was built and the repo's git HEAD; graph-consuming
 * commands surface it and warn when a `--no-scan` read has drifted from HEAD.
 *
 * All of this lives in `meta` — never in node/edge content — so it cannot
 * affect the graph hash or the determinism guarantee. Git HEAD is read
 * offline from the `.git` directory (no subprocess, no network).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { SqliteGraphStore } from "@ri-engine/rie-graph-store-sqlite";

export const META_SCANNED_AT = "scanned_at";
export const META_HEAD_COMMIT = "head_commit";

/**
 * The current git HEAD sha, read straight from `.git` — resolves a symbolic
 * ref (`ref: refs/heads/main`), a loose ref, or packed-refs; returns undefined
 * for a detached-but-unreadable state or a non-git tree. Best-effort by design.
 */
export async function readGitHead(root: string): Promise<string | undefined> {
  try {
    const head = (await readFile(join(root, ".git", "HEAD"), "utf8")).trim();
    const symbolic = /^ref:\s*(.+)$/.exec(head);
    if (!symbolic) {
      // detached HEAD — the file already holds the sha
      return /^[0-9a-f]{7,40}$/i.test(head) ? head : undefined;
    }
    const ref = symbolic[1] as string;
    try {
      const loose = (await readFile(join(root, ".git", ref), "utf8")).trim();
      if (loose !== "") return loose;
    } catch {
      // fall through to packed-refs
    }
    const packed = await readFile(join(root, ".git", "packed-refs"), "utf8");
    for (const line of packed.split("\n")) {
      if (line.startsWith("#") || line.trim() === "") continue;
      const [sha, name] = line.split(" ");
      if (name === ref && sha) return sha;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Stamp the store with scan time + HEAD after a successful scan. */
export async function recordScanMeta(store: SqliteGraphStore, targetPath: string): Promise<void> {
  store.setMeta(META_SCANNED_AT, new Date().toISOString());
  const head = await readGitHead(targetPath);
  if (head !== undefined) store.setMeta(META_HEAD_COMMIT, head);
}

export interface Freshness {
  scannedAt?: string;
  commit?: string;
}

/** Read the freshness metadata back for display. */
export function readFreshness(store: SqliteGraphStore): Freshness {
  const scannedAt = store.getMeta(META_SCANNED_AT);
  const commit = store.getMeta(META_HEAD_COMMIT);
  return {
    ...(scannedAt !== undefined ? { scannedAt } : {}),
    ...(commit !== undefined ? { commit } : {}),
  };
}

/** Human one-liner, e.g. "graph built 2026-08-09T… @ a1b2c3d". */
export function freshnessLine(f: Freshness): string {
  const when = f.scannedAt ?? "unknown time";
  const at = f.commit !== undefined ? ` @ ${f.commit.slice(0, 7)}` : "";
  return `graph built ${when}${at}`;
}
