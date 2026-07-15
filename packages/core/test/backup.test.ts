import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { backupGraph } from "../src/orchestrator/backup.js";

describe("graph backup (field report I15)", () => {
  it("copies graph.db into a timestamped dir and keeps only the last 3", async () => {
    const rie = mkdtempSync(join(tmpdir(), "rie-backup-"));
    writeFileSync(join(rie, "graph.db"), "db-bytes");

    const first = await backupGraph(rie);
    expect(first).not.toBeNull();
    expect(existsSync(first as string)).toBe(true);
    expect(readFileSync(first as string, "utf8")).toBe("db-bytes");

    for (let i = 0; i < 4; i++) {
      const dir = join(rie, "backups", `2020-01-0${i + 1}T00-00-00`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "graph.db"), "old");
    }
    await backupGraph(rie);
    const remaining = readdirSync(join(rie, "backups")).sort();
    expect(remaining).toHaveLength(3);
    // the oldest synthetic dirs were pruned first (lexicographic = chronological)
    expect(remaining[0] as string > "2020-01-02T00-00-00").toBe(true);
  });

  it("returns null when there is no graph yet", async () => {
    const rie = mkdtempSync(join(tmpdir(), "rie-backup-"));
    expect(await backupGraph(rie)).toBeNull();
  });
});
