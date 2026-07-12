/**
 * report/v1 (docs/07-Plugins/ReportPlugin.md): a fully deterministic,
 * golden-file-tested repository summary — zero LLM/network/clock inputs.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runScan } from "@priyanshu-dev0104/rie-core";
import { SqliteGraphStore } from "@priyanshu-dev0104/rie-graph-store-sqlite";
import { defaultLanguages } from "@priyanshu-dev0104/rie-lang-typescript";
import { runPlugins } from "@priyanshu-dev0104/rie-plugin-host";
import { expectGoldenMatch, loadFixture } from "@priyanshu-dev0104/rie-testkit";
import { afterEach, describe, expect, test } from "vitest";
import { reportPlugin } from "../src/index.js";

const GOLDEN_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "fixtures",
  "goldens",
);

describe("report plugin", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.();
  });

  async function scannedStore(path: string) {
    const store = new SqliteGraphStore();
    await store.open({ path: ":memory:" });
    cleanups.push(() => store.close());
    await runScan({ path, languages: defaultLanguages, store });
    return store;
  }

  test("produces the golden report for ts-small, deterministically", async () => {
    const fixture = await loadFixture("ts-small");
    cleanups.push(() => fixture.cleanup());
    const store = await scannedStore(fixture.root);

    const first = await runPlugins({ store, cwd: fixture.root, plugins: [reportPlugin] });
    const second = await runPlugins({ store, cwd: fixture.root, plugins: [reportPlugin] });

    expect(first.results.report?.ok).toBe(true);
    const output = first.outputs[0];
    expect(output?.schemaId).toBe("report/v1");
    expect(output?.deterministic).toBe(true);

    const markdown = String(output?.artifacts[0]?.content);
    expect(String(second.outputs[0]?.artifacts[0]?.content)).toBe(markdown);

    for (const section of [
      "## Overview",
      "## Top hubs",
      "## Module clusters",
      "## Entry points",
      "## Unresolved hotspots",
      "## Suggested next steps",
    ]) {
      expect(markdown).toContain(section);
    }
    // suggestions must be runnable commands templated from the graph
    expect(markdown).toMatch(/rie query 'callers of .+ depth 2'/);

    expectGoldenMatch(markdown, "ts-small", "report", { dir: GOLDEN_DIR });
  });

  test("an empty repository still yields a valid report", async () => {
    const root = await mkdtemp(join(tmpdir(), "rie-report-empty-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const store = await scannedStore(root);

    const result = await runPlugins({ store, cwd: root, plugins: [reportPlugin] });
    expect(result.results.report?.ok).toBe(true);
    const markdown = String(result.outputs[0]?.artifacts[0]?.content);
    expect(markdown).toContain("## Overview");
    expect(markdown).toContain("1 nodes");
  });
});
