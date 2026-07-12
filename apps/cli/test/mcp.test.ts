/**
 * MCP stdio e2e (ADR-012): spawn `rie serve --mcp`, run the initialize
 * handshake, list tools, and call them over newline-delimited JSON-RPC —
 * the same wire protocol an assistant uses.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadFixture } from "@priyanshu-dev0104/rie-testkit";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const cliEntry = fileURLToPath(new URL("../dist/src/index.js", import.meta.url));

let fixture: Awaited<ReturnType<typeof loadFixture>>;
let server: ChildProcess;
let nextId = 1;
const pending = new Map<number, (response: unknown) => void>();

function send(method: string, params?: unknown): Promise<Record<string, unknown>> {
  const id = nextId++;
  const message = `${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) })}\n`;
  return new Promise((resolvePromise) => {
    pending.set(id, (response) => resolvePromise(response as Record<string, unknown>));
    server.stdin?.write(message);
  });
}

function notify(method: string): void {
  server.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
}

beforeAll(async () => {
  fixture = await loadFixture("ts-small");
  server = spawn("node", [cliEntry, "serve", "--mcp", fixture.root], {
    stdio: ["pipe", "pipe", "pipe"],
  });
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
}, 60_000);

afterAll(async () => {
  server.kill();
  await fixture.cleanup();
});

describe("rie serve --mcp", () => {
  test("initialize handshake reports tools capability", async () => {
    const response = await send("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test", version: "0" },
    });
    const result = response.result as Record<string, unknown>;
    expect(result.protocolVersion).toBe("2024-11-05");
    expect((result.serverInfo as { name: string }).name).toBe("rie");
    notify("notifications/initialized");
  }, 60_000);

  test("tools/list exposes the six ADR-012 tools", async () => {
    const response = await send("tools/list");
    const tools = (response.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    expect(tools.sort()).toEqual([
      "get_neighbors",
      "get_node",
      "graph_stats",
      "query_graph",
      "shortest_path",
      "top_hubs",
    ]);
  });

  test("graph_stats answers with real counts", async () => {
    const response = await send("tools/call", { name: "graph_stats", arguments: {} });
    const result = response.result as { content: Array<{ text: string }> };
    const stats = JSON.parse(result.content[0]?.text ?? "{}");
    expect(stats.totalNodes).toBe(77);
    expect(stats.nodesByLabel.Symbol).toBe(39);
  });

  test("query_graph runs the DSL", async () => {
    const response = await send("tools/call", {
      name: "query_graph",
      arguments: { expr: "callers of AuthService.login" },
    });
    const result = response.result as { content: Array<{ text: string }> };
    expect(result.content[0]?.text).toContain("App.run");
  });

  test("shortest_path traces between two symbols", async () => {
    const response = await send("tools/call", {
      name: "shortest_path",
      arguments: {
        src: "sym:src/boot.ts#boot:function",
        dst: "sym:src/app.ts#App:class",
      },
    });
    const result = response.result as { content: Array<{ text: string }> };
    const path = JSON.parse(result.content[0]?.text ?? "{}");
    expect(path.nodes.length).toBeGreaterThanOrEqual(2);
  });

  test("unknown tools produce a JSON-RPC error, not a crash", async () => {
    const response = await send("tools/call", { name: "bogus_tool", arguments: {} });
    expect(response.error ?? (response.result as { isError?: boolean }).isError).toBeTruthy();
  });
});
