/**
 * E2E for the M3 graph-consuming commands: `rie report`, `rie query`,
 * `rie context` — all ensure graph freshness by scanning incrementally
 * first (FR-cli-3), so they work on a fresh checkout with no prior scan.
 */
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { loadFixture } from "@priyanshu-dev0104/rie-testkit";
import { describe, expect, test } from "vitest";

const execFileAsync = promisify(execFile);
const cliEntry = fileURLToPath(new URL("../dist/src/index.js", import.meta.url));

async function rie(args: string[], cwd?: string) {
  return execFileAsync("node", [cliEntry, ...args], { ...(cwd ? { cwd } : {}) });
}

describe("rie report / query / context (e2e)", () => {
  test("report runs on an unscanned repo (freshness) and prints the deterministic summary", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      const { stdout } = await rie(["report", fixture.root]);
      expect(stdout).toContain("# Repository report: ts-small");
      expect(stdout).toContain("## Top hubs");
      expect(stdout).toContain("## Suggested next steps");
    } finally {
      await fixture.cleanup();
    }
  });

  test("query executes DSL forms against the persisted graph", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      const { stdout: callers } = await rie([
        "query",
        "callers of AuthService.login depth 2",
        "-C",
        fixture.root,
      ]);
      expect(callers).toContain("App.run");

      const { stdout: classes } = await rie([
        "query",
        "symbols where kind=class",
        "-C",
        fixture.root,
        "--json",
      ]);
      const parsed = JSON.parse(classes);
      expect(parsed.nodes.map((n: { qname: string }) => n.qname)).toContain("AuthService");
    } finally {
      await fixture.cleanup();
    }
  });

  test("query rejects unsupported expressions with a usage error", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      await expect(rie(["query", "drop table nodes", "-C", fixture.root])).rejects.toMatchObject({
        code: 2,
      });
    } finally {
      await fixture.cleanup();
    }
  });

  test("context builds a deterministic bundle for a focus symbol", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      const { stdout } = await rie(["context", "--focus", "AuthService", "-C", fixture.root]);
      expect(stdout).toContain("## Key symbols");
      expect(stdout).toContain("AuthService");
      expect(stdout).toContain("## Source excerpts");

      const { stdout: again } = await rie([
        "context",
        "--focus",
        "AuthService",
        "-C",
        fixture.root,
      ]);
      expect(again).toBe(stdout);
    } finally {
      await fixture.cleanup();
    }
  });

  test("context --for + --format json emits the structured bundle", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      const { stdout } = await rie([
        "context",
        "--for",
        "hashPassword",
        "--format",
        "json",
        "-C",
        fixture.root,
      ]);
      const bundle = JSON.parse(stdout);
      expect(bundle.schema).toBe("ai-context/v1");
      expect(bundle.intent).toBe("hashPassword");
    } finally {
      await fixture.cleanup();
    }
  });
});

describe("rie graph path / show (e2e)", () => {
  test("path prints the id (type) chain between two resolved refs, or no path", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      const { stdout } = await rie(["graph", "path", "boot", "App", "-C", fixture.root]);
      expect(stdout).toContain("sym:src/boot.ts#boot:function");
      expect(stdout).toContain("INSTANTIATES");
      expect(stdout).toContain("sym:src/app.ts#App:class");

      const { stdout: reverse } = await rie(["graph", "path", "App", "boot", "-C", fixture.root]);
      expect(reverse).toContain("no path");

      await expect(rie(["graph", "path", "boot", "-C", fixture.root])).rejects.toMatchObject({
        code: 2,
      });
    } finally {
      await fixture.cleanup();
    }
  });

  test("show lists node fields and neighbors grouped by edge type/direction", async () => {
    const fixture = await loadFixture("ts-small");
    try {
      const { stdout } = await rie(["graph", "show", "AuthService", "-C", fixture.root]);
      expect(stdout).toContain("sym:src/auth/service.ts#AuthService:class");
      expect(stdout).toContain("MEMBER_OF");
      expect(stdout).toContain("AuthService.login");

      const { stdout: method } = await rie([
        "graph",
        "show",
        "AuthService.login",
        "-C",
        fixture.root,
      ]);
      expect(method).toContain("CALLS");
      expect(method).toContain("App.run");
    } finally {
      await fixture.cleanup();
    }
  });
});
