/**
 * Live watch e2e (spec test 2): with watch on (default), an edit to a
 * fixture file becomes visible to MCP query_graph without restarting the
 * server. With --no-watch, it does not (queries answer from the startup
 * scan only). Wire harness mirrors mcp.test.ts.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadFixture } from "@priyanshu-dev0104/rie-testkit";
import { describe, expect, test } from "vitest";

const cliEntry = fileURLToPath(new URL("../dist/src/index.js", import.meta.url));

interface McpClient {
  send(method: string, params?: unknown): Promise<Record<string, unknown>>;
  kill(): void;
}

function startServer(extraArgs: string[], root: string): McpClient {
  const server: ChildProcess = spawn(
    "node",
    [cliEntry, "serve", "--mcp", ...extraArgs, "--debounce", "100", root],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  let nextId = 1;
  const pending = new Map<number, (response: unknown) => void>();
  let buffer = "";
  server.stdout?.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.trim() !== "") {
        const parsed = JSON.parse(line) as { id?: number };
        if (parsed.id !== undefined && pending.has(parsed.id)) {
          pending.get(parsed.id)?.(parsed);
          pending.delete(parsed.id);
        }
      }
      newline = buffer.indexOf("\n");
    }
  });
  return {
    send(method, params) {
      const id = nextId++;
      const message = `${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) })}\n`;
      return new Promise((resolvePromise) => {
        pending.set(id, (response) => resolvePromise(response as Record<string, unknown>));
        server.stdin?.write(message);
      });
    },
    kill() {
      server.kill();
    },
  };
}

async function initialize(client: McpClient): Promise<void> {
  await client.send("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "watch-live-test", version: "0" },
  });
}

async function searchHas(client: McpClient, needle: string): Promise<boolean> {
  const response = await client.send("tools/call", {
    name: "query_graph",
    arguments: { expr: `search ${needle}` },
  });
  return JSON.stringify(response).includes(needle);
}

describe("serve --mcp live watch", () => {
  test("an edited file becomes queryable without restart", async () => {
    const fixture = await loadFixture("ts-small");
    const client = startServer([], fixture.root);
    try {
      await initialize(client);
      expect(await searchHas(client, "liveWatchProbe")).toBe(false);

      await appendFile(
        join(fixture.root, "src", "util", "format.ts"),
        "\nexport function liveWatchProbe(): number {\n  return 42;\n}\n",
        "utf8",
      );

      // poll until the debounced rescan lands (spec: no restart needed)
      let found = false;
      for (let attempt = 0; attempt < 60 && !found; attempt++) {
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
        found = await searchHas(client, "liveWatchProbe");
      }
      expect(found).toBe(true);
    } finally {
      client.kill();
      await fixture.cleanup();
    }
  }, 60_000);

  test("--no-watch: edits stay invisible (startup scan only)", async () => {
    const fixture = await loadFixture("ts-small");
    const client = startServer(["--no-watch"], fixture.root);
    try {
      await initialize(client);
      await appendFile(
        join(fixture.root, "src", "util", "format.ts"),
        "\nexport function noWatchProbe(): number {\n  return 7;\n}\n",
        "utf8",
      );
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 3000));
      expect(await searchHas(client, "noWatchProbe")).toBe(false);
    } finally {
      client.kill();
      await fixture.cleanup();
    }
  }, 60_000);
});
