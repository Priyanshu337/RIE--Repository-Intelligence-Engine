import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectDoctorChecks } from "../src/commands/doctor.js";

describe("rie doctor", () => {
  it("passes on a healthy directory with no graph yet", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rie-doctor-"));
    const checks = await collectDoctorChecks(dir);
    expect(checks.every((c) => c.ok)).toBe(true);
    expect(checks.map((c) => c.name)).toContain("node-version");
    expect(checks.map((c) => c.name)).toContain("sqlite-fts5");
  });

  it("flags a stale lock and --fix removes it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rie-doctor-"));
    mkdirSync(join(dir, ".rie"));
    writeFileSync(join(dir, ".rie", "lock"), JSON.stringify({ pid: 99999999, command: "scan" }));
    const before = await collectDoctorChecks(dir);
    expect(before.find((c) => c.name === "stale-lock")?.ok).toBe(false);
    const after = await collectDoctorChecks(dir, { fix: true });
    expect(after.find((c) => c.name === "stale-lock")?.ok).toBe(true);
  });

  it("treats a lock held by a live pid as healthy", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rie-doctor-"));
    mkdirSync(join(dir, ".rie"));
    writeFileSync(
      join(dir, ".rie", "lock"),
      JSON.stringify({ pid: process.pid, command: "scan" }),
    );
    const checks = await collectDoctorChecks(dir);
    expect(checks.find((c) => c.name === "stale-lock")?.ok).toBe(true);
  });
});
