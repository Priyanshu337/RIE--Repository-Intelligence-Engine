import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Edge, GRAPH_SCHEMA_VERSION, type GraphDelta, type Node } from "@ri-engine/rie-contracts";
import { openDatabase } from "../src/db.js";
import { afterEach, describe, expect, test } from "vitest";
import { SqliteGraphStore } from "../src/index.js";

function node(id: string, label: string, extra: Partial<Node> = {}): Node {
  return { id, label, ...extra };
}

function edge(type: string, src: string, dst: string, extra: Partial<Edge> = {}): Edge {
  return { id: `${type}:${src}->:${dst}`, type, src, dst, ...extra };
}

function delta(partial: Partial<GraphDelta>): GraphDelta {
  return {
    upsertNodes: [],
    upsertEdges: [],
    deleteNodeIds: [],
    deleteEdgeIds: [],
    fileScope: [],
    ...partial,
  };
}

const SMALL_GRAPH = delta({
  upsertNodes: [
    node("file:src/a.ts", "File", { name: "a.ts", kind: "source", props: { path: "src/a.ts" } }),
    node("file:src/b.ts", "File", { name: "b.ts", kind: "source", props: { path: "src/b.ts" } }),
    node("mod:src/a.ts", "Module", { name: "src/a.ts", lang: "typescript" }),
    node("mod:src/b.ts", "Module", { name: "src/b.ts", lang: "typescript" }),
    node("sym:src/a.ts#login:function", "Symbol", {
      kind: "function",
      name: "login",
      qname: "login",
      file_id: "file:src/a.ts",
    }),
  ],
  upsertEdges: [
    edge("CONTAINS", "file:src/a.ts", "mod:src/a.ts"),
    edge("CONTAINS", "file:src/b.ts", "mod:src/b.ts"),
    edge("IMPORTS", "mod:src/b.ts", "mod:src/a.ts", {
      file_id: "file:src/b.ts",
      props: { specifier: "./a", importKind: "named", resolved: true },
    }),
    edge("DECLARES", "mod:src/a.ts", "sym:src/a.ts#login:function", {
      file_id: "file:src/a.ts",
    }),
  ],
});

async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iter) {
    out.push(item);
  }
  return out;
}

describe("SqliteGraphStore", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  async function openMemoryStore(): Promise<SqliteGraphStore> {
    const store = new SqliteGraphStore();
    await store.open({ path: ":memory:" });
    cleanups.push(() => store.close());
    return store;
  }

  test("open stamps and reports the graph schema version", async () => {
    const store = await openMemoryStore();
    expect(store.schemaVersion()).toBe(GRAPH_SCHEMA_VERSION);
  });

  test("applyDelta + getNode round-trips a node with its props", async () => {
    const store = await openMemoryStore();
    await store.applyDelta(SMALL_GRAPH);

    const found = await store.getNode("file:src/a.ts");
    expect(found).toBeDefined();
    expect(found?.label).toBe("File");
    expect(found?.name).toBe("a.ts");
    expect(found?.props).toEqual({ path: "src/a.ts" });

    expect(await store.getNode("file:missing.ts")).toBeUndefined();
  });

  test("upserting the same node id twice updates in place", async () => {
    const store = await openMemoryStore();
    await store.applyDelta(SMALL_GRAPH);
    await store.applyDelta(
      delta({
        upsertNodes: [node("file:src/a.ts", "File", { name: "renamed.ts", kind: "source" })],
      }),
    );

    const found = await store.getNode("file:src/a.ts");
    expect(found?.name).toBe("renamed.ts");
    const all = await collect(store.findNodes({ label: "File" }));
    expect(all).toHaveLength(2);
  });

  test("deletes remove nodes and edges", async () => {
    const store = await openMemoryStore();
    await store.applyDelta(SMALL_GRAPH);
    await store.applyDelta(
      delta({
        deleteNodeIds: ["sym:src/a.ts#login:function"],
        deleteEdgeIds: ["DECLARES:mod:src/a.ts->:sym:src/a.ts#login:function"],
      }),
    );

    expect(await store.getNode("sym:src/a.ts#login:function")).toBeUndefined();
    const declares = await collect(store.neighbors("mod:src/a.ts", { type: "DECLARES" }));
    expect(declares).toHaveLength(0);
  });

  test("findNodes filters by label, kind, name and fileId in deterministic id order", async () => {
    const store = await openMemoryStore();
    await store.applyDelta(SMALL_GRAPH);

    const files = await collect(store.findNodes({ label: "File" }));
    expect(files.map((n) => n.id)).toEqual(["file:src/a.ts", "file:src/b.ts"]);

    const functions = await collect(store.findNodes({ label: "Symbol", kind: "function" }));
    expect(functions).toHaveLength(1);

    const byName = await collect(store.findNodes({ name: "login" }));
    expect(byName.map((n) => n.id)).toEqual(["sym:src/a.ts#login:function"]);

    const byFile = await collect(store.findNodes({ fileId: "file:src/a.ts" }));
    expect(byFile.map((n) => n.id)).toEqual(["sym:src/a.ts#login:function"]);

    const limited = await collect(store.findNodes({ label: ["File", "Module"], limit: 3 }));
    expect(limited).toHaveLength(3);
  });

  test("neighbors respects direction and edge-type filters", async () => {
    const store = await openMemoryStore();
    await store.applyDelta(SMALL_GRAPH);

    const outgoing = await collect(store.neighbors("mod:src/b.ts", { direction: "out" }));
    expect(outgoing.map((e) => e.type)).toEqual(["IMPORTS"]);

    const incoming = await collect(store.neighbors("mod:src/a.ts", { direction: "in" }));
    expect(incoming.map((e) => e.type).sort()).toEqual(["CONTAINS", "IMPORTS"]);

    const both = await collect(
      store.neighbors("mod:src/a.ts", { direction: "both", type: "IMPORTS" }),
    );
    expect(both).toHaveLength(1);
    expect(both[0]?.props).toEqual({ specifier: "./a", importKind: "named", resolved: true });
  });

  test("traverse walks bounded BFS paths along the requested edge types", async () => {
    const store = await openMemoryStore();
    await store.applyDelta(SMALL_GRAPH);

    const paths = await collect(
      store.traverse(["file:src/b.ts"], {
        edgeTypes: ["CONTAINS", "IMPORTS", "DECLARES"],
        direction: "out",
        maxDepth: 2,
      }),
    );
    const reached = paths.map((p) => p.nodes.at(-1)?.id);
    expect(reached).toContain("mod:src/b.ts");
    expect(reached).toContain("mod:src/a.ts");
    // depth 3 from the seed — beyond maxDepth 2
    expect(reached).not.toContain("sym:src/a.ts#login:function");

    const shallow = await collect(
      store.traverse(["file:src/b.ts"], {
        edgeTypes: ["CONTAINS", "IMPORTS"],
        direction: "out",
        maxDepth: 1,
      }),
    );
    expect(shallow.map((p) => p.nodes.at(-1)?.id)).toEqual(["mod:src/b.ts"]);
  });

  test("search finds nodes by name via full-text lookup", async () => {
    const store = await openMemoryStore();
    await store.applyDelta(SMALL_GRAPH);

    const hits = await collect(store.search("login"));
    expect(hits.map((n) => n.id)).toEqual(["sym:src/a.ts#login:function"]);

    const none = await collect(store.search("nonexistent"));
    expect(none).toHaveLength(0);
  });

  test("search matches doc-comment text, not just identifiers (F1)", async () => {
    const store = await openMemoryStore();
    await store.applyDelta(
      delta({
        upsertNodes: [
          node("sym:src/a.ts#handoff:function", "Symbol", {
            kind: "function",
            name: "handoff",
            qname: "handoff",
            props: { docComment: "escalate the conversation to a human agent" },
          }),
        ],
      }),
    );
    const hits = await collect(store.search("human agent"));
    expect(hits.map((n) => n.id)).toContain("sym:src/a.ts#handoff:function");
  });

  test("Directory/Repository nodes are excluded from the FTS index (F2)", async () => {
    const store = await openMemoryStore();
    await store.applyDelta(
      delta({
        upsertNodes: [
          node("dir:src/widgets", "Directory", { name: "widgets", props: { path: "src/widgets" } }),
          node("repo:acme", "Repository", { name: "acme" }),
        ],
      }),
    );
    expect(await collect(store.search("widgets"))).toHaveLength(0);
    expect(await collect(store.search("acme"))).toHaveLength(0);
  });

  test("clear empties the graph", async () => {
    const store = await openMemoryStore();
    await store.applyDelta(SMALL_GRAPH);
    await store.clear();
    expect(await collect(store.findNodes({}))).toHaveLength(0);
    expect(store.stats().totalEdges).toBe(0);
  });

  test("stats reports counts by label/type and top hubs by degree", async () => {
    const store = await openMemoryStore();
    await store.applyDelta(SMALL_GRAPH);

    const stats = store.stats();
    expect(stats.totalNodes).toBe(5);
    expect(stats.totalEdges).toBe(4);
    expect(stats.nodesByLabel).toEqual({ File: 2, Module: 2, Symbol: 1 });
    expect(stats.edgesByType).toEqual({ CONTAINS: 2, DECLARES: 1, IMPORTS: 1 });
    // mod:src/a.ts has degree 3 (CONTAINS in, IMPORTS in, DECLARES out)
    expect(stats.topHubs[0]).toMatchObject({ id: "mod:src/a.ts", degree: 3 });
  });

  test("dumpAll returns the full graph sorted by id", async () => {
    const store = await openMemoryStore();
    await store.applyDelta(SMALL_GRAPH);

    const dump = await store.dumpAll();
    expect(dump.nodes.map((n) => n.id)).toEqual(SMALL_GRAPH.upsertNodes.map((n) => n.id).sort());
    expect(dump.edges).toHaveLength(4);
    expect(dump.edges.map((e) => e.id)).toEqual([...dump.edges.map((e) => e.id)].sort());
    // round-trip fidelity: props survive
    const imports = dump.edges.find((e) => e.type === "IMPORTS");
    expect(imports?.props).toEqual({ specifier: "./a", importKind: "named", resolved: true });
  });

  test("persists to disk: data survives close + reopen, parent dirs auto-created", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rie-store-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const dbPath = join(dir, ".rie", "graph.db");

    const store = new SqliteGraphStore();
    await store.open({ path: dbPath });
    await store.applyDelta(SMALL_GRAPH);
    await store.close();

    const reopened = new SqliteGraphStore();
    await reopened.open({ path: dbPath });
    cleanups.push(() => reopened.close());
    expect(await reopened.getNode("file:src/a.ts")).toBeDefined();
    expect(reopened.stats().totalNodes).toBe(5);

    // every applyDelta keeps the meta counts current (G5: cheap stats probes)
    await reopened.applyDelta(
      delta({
        deleteNodeIds: ["sym:src/a.ts#login:function"],
        deleteEdgeIds: ["DECLARES:mod:src/a.ts->:sym:src/a.ts#login:function"],
      }),
    );
    const raw = openDatabase(dbPath, { readonly: true });
    try {
      const meta = Object.fromEntries(
        (
          raw
            .prepare("SELECT key, value FROM meta WHERE key IN ('node_count', 'edge_count')")
            .all() as Array<{ key: string; value: string }>
        ).map((row) => [row.key, row.value]),
      );
      expect(meta).toEqual({ node_count: "4", edge_count: "3" });
    } finally {
      raw.close();
    }
  });
});
