import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { runScan } from "../src/index.js";

describe("runScan", () => {
  test("an empty directory yields just the Repository node, hashable", async () => {
    // a genuinely empty dir — the checked-in "empty" fixture carries a .gitkeep
    const root = await mkdtemp(join(tmpdir(), "rie-empty-"));
    const cleanup = () => rm(root, { recursive: true, force: true });
    try {
      const { graph, report } = await runScan({ path: root });

      expect(report.command).toBe("scan");
      expect(report.ok).toBe(true);
      // M1: the Repository itself is an entity; an empty repo is a 1-node graph
      expect(report.graph.nodes).toBe(1);
      expect(report.graph.edges).toBe(0);
      expect(report.graph.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(report.files.discovered).toBe(0);
      expect(report.diagnostics).toEqual([]);
      expect(graph.nodes).toHaveLength(1);
      expect(graph.nodes[0]?.label).toBe("Repository");
      expect(graph.edges).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  test("a missing path is a non-fatal diagnostic, not a thrown error", async () => {
    const { report } = await runScan({ path: "/nonexistent/rie-scan-target-xyz" });
    expect(report.ok).toBe(false);
    expect(report.diagnostics).toHaveLength(1);
    expect(report.diagnostics[0]?.code).toBe("RIE1001");
  });
});
