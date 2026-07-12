/**
 * Read-only GraphQuery over a GraphStore (docs/05-KnowledgeGraph/QueryModel.md):
 * point lookups, adjacency pairs, budgeted subgraph expansion with
 * deterministic ranking, derived helpers, shortest path.
 */
import type { Edge, GraphDelta, Node } from "@priyanshu-dev0104/rie-contracts";
import { SqliteGraphStore } from "@priyanshu-dev0104/rie-graph-store-sqlite";
import { afterEach, describe, expect, test } from "vitest";
import { createGraphQuery, shortestPath } from "../src/index.js";

function node(id: string, label: string, extra: Partial<Node> = {}): Node {
  return { id, label, ...extra };
}

function edge(type: string, src: string, dst: string, extra: Partial<Edge> = {}): Edge {
  return { id: `${type}:${src}->:${dst}`, type, src, dst, ...extra };
}

/**
 * call-chain fixture: main → a → b → c (CALLS), plus main → util (CALLS),
 * modules m1 imports m2 imports m3, and one same-file symbol (proximity).
 */
const GRAPH: GraphDelta = {
  upsertNodes: [
    node("sym:x#main:function", "Symbol", { kind: "function", name: "main", file_id: "file:x" }),
    node("sym:x#local:function", "Symbol", { kind: "function", name: "local", file_id: "file:x" }),
    node("sym:a#a:function", "Symbol", { kind: "function", name: "a", file_id: "file:a" }),
    node("sym:b#b:function", "Symbol", { kind: "function", name: "b", file_id: "file:b" }),
    node("sym:c#c:function", "Symbol", { kind: "function", name: "c", file_id: "file:c" }),
    node("sym:u#util:function", "Symbol", { kind: "function", name: "util", file_id: "file:u" }),
    node("mod:m1", "Module", { name: "m1" }),
    node("mod:m2", "Module", { name: "m2" }),
    node("mod:m3", "Module", { name: "m3" }),
  ],
  upsertEdges: [
    edge("CALLS", "sym:x#main:function", "sym:a#a:function"),
    edge("CALLS", "sym:x#main:function", "sym:u#util:function"),
    edge("CALLS", "sym:x#main:function", "sym:x#local:function"),
    edge("CALLS", "sym:a#a:function", "sym:b#b:function"),
    edge("CALLS", "sym:b#b:function", "sym:c#c:function"),
    edge("IMPORTS", "mod:m1", "mod:m2"),
    edge("IMPORTS", "mod:m2", "mod:m3"),
  ],
  deleteNodeIds: [],
  deleteEdgeIds: [],
  fileScope: [],
};

describe("createGraphQuery", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.();
  });

  async function query() {
    const store = new SqliteGraphStore();
    await store.open({ path: ":memory:" });
    await store.applyDelta(GRAPH);
    cleanups.push(() => store.close());
    return createGraphQuery(store);
  }

  test("getNodes preserves id order and drops misses", async () => {
    const q = await query();
    const nodes = await q.getNodes(["mod:m2", "missing:x", "mod:m1"]);
    expect(nodes.map((n) => n.id)).toEqual(["mod:m2", "mod:m1"]);
  });

  test("neighbors yields edge+node pairs respecting direction", async () => {
    const q = await query();
    const out: string[] = [];
    for await (const { edge: e, node: n } of q.neighbors("sym:x#main:function", {
      type: "CALLS",
      direction: "out",
    })) {
      expect(e.src).toBe("sym:x#main:function");
      out.push(n.id);
    }
    expect(out.sort()).toEqual(["sym:a#a:function", "sym:u#util:function", "sym:x#local:function"]);

    const incoming: string[] = [];
    for await (const { node: n } of q.neighbors("sym:b#b:function", {
      type: "CALLS",
      direction: "in",
    })) {
      incoming.push(n.id);
    }
    expect(incoming).toEqual(["sym:a#a:function"]);
  });

  test("subgraph respects node budget with deterministic truncation and flags it", async () => {
    const q = await query();
    const g = await q.subgraph(["sym:x#main:function"], {
      edgeTypes: ["CALLS"],
      maxDepth: 3,
      budget: { maxNodes: 3, maxEdges: 10 },
    });
    expect(g.truncated).toBe(true);
    expect(g.nodes).toHaveLength(3);
    // seed always survives; bfs rank keeps nearest, tie-broken by id
    expect(g.nodes[0]?.id).toBe("sym:x#main:function");
    expect(g.nodes.map((n) => n.id)).toEqual([
      "sym:x#main:function",
      "sym:a#a:function",
      "sym:u#util:function",
    ]);
    // every kept edge has both endpoints kept
    const kept = new Set(g.nodes.map((n) => n.id));
    expect(g.edges.every((e) => kept.has(e.src) && kept.has(e.dst))).toBe(true);
  });

  test("subgraph proximity rank prefers same-file nodes over closer foreign ones", async () => {
    const q = await query();
    const g = await q.subgraph(["sym:x#main:function"], {
      edgeTypes: ["CALLS"],
      maxDepth: 2,
      budget: { maxNodes: 2, maxEdges: 10 },
      rank: "proximity",
    });
    expect(g.nodes.map((n) => n.id)).toEqual(["sym:x#main:function", "sym:x#local:function"]);
  });

  test("subgraph without budget pressure returns the full bounded neighborhood untruncated", async () => {
    const q = await query();
    const g = await q.subgraph(["mod:m1"], {
      edgeTypes: ["IMPORTS"],
      maxDepth: 5,
      budget: { maxNodes: 100, maxEdges: 100 },
    });
    expect(g.truncated).toBe(false);
    expect(g.nodes.map((n) => n.id).sort()).toEqual(["mod:m1", "mod:m2", "mod:m3"]);
    expect(g.edges).toHaveLength(2);
  });

  test("callers/callees walk the call graph to the requested depth", async () => {
    const q = await query();
    const callees1: string[] = [];
    for await (const n of q.callees("sym:x#main:function")) callees1.push(n.id);
    expect(callees1.sort()).toEqual([
      "sym:a#a:function",
      "sym:u#util:function",
      "sym:x#local:function",
    ]);

    const callees2: string[] = [];
    for await (const n of q.callees("sym:x#main:function", { maxDepth: 3 })) callees2.push(n.id);
    expect(callees2).toContain("sym:c#c:function");

    const callers: string[] = [];
    for await (const n of q.callers("sym:c#c:function", { maxDepth: 5 })) callers.push(n.id);
    expect(callers.sort()).toEqual(["sym:a#a:function", "sym:b#b:function", "sym:x#main:function"]);
  });

  test("importers/dependencies are one-hop module adjacency", async () => {
    const q = await query();
    const importers: string[] = [];
    for await (const n of q.importers("mod:m2")) importers.push(n.id);
    expect(importers).toEqual(["mod:m1"]);

    const deps: string[] = [];
    for await (const n of q.dependencies("mod:m2")) deps.push(n.id);
    expect(deps).toEqual(["mod:m3"]);
  });

  test("shortestPath finds the BFS-shortest chain and returns undefined when unreachable", async () => {
    const q = await query();
    const path = await shortestPath(q, "sym:x#main:function", "sym:c#c:function");
    expect(path?.nodes.map((n) => n.id)).toEqual([
      "sym:x#main:function",
      "sym:a#a:function",
      "sym:b#b:function",
      "sym:c#c:function",
    ]);
    expect(path?.edges).toHaveLength(3);

    expect(await shortestPath(q, "sym:c#c:function", "mod:m1")).toBeUndefined();
  });
});
