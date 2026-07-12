/**
 * `--fail-on <severity>` CI gating (docs/08-CLI/ErrorHandling.md exit 3)
 * and minimal rie.config.json support (install.platforms defaults).
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { loadFixture } from "@priyanshu-dev0104/rie-testkit";
import { describe, expect, test } from "vitest";

const execFileAsync = promisify(execFile);
const cliEntry = fileURLToPath(new URL("../dist/src/index.js", import.meta.url));

async function rie(args: string[]) {
  return execFileAsync("node", [cliEntry, ...args]);
}

describe("--fail-on and rie.config.json", () => {
  test("scan exits 3 under --fail-on warning when warnings exist, 0 otherwise", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      // ts-small carries deliberate warnings (partial parse + unresolved import)
      await expect(rie(["scan", fixture.root, "--fail-on", "warning"])).rejects.toMatchObject({
        code: 3,
      });
      await rie(["scan", fixture.root, "--fail-on", "error"]); // warnings alone pass
      await rie(["scan", fixture.root]); // default: warnings never fail
    } finally {
      await fixture.cleanup();
    }
    // three CLI spawns — vitest's 5s default flakes under the parallel gauntlet
  }, 15_000);

  test("languages.enable and discovery.exclude shape the scan; config show/validate work", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      await writeFile(
        join(fixture.root, "rie.config.json"),
        `${JSON.stringify(
          { languages: { enable: ["typescript"] }, discovery: { exclude: ["src/util/**"] } },
          null,
          2,
        )}\n`,
        "utf8",
      );
      const { stdout } = await rie(["scan", fixture.root, "--json", "--no-cache"]);
      const report = JSON.parse(stdout);
      // 17 fixture files + rie.config.json = 18; src/util/** excludes 2 → 16 discovered.
      // 13 analyzable − 2 excluded − legacy.js (javascript disabled) = 10 parsed.
      expect(report.files.discovered).toBe(16);
      expect(report.files.parsed).toBe(10);

      const { stdout: shown } = await rie(["config", "show", "-C", fixture.root, "--json"]);
      const effective = JSON.parse(shown);
      expect(effective.languages.enabled).toEqual(["typescript"]);
      expect(effective.discovery.exclude).toEqual(["src/util/**"]);

      const { stdout: valid } = await rie(["config", "validate", "-C", fixture.root]);
      expect(valid).toContain("valid");
    } finally {
      await fixture.cleanup();
    }
  });

  test("an invalid config fails fast: scan exits 2, validate reports RIE2xxx", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      await writeFile(
        join(fixture.root, "rie.config.json"),
        `${JSON.stringify({ languages: { enable: "not-an-array" } })}\n`,
        "utf8",
      );
      await expect(rie(["scan", fixture.root])).rejects.toMatchObject({ code: 2 });
      const validate = rie(["config", "validate", "-C", fixture.root]);
      await expect(validate).rejects.toMatchObject({ code: 2 });
      await expect(validate).rejects.toMatchObject({ stderr: expect.stringContaining("RIE2002") });
    } finally {
      await fixture.cleanup();
    }
  });

  test("bare `rie install --yes` reads install.platforms from rie.config.json", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      await writeFile(
        join(fixture.root, "rie.config.json"),
        `${JSON.stringify({ install: { platforms: ["cursor", "agents-md"] } }, null, 2)}\n`,
        "utf8",
      );
      await rie(["install", "--yes", "-C", fixture.root]);
      expect(existsSync(join(fixture.root, ".cursor", "rules", "rie.mdc"))).toBe(true);
      expect(existsSync(join(fixture.root, "AGENTS.md"))).toBe(true);
    } finally {
      await fixture.cleanup();
    }
  });
});
