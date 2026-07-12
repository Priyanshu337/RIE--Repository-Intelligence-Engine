/**
 * E2E: invokes the built `rie` binary (docs/09-Implementation/TestingStrategy.md
 * "E2E / CLI tests"), not the TS source, so it also catches build/packaging
 * mistakes the unit tests in @priyanshu-dev0104/rie-core can't see.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { loadFixture } from "@priyanshu-dev0104/rie-testkit";
import { describe, expect, test } from "vitest";

const execFileAsync = promisify(execFile);
const cliEntry = fileURLToPath(new URL("../dist/src/index.js", import.meta.url));

describe("rie (CLI)", () => {
  test("scan on ts-small builds the real graph and persists .rie/graph.db", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      const { stdout } = await execFileAsync("node", [cliEntry, "scan", fixture.root, "--json"]);
      const report = JSON.parse(stdout);
      expect(report.command).toBe("scan");
      expect(report.ok).toBe(true);
      expect(report.graph.nodes).toBe(77);
      expect(report.graph.edges).toBe(143);
      expect(report.files.discovered).toBe(17);
      expect(report.files.parsed).toBe(13);
      expect(existsSync(join(fixture.root, ".rie", "graph.db"))).toBe(true);
    } finally {
      await fixture.cleanup();
    }
  });

  test("a second scan is incremental; --force and --no-cache stay cold", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      await execFileAsync("node", [cliEntry, "scan", fixture.root]);

      const { stdout: second } = await execFileAsync("node", [
        cliEntry,
        "scan",
        fixture.root,
        "--json",
      ]);
      const secondReport = JSON.parse(second);
      expect(secondReport.incremental).toBe(true);
      expect(secondReport.files.parsed).toBe(0);
      expect(secondReport.files.changed).toBe(0);

      const { stdout: forced } = await execFileAsync("node", [
        cliEntry,
        "scan",
        fixture.root,
        "--force",
        "--json",
      ]);
      expect(JSON.parse(forced).incremental).toBe(false);
      expect(JSON.parse(forced).files.parsed).toBe(13);

      const { stdout: uncached } = await execFileAsync("node", [
        cliEntry,
        "scan",
        fixture.root,
        "--no-cache",
        "--json",
      ]);
      expect(JSON.parse(uncached).incremental).toBe(false);

      // every variant produces the identical graph
      expect(JSON.parse(second).graph.hash).toBe(JSON.parse(forced).graph.hash);
      expect(JSON.parse(second).graph.hash).toBe(JSON.parse(uncached).graph.hash);
    } finally {
      await fixture.cleanup();
    }
    // four CLI spawns — vitest's 5s default flakes under the parallel gauntlet
  }, 15_000);

  test("scan on the empty fixture yields Repository + .gitkeep, exit 0", async () => {
    const fixture = await loadFixture("empty");
    try {
      const { stdout } = await execFileAsync("node", [cliEntry, "scan", fixture.root, "--json"]);
      const report = JSON.parse(stdout);
      expect(report.ok).toBe(true);
      // the checked-in "empty" fixture carries a .gitkeep placeholder file
      expect(report.graph.nodes).toBe(2);
      expect(report.graph.edges).toBe(1);
      expect(typeof report.graph.hash).toBe("string");
    } finally {
      await fixture.cleanup();
    }
  });

  test("graph stats reports label/type counts from the persisted graph", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      await execFileAsync("node", [cliEntry, "scan", fixture.root]);
      const { stdout } = await execFileAsync("node", [cliEntry, "graph", "stats", fixture.root]);
      expect(stdout).toContain("Symbol");
      expect(stdout).toContain("IMPORTS");

      const { stdout: jsonOut } = await execFileAsync("node", [
        cliEntry,
        "graph",
        "stats",
        fixture.root,
        "--json",
      ]);
      const stats = JSON.parse(jsonOut);
      expect(stats.totalNodes).toBe(77);
      expect(stats.totalEdges).toBe(143);
      expect(stats.nodesByLabel.Symbol).toBe(39);
      expect(stats.nodesByLabel.Package).toBe(2);
      expect(stats.edgesByType.IMPORTS).toBe(13);
      expect(stats.edgesByType.CALLS).toBe(7);
      expect(stats.topHubs.length).toBeGreaterThan(0);
    } finally {
      await fixture.cleanup();
    }
  });

  test("graph stats without a scanned graph fails with guidance", async () => {
    const fixture = await loadFixture("empty");
    try {
      await expect(
        execFileAsync("node", [cliEntry, "graph", "stats", fixture.root]),
      ).rejects.toMatchObject({ code: 1 });
    } finally {
      await fixture.cleanup();
    }
  });

  test("--help prints usage including the graph command", async () => {
    const { stdout } = await execFileAsync("node", [cliEntry, "--help"]);
    expect(stdout).toContain("Usage");
    expect(stdout).toContain("graph stats");
  });

  test("--version prints the engine version", async () => {
    const { stdout } = await execFileAsync("node", [cliEntry, "--version"]);
    expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  test("an unknown command exits with the usage-error code", async () => {
    await expect(execFileAsync("node", [cliEntry, "bogus-command"])).rejects.toMatchObject({
      code: 2,
    });
  });
});
