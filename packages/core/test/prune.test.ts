/**
 * Prune on rescan (field report I6): files a new ignore rule excludes — or
 * that vanished from disk — get their nodes deleted from the persisted store
 * on the next scan, and the RunReport says how much was pruned.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteGraphStore } from "@ri-engine/rie-graph-store-sqlite";
import { defaultLanguages } from "@ri-engine/rie-lang-typescript";
import { afterEach, describe, expect, it } from "vitest";
import { runScan } from "../src/index.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function makeRepo(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "rie-prune-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "keep.ts"), "export const keep = 1;\n");
  writeFileSync(join(dir, "junk.ts"), "export const junk = 2;\n");
  return dir;
}

describe("prune on rescan (field report I6)", () => {
  it("removes persisted nodes for files a new ignore rule excludes and reports counts", async () => {
    const dir = await makeRepo();
    const store = new SqliteGraphStore();
    await store.open({ path: join(dir, ".rie", "graph.db") });
    cleanups.push(() => store.close());

    const first = await runScan({ path: dir, languages: defaultLanguages, store });
    expect(first.report.prunedFiles).toBe(0);
    expect(first.report.prunedNodes).toBe(0);

    writeFileSync(join(dir, ".rieignore"), "junk.ts\n");
    const second = await runScan({ path: dir, languages: defaultLanguages, store });
    expect(second.report.prunedFiles).toBe(1);
    expect(second.report.prunedNodes).toBeGreaterThan(0);

    expect(await store.getNode("file:junk.ts")).toBeUndefined();
    expect(await store.getNode("file:keep.ts")).toBeDefined();
  });

  it("counts deleted-from-disk files as pruned too", async () => {
    const dir = await makeRepo();
    const store = new SqliteGraphStore();
    await store.open({ path: join(dir, ".rie", "graph.db") });
    cleanups.push(() => store.close());

    await runScan({ path: dir, languages: defaultLanguages, store });
    await rm(join(dir, "junk.ts"));
    const second = await runScan({ path: dir, languages: defaultLanguages, store });
    expect(second.report.prunedFiles).toBe(1);
    expect(await store.getNode("file:junk.ts")).toBeUndefined();
  });
});
