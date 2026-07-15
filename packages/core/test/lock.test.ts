import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { acquireRieLock, RieLockError } from "../src/orchestrator/lock.js";

describe("single-writer lock (field report I8)", () => {
  it("second acquire fails with a message naming pid and command", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rie-lock-"));
    const release = await acquireRieLock(dir, "scan");
    await expect(acquireRieLock(dir, "stats")).rejects.toThrow(RieLockError);
    await expect(acquireRieLock(dir, "stats")).rejects.toThrow(
      new RegExp(`pid ${process.pid}.*scan`),
    );
    await release();
    const release2 = await acquireRieLock(dir, "stats");
    expect(release2).toBeTypeOf("function");
    await release2();
  });

  it("steals a stale lock from a dead pid", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rie-lock-"));
    writeFileSync(
      join(dir, "lock"),
      JSON.stringify({ pid: 99999999, command: "scan", startedAt: new Date().toISOString() }),
    );
    const release = await acquireRieLock(dir, "scan");
    await release();
  });

  it("steals an unreadable lock", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rie-lock-"));
    writeFileSync(join(dir, "lock"), "not json");
    const release = await acquireRieLock(dir, "scan");
    await release();
  });

  it("release is idempotent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rie-lock-"));
    const release = await acquireRieLock(dir, "scan");
    await release();
    await release();
  });
});
