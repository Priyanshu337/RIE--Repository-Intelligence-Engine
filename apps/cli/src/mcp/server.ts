/**
 * The MCP stdio server (`rie serve --mcp`, ADR-012, `mcp/v1`): six read-only
 * tools over the same capability-gated GraphQuery plugins receive — no write
 * path exists by construction. Wire protocol: newline-delimited JSON-RPC 2.0
 * over stdio; no network listener.
 */
import { createInterface } from "node:readline";
import type { GraphQuery } from "@priyanshu-dev0104/rie-contracts";
import type { SqliteGraphStore } from "@priyanshu-dev0104/rie-graph-store-sqlite";
import { createGraphQuery, executeQuery, parseQuery, shortestPath } from "@priyanshu-dev0104/rie-plugin-host";

const PROTOCOL_VERSION = "2024-11-05";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: "query_graph",
    description:
      "Run a bounded graph query. Forms: 'callers of <symbol> [depth n]', 'callees of <symbol> [depth n]', 'importers of <module-path>', 'dependencies of <module-path>', 'search <text>', '<files|symbols|modules|packages> where field=value [and ...]'.",
    inputSchema: {
      type: "object",
      properties: { expr: { type: "string", description: "the query expression" } },
      required: ["expr"],
    },
  },
  {
    name: "get_node",
    description: "Fetch one graph node by id (e.g. 'sym:src/auth.ts#AuthService:class').",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "get_neighbors",
    description: "Edges + neighbor nodes around a node id.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        direction: { type: "string", enum: ["in", "out", "both"] },
        type: { type: "string", description: "edge type filter, e.g. CALLS" },
      },
      required: ["id"],
    },
  },
  {
    name: "shortest_path",
    description: "BFS-shortest path between two node ids.",
    inputSchema: {
      type: "object",
      properties: { src: { type: "string" }, dst: { type: "string" } },
      required: ["src", "dst"],
    },
  },
  {
    name: "graph_stats",
    description: "Node/edge counts by label/type and top hubs.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "top_hubs",
    description: "Highest-degree nodes (the 'everything flows through these' list).",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "number" } },
    },
  },
] as const;

async function callTool(
  store: SqliteGraphStore,
  query: GraphQuery,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
    case "graph_stats":
      return store.stats();
    case "top_hubs": {
      const limit = typeof args.limit === "number" ? args.limit : 5;
      return store.stats().topHubs.slice(0, limit);
    }
    case "get_node":
      return (await query.getNode(String(args.id))) ?? null;
    case "get_neighbors": {
      const pairs: unknown[] = [];
      const direction =
        args.direction === "in" || args.direction === "both" ? args.direction : "out";
      for await (const pair of query.neighbors(String(args.id), {
        direction,
        ...(typeof args.type === "string" ? { type: args.type as never } : {}),
      })) {
        pairs.push(pair);
        if (pairs.length >= 50) break;
      }
      return pairs;
    }
    case "shortest_path": {
      const path = await shortestPath(query, String(args.src), String(args.dst));
      return path
        ? { nodes: path.nodes.map((n) => n.id), edges: path.edges.map((e) => e.id) }
        : null;
    }
    case "query_graph": {
      const result = await executeQuery(query, parseQuery(String(args.expr)));
      return {
        nodes: (result.nodes ?? []).map((n) => ({
          id: n.id,
          label: n.label,
          ...(n.kind !== undefined ? { kind: n.kind } : {}),
          ...(n.name !== undefined ? { name: n.name } : {}),
          ...(n.qname !== undefined ? { qname: n.qname } : {}),
        })),
      };
    }
    default:
      throw new UnknownToolError(`unknown tool "${name}"`);
  }
}

class UnknownToolError extends Error {}

export function createMcpHandler(
  store: SqliteGraphStore,
  engineVersion: string,
): (line: string) => Promise<string | undefined> {
  const query = createGraphQuery(store);

  return async (line: string): Promise<string | undefined> => {
    let request: JsonRpcRequest;
    try {
      request = JSON.parse(line) as JsonRpcRequest;
    } catch {
      return JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "parse error" },
      });
    }

    const respond = (payload: Record<string, unknown>): string =>
      JSON.stringify({ jsonrpc: "2.0", id: request.id ?? null, ...payload });

    if (request.method.startsWith("notifications/")) return undefined;

    switch (request.method) {
      case "initialize":
        return respond({
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: "rie", version: engineVersion },
          },
        });
      case "ping":
        return respond({ result: {} });
      case "tools/list":
        return respond({ result: { tools: TOOLS } });
      case "tools/call": {
        const name = String(request.params?.name ?? "");
        const args = (request.params?.arguments ?? {}) as Record<string, unknown>;
        try {
          const result = await callTool(store, query, name, args);
          return respond({
            result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] },
          });
        } catch (error) {
          if (error instanceof UnknownToolError) {
            return respond({ error: { code: -32602, message: error.message } });
          }
          return respond({
            result: {
              content: [
                { type: "text", text: error instanceof Error ? error.message : String(error) },
              ],
              isError: true,
            },
          });
        }
      }
      default:
        return respond({
          error: { code: -32601, message: `method "${request.method}" not found` },
        });
    }
  };
}

/** blocks until stdin closes — the assistant owns the server's lifetime */
export async function serveMcp(store: SqliteGraphStore, engineVersion: string): Promise<void> {
  const handle = createMcpHandler(store, engineVersion);
  const lines = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
  process.stderr.write("rie: MCP stdio server ready (tools: mcp/v1)\n");
  for await (const line of lines) {
    if (line.trim() === "") continue;
    const response = await handle(line);
    if (response !== undefined) process.stdout.write(`${response}\n`);
  }
}
