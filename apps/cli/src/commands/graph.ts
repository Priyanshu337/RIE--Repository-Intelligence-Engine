/**
 * `rie graph <subcommand>` (docs/08-CLI/Commands.md). `stats` reads the
 * persisted graph as-is (M1 contract: fails without a prior scan); `path`
 * and `show` are graph-consuming commands, so like `query`/`report` they
 * ensure freshness first (FR-cli-3).
 */
import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { type Edge, EXIT_CODES, type Node } from "@ri-engine/rie-contracts";
import { SqliteGraphStore } from "@ri-engine/rie-graph-store-sqlite";
import { createGraphQuery, resolveNodeRef, shortestPath } from "@ri-engine/rie-plugin-host";
import { graphDbPath, parseTargetArgs, takeOption } from "./common.js";
import { openFreshStore } from "./fresh.js";
import { freshnessLine, readFreshness, readGitHead } from "./freshness.js";

const GRAPH_HELP = `Usage: rie graph <subcommand> [path] [options]

Subcommands:
  stats            Node/edge counts and top hubs from the persisted graph
  path <a> <b>     Shortest path between two nodes (id, symbol qname/name, or module path)
  show <ref>       One node in detail: fields + neighbors grouped by edge type

Options:
  --json           Machine-readable output
  --no-scan        Skip the freshness scan (path/show)
  -C, --cwd <dir>  Run in <dir>
  --help           Print this help
`;

export async function runGraphCommand(args: string[]): Promise<number> {
  if (args.length === 0 || args.includes("--help")) {
    process.stdout.write(GRAPH_HELP);
    return args.length === 0 ? EXIT_CODES.usageError : EXIT_CODES.success;
  }

  const [subcommand, ...rest] = args;
  switch (subcommand) {
    case "stats":
      return runStats(rest);
    case "path":
      return runPath(rest);
    case "show":
      return runShow(rest);
    default:
      process.stderr.write(`rie graph: unknown subcommand "${subcommand}"\n\n${GRAPH_HELP}`);
      return EXIT_CODES.usageError;
  }
}

async function runStats(rest: string[]): Promise<number> {
  const { targetPath, asJson } = parseTargetArgs(rest);
  const dbPath = graphDbPath(targetPath);
  try {
    await access(dbPath);
  } catch {
    process.stderr.write(`rie graph stats: no graph at ${dbPath} — run \`rie scan\` first.\n`);
    return EXIT_CODES.runtimeFailure;
  }

  const store = new SqliteGraphStore();
  await store.open({ path: dbPath, readonly: true });
  try {
    const stats = store.stats();
    const freshness = readFreshness(store);
    if (asJson) {
      process.stdout.write(`${JSON.stringify({ ...stats, ...freshness }, null, 2)}\n`);
      return EXIT_CODES.success;
    }

    process.stdout.write(
      `Graph: ${stats.totalNodes} nodes, ${stats.totalEdges} edges (${dbPath})\n`,
    );
    process.stdout.write(`${freshnessLine(freshness)}\n`);
    // stats reads the persisted graph as-is (no freshness scan) — if HEAD has
    // moved since the graph was built, say so rather than serving silent stale data (F9)
    if (freshness.commit !== undefined) {
      const head = await readGitHead(targetPath);
      if (head !== undefined && head !== freshness.commit) {
        process.stderr.write(
          `warning: graph built @ ${freshness.commit.slice(0, 7)} but HEAD is now ${head.slice(0, 7)} — run \`rie scan\` to refresh\n`,
        );
      }
    }
    process.stdout.write("\nNodes by label:\n");
    for (const [label, count] of Object.entries(stats.nodesByLabel)) {
      process.stdout.write(`  ${label.padEnd(12)} ${count}\n`);
    }
    process.stdout.write("\nEdges by type:\n");
    for (const [type, count] of Object.entries(stats.edgesByType)) {
      process.stdout.write(`  ${type.padEnd(12)} ${count}\n`);
    }
    process.stdout.write("\nTop hubs (by degree):\n");
    for (const hub of stats.topHubs) {
      process.stdout.write(`  ${String(hub.degree).padStart(4)}  ${hub.id}\n`);
    }
    return EXIT_CODES.success;
  } finally {
    await store.close();
  }
}

/** `<ref...> [path]` + `-C/--cwd/--json/--no-scan`, shared by path and show */
function parseRefArgs(rest: string[], refCount: number) {
  const argv = [...rest];
  const cwdOverride = takeOption(argv, "-C", "--cwd");
  const asJson = argv.includes("--json");
  const noScan = argv.includes("--no-scan");
  const positionals = argv.filter((a) => !a.startsWith("-"));
  const refs = positionals.slice(0, refCount);
  const targetPath = resolve(cwdOverride ?? process.cwd(), positionals[refCount] ?? ".");
  return { refs, targetPath, asJson, noScan };
}

function formatNode(node: Node): string {
  return `${node.id} (${node.kind ?? node.label})`;
}

async function runPath(rest: string[]): Promise<number> {
  const { refs, targetPath, asJson, noScan } = parseRefArgs(rest, 2);
  const [srcRef, dstRef] = refs;
  if (srcRef === undefined || dstRef === undefined) {
    process.stderr.write("rie graph path: expected two references — rie graph path <a> <b>\n");
    return EXIT_CODES.usageError;
  }

  const fresh = await openFreshStore(targetPath, { noScan });
  try {
    const query = createGraphQuery(fresh.store);
    const src = await resolveNodeRef(query, srcRef);
    const dst = await resolveNodeRef(query, dstRef);
    for (const warn of [src.props?._rieAmbiguityWarning, dst.props?._rieAmbiguityWarning]) {
      if (typeof warn === "string") process.stderr.write(`warning: ${warn}\n`);
    }
    const path = await shortestPath(query, src.id, dst.id);

    if (asJson) {
      process.stdout.write(`${JSON.stringify(path ?? null, null, 2)}\n`);
      return EXIT_CODES.success;
    }
    if (path === undefined) {
      process.stdout.write(`no path from ${src.id} to ${dst.id} (follows out-edges, depth ≤ 8)\n`);
      return EXIT_CODES.success;
    }
    process.stdout.write(`${formatNode(path.nodes[0] as Node)}\n`);
    for (let i = 0; i < path.edges.length; i++) {
      const edge = path.edges[i] as Edge;
      process.stdout.write(`  --${edge.type}--> ${formatNode(path.nodes[i + 1] as Node)}\n`);
    }
    return EXIT_CODES.success;
  } catch (error) {
    process.stderr.write(
      `rie graph path: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return EXIT_CODES.runtimeFailure;
  } finally {
    await fresh.close();
  }
}

const SHOW_NEIGHBOR_LIMIT = 30;

async function runShow(rest: string[]): Promise<number> {
  const { refs, targetPath, asJson, noScan } = parseRefArgs(rest, 1);
  const [ref] = refs;
  if (ref === undefined) {
    process.stderr.write("rie graph show: expected a reference — rie graph show <ref>\n");
    return EXIT_CODES.usageError;
  }

  const fresh = await openFreshStore(targetPath, { noScan });
  try {
    const query = createGraphQuery(fresh.store);
    const node = await resolveNodeRef(query, ref);

    const neighbors: Array<{ edge: Edge; node: Node }> = [];
    let truncated = false;
    for await (const hit of query.neighbors(node.id, {
      direction: "both",
      limit: SHOW_NEIGHBOR_LIMIT + 1,
    })) {
      if (neighbors.length >= SHOW_NEIGHBOR_LIMIT) {
        truncated = true;
        break;
      }
      neighbors.push(hit);
    }

    if (asJson) {
      process.stdout.write(`${JSON.stringify({ node, neighbors, truncated }, null, 2)}\n`);
      return EXIT_CODES.success;
    }

    process.stdout.write(`${node.id}\n`);
    for (const [key, value] of Object.entries(node).sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (key === "id" || value === undefined || value === null || typeof value === "object") {
        continue;
      }
      process.stdout.write(`  ${key}: ${String(value)}\n`);
    }

    const groups = new Map<string, Array<{ edge: Edge; node: Node }>>();
    for (const hit of neighbors) {
      const direction = hit.edge.src === node.id ? "out" : "in";
      const key = `${hit.edge.type} (${direction})`;
      groups.set(key, [...(groups.get(key) ?? []), hit]);
    }
    for (const [key, hits] of [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      process.stdout.write(`\n${key}:\n`);
      for (const hit of hits.sort((a, b) => (a.node.id < b.node.id ? -1 : 1))) {
        process.stdout.write(`  ${formatNode(hit.node)}\n`);
      }
    }
    if (truncated) {
      process.stdout.write(`\n… neighbor list truncated at ${SHOW_NEIGHBOR_LIMIT}\n`);
    }
    return EXIT_CODES.success;
  } catch (error) {
    process.stderr.write(
      `rie graph show: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return EXIT_CODES.runtimeFailure;
  } finally {
    await fresh.close();
  }
}
