/**
 * The MCP stdio server (`rie serve --mcp`, ADR-012, `mcp/v1`): six read-only
 * tools over the same capability-gated GraphQuery plugins receive — no write
 * path exists by construction. Wire protocol: newline-delimited JSON-RPC 2.0
 * over stdio; no network listener.
 */
import { createInterface } from "node:readline";
import type { GraphQuery, Node } from "@ri-engine/rie-contracts";
import type { SqliteGraphStore } from "@ri-engine/rie-graph-store-sqlite";
import { aiContextPlugin } from "@ri-engine/rie-plugin-ai-context";
import {
  createGraphQuery,
  executeQuery,
  parseQuery,
  runPlugins,
  shortestPath,
} from "@ri-engine/rie-plugin-host";
import { readFreshness } from "../commands/freshness.js";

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
    description:
      "Fetch one graph node by id (e.g. 'sym:src/auth.ts#AuthService:class'). Returns a compact view: id, label, kind, name, qname, file_id, line span, and (when present) signature, doc, exported — not the raw props blob.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "get_neighbors",
    description:
      "Edges + neighbor nodes around a node id (e.g. 'sym:src/auth.ts#AuthService:class'). Returns { neighbors: [{ edge:{type,src,dst}, node:{id,label,kind,name,qname} }], truncated }. Capped at 50; when truncated is true, narrow with the `type` edge-type filter (e.g. CALLS) or `direction`.",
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
  {
    name: "get_context",
    description:
      "Assemble a curated, token-budgeted context bundle in ONE call — the relevant symbols, their relationships, and source excerpts — instead of chaining search/get_node/get_neighbors and reading files yourself. Give a natural-language question in `for`, and/or specific symbol refs in `focus`. Deterministic and read-only.",
    inputSchema: {
      type: "object",
      properties: {
        for: { type: "string", description: "natural-language question to build context around" },
        focus: {
          type: "array",
          items: { type: "string" },
          description: "specific symbol refs/ids to seed from",
        },
        budget: { type: "number", description: "approximate token budget for the bundle" },
        depth: { type: "number", description: "graph expansion depth from the seeds" },
        format: { type: "string", enum: ["markdown", "xml", "json"] },
      },
    },
  },
] as const;

const NEIGHBOR_LIMIT = 50;

/** Compact node view for list contexts — drops the props blob to save tokens. */
function leanNode(n: Node): Record<string, unknown> {
  return {
    id: n.id,
    label: n.label,
    ...(n.kind !== undefined ? { kind: n.kind } : {}),
    ...(n.name !== undefined ? { name: n.name } : {}),
    ...(n.qname !== undefined ? { qname: n.qname } : {}),
  };
}

/** Detailed node view for get_node — the useful props, not the raw blob. */
function nodeDetail(n: Node): Record<string, unknown> {
  const props = (n.props ?? {}) as Record<string, unknown>;
  return {
    ...leanNode(n),
    ...(n.file_id !== undefined ? { file_id: n.file_id } : {}),
    ...(n.start_line !== undefined ? { start_line: n.start_line } : {}),
    ...(n.end_line !== undefined ? { end_line: n.end_line } : {}),
    ...(typeof props.signature === "string" ? { signature: props.signature } : {}),
    ...(typeof props.docComment === "string" ? { doc: props.docComment } : {}),
    ...(typeof props.exported === "boolean" ? { exported: props.exported } : {}),
    ...(typeof props.path === "string" ? { path: props.path } : {}),
  };
}

async function callTool(
  store: SqliteGraphStore,
  query: GraphQuery,
  cwd: string,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
    case "graph_stats":
      return { ...store.stats(), ...readFreshness(store) };
    case "top_hubs": {
      const limit = typeof args.limit === "number" ? args.limit : 5;
      return store.stats().topHubs.slice(0, limit);
    }
    case "get_node": {
      const node = await query.getNode(String(args.id));
      return node ? nodeDetail(node) : null;
    }
    case "get_neighbors": {
      const neighbors: unknown[] = [];
      const direction =
        args.direction === "in" || args.direction === "both" ? args.direction : "out";
      let truncated = false;
      for await (const pair of query.neighbors(String(args.id), {
        direction,
        ...(typeof args.type === "string" ? { type: args.type as never } : {}),
      })) {
        if (neighbors.length >= NEIGHBOR_LIMIT) {
          truncated = true;
          break;
        }
        neighbors.push({
          edge: { type: pair.edge.type, src: pair.edge.src, dst: pair.edge.dst },
          node: leanNode(pair.node),
        });
      }
      return { neighbors, truncated };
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
        nodes: (result.nodes ?? []).map(leanNode),
        ...(result.truncated ? { truncated: true } : {}),
        ...(result.total !== undefined ? { total: result.total } : {}),
        ...(result.warning !== undefined ? { warning: result.warning } : {}),
      };
    }
    case "get_context": {
      const pluginArgs: Record<string, unknown> = {};
      if (typeof args.for === "string") pluginArgs.for = args.for;
      if (Array.isArray(args.focus)) {
        pluginArgs.focus = args.focus.filter((f): f is string => typeof f === "string");
      }
      if (typeof args.budget === "number") pluginArgs.budget = args.budget;
      if (typeof args.depth === "number") pluginArgs.depth = args.depth;
      const format =
        args.format === "json" || args.format === "xml" ? (args.format as string) : "markdown";
      pluginArgs.format = format;
      const result = await runPlugins({
        store,
        cwd,
        plugins: [aiContextPlugin],
        grants: ["readFiles"],
        pluginArgs: { "ai-context": pluginArgs },
      });
      const output = result.outputs[0];
      if (!result.results["ai-context"]?.ok || output === undefined) {
        const detail = result.diagnostics.map((d) => d.message).join("; ");
        throw new Error(`get_context failed${detail !== "" ? `: ${detail}` : ""}`);
      }
      return { format, content: String(output.artifacts[0]?.content ?? "") };
    }
    default:
      throw new UnknownToolError(`unknown tool "${name}"`);
  }
}

class UnknownToolError extends Error {}

export function createMcpHandler(
  store: SqliteGraphStore,
  engineVersion: string,
  cwd: string,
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
          const result = await callTool(store, query, cwd, name, args);
          // Compact (no-indent) JSON: MCP payloads are machine-read by the
          // assistant, so 2-space pretty-printing was pure token overhead.
          return respond({
            result: { content: [{ type: "text", text: JSON.stringify(result) }] },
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
export async function serveMcp(
  store: SqliteGraphStore,
  engineVersion: string,
  cwd: string,
): Promise<void> {
  const handle = createMcpHandler(store, engineVersion, cwd);
  const lines = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
  process.stderr.write("rie: MCP stdio server ready (tools: mcp/v1)\n");
  for await (const line of lines) {
    if (line.trim() === "") continue;
    const response = await handle(line);
    if (response !== undefined) process.stdout.write(`${response}\n`);
  }
}
