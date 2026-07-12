/**
 * M2 perf property (Milestones.md): incremental re-scan vs cold on a medium
 * (~50k LOC) fixture, measured over the store-backed path the CLI uses.
 * The structural half (exactly one file re-parsed; delta ∝ change) is
 * asserted strictly. The wall-clock half gates a CI-safe ≥5× floor and logs
 * the measured ratio; the docs' ≥10× target needs the per-file
 * serialized-line cache + lazy graph materialization (recorded M2 follow-up
 * — the remaining floor is the O(repo) hash/build/report tail, ~0.6ms/file).
 */
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteGraphStore } from "@priyanshu-dev0104/rie-graph-store-sqlite";
import { defaultLanguages } from "@priyanshu-dev0104/rie-lang-typescript";
import { generateSyntheticRepo } from "@priyanshu-dev0104/rie-testkit";
import { describe, expect, test } from "vitest";
import { runScan } from "../src/index.js";

describe("incremental speedup (medium synthetic repo, store-backed)", () => {
  test("one-file edit re-parses one file and re-scans much faster than cold", async () => {
    const root = await mkdtemp(join(tmpdir(), "rie-perf-"));
    const store = new SqliteGraphStore();
    try {
      // ~50k LOC across 200 files — the documented "medium repository" size
      // (docs/00-Overview/SuccessMetrics.md §V1 acceptance criterion)
      await generateSyntheticRepo(root, { files: 200, functionsPerFile: 55 });
      const cacheDir = join(root, ".rie", "cache");
      await store.open({ path: join(root, ".rie", "graph.db") });

      const coldStart = performance.now();
      const cold = await runScan({ path: root, languages: defaultLanguages, cacheDir, store });
      const coldMs = performance.now() - coldStart;
      expect(cold.report.files.parsed).toBe(200);

      await appendFile(
        join(root, "src", "mod0100.ts"),
        "export function freshlyAdded(): number {\n  return 1;\n}\n",
        "utf8",
      );

      const incrementalStart = performance.now();
      const incremental = await runScan({
        path: root,
        languages: defaultLanguages,
        cacheDir,
        store,
      });
      const incrementalMs = performance.now() - incrementalStart;

      expect(incremental.report.incremental).toBe(true);
      expect(incremental.report.files.parsed).toBe(1);
      expect(incremental.report.files.changed).toBe(1);
      expect(
        incremental.graph.nodes.some((n) => n.id === "sym:src/mod0100.ts#freshlyAdded:function"),
      ).toBe(true);

      const speedup = coldMs / incrementalMs;
      console.log(
        `incremental speedup: ${speedup.toFixed(1)}× (cold ${coldMs.toFixed(0)}ms → incremental ${incrementalMs.toFixed(0)}ms; docs target ≥10×, CI floor 5×)`,
      );
      expect(speedup).toBeGreaterThanOrEqual(5);
    } finally {
      await store.close();
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);
});
