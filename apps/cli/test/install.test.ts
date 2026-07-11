/**
 * The ADR-013 installer matrix, e2e over the built binary: declarative
 * platform descriptors, three ownership modes, idempotent installs,
 * drift detection (`--check` → RIE4xxx), and byte-identical uninstalls
 * (docs/08-CLI/AssistantIntegrations.md).
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

describe("rie install / uninstall (e2e)", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.();
  });

  async function projectDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "rie-install-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    return dir;
  }

  test("--list enumerates the registry with tiers and install status", async () => {
    const dir = await projectDir();
    const { stdout } = await rie(["install", "--list", "-C", dir, "--json"]);
    const platforms = JSON.parse(stdout);
    const ids = platforms.map((p: { id: string }) => p.id).sort();
    expect(ids).toEqual([
      "agents-md",
      "antigravity",
      "claude-code",
      "codex",
      "copilot-cli",
      "cursor",
      "gemini-cli",
      "mcp",
      "windsurf",
    ]);
    expect(platforms.find((p: { id: string }) => p.id === "claude-code").tier).toBe(1);
    expect(platforms.every((p: { installed: boolean }) => p.installed === false)).toBe(true);
  });

  test("claude-code: skill + CLAUDE.md marker block + .mcp.json merge, idempotent, byte-identical uninstall", async () => {
    const dir = await projectDir();
    // pre-existing user content must survive untouched
    await writeFile(join(dir, "CLAUDE.md"), "# My project\n\nUser notes.\n", "utf8");
    await writeFile(
      join(dir, ".mcp.json"),
      `${JSON.stringify({ mcpServers: { other: { command: "x" } } }, null, 2)}\n`,
      "utf8",
    );
    const before = {
      claude: await readFile(join(dir, "CLAUDE.md"), "utf8"),
      mcp: await readFile(join(dir, ".mcp.json"), "utf8"),
    };

    await rie(["install", "--platform", "claude-code", "--project", "--yes", "-C", dir]);

    const skill = await readFile(join(dir, ".claude", "skills", "rie", "SKILL.md"), "utf8");
    expect(skill).toContain("rie query");

    const claudeMd = await readFile(join(dir, "CLAUDE.md"), "utf8");
    expect(claudeMd).toContain("# My project"); // user content intact
    expect(claudeMd).toContain("rie:begin integration-templates/v1 platform=claude-code");
    expect(claudeMd).toContain("rie context");

    const mcp = JSON.parse(await readFile(join(dir, ".mcp.json"), "utf8"));
    expect(mcp.mcpServers.other).toEqual({ command: "x" }); // foreign entries untouched
    expect(mcp.mcpServers.rie.args).toContain("--mcp");

    // idempotent: re-install changes nothing
    const snapshot = await readFile(join(dir, "CLAUDE.md"), "utf8");
    await rie(["install", "--platform", "claude-code", "--project", "--yes", "-C", dir]);
    expect(await readFile(join(dir, "CLAUDE.md"), "utf8")).toBe(snapshot);

    // uninstall restores the pre-install bytes exactly
    await rie(["uninstall", "--platform", "claude-code", "--project", "--yes", "-C", dir]);
    expect(await readFile(join(dir, "CLAUDE.md"), "utf8")).toBe(before.claude);
    expect(await readFile(join(dir, ".mcp.json"), "utf8")).toBe(before.mcp);
    expect(existsSync(join(dir, ".claude", "skills", "rie", "SKILL.md"))).toBe(false);
  });

  test("claude-code installs the PreToolUse hook alongside foreign hook entries", async () => {
    const dir = await projectDir();
    const foreignHook = {
      matcher: "Bash",
      hooks: [{ type: "command", command: "echo other-tool" }],
    };
    const { mkdir } = await import("node:fs/promises");
    await mkdir(join(dir, ".claude"), { recursive: true });
    await writeFile(
      join(dir, ".claude", "settings.json"),
      `${JSON.stringify({ hooks: { PreToolUse: [foreignHook] } }, null, 2)}\n`,
      "utf8",
    );
    const before = await readFile(join(dir, ".claude", "settings.json"), "utf8");

    await rie(["install", "--platform", "claude-code", "--project", "--yes", "-C", dir]);
    const settings = JSON.parse(await readFile(join(dir, ".claude", "settings.json"), "utf8"));
    expect(settings.hooks.PreToolUse).toHaveLength(2);
    expect(settings.hooks.PreToolUse[0]).toEqual(foreignHook); // foreign entry untouched
    expect(JSON.stringify(settings.hooks.PreToolUse[1])).toContain("rie query");

    // idempotent: the array entry is appended once
    await rie(["install", "--platform", "claude-code", "--project", "--yes", "-C", dir]);
    const again = JSON.parse(await readFile(join(dir, ".claude", "settings.json"), "utf8"));
    expect(again.hooks.PreToolUse).toHaveLength(2);

    // uninstall removes exactly our entry, restoring pre-install bytes
    await rie(["uninstall", "--platform", "claude-code", "--project", "--yes", "-C", dir]);
    expect(await readFile(join(dir, ".claude", "settings.json"), "utf8")).toBe(before);
  });

  test("gemini-cli registers MCP in .gemini/settings.json; codex --global writes TOML markers", async () => {
    const dir = await projectDir();
    await rie(["install", "--platform", "gemini-cli", "--project", "--yes", "-C", dir]);
    const gemini = JSON.parse(await readFile(join(dir, ".gemini", "settings.json"), "utf8"));
    expect(gemini.mcpServers.rie.args).toContain("--mcp");

    // codex global scope is exercised at the engine level (real ~ is off-limits in tests)
    const { planInstall, applyWrites } = await import("../src/install/engine.js");
    const { platformById } = await import("../src/install/registry.js");
    const fakeHome = await projectDir();
    const codex = platformById("codex");
    if (!codex) throw new Error("codex descriptor missing");
    const writes = await planInstall(codex, "global", { project: dir, global: fakeHome });
    await applyWrites(writes);
    const toml = await readFile(join(fakeHome, ".codex", "config.toml"), "utf8");
    expect(toml).toContain("# rie:begin");
    expect(toml).toContain("[mcp_servers.rie]");
    expect(toml).toContain('args = ["serve", "--mcp"]');
  });

  test("cursor + antigravity + agents-md install their declared surfaces", async () => {
    const dir = await projectDir();
    await rie([
      "install",
      "--platform",
      "cursor",
      "--platform",
      "antigravity",
      "--platform",
      "agents-md",
      "--project",
      "--yes",
      "-C",
      dir,
    ]);

    const mdc = await readFile(join(dir, ".cursor", "rules", "rie.mdc"), "utf8");
    expect(mdc).toContain("alwaysApply: true");
    expect(mdc).toContain("rie query");

    expect(existsSync(join(dir, ".agents", "rules", "rie.md"))).toBe(true);
    expect(existsSync(join(dir, ".agents", "workflows", "rie.md"))).toBe(true);

    const agents = await readFile(join(dir, "AGENTS.md"), "utf8");
    expect(agents).toContain("rie:begin integration-templates/v1 platform=agents-md");
  });

  test("--all installs every Tier 1 platform", async () => {
    const dir = await projectDir();
    await rie(["install", "--all", "--project", "--yes", "-C", dir]);
    const { stdout } = await rie(["install", "--list", "-C", dir, "--json"]);
    const platforms = JSON.parse(stdout);
    for (const p of platforms) {
      if (p.tier === 1 && p.id !== "mcp") expect(p.installed, p.id).toBe(true);
    }
  });

  test("--check is green after install, flags tampering as RIE4xxx, --force repairs", async () => {
    const dir = await projectDir();
    await rie(["install", "--platform", "cursor", "--project", "--yes", "-C", dir]);
    const clean = await rie(["install", "--check", "-C", dir]);
    expect(clean.stdout).toContain("cursor");
    expect(clean.stdout).not.toContain("RIE4");

    await writeFile(join(dir, ".cursor", "rules", "rie.mdc"), "tampered\n", "utf8");
    const { stderr } = await rie(["install", "--check", "-C", dir]);
    expect(stderr).toMatch(/RIE40\d\d/);

    await rie(["install", "--platform", "cursor", "--project", "--yes", "--force", "-C", dir]);
    const repaired = await readFile(join(dir, ".cursor", "rules", "rie.mdc"), "utf8");
    expect(repaired).toContain("rie query");
  });

  test("mcp platform prints a registration snippet and writes nothing", async () => {
    const dir = await projectDir();
    const { stdout } = await rie(["install", "--platform", "mcp", "--project", "--yes", "-C", dir]);
    expect(stdout).toContain("serve");
    expect(stdout).toContain("--mcp");
    expect(existsSync(join(dir, ".mcp.json"))).toBe(false);
  });

  test("unknown platform ids are usage errors; non-interactive installs need --yes", async () => {
    const dir = await projectDir();
    await expect(
      rie(["install", "--platform", "not-a-platform", "--yes", "-C", dir]),
    ).rejects.toMatchObject({ code: 2 });
    await expect(rie(["install", "--platform", "cursor", "-C", dir])).rejects.toMatchObject({
      code: 2,
    });
  });
});
