/**
 * Freshness metadata (F9): git HEAD is read offline from `.git`, and the store
 * meta round-trips scan time + commit without touching graph content.
 */
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteGraphStore } from "@ri-engine/rie-graph-store-sqlite";
import { afterEach, describe, expect, test } from "vitest";
import {
  freshnessLine,
  readFreshness,
  readGitHead,
  recordScanMeta,
} from "../src/commands/freshness.js";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "rie-fresh-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (dirs.length > 0) await rm(dirs.pop() as string, { recursive: true, force: true });
});

describe("readGitHead", () => {
  test("resolves a symbolic ref to a loose ref sha", async () => {
    const root = await tmp();
    await mkdir(join(root, ".git", "refs", "heads"), { recursive: true });
    await writeFile(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
    await writeFile(join(root, ".git", "refs", "heads", "main"), `${"a".repeat(40)}\n`);
    expect(await readGitHead(root)).toBe("a".repeat(40));
  });

  test("resolves a symbolic ref via packed-refs when no loose ref exists", async () => {
    const root = await tmp();
    await mkdir(join(root, ".git"), { recursive: true });
    await writeFile(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
    await writeFile(
      join(root, ".git", "packed-refs"),
      `# pack-refs with: peeled fully-peeled sorted\n${"b".repeat(40)} refs/heads/main\n`,
    );
    expect(await readGitHead(root)).toBe("b".repeat(40));
  });

  test("returns a detached HEAD sha directly", async () => {
    const root = await tmp();
    await mkdir(join(root, ".git"), { recursive: true });
    await writeFile(join(root, ".git", "HEAD"), `${"c".repeat(40)}\n`);
    expect(await readGitHead(root)).toBe("c".repeat(40));
  });

  test("returns undefined for a non-git tree", async () => {
    const root = await tmp();
    expect(await readGitHead(root)).toBeUndefined();
  });
});

describe("scan meta round-trip", () => {
  test("recordScanMeta stamps scanned_at and readFreshness reads it back", async () => {
    const root = await tmp();
    const store = new SqliteGraphStore();
    await store.open({ path: ":memory:" });
    try {
      await recordScanMeta(store, root); // no .git → commit omitted, time set
      const f = readFreshness(store);
      expect(f.scannedAt).toBeDefined();
      expect(f.commit).toBeUndefined();
      expect(freshnessLine(f)).toContain("graph built");
    } finally {
      await store.close();
    }
  });
});
