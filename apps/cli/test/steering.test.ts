/**
 * Dynamic steering hook (field report I13): `rie hook pre-tool-use` reads
 * the PreToolUse JSON on stdin and suggests a concrete graph query for the
 * pattern being grepped. Always exit 0 — a hook must never block the tool.
 */
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { loadFixture } from "@ri-engine/rie-testkit";
import { describe, expect, test } from "vitest";
import { CLAUDE_HOOK_ENTRY } from "../src/install/templates.js";

const execFileAsync = promisify(execFile);
const cliEntry = fileURLToPath(new URL("../dist/src/index.js", import.meta.url));

async function runHook(cwd: string, input: unknown): Promise<{ stdout: string; code: number }> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      "node",
      [cliEntry, "hook", "pre-tool-use"],
      { cwd },
      (error, stdout) => {
        const code = error && typeof error.code === "number" ? error.code : 0;
        if (error && typeof error.code !== "number") reject(error);
        else resolvePromise({ stdout, code });
      },
    ).stdin?.end(JSON.stringify(input));
  });
}

describe("rie hook pre-tool-use", () => {
  test("suggests a concrete rie query for an identifier-like Grep pattern", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      await execFileAsync("node", [cliEntry, "scan", fixture.root]);
      const { stdout, code } = await runHook(fixture.root, {
        tool_name: "Grep",
        tool_input: { pattern: "AuthService" },
      });
      expect(code).toBe(0);
      const parsed = JSON.parse(stdout) as {
        hookSpecificOutput: { hookEventName: string; additionalContext: string };
      };
      expect(parsed.hookSpecificOutput.hookEventName).toBe("PreToolUse");
      expect(parsed.hookSpecificOutput.additionalContext).toContain(
        "rie query 'search AuthService'",
      );
      expect(parsed.hookSpecificOutput.additionalContext).toContain("callers of AuthService");
    } finally {
      await fixture.cleanup();
    }
  }, 60_000);

  test("stays silent (exit 0) when there is no graph", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      const { stdout, code } = await runHook(fixture.root, {
        tool_name: "Grep",
        tool_input: { pattern: "AuthService" },
      });
      expect(code).toBe(0);
      expect(stdout.trim()).toBe("");
    } finally {
      await fixture.cleanup();
    }
  }, 60_000);

  test("stays silent (exit 0) on regex patterns and malformed input", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      await execFileAsync("node", [cliEntry, "scan", fixture.root]);
      const regex = await runHook(fixture.root, {
        tool_name: "Grep",
        tool_input: { pattern: "Auth.*Service$" },
      });
      expect(regex.code).toBe(0);
      expect(regex.stdout.trim()).toBe("");

      const malformed = await new Promise<{ code: number }>((resolvePromise) => {
        const child = execFile("node", [cliEntry, "hook", "pre-tool-use"], { cwd: fixture.root }, (error) =>
          resolvePromise({ code: error && typeof error.code === "number" ? error.code : 0 }),
        );
        child.stdin?.end("not json at all");
      });
      expect(malformed.code).toBe(0);
    } finally {
      await fixture.cleanup();
    }
  }, 60_000);
});

describe("claude hook template", () => {
  test("invokes the dynamic hook with a fail-open static fallback", () => {
    const command = CLAUDE_HOOK_ENTRY.hooks[0]?.command ?? "";
    expect(command).toContain("rie hook pre-tool-use");
    expect(command).toContain("||"); // rie missing → static nudge, exit 0
    expect(CLAUDE_HOOK_ENTRY.matcher).toBe("Grep");
  });
});
