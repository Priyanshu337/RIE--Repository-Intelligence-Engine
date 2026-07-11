/**
 * `rie hook <install|uninstall|status>` (ADR-012): git post-commit +
 * post-checkout incremental rescans — marker-owned, fail-open, reversible.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, test } from "vitest";

const execFileAsync = promisify(execFile);
const cliEntry = fileURLToPath(new URL("../dist/src/index.js", import.meta.url));

async function rie(args: string[]) {
  return execFileAsync("node", [cliEntry, ...args]);
}

describe("rie hook (e2e)", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.();
  });

  async function gitRepo(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "rie-hook-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    await execFileAsync("git", ["init", "--quiet", dir]);
    return dir;
  }

  test("install writes fail-open, executable post-commit + post-checkout hooks", async () => {
    const dir = await gitRepo();
    await rie(["hook", "install", "-C", dir]);

    for (const hook of ["post-commit", "post-checkout"]) {
      const path = join(dir, ".git", "hooks", hook);
      const content = await readFile(path, "utf8");
      expect(content).toContain("# rie:begin hook v1");
      expect(content).toContain("rie scan");
      expect(content).toContain("|| true"); // fail-open: never blocks git
      const mode = (await stat(path)).mode & 0o111;
      expect(mode).not.toBe(0); // executable
    }

    // idempotent
    const before = await readFile(join(dir, ".git", "hooks", "post-commit"), "utf8");
    await rie(["hook", "install", "-C", dir]);
    expect(await readFile(join(dir, ".git", "hooks", "post-commit"), "utf8")).toBe(before);
  });

  test("pre-existing user hooks are appended to and restored on uninstall", async () => {
    const dir = await gitRepo();
    const hookPath = join(dir, ".git", "hooks", "post-commit");
    const userHook = "#!/bin/sh\necho user-hook\n";
    await writeFile(hookPath, userHook, "utf8");

    await rie(["hook", "install", "-C", dir]);
    const installed = await readFile(hookPath, "utf8");
    expect(installed).toContain("echo user-hook");
    expect(installed).toContain("# rie:begin hook v1");

    await rie(["hook", "uninstall", "-C", dir]);
    expect(await readFile(hookPath, "utf8")).toBe(userHook);
    // the hook we created from scratch is removed entirely
    expect(existsSync(join(dir, ".git", "hooks", "post-checkout"))).toBe(false);
  });

  test("status reports hook presence and graph freshness", async () => {
    const dir = await gitRepo();
    const missing = await rie(["hook", "status", "-C", dir]);
    expect(missing.stdout).toContain("not installed");

    await rie(["hook", "install", "-C", dir]);
    await rie(["scan", dir]);
    const installed = await rie(["hook", "status", "-C", dir]);
    expect(installed.stdout).toContain("installed");
    expect(installed.stdout).toContain("graph present");
  });

  test("outside a git repository, hook install fails with guidance", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rie-nogit-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    await expect(rie(["hook", "install", "-C", dir])).rejects.toMatchObject({ code: 1 });
  });
});
