/**
 * The bounded query DSL behind `rie query` and MCP's query_graph tool
 * (Commands.md): a handful of safe forms over GraphQuery primitives —
 * never raw SQL, never unbounded.
 */
import type { GraphQuery, Node, NodeLabel } from "@priyanshu-dev0104/rie-contracts";

export type ParsedQuery =
  | { kind: "callers" | "callees"; ref: string; depth: number }
  | { kind: "importers" | "dependencies"; ref: string }
  | { kind: "search"; text: string }
  | { kind: "find"; label: NodeLabel; filters: Record<string, string> };

const LABELS: Record<string, NodeLabel> = {
  files: "File",
  symbols: "Symbol",
  modules: "Module",
  packages: "Package",
  directories: "Directory",
  repositories: "Repository",
};

const FILTER_FIELDS = new Set(["kind", "name", "lang", "qname"]);

const USAGE = [
  "callers of <symbol> [depth <n>]",
  "callees of <symbol> [depth <n>]",
  "importers of <module-path>",
  "dependencies of <module-path>",
  "search <text>",
  "<files|symbols|modules|packages> where <field>=<value> [and ...]",
].join(" | ");

export function parseQuery(expr: string): ParsedQuery {
  const text = expr.trim();

  const call = /^(callers|callees) of (\S+)(?:\s+depth\s+(\d+))?$/.exec(text);
  if (call) {
    return {
      kind: call[1] as "callers" | "callees",
      ref: call[2] as string,
      depth: call[3] !== undefined ? Number(call[3]) : 1,
    };
  }

  const dep = /^(importers|dependencies) of (\S+)$/.exec(text);
  if (dep) {
    return { kind: dep[1] as "importers" | "dependencies", ref: dep[2] as string };
  }

  const search = /^search\s+(.+)$/.exec(text);
  if (search) {
    return { kind: "search", text: (search[1] as string).trim() };
  }

  const find = /^(\w+) where (.+)$/.exec(text);
  if (find) {
    const label = LABELS[(find[1] as string).toLowerCase()];
    if (label) {
      const filters: Record<string, string> = {};
      for (const clause of (find[2] as string).split(/\s+and\s+/)) {
        const kv = /^(\w+)=(\S+)$/.exec(clause.trim());
        if (!kv) throw new Error(`Unsupported filter "${clause.trim()}" — expected field=value`);
        const field = kv[1] as string;
        if (!FILTER_FIELDS.has(field)) {
          throw new Error(`Unsupported filter field "${field}" (${[...FILTER_FIELDS].join(", ")})`);
        }
        filters[field] = kv[2] as string;
      }
      return { kind: "find", label, filters };
    }
  }

  throw new Error(`Unsupported query "${text}". Forms: ${USAGE}`);
}

export interface QueryResult {
  nodes?: Node[];
}

const RESULT_LIMIT = 100;

async function collect(iter: AsyncIterable<Node>, limit = RESULT_LIMIT): Promise<Node[]> {
  const nodes: Node[] = [];
  for await (const node of iter) {
    nodes.push(node);
    if (nodes.length >= limit) break;
  }
  return nodes;
}

async function resolveSymbol(query: GraphQuery, ref: string): Promise<Node> {
  const byQname = await collect(query.findNodes({ label: "Symbol", qname: ref, limit: 10 }));
  if (byQname.length === 1) return byQname[0] as Node;
  if (byQname.length > 1) {
    throw new Error(`Ambiguous symbol "${ref}": ${byQname.map((n) => n.id).join(", ")}`);
  }
  const byName = await collect(query.findNodes({ label: "Symbol", name: ref, limit: 10 }));
  if (byName.length === 1) return byName[0] as Node;
  if (byName.length > 1) {
    throw new Error(`Ambiguous symbol "${ref}": ${byName.map((n) => n.id).join(", ")}`);
  }
  throw new Error(`No symbol matches "${ref}" (tried qualified name, then name)`);
}

async function resolveModule(query: GraphQuery, ref: string): Promise<Node> {
  const direct = (await query.getNode(`mod:${ref}`)) ?? (await query.getNode(ref));
  if (direct) return direct;
  throw new Error(`No module matches "${ref}" (expected a repo-relative path)`);
}

/**
 * Resolves a user-facing node reference (shared by `rie graph path|show`):
 * exact node id first, then Symbol qualified name, then bare symbol name —
 * ambiguity is an error listing the candidates — and finally a module path.
 */
export async function resolveNodeRef(query: GraphQuery, ref: string): Promise<Node> {
  const byId = await query.getNode(ref);
  if (byId) return byId;

  const byQname = await collect(query.findNodes({ label: "Symbol", qname: ref, limit: 10 }));
  if (byQname.length === 1) return byQname[0] as Node;
  if (byQname.length > 1) {
    throw new Error(`Ambiguous reference "${ref}": ${byQname.map((n) => n.id).join(", ")}`);
  }

  const byName = await collect(query.findNodes({ label: "Symbol", name: ref, limit: 10 }));
  if (byName.length === 1) return byName[0] as Node;
  if (byName.length > 1) {
    throw new Error(`Ambiguous reference "${ref}": ${byName.map((n) => n.id).join(", ")}`);
  }

  const asModule = await query.getNode(`mod:${ref}`);
  if (asModule) return asModule;

  throw new Error(`No node matches "${ref}" (tried node id, symbol qname/name, module path)`);
}

export async function executeQuery(query: GraphQuery, parsed: ParsedQuery): Promise<QueryResult> {
  switch (parsed.kind) {
    case "callers":
    case "callees": {
      const symbol = await resolveSymbol(query, parsed.ref);
      const walker =
        parsed.kind === "callers"
          ? query.callers(symbol.id, { maxDepth: parsed.depth })
          : query.callees(symbol.id, { maxDepth: parsed.depth });
      return { nodes: await collect(walker) };
    }
    case "importers":
    case "dependencies": {
      const module = await resolveModule(query, parsed.ref);
      const walker =
        parsed.kind === "importers" ? query.importers(module.id) : query.dependencies(module.id);
      return { nodes: await collect(walker) };
    }
    case "search":
      return { nodes: await collect(query.search(parsed.text, { limit: 50 })) };
    case "find": {
      const { kind, ...rest } = parsed.filters;
      const scan = query.findNodes({
        label: parsed.label,
        ...(kind !== undefined ? { kind } : {}),
        limit: RESULT_LIMIT * 4,
      });
      const nodes: Node[] = [];
      for await (const node of scan) {
        const record = node as unknown as Record<string, unknown>;
        if (Object.entries(rest).every(([field, value]) => record[field] === value)) {
          nodes.push(node);
          if (nodes.length >= RESULT_LIMIT) break;
        }
      }
      return { nodes };
    }
    default: {
      const exhaustive: never = parsed;
      throw new Error(`unhandled query ${JSON.stringify(exhaustive)}`);
    }
  }
}
