/**
 * The bounded query DSL behind `rie query` and MCP's query_graph tool
 * (Commands.md): a handful of safe forms over GraphQuery primitives —
 * never raw SQL, never unbounded.
 */
import type { GraphQuery, Node, NodeLabel } from "@ri-engine/rie-contracts";

export type ParsedQuery =
  | { kind: "callers" | "callees"; ref: string; depth: number }
  | { kind: "importers" | "dependencies"; ref: string }
  | { kind: "search"; text: string }
  | { kind: "unusedExports" }
  | { kind: "find"; label: NodeLabel; filters: Record<string, string> };

const LABELS: Record<string, NodeLabel> = {
  files: "File",
  symbols: "Symbol",
  modules: "Module",
  packages: "Package",
  directories: "Directory",
  repositories: "Repository",
};

const FILTER_FIELDS = new Set(["kind", "name", "lang", "qname", "path", "exported"]);

const USAGE = [
  "callers of <symbol> [depth <n>]",
  "callees of <symbol> [depth <n>]",
  "importers of <module-path>",
  "dependencies of <module-path>",
  "search <text>",
  "unused exports",
  "<files|symbols|modules|packages> where <field>=<value> [and ...]",
  "  (fields: kind, name, lang, qname, path, exported; path supports * globs)",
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

  if (/^unused\s+exports$/.test(text)) {
    return { kind: "unusedExports" };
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
  /** true when the result hit RESULT_LIMIT and more nodes exist (F4) */
  truncated?: boolean;
  /** number of nodes returned (present alongside `truncated`) */
  total?: number;
  /** disambiguation note when a bare ref resolved to a best-scored candidate (F3) */
  warning?: string;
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

/**
 * Like `collect`, but reads one past the limit so it can report whether the
 * result was truncated (F4 field report: caps were silent).
 */
async function collectBounded(
  iter: AsyncIterable<Node>,
  limit = RESULT_LIMIT,
): Promise<{ nodes: Node[]; truncated: boolean }> {
  const nodes: Node[] = [];
  let truncated = false;
  for await (const node of iter) {
    if (nodes.length >= limit) {
      truncated = true;
      break;
    }
    nodes.push(node);
  }
  return { nodes, truncated };
}

/** Wrap a node list in the truncation-aware envelope. */
function envelope(nodes: Node[], truncated: boolean, warning?: string): QueryResult {
  return {
    nodes,
    ...(truncated ? { truncated: true } : {}),
    total: nodes.length,
    ...(warning !== undefined ? { warning } : {}),
  };
}

/** Simple `*`/`?` glob → RegExp, anchored, for path filters (F4). */
function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const pattern = escaped.replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${pattern}$`);
}

/** Pick the best candidate and, when it was ambiguous, describe the choice (F3). */
function chooseSymbol(candidates: Node[], ref: string): { node: Node; warning?: string } {
  const best = pickBestCandidate(candidates);
  if (candidates.length === 1) return { node: best };
  const runners = candidates
    .filter((n) => n.id !== best.id)
    .map((n) => n.id)
    .join(", ");
  return { node: best, warning: `ambiguous "${ref}" — using ${best.id} (also: ${runners})` };
}

async function resolveSymbol(
  query: GraphQuery,
  ref: string,
): Promise<{ node: Node; warning?: string }> {
  const byQname = await collect(query.findNodes({ label: "Symbol", qname: ref, limit: 10 }));
  if (byQname.length >= 1) return chooseSymbol(byQname, ref);
  const byName = await collect(query.findNodes({ label: "Symbol", name: ref, limit: 10 }));
  if (byName.length >= 1) return chooseSymbol(byName, ref);
  throw new Error(`No symbol matches "${ref}" (tried qualified name, then name)`);
}

async function resolveModule(query: GraphQuery, ref: string): Promise<Node> {
  const direct = (await query.getNode(`mod:${ref}`)) ?? (await query.getNode(ref));
  if (direct) return direct;
  throw new Error(`No module matches "${ref}" (expected a repo-relative path)`);
}

/**
 * Prefer production source over seeds/fixtures when a bare name collides
 * (bake-off 2026-07-22: DrizzleDB in client.ts vs seeds/conversation.ts).
 */
export function scoreAmbiguousCandidate(node: Node): number {
  const id = node.id;
  let score = 0;
  if (/\/src\//.test(id)) score += 8;
  if (/\/(seeds?|fixtures?|mocks?|__tests__|test)\b/.test(id)) score -= 12;
  if (node.kind === "function" || node.kind === "class" || node.kind === "method") score += 3;
  if (node.kind === "typeAlias" || node.kind === "interface") score += 1;
  if (node.props?.exported === true) score += 2;
  if (/client\.(ts|tsx|js)$/.test(id)) score += 4;
  return score;
}

function pickBestCandidate(candidates: Node[]): Node {
  return [...candidates].sort((a, b) => {
    const diff = scoreAmbiguousCandidate(b) - scoreAmbiguousCandidate(a);
    return diff !== 0 ? diff : a.id < b.id ? -1 : 1;
  })[0] as Node;
}

/**
 * Resolves a user-facing node reference (shared by `rie graph path|show`):
 * exact node id first, then Symbol qualified name, then bare symbol name —
 * on ambiguity pick the best-scored candidate (Graphify-style) and attach a
 * warning on `props._rieAmbiguityWarning` for the CLI to print — finally a
 * module path.
 */
export async function resolveNodeRef(query: GraphQuery, ref: string): Promise<Node> {
  const byId = await query.getNode(ref);
  if (byId) return byId;

  const byQname = await collect(query.findNodes({ label: "Symbol", qname: ref, limit: 10 }));
  if (byQname.length === 1) return byQname[0] as Node;
  if (byQname.length > 1) {
    const best = pickBestCandidate(byQname);
    const runners = byQname
      .filter((n) => n.id !== best.id)
      .map((n) => n.id)
      .join(", ");
    return {
      ...best,
      props: {
        ...best.props,
        _rieAmbiguityWarning: `ambiguous "${ref}" — using ${best.id} (also: ${runners})`,
      },
    };
  }

  const byName = await collect(query.findNodes({ label: "Symbol", name: ref, limit: 10 }));
  if (byName.length === 1) return byName[0] as Node;
  if (byName.length > 1) {
    const best = pickBestCandidate(byName);
    const runners = byName
      .filter((n) => n.id !== best.id)
      .map((n) => n.id)
      .join(", ");
    return {
      ...best,
      props: {
        ...best.props,
        _rieAmbiguityWarning: `ambiguous "${ref}" — using ${best.id} (also: ${runners})`,
      },
    };
  }

  const asModule = await query.getNode(`mod:${ref}`);
  if (asModule) return asModule;

  throw new Error(`No node matches "${ref}" (tried node id, symbol qname/name, module path)`);
}

const SEARCH_LIMIT = 50;

/**
 * The path a node reports for `path=` filtering: a File's own path, a Module's
 * id, or (for Symbols) the path of their containing file via `file_id`.
 */
function nodePath(node: Node): string | undefined {
  const props = (node.props ?? {}) as Record<string, unknown>;
  if (typeof props.path === "string") return props.path;
  if (typeof props.moduleId === "string") return props.moduleId;
  if (typeof node.file_id === "string" && node.file_id.startsWith("file:")) {
    return node.file_id.slice("file:".length);
  }
  return undefined;
}

/** Post-filter predicate for `find`; `path`/`exported` read from props (F4). */
function matchesFilter(node: Node, field: string, value: string): boolean {
  const record = node as unknown as Record<string, unknown>;
  const props = (node.props ?? {}) as Record<string, unknown>;
  if (field === "path") {
    const path = nodePath(node);
    return path !== undefined && globToRegExp(value).test(path);
  }
  if (field === "exported") {
    return props.exported === (value === "true");
  }
  return record[field] === value;
}

export async function executeQuery(query: GraphQuery, parsed: ParsedQuery): Promise<QueryResult> {
  switch (parsed.kind) {
    case "callers":
    case "callees": {
      const { node: symbol, warning } = await resolveSymbol(query, parsed.ref);
      const walker =
        parsed.kind === "callers"
          ? query.callers(symbol.id, { maxDepth: parsed.depth })
          : query.callees(symbol.id, { maxDepth: parsed.depth });
      const { nodes, truncated } = await collectBounded(walker);
      return envelope(nodes, truncated, warning);
    }
    case "importers":
    case "dependencies": {
      const module = await resolveModule(query, parsed.ref);
      const walker =
        parsed.kind === "importers" ? query.importers(module.id) : query.dependencies(module.id);
      const { nodes, truncated } = await collectBounded(walker);
      return envelope(nodes, truncated);
    }
    case "search": {
      const { nodes, truncated } = await collectBounded(
        query.search(parsed.text, { limit: SEARCH_LIMIT }),
        SEARCH_LIMIT,
      );
      return envelope(nodes, truncated);
    }
    case "unusedExports": {
      const nodes: Node[] = [];
      let truncated = false;
      // exported symbols with no inbound reference edge — dead-code candidates,
      // cheap over the existing EXPORTS/CALLS/REFERENCES edges (F4).
      for await (const node of query.findNodes({ label: "Symbol", limit: RESULT_LIMIT * 20 })) {
        if ((node.props as Record<string, unknown> | undefined)?.exported !== true) continue;
        let referenced = false;
        for await (const _ of query.neighbors(node.id, { direction: "in" })) {
          const edgeType = _.edge.type;
          if (edgeType === "CALLS" || edgeType === "REFERENCES" || edgeType === "INSTANTIATES") {
            referenced = true;
            break;
          }
        }
        if (referenced) continue;
        if (nodes.length >= RESULT_LIMIT) {
          truncated = true;
          break;
        }
        nodes.push(node);
      }
      return envelope(nodes, truncated);
    }
    case "find": {
      const { kind, ...rest } = parsed.filters;
      const scan = query.findNodes({
        label: parsed.label,
        ...(kind !== undefined ? { kind } : {}),
        limit: RESULT_LIMIT * 4,
      });
      const nodes: Node[] = [];
      let truncated = false;
      for await (const node of scan) {
        if (Object.entries(rest).every(([field, value]) => matchesFilter(node, field, value))) {
          if (nodes.length >= RESULT_LIMIT) {
            truncated = true;
            break;
          }
          nodes.push(node);
        }
      }
      return envelope(nodes, truncated);
    }
    default: {
      const exhaustive: never = parsed;
      throw new Error(`unhandled query ${JSON.stringify(exhaustive)}`);
    }
  }
}
