/**
 * The bounded query DSL behind `rie query` and the MCP `query_graph` tool
 * (docs/08-CLI/Commands.md — "a small, safe query DSL over the GraphQuery
 * primitives; never raw SQL").
 */
import type { Edge, GraphDelta, Node } from "@ri-engine/rie-contracts";
import { SqliteGraphStore } from "@ri-engine/rie-graph-store-sqlite";
import { afterEach, describe, expect, test } from "vitest";
import { createGraphQuery, executeQuery, parseQuery, resolveNodeRef } from "../src/index.js";

function node(id: string, label: string, extra: Partial<Node> = {}): Node {
  return { id, label, ...extra };
}

function edge(type: string, src: string, dst: string): Edge {
  return { id: `${type}:${src}->:${dst}`, type, src, dst };
}

const GRAPH: GraphDelta = {
  upsertNodes: [
    node("sym:src/auth.ts#AuthService:class", "Symbol", {
      kind: "class",
      name: "AuthService",
      qname: "AuthService",
      lang: "typescript",
    }),
    node("sym:src/auth.ts#AuthService.login:method", "Symbol", {
      kind: "method",
      name: "login",
      qname: "AuthService.login",
      lang: "typescript",
    }),
    node("sym:src/app.ts#run:function", "Symbol", {
      kind: "function",
      name: "run",
      qname: "run",
      lang: "typescript",
    }),
    node("file:src/app.ts", "File", { kind: "source", name: "app.ts", lang: "typescript" }),
    node("file:README.md", "File", { kind: "doc", name: "README.md" }),
    node("mod:src/app.ts", "Module", { name: "src/app.ts" }),
    node("mod:src/auth.ts", "Module", { name: "src/auth.ts" }),
  ],
  upsertEdges: [
    edge("CALLS", "sym:src/app.ts#run:function", "sym:src/auth.ts#AuthService.login:method"),
    edge("IMPORTS", "mod:src/app.ts", "mod:src/auth.ts"),
  ],
  deleteNodeIds: [],
  deleteEdgeIds: [],
  fileScope: [],
};

describe("parseQuery", () => {
  test("parses the supported forms", () => {
    expect(parseQuery("callers of AuthService.login depth 2")).toEqual({
      kind: "callers",
      ref: "AuthService.login",
      depth: 2,
    });
    expect(parseQuery("callees of run")).toEqual({ kind: "callees", ref: "run", depth: 1 });
    expect(parseQuery("importers of src/auth.ts")).toEqual({
      kind: "importers",
      ref: "src/auth.ts",
    });
    expect(parseQuery("dependencies of src/app.ts")).toEqual({
      kind: "dependencies",
      ref: "src/app.ts",
    });
    expect(parseQuery("search login session")).toEqual({ kind: "search", text: "login session" });
    expect(parseQuery("files where kind=source and lang=typescript")).toEqual({
      kind: "find",
      label: "File",
      filters: { kind: "source", lang: "typescript" },
    });
    expect(parseQuery("symbols where kind=class")).toEqual({
      kind: "find",
      label: "Symbol",
      filters: { kind: "class" },
    });
    expect(parseQuery("unused exports")).toEqual({ kind: "unusedExports" });
    expect(parseQuery("symbols where exported=true and path=src/*")).toEqual({
      kind: "find",
      label: "Symbol",
      filters: { exported: "true", path: "src/*" },
    });
  });

  test("rejects unknown filter fields", () => {
    expect(() => parseQuery("symbols where bogus=1")).toThrow(/Unsupported filter field/);
  });

  test("rejects unknown forms with a helpful error", () => {
    expect(() => parseQuery("drop table nodes")).toThrow(/Unsupported query/);
  });
});

describe("executeQuery", () => {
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

  test("callers resolves a symbol by qualified name", async () => {
    const q = await query();
    const result = await executeQuery(q, parseQuery("callers of AuthService.login"));
    expect(result.nodes?.map((n) => n.id)).toEqual(["sym:src/app.ts#run:function"]);
  });

  test("plain unique names resolve too", async () => {
    const q = await query();
    const result = await executeQuery(q, parseQuery("callees of run"));
    expect(result.nodes?.map((n) => n.id)).toEqual(["sym:src/auth.ts#AuthService.login:method"]);
  });

  test("importers/dependencies accept module paths", async () => {
    const q = await query();
    const importers = await executeQuery(q, parseQuery("importers of src/auth.ts"));
    expect(importers.nodes?.map((n) => n.id)).toEqual(["mod:src/app.ts"]);
    const deps = await executeQuery(q, parseQuery("dependencies of src/app.ts"));
    expect(deps.nodes?.map((n) => n.id)).toEqual(["mod:src/auth.ts"]);
  });

  test("find queries filter on label + fields", async () => {
    const q = await query();
    const result = await executeQuery(q, parseQuery("files where kind=source"));
    expect(result.nodes?.map((n) => n.id)).toEqual(["file:src/app.ts"]);
  });

  test("search hits the full-text index", async () => {
    const q = await query();
    const result = await executeQuery(q, parseQuery("search login"));
    expect(result.nodes?.map((n) => n.id)).toContain("sym:src/auth.ts#AuthService.login:method");
  });

  test("unresolvable references fail with candidates, never guess", async () => {
    const q = await query();
    await expect(executeQuery(q, parseQuery("callers of nonexistent"))).rejects.toThrow(
      /No symbol/,
    );
  });
});

describe("executeQuery — F4 filters, unused exports, truncation", () => {
  const F4_GRAPH: GraphDelta = {
    upsertNodes: [
      node("sym:src/api/handler.ts#handle:function", "Symbol", {
        kind: "function",
        name: "handle",
        qname: "handle",
        file_id: "file:src/api/handler.ts",
        props: { exported: true },
      }),
      node("sym:src/api/handler.ts#usedExport:function", "Symbol", {
        kind: "function",
        name: "usedExport",
        qname: "usedExport",
        file_id: "file:src/api/handler.ts",
        props: { exported: true },
      }),
      node("sym:src/util.ts#internal:function", "Symbol", {
        kind: "function",
        name: "internal",
        qname: "internal",
        file_id: "file:src/util.ts",
        props: { exported: false },
      }),
    ],
    upsertEdges: [
      // usedExport has an inbound CALLS edge; handle has none → unused
      edge("CALLS", "sym:src/util.ts#internal:function", "sym:src/api/handler.ts#usedExport:function"),
    ],
    deleteNodeIds: [],
    deleteEdgeIds: [],
    fileScope: [],
  };

  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.();
  });
  async function query() {
    const store = new SqliteGraphStore();
    await store.open({ path: ":memory:" });
    await store.applyDelta(F4_GRAPH);
    cleanups.push(() => store.close());
    return createGraphQuery(store);
  }

  test("exported=true filters on the props flag", async () => {
    const q = await query();
    const result = await executeQuery(q, parseQuery("symbols where exported=true"));
    const ids = (result.nodes ?? []).map((n) => n.id).sort();
    expect(ids).toEqual([
      "sym:src/api/handler.ts#handle:function",
      "sym:src/api/handler.ts#usedExport:function",
    ]);
  });

  test("path=<glob> matches via the containing file", async () => {
    const q = await query();
    const result = await executeQuery(q, parseQuery("symbols where path=src/api/*"));
    const ids = (result.nodes ?? []).map((n) => n.id).sort();
    expect(ids).toEqual([
      "sym:src/api/handler.ts#handle:function",
      "sym:src/api/handler.ts#usedExport:function",
    ]);
  });

  test("unused exports lists exported symbols with no inbound reference", async () => {
    const q = await query();
    const result = await executeQuery(q, parseQuery("unused exports"));
    expect(result.nodes?.map((n) => n.id)).toEqual(["sym:src/api/handler.ts#handle:function"]);
  });

  test("results carry a total and (when capped) a truncated flag", async () => {
    const q = await query();
    const result = await executeQuery(q, parseQuery("symbols where exported=true"));
    expect(result.total).toBe(2);
    expect(result.truncated).toBeUndefined();
  });

  test("a duplicated symbol name resolves with a warning instead of throwing", async () => {
    const store = new SqliteGraphStore();
    await store.open({ path: ":memory:" });
    await store.applyDelta({
      upsertNodes: [
        node("sym:src/a.ts#dup:function", "Symbol", {
          kind: "function",
          name: "dup",
          qname: "dup",
          file_id: "file:src/a.ts",
        }),
        node("sym:src/b.ts#dup:function", "Symbol", {
          kind: "function",
          name: "dup",
          qname: "dup",
          file_id: "file:src/b.ts",
        }),
        node("sym:src/c.ts#caller:function", "Symbol", {
          kind: "function",
          name: "caller",
          qname: "caller",
          file_id: "file:src/c.ts",
        }),
      ],
      upsertEdges: [edge("CALLS", "sym:src/c.ts#caller:function", "sym:src/a.ts#dup:function")],
      deleteNodeIds: [],
      deleteEdgeIds: [],
      fileScope: [],
    });
    cleanups.push(() => store.close());
    const result = await executeQuery(createGraphQuery(store), parseQuery("callers of dup"));
    expect(result.warning).toContain('ambiguous "dup"');
    expect(result.warning).toContain("also:");
  });
});

describe("resolveNodeRef", () => {
  const DUP_SYMBOLS: GraphDelta = {
    upsertNodes: [
      node("sym:src/a.ts#Util.helper:method", "Symbol", {
        kind: "method",
        name: "helper",
        qname: "Util.helper",
      }),
      node("sym:src/b.ts#Tools.helper:method", "Symbol", {
        kind: "method",
        name: "helper",
        qname: "Tools.helper",
      }),
    ],
    upsertEdges: [],
    deleteNodeIds: [],
    deleteEdgeIds: [],
    fileScope: [],
  };

  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.();
  });

  async function query() {
    const store = new SqliteGraphStore();
    await store.open({ path: ":memory:" });
    await store.applyDelta(GRAPH);
    await store.applyDelta(DUP_SYMBOLS);
    cleanups.push(() => store.close());
    return createGraphQuery(store);
  }

  test("resolves exact id, then symbol qname, then bare name, then module path", async () => {
    const q = await query();
    expect((await resolveNodeRef(q, "file:README.md")).id).toBe("file:README.md");
    expect((await resolveNodeRef(q, "AuthService.login")).id).toBe(
      "sym:src/auth.ts#AuthService.login:method",
    );
    expect((await resolveNodeRef(q, "login")).id).toBe("sym:src/auth.ts#AuthService.login:method");
    expect((await resolveNodeRef(q, "src/app.ts")).id).toBe("mod:src/app.ts");
  });

  test("ambiguous bare names pick a deterministic best candidate with warning", async () => {
    const q = await query();
    const node = await resolveNodeRef(q, "helper");
    expect(node.id).toMatch(/#Util\.helper:method|#Tools\.helper:method/);
    expect(String(node.props?._rieAmbiguityWarning ?? "")).toContain('ambiguous "helper"');
    expect(String(node.props?._rieAmbiguityWarning ?? "")).toContain("also:");
  });

  test("unknown references fail naming the strategies tried", async () => {
    const q = await query();
    await expect(resolveNodeRef(q, "nope")).rejects.toThrow(/No node matches "nope"/);
  });
});
